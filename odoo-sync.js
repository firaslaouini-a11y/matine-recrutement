/* Part 2, lot 2.1: collection of the applications deposited in Odoo (ODOO_ENABLED). The ATS READS Odoo every few
   minutes through the read-only XML-RPC client (odoo-xmlrpc.js: search_read / read only); it never writes to Odoo.
   - only applicants CREATED after the start date (ODOO_DEPUIS) are taken, in write_date order, 50 at a time;
   - the Odoo job must be linked to an ATS campaign (table set by the recruiter in the « Intégrations » tab); until then
     the applicant waits in odoo_links WITHOUT any personal data copied;
   - each applicant becomes an ATS dossier at the stage « Nouveau » (statut « invite », source « odoo »), with a copy of
     its PDF CV (checked: real PDF, size limit) and the text Odoo indexed, if any; a CV attached later is picked up;
   - a stage change made in Odoo is recorded (odoo_stages) for traceability; the ATS pipeline is not moved by it;
   - odoo_events: technical log, ids and counts only. Nothing is ever written to Odoo. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { client as xmlrpcClient } from "./odoo-xmlrpc.js";

const FIELDS = ["partner_name", "email_from", "partner_phone", "partner_mobile", "job_id", "stage_id", "create_date", "write_date"];
const BATCH = 50, CV_WAIT_DAYS = 14;

export function makeOdooSync({ db, docData, putDoc, bump = () => {}, journal = () => {}, opaque = (k) => k, uploadsDir, cfg, maxCvBytes = 5 << 20, now = () => Date.now(), makeClient = xmlrpcClient, log = () => {} }) {
  const S = {
    get: (k) => db.prepare("SELECT v FROM settings WHERE k = ?").get("odoo:" + k)?.v ?? null,
    set: (k, v) => db.prepare("INSERT INTO settings(k, v) VALUES(?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").run("odoo:" + k, String(v)),
  };
  const event = (type, odooId, statut, detail = "") => db.prepare("INSERT INTO odoo_events(at, type, odoo_id, statut, detail) VALUES(?, ?, ?, ?, ?)").run(now(), type, odooId ?? null, statut, String(detail).slice(0, 300));
  const link = (id) => db.prepare("SELECT * FROM odoo_links WHERE odoo_id = ?").get(id) || null;
  const putLink = (l) => db.prepare(`INSERT INTO odoo_links(odoo_id, key, statut, job_id, job_nom, cv_att, odoo_etape, odoo_write, created_at, updated_at) VALUES(@odoo_id, @key, @statut, @job_id, @job_nom, @cv_att, @odoo_etape, @odoo_write, @created_at, @updated_at)
    ON CONFLICT(odoo_id) DO UPDATE SET key = excluded.key, statut = excluded.statut, job_id = excluded.job_id, job_nom = excluded.job_nom, cv_att = excluded.cv_att, odoo_etape = excluded.odoo_etape, odoo_write = excluded.odoo_write, updated_at = excluded.updated_at`).run(l);
  const postes = () => { try { return JSON.parse(S.get("postes") || "{}"); } catch { return {}; } };
  const safeUrl = () => { try { const u = new URL(cfg.url); return u.protocol === "https:" || ["localhost", "127.0.0.1"].includes(u.hostname); } catch { return false; } };
  const configured = () => !!(cfg.url && cfg.db && cfg.user && cfg.password && cfg.since) && safeUrl();
  let C = null, fieldsOk = null, running = false;
  const cli = () => C ??= makeClient({ url: cfg.url, db: cfg.db, user: cfg.user, password: cfg.password });
  const m2o = (v) => Array.isArray(v) ? { id: v[0], nom: String(v[1] || "") } : { id: null, nom: "" };
  const odooLien = (id) => `${String(cfg.url).replace(/\/+$/, "")}/web#id=${id}&model=hr.applicant&view_type=form`;

  async function applicantFields() {
    if (fieldsOk) return fieldsOk;
    const all = await cli().call("hr.applicant", "fields_get", [], { attributes: ["type"] });
    return fieldsOk = FIELDS.filter(f => all[f]);
  }
  // the most recent PDF attached to the applicant: metadata first, the file itself only when needed
  async function pdfOf(odooId) {
    const att = await cli().call("ir.attachment", "search_read", [[["res_model", "=", "hr.applicant"], ["res_id", "=", odooId], ["mimetype", "=", "application/pdf"]]], { fields: ["id", "name", "file_size"], order: "id desc", limit: 1 });
    return att[0] || null;
  }
  async function storeCv(uid, att) {
    if (att.file_size > maxCvBytes) return { erreur: `CV trop volumineux (${Math.round(att.file_size / 1048576)} Mo)` };
    const [r] = await cli().call("ir.attachment", "read", [[att.id]], { fields: ["datas", "index_content"] });
    const buf = Buffer.from(String(r?.datas || ""), "base64");
    if (!buf.length) return { erreur: "CV vide" };
    if (buf.length > maxCvBytes) return { erreur: "CV trop volumineux" };
    if (buf.subarray(0, 5).toString("latin1") !== "%PDF-") return { erreur: "le fichier n’est pas un PDF" };
    const id = crypto.randomBytes(16).toString("hex");
    fs.writeFileSync(path.join(uploadsDir, id), buf);
    db.prepare("INSERT INTO assets(id, owner, type, size, created) VALUES(?, ?, 'application/pdf', ?, ?)").run(id, uid, buf.length, now());
    const texte = typeof r.index_content === "string" ? r.index_content.replace(/\s+\n/g, "\n").trim().slice(0, 60000) : "";
    return { asset: id, nom: String(att.name || "CV.pdf").slice(0, 120), texte };
  }
  function splitName(full) {
    const parts = String(full || "").trim().split(/\s+/).filter(Boolean);
    const cut = (v) => String(v || "").slice(0, 80);
    return parts.length <= 1 ? { prenom: cut(parts[0]), nom: "" } : { prenom: cut(parts[0]), nom: cut(parts.slice(1).join(" ")) };
  }
  // a new ATS dossier (stage « Nouveau »): what Odoo knows of the applicant, and the CV when there is one
  async function importer(rec, campId) {
    const camp = docData("campagnes/" + campId); if (!camp) return { erreur: "campagne introuvable : " + campId };
    const uid = crypto.randomBytes(16).toString("hex"), at = new Date(now()).toISOString(), job = m2o(rec.job_id);
    const d = { uid, campagneId: campId, campagne: camp.titre || campId, statut: "invite", createdAt: at, source: "odoo", odooId: rec.id, odooLien: odooLien(rec.id),
      odooPoste: job.nom, odooRecuLe: String(rec.create_date || "").slice(0, 19), ...splitName(rec.partner_name), email: String(rec.email_from || "").trim().slice(0, 200),
      tel: String(rec.partner_mobile || rec.partner_phone || "").trim().slice(0, 40), demo: false };
    let cv = null, att = null;
    try { att = await pdfOf(rec.id); if (att) cv = await storeCv(uid, att); } catch (e) { cv = { erreur: e.message }; }
    if (cv?.asset) Object.assign(d, { cvAsset: cv.asset, cvFichier: cv.nom, cvTexte: cv.texte, cvSource: "odoo" });
    putDoc(`dossiers/${uid}/c/${campId}`, JSON.stringify(d));
    putDoc(`dossiers/${uid}`, JSON.stringify({ createdAt: at, maj: at, etats: { [campId]: "invite" } }));
    bump();
    return { key: uid + "__" + campId, cv, att };
  }
  async function addCvLater(l) {
    const [uid, campId] = String(l.key).split("__"), p = `dossiers/${uid}/c/${campId}`, d = docData(p);
    if (!d) return "dossier absent";
    const att = await pdfOf(l.odoo_id); if (!att) return null;
    if (att.id === l.cv_att) return null; // this attachment was already refused: wait for another one
    const cv = await storeCv(uid, att);
    if (cv.erreur) { putLink({ ...l, cv_att: att.id, updated_at: now() }); return cv.erreur; }
    putDoc(p, JSON.stringify({ ...d, cvAsset: cv.asset, cvFichier: cv.nom, cvTexte: d.cvTexte || cv.texte, cvSource: "odoo" })); bump();
    putLink({ ...l, statut: "importe", cv_att: att.id, updated_at: now() });
    event("cv", l.odoo_id, "ok", "CV ajouté au dossier");
    return "ok";
  }
  async function handle(rec, stats) {
    const l = link(rec.id), job = m2o(rec.job_id), etape = m2o(rec.stage_id).nom || null, t = now();
    if (l && etape && l.odoo_etape !== etape) {
      db.prepare("INSERT INTO odoo_stages(odoo_id, de, vers, odoo_at, vu_at) VALUES(?, ?, ?, ?, ?)").run(rec.id, l.odoo_etape, etape, String(rec.write_date || ""), t);
      event("etape", rec.id, "ok", `${l.odoo_etape || "—"} → ${etape}`); stats.etapes++;
    }
    if (l && l.key) { putLink({ ...l, odoo_etape: etape, odoo_write: rec.write_date, job_id: job.id, job_nom: job.nom, updated_at: t }); return; }
    const campId = job.id != null ? postes()[String(job.id)] : null;
    if (!campId) {
      putLink({ odoo_id: rec.id, key: null, statut: "attente_poste", job_id: job.id, job_nom: job.nom || "(sans poste)", cv_att: null, odoo_etape: etape, odoo_write: rec.write_date, created_at: l?.created_at || t, updated_at: t });
      if (!l) { event("candidature", rec.id, "attente_poste", `poste Odoo ${job.id ?? "aucun"} non relié à une campagne`); stats.attentePoste++; }
      return;
    }
    const r = await importer(rec, campId);
    if (r.erreur) {
      putLink({ odoo_id: rec.id, key: null, statut: "erreur_import", job_id: job.id, job_nom: job.nom, cv_att: null, odoo_etape: etape, odoo_write: rec.write_date, created_at: l?.created_at || t, updated_at: t });
      event("candidature", rec.id, "erreur", r.erreur); stats.erreurs++; return;
    }
    putLink({ odoo_id: rec.id, key: r.key, statut: r.cv?.asset ? "importe" : "attente_cv", job_id: job.id, job_nom: job.nom, cv_att: r.att?.id || null, odoo_etape: etape, odoo_write: rec.write_date, created_at: l?.created_at || t, updated_at: t });
    // the first Odoo stage seen (also when the applicant first waited for its job to be linked)
    if (!db.prepare("SELECT 1 FROM odoo_stages WHERE odoo_id = ?").get(rec.id)) db.prepare("INSERT INTO odoo_stages(odoo_id, de, vers, odoo_at, vu_at) VALUES(?, NULL, ?, ?, ?)").run(rec.id, etape || "—", String(rec.create_date || ""), t);
    event("candidature", rec.id, "importe", r.cv?.asset ? "dossier créé avec le CV" : r.cv?.erreur ? "dossier créé, CV : " + r.cv.erreur : "dossier créé, CV pas encore déposé");
    journal("Odoo (recueil)", "odoo_candidature", opaque(r.key), `candidature Odoo n° ${rec.id} reçue (campagne ${campId})`);
    stats.importes++;
  }

  async function run({ manuel = false } = {}) {
    if (!configured()) return { ok: false, erreur: cfg.url && !safeUrl() ? "ODOO_URL doit commencer par https://" : "liaison Odoo non configurée (ODOO_URL, ODOO_DB, ODOO_USER, ODOO_PASSWORD, ODOO_DEPUIS)" };
    if (running) return { ok: false, erreur: "synchronisation déjà en cours" };
    running = true; const stats = { lus: 0, importes: 0, attentePoste: 0, etapes: 0, cvAjoutes: 0, erreurs: 0 }, t0 = now();
    try {
      const fields = await applicantFields();
      // 1. applicants changed since the cursor (created after the start date)
      for (let page = 0; page < 10; page++) {
        const [cw, cid] = String(S.get("curseur") || "|0").split("|");
        const dom = [["create_date", ">=", cfg.since]];
        if (cw) dom.push("|", ["write_date", ">", cw], "&", ["write_date", "=", cw], ["id", ">", Number(cid) || 0]);
        const recs = await cli().call("hr.applicant", "search_read", [dom], { fields, order: "write_date asc, id asc", limit: BATCH });
        for (const rec of recs) { stats.lus++; try { await handle(rec, stats); } catch (e) { stats.erreurs++; event("candidature", rec.id, "erreur", e.message); } S.set("curseur", `${rec.write_date}|${rec.id}`); }
        if (recs.length < BATCH) break;
      }
      // 2. applicants waiting for their job to be linked, now linked
      const map = postes();
      const ready = db.prepare("SELECT odoo_id, job_id, statut, updated_at FROM odoo_links WHERE statut IN ('attente_poste', 'erreur_import')").all()
        .filter(l => l.job_id != null && map[String(l.job_id)] && (l.statut === "attente_poste" || now() - l.updated_at > 3600e3)).map(l => l.odoo_id);
      for (let i = 0; i < ready.length; i += BATCH) {
        const ids = ready.slice(i, i + BATCH);
        const recs = await cli().call("hr.applicant", "search_read", [[["id", "in", ids]]], { fields });
        const seen = new Set(recs.map(r => r.id));
        for (const id of ids.filter(x => !seen.has(x))) { db.prepare("UPDATE odoo_links SET statut = 'supprime_odoo', updated_at = ? WHERE odoo_id = ?").run(now(), id); event("candidature", id, "supprime_odoo", "candidature absente d’Odoo (supprimée ou archivée)"); }
        for (const rec of recs) { try { await handle(rec, stats); } catch (e) { stats.erreurs++; event("candidature", rec.id, "erreur", e.message); } }
      }
      // 3. CVs attached after the application (up to 14 days)
      for (const l of db.prepare("SELECT * FROM odoo_links WHERE statut = 'attente_cv' AND created_at > ?").all(now() - CV_WAIT_DAYS * 864e5)) {
        try { const r = await addCvLater(l); if (r === "ok") stats.cvAjoutes++; else if (r) event("cv", l.odoo_id, "erreur", r); } catch (e) { event("cv", l.odoo_id, "erreur", e.message); }
      }
      S.set("dernier_ok", new Date(now()).toISOString()); S.set("derniere_erreur", "");
      if (manuel || stats.importes || stats.erreurs || stats.etapes) event("synchro", null, stats.erreurs ? "partiel" : "ok", `${stats.lus} lues, ${stats.importes} importées, ${stats.attentePoste} en attente de poste, ${stats.cvAjoutes} CV ajoutés, ${stats.etapes} changements d’étape, ${stats.erreurs} erreurs (${now() - t0} ms)`);
      return { ok: true, ...stats };
    } catch (e) {
      const msg = e.auth ? "connexion refusée par Odoo : vérifiez ODOO_USER et ODOO_PASSWORD" : e.message;
      S.set("derniere_erreur", `${new Date(now()).toISOString()} · ${msg}`); event("synchro", null, "erreur", msg); log("odoo_sync_failed", { msg });
      if (e.auth) C = null;
      return { ok: false, erreur: msg, ...stats };
    } finally { running = false; }
  }

  function status() {
    const n = (st) => db.prepare("SELECT COUNT(*) AS n FROM odoo_links WHERE statut = ?").get(st).n;
    return { configure: configured(), depuis: cfg.since || null, toutesLesMinutes: cfg.pollMin, dernierSucces: S.get("dernier_ok"), derniereErreur: S.get("derniere_erreur") || null,
      compteurs: { importes: n("importe"), attenteCv: n("attente_cv"), attentePoste: n("attente_poste") },
      postesEnAttente: db.prepare("SELECT job_id, job_nom, COUNT(*) AS n FROM odoo_links WHERE statut = 'attente_poste' GROUP BY job_id, job_nom ORDER BY n DESC").all(),
      postesConnus: db.prepare("SELECT job_id, job_nom, COUNT(*) AS n FROM odoo_links WHERE job_id IS NOT NULL GROUP BY job_id, job_nom ORDER BY job_nom").all(),
      correspondances: postes(), evenements: db.prepare("SELECT at, type, odoo_id, statut, detail FROM odoo_events ORDER BY id DESC LIMIT 30").all() };
  }
  function setPoste(jobId, campId) {
    const m = postes();
    if (campId) m[String(jobId)] = campId; else delete m[String(jobId)];
    S.set("postes", JSON.stringify(m)); event("correspondance", null, "ok", `poste Odoo ${jobId} → ${campId || "aucune campagne"}`);
    return m;
  }
  const stagesOf = (odooId) => db.prepare("SELECT de, vers, odoo_at, vu_at FROM odoo_stages WHERE odoo_id = ? ORDER BY id").all(odooId);
  return { run, status, setPoste, stagesOf, configured };
}
