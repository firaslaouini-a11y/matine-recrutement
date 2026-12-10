/* Synchronisation Odoo → plateforme (one way). The platform READS Odoo every few minutes through the read-only XML-RPC
   client (odoo-xmlrpc.js: search_read / read / search_count / fields_get only); nothing is ever written to Odoo.
   - only applicants CREATED after the start date (ODOO_SYNC_SINCE) are taken, in write_date order, 100 at a time, with a
     2-minute overlap on the cursor so that no change is missed; odoo_links makes every import idempotent;
   - the Odoo job must be linked to a campaign (table set by the recruiter); until then the applicant waits in odoo_links
     WITHOUT any personal data copied — never guessed;
   - each applicant becomes a dossier at the stage « Nouveau » (statut « invite », source « odoo »), with a copy of its
     PDF CV (checked: real PDF, size limit) and its TEXT: Odoo's index when it holds real text, otherwise extracted here
     (pdf-text.js, worker thread). Degree, profile, years of experience and in consulting, source come along;
   - an applicant archived in Odoo (active = False) is marked « retirée dans Odoo », one deleted « supprimée dans Odoo »:
     flagged to the recruiter, never deleted here;
   - a stage change made in Odoo is recorded (odoo_stages) for traceability; the platform pipeline is not moved by it;
   - transient network errors are retried (growing delay); failing for more than 30 minutes raises an alert;
   - « à blanc » (dry run): counts what a synchronisation would do, writes nothing;
   - odoo_events: technical log, ids and counts only. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { client as xmlrpcClient } from "./odoo-xmlrpc.js";
import { pdfText, usableText } from "./pdf-text.js";
import { htmlTexte } from "./stage-detect.js";
import { nomMajuscules } from "./noms.js";

const FIELDS = ["partner_name", "email_from", "partner_phone", "partner_mobile", "job_id", "stage_id", "create_date", "write_date", "active",
  "type_id", "x_profil", "x_year_experience", "x_experience_consulting", "source_id", "description"]; // description: the motivation typed on mymatine.com
const BATCH = 100, MAX_PAGES = 10, CV_WAIT_DAYS = 14, OVERLAP_MS = 2 * 60e3, ALERT_MS = 30 * 60e3, ALL = { context: { active_test: false } };
// Odoo datetimes are UTC strings "YYYY-MM-DD HH:MM:SS"
const odooMinus = (s, ms) => { const t = Date.parse(String(s).replace(" ", "T") + "Z"); return Number.isFinite(t) ? new Date(t - ms).toISOString().slice(0, 19).replace("T", " ") : s; };
const transient = (e) => !e?.auth && (["TimeoutError", "AbortError"].includes(e?.name) || /^HTTP 5\d\d|fetch failed|ECONN|ETIMEDOUT|EAI_AGAIN|socket|network|terminated/i.test(String(e?.message || "") + " " + String(e?.cause?.code || "")));

export function makeOdooSync({ db, docData, putDoc, bump = () => {}, journal = () => {}, opaque = (k) => k, uploadsDir, cfg, maxCvBytes = 5 << 20, now = () => Date.now(),
  makeClient = xmlrpcClient, log = () => {}, onDossier = () => {}, extractText = pdfText, retryDelays = [1000, 4000], sleep = (ms) => new Promise(r => setTimeout(r, ms)) }) {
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
  const enabled = () => cfg.enabled !== false;
  let C = null, fieldsOk = null, profils = {}, running = false;
  const cli = () => C ??= makeClient({ url: cfg.url, db: cfg.db, user: cfg.user, password: cfg.password });
  // every call to Odoo: retried on a transient network error (1 s, then 4 s), never on a refusal
  async function call(model, method, args, kw = {}) {
    for (let i = 0; ; i++) {
      try { return await cli().call(model, method, args, kw); }
      catch (e) { if (i >= retryDelays.length || !transient(e)) throw e; await sleep(retryDelays[i]); }
    }
  }
  const m2o = (v) => Array.isArray(v) ? { id: v[0], nom: String(v[1] || "") } : { id: null, nom: "" };
  const odooLien = (id) => `${String(cfg.url).replace(/\/+$/, "")}/web#id=${id}&model=hr.applicant&view_type=form`;
  const posInt = (v) => Number.isInteger(v) && v > 0 && v < 60 ? v : null;

  async function applicantFields() {
    if (fieldsOk) return fieldsOk;
    const all = await call("hr.applicant", "fields_get", [], { attributes: ["type", "selection"] });
    profils = Object.fromEntries(Array.isArray(all.x_profil?.selection) ? all.x_profil.selection.filter(Array.isArray) : []);
    return fieldsOk = FIELDS.filter(f => all[f]);
  }
  // the most recent PDF attached to the applicant: metadata first, the file itself only when needed
  async function pdfOf(odooId) {
    const att = await call("ir.attachment", "search_read", [[["res_model", "=", "hr.applicant"], ["res_id", "=", odooId], ["mimetype", "=", "application/pdf"]]], { fields: ["id", "name", "file_size"], order: "id desc", limit: 1 });
    return att[0] || null;
  }
  async function storeCv(uid, att) {
    if (att.file_size > maxCvBytes) return { erreur: `CV trop volumineux (${Math.round(att.file_size / 1048576)} Mo)` };
    const [r] = await call("ir.attachment", "read", [[att.id]], { fields: ["datas", "index_content"] });
    const buf = Buffer.from(String(r?.datas || ""), "base64");
    if (!buf.length) return { erreur: "CV vide" };
    if (buf.length > maxCvBytes) return { erreur: "CV trop volumineux" };
    if (buf.subarray(0, 5).toString("latin1") !== "%PDF-") return { erreur: "le fichier n’est pas un PDF" };
    const id = crypto.randomBytes(16).toString("hex");
    fs.writeFileSync(path.join(uploadsDir, id), buf);
    db.prepare("INSERT INTO assets(id, owner, type, size, created) VALUES(?, ?, 'application/pdf', ?, ?)").run(id, uid, buf.length, now());
    // Odoo's index only when it is real text (without pdfminer Odoo stores the single word « application »)
    let texte = "", texteSource = "";
    if (usableText(r.index_content)) { texte = r.index_content.replace(/\s+\n/g, "\n").trim().slice(0, 60000); texteSource = "odoo"; }
    else { const x = await extractText(buf).catch(() => ({ ok: false })); if (x?.ok && x.texte) { texte = x.texte; texteSource = "plateforme"; } }
    return { asset: id, nom: String(att.name || "CV.pdf").slice(0, 120), texte, texteSource };
  }
  function splitName(full) {
    const parts = String(full || "").trim().split(/\s+/).filter(Boolean);
    const cut = (v) => String(v || "").slice(0, 80);
    return parts.length <= 1 ? { prenom: cut(parts[0]), nom: "" } : { prenom: cut(parts[0]), nom: nomMajuscules(cut(parts.slice(1).join(" "))) };
  }
  // what Odoo says of the profile (CORRESPONDANCE.md): useful to the CV judgement, never decisive alone
  const extras = (rec) => {
    const o = { odooDiplome: m2o(rec.type_id).nom.slice(0, 80), odooProfil: String(profils[rec.x_profil] || (typeof rec.x_profil === "string" ? rec.x_profil : "")).slice(0, 40),
      odooAnneesExp: posInt(rec.x_year_experience), odooAnneesConseil: posInt(rec.x_experience_consulting), odooSource: m2o(rec.source_id).nom.trim().slice(0, 80),
      odooMotivation: typeof rec.description === "string" ? htmlTexte(rec.description) : "" };
    return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== "" && v != null));
  };
  // a new dossier (stage « Nouveau »): what Odoo knows of the applicant, and the CV when there is one
  async function importer(rec, campId) {
    const camp = docData("campagnes/" + campId); if (!camp) return { erreur: "campagne introuvable : " + campId };
    const uid = crypto.randomBytes(16).toString("hex"), at = new Date(now()).toISOString(), job = m2o(rec.job_id);
    const d = { uid, campagneId: campId, campagne: camp.titre || campId, statut: "invite", createdAt: at, source: "odoo", odooId: rec.id, odooLien: odooLien(rec.id),
      odooPoste: job.nom, odooRecuLe: String(rec.create_date || "").slice(0, 19), ...splitName(rec.partner_name), email: String(rec.email_from || "").trim().slice(0, 200),
      tel: String(rec.partner_mobile || rec.partner_phone || "").trim().slice(0, 40), ...extras(rec), demo: false };
    let cv = null, att = null;
    try { att = await pdfOf(rec.id); if (att) cv = await storeCv(uid, att); } catch (e) { cv = { erreur: e.message }; }
    if (cv?.asset) Object.assign(d, { cvAsset: cv.asset, cvFichier: cv.nom, cvTexte: cv.texte, cvSource: "odoo", ...(cv.texteSource ? { cvTexteSource: cv.texteSource } : {}) });
    putDoc(`dossiers/${uid}/c/${campId}`, JSON.stringify(d));
    putDoc(`dossiers/${uid}`, JSON.stringify({ createdAt: at, maj: at, etats: { [campId]: "invite" } }));
    bump();
    return { key: uid + "__" + campId, cv, att };
  }
  function patchDossier(key, patch) {
    const [uid, campId] = String(key).split("__"), p = `dossiers/${uid}/c/${campId}`, d = docData(p);
    if (!d) return false;
    const n = { ...d }; for (const [k, v] of Object.entries(patch)) { if (v == null) delete n[k]; else n[k] = v; }
    putDoc(p, JSON.stringify(n)); bump(); return n;
  }
  async function addCvLater(l) {
    const [uid, campId] = String(l.key).split("__"), p = `dossiers/${uid}/c/${campId}`, d = docData(p);
    if (!d) return "dossier absent";
    const att = await pdfOf(l.odoo_id); if (!att) return null;
    if (att.id === l.cv_att) return null; // this attachment was already refused: wait for another one
    const cv = await storeCv(uid, att);
    if (cv.erreur) { putLink({ ...l, cv_att: att.id, updated_at: now() }); return cv.erreur; }
    const keep = usableText(d.cvTexte);
    putDoc(p, JSON.stringify({ ...d, cvAsset: cv.asset, cvFichier: cv.nom, cvTexte: keep ? d.cvTexte : cv.texte, cvSource: "odoo", ...(!keep && cv.texteSource ? { cvTexteSource: cv.texteSource } : {}) })); bump();
    putLink({ ...l, statut: "importe", cv_att: att.id, updated_at: now() });
    event("cv", l.odoo_id, "ok", "CV ajouté au dossier"); onDossier(l.key, { force: true });
    return "ok";
  }
  async function handle(rec, stats) {
    const l = link(rec.id), job = m2o(rec.job_id), etape = m2o(rec.stage_id).nom || null, t = now(), archived = rec.active === false;
    if (l && l.key && etape && l.odoo_etape !== etape) {
      db.prepare("INSERT INTO odoo_stages(odoo_id, de, vers, odoo_at, vu_at) VALUES(?, ?, ?, ?, ?)").run(rec.id, l.odoo_etape, etape, String(rec.write_date || ""), t);
      event("etape", rec.id, "ok", `${l.odoo_etape || "—"} → ${etape}`); stats.etapes++;
    }
    if (l && l.key) {
      if (typeof rec.description === "string" && rec.description.trim()) { const d0 = docData(`dossiers/${l.key.split("__")[0]}/c/${l.key.split("__")[1]}`); const mo = htmlTexte(rec.description); if (d0 && mo && d0.odooMotivation !== mo) patchDossier(l.key, { odooMotivation: mo }); }
      let statut = l.statut;
      if (archived && statut !== "retire_odoo") {
        statut = "retire_odoo"; patchDossier(l.key, { odooRetire: new Date(t).toISOString() });
        event("candidature", rec.id, "retire_odoo", "candidature archivée dans Odoo"); journal("Odoo (recueil)", "odoo_retrait", opaque(l.key), `candidature Odoo n° ${rec.id} retirée (archivée) dans Odoo`); stats.retirees++;
      } else if (!archived && statut === "retire_odoo") {
        const d = patchDossier(l.key, { odooRetire: null }); statut = d && d.cvAsset ? "importe" : "attente_cv";
        event("candidature", rec.id, "ok", "candidature de nouveau active dans Odoo");
      }
      putLink({ ...l, statut, odoo_etape: etape, odoo_write: rec.write_date, job_id: job.id, job_nom: job.nom, updated_at: t }); return;
    }
    if (archived) { // never imported: nothing is created, nothing personal is kept
      if (l?.statut !== "retire_odoo") { putLink({ odoo_id: rec.id, key: null, statut: "retire_odoo", job_id: job.id, job_nom: job.nom || "(sans poste)", cv_att: null, odoo_etape: etape, odoo_write: rec.write_date, created_at: l?.created_at || t, updated_at: t }); event("candidature", rec.id, "retire_odoo", "archivée dans Odoo avant sa réception : ignorée"); }
      return;
    }
    // ODOO_TOUT_EN_INTERN (10 December 2026): every applicant goes to the internship campaign, whatever its Odoo job
    let campId = (typeof cfg.forceCampagne === "function" && cfg.forceCampagne()) || postes()[jobKey(job.id)] || null;
    if (campId && !docData("campagnes/" + campId)) campId = null; // the linked campaign was deleted
    if (!campId && cfg.autoCampagne) campId = await autoCampagne(job);
    if (!campId) {
      putLink({ odoo_id: rec.id, key: null, statut: "attente_poste", job_id: job.id, job_nom: job.nom || "(sans poste)", cv_att: null, odoo_etape: etape, odoo_write: rec.write_date, created_at: l?.created_at || t, updated_at: t });
      if (l?.statut !== "attente_poste") { event("candidature", rec.id, "attente_poste", `poste Odoo ${job.id ?? "aucun"} non relié à une campagne`); stats.attentePoste++; }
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
    const sansTexte = r.cv?.asset && !usableText(r.cv.texte);
    event("candidature", rec.id, "importe", r.cv?.asset ? (sansTexte ? "dossier créé avec le CV, texte illisible" : "dossier créé avec le CV et son texte") : r.cv?.erreur ? "dossier créé, CV : " + r.cv.erreur : "dossier créé, CV pas encore déposé");
    journal("Odoo (recueil)", "odoo_candidature", opaque(r.key), `candidature Odoo n° ${rec.id} reçue (campagne ${campId})`);
    onDossier(r.key, { force: true }); // the opinion on the CV is proposed at once
    stats.importes++; stats.recues?.push({ odooId: rec.id, key: r.key });
  }
  const cursorKey = (w, id) => `${w}|${String(id).padStart(12, "0")}`;
  function advance(rec) {
    const [cw, cid] = String(S.get("curseur") || "|0").split("|");
    if (!cw || cursorKey(rec.write_date, rec.id) > cursorKey(cw, Number(cid) || 0)) S.set("curseur", `${rec.write_date}|${rec.id}`);
  }
  // an applicant deleted in Odoo is not returned by any search: once a day, the received ones are checked by id
  async function checkDeleted(stats, fields) {
    const last = Number(S.get("verif_suppression") || 0); if (now() - last < 864e5) return;
    const L = db.prepare("SELECT odoo_id, key FROM odoo_links WHERE key IS NOT NULL AND statut IN ('importe', 'attente_cv', 'retire_odoo') AND created_at > ?").all(now() - 400 * 864e5);
    for (let i = 0; i < L.length; i += BATCH) {
      const part = L.slice(i, i + BATCH), seen = new Set((await call("hr.applicant", "search_read", [[["id", "in", part.map(l => l.odoo_id)]]], { fields: ["id"], ...ALL })).map(r => r.id));
      for (const l of part.filter(x => !seen.has(x.odoo_id))) {
        db.prepare("UPDATE odoo_links SET statut = 'supprime_odoo', updated_at = ? WHERE odoo_id = ?").run(now(), l.odoo_id);
        patchDossier(l.key, { odooSupprime: new Date(now()).toISOString() });
        event("candidature", l.odoo_id, "supprime_odoo", "candidature supprimée dans Odoo"); journal("Odoo (recueil)", "odoo_suppression", opaque(l.key), `candidature Odoo n° ${l.odoo_id} supprimée dans Odoo (dossier conservé)`); stats.supprimees++;
      }
    }
    S.set("verif_suppression", now());
  }

  // limite (1 to 50): a batch asked by the recruiter, to test step by step; allowed even while the automatic
  // synchronisation is off. The cursor only moves past the applicants actually handled: the next batch goes on from there.
  async function run({ manuel = false, limite = 0 } = {}) {
    limite = Number.isInteger(limite) && limite > 0 ? Math.min(50, limite) : 0;
    if (!configured()) return { ok: false, erreur: cfg.url && !safeUrl() ? "ODOO_URL doit commencer par https://" : "liaison Odoo non configurée (ODOO_URL, ODOO_DB, ODOO_USER, ODOO_PASSWORD, ODOO_SYNC_SINCE)" };
    if (!enabled() && !limite) return { ok: false, erreur: "synchronisation automatique désactivée (ODOO_SYNC_ENABLED=false) : lecture à blanc ou réception d’un lot limité seulement" };
    if (running) return { ok: false, erreur: "synchronisation déjà en cours" };
    running = true; const stats = { lus: 0, importes: 0, attentePoste: 0, etapes: 0, cvAjoutes: 0, retirees: 0, supprimees: 0, erreurs: 0, recues: [], ...(limite ? { limite, reste: false } : {}) }, t0 = now();
    const full = () => limite && stats.importes >= limite;
    try {
      const fields = await applicantFields();
      // 1. applicants changed since the cursor (created after the start date); the first page goes back 2 minutes
      const [cw0] = String(S.get("curseur") || "|0").split("|");
      let after = null;
      for (let page = 0; page < MAX_PAGES; page++) {
        const dom = [["create_date", ">=", cfg.since]];
        if (after) dom.push("|", ["write_date", ">", after.w], "&", ["write_date", "=", after.w], ["id", ">", after.id]);
        else if (cw0) dom.push(["write_date", ">=", odooMinus(cw0, OVERLAP_MS)]);
        const recs = await call("hr.applicant", "search_read", [dom], { fields, order: "write_date asc, id asc", limit: BATCH, ...ALL });
        for (const rec of recs) { if (full()) { stats.reste = true; break; } stats.lus++; try { await handle(rec, stats); } catch (e) { stats.erreurs++; event("candidature", rec.id, "erreur", e.message); } advance(rec); }
        if (full() || recs.length < BATCH) break;
        after = { w: recs.at(-1).write_date, id: recs.at(-1).id };
      }
      // 2. applicants waiting for their job to be linked, now linked (and failed imports, after an hour)
      if (cfg.autoCampagne) for (const j of db.prepare("SELECT DISTINCT job_id, job_nom FROM odoo_links WHERE statut = 'attente_poste'").all())
        if (!postes()[jobKey(j.job_id)] || !docData("campagnes/" + postes()[jobKey(j.job_id)])) await autoCampagne({ id: j.job_id, nom: j.job_nom === "(sans poste)" ? "" : j.job_nom });
      const map = postes();
      const ready = db.prepare("SELECT odoo_id, job_id, statut, updated_at FROM odoo_links WHERE statut IN ('attente_poste', 'erreur_import')").all()
        .filter(l => map[jobKey(l.job_id)] && (l.statut === "attente_poste" || now() - l.updated_at > 3600e3)).map(l => l.odoo_id);
      for (let i = 0; i < ready.length && !full(); i += BATCH) {
        const ids = ready.slice(i, i + BATCH);
        const recs = await call("hr.applicant", "search_read", [[["id", "in", ids]]], { fields, ...ALL });
        const seen = new Set(recs.map(r => r.id));
        for (const id of ids.filter(x => !seen.has(x))) { db.prepare("UPDATE odoo_links SET statut = 'supprime_odoo', updated_at = ? WHERE odoo_id = ?").run(now(), id); event("candidature", id, "supprime_odoo", "candidature supprimée dans Odoo avant sa réception"); }
        for (const rec of recs) { if (full()) { stats.reste = true; break; } try { await handle(rec, stats); } catch (e) { stats.erreurs++; event("candidature", rec.id, "erreur", e.message); } }
      }
      // 3. CVs attached after the application (up to 14 days)
      for (const l of db.prepare("SELECT * FROM odoo_links WHERE statut = 'attente_cv' AND created_at > ?").all(now() - CV_WAIT_DAYS * 864e5)) {
        try { const r = await addCvLater(l); if (r === "ok") stats.cvAjoutes++; else if (r) event("cv", l.odoo_id, "erreur", r); } catch (e) { event("cv", l.odoo_id, "erreur", e.message); }
      }
      // 4. deletions in Odoo (once a day)
      await checkDeleted(stats, fields);
      S.set("dernier_ok", new Date(now()).toISOString()); S.set("derniere_erreur", ""); S.set("premiere_erreur", ""); S.set("alerte", "");
      if (manuel || stats.importes || stats.erreurs || stats.etapes || stats.retirees || stats.supprimees) event("synchro", null, stats.erreurs ? "partiel" : "ok", `${stats.lus} lues, ${stats.importes} importées, ${stats.attentePoste} en attente de poste, ${stats.cvAjoutes} CV ajoutés, ${stats.etapes} changements d’étape, ${stats.retirees} retirées, ${stats.supprimees} supprimées, ${stats.erreurs} erreurs (${now() - t0} ms)`);
      return { ok: true, ...stats };
    } catch (e) {
      const msg = e.auth ? "connexion refusée par Odoo : vérifiez ODOO_USER et ODOO_PASSWORD" : transient(e) ? "Odoo injoignable (réseau ou délai dépassé)" : String(e.message || "erreur").slice(0, 200);
      const iso = new Date(now()).toISOString();
      S.set("derniere_erreur", `${iso} · ${msg}`); if (!S.get("premiere_erreur")) S.set("premiere_erreur", iso);
      event("synchro", null, "erreur", msg); log("odoo_sync_failed", { msg });
      if (now() - Date.parse(S.get("premiere_erreur")) >= ALERT_MS && !S.get("alerte")) {
        S.set("alerte", iso); log("odoo_sync_alert", { depuis: S.get("premiere_erreur") });
        journal("Odoo (recueil)", "odoo_alerte", "-", "la synchronisation Odoo échoue depuis plus de 30 minutes : " + msg);
      }
      if (e.auth) C = null;
      return { ok: false, erreur: msg, ...stats };
    } finally { running = false; }
  }

  // « à blanc »: what a synchronisation would do now. Reads ids, jobs and the active flag only; writes nothing.
  async function aBlanc() {
    if (!configured()) return { ok: false, erreur: "liaison Odoo non configurée (ODOO_URL, ODOO_DB, ODOO_USER, ODOO_PASSWORD, ODOO_SYNC_SINCE)" };
    if (running) return { ok: false, erreur: "synchronisation déjà en cours" };
    running = true;
    try {
      const map = postes(), P = {}, r = { ok: true, aBlanc: true, depuis: cfg.since, lues: 0, dejaRecues: 0, aCreer: 0, enAttentePoste: 0, archivees: 0, avecCv: null, parPoste: [] };
      const nouveaux = []; let lastId = 0;
      for (let page = 0; page < 50; page++) {
        const recs = await call("hr.applicant", "search_read", [[["create_date", ">=", cfg.since], ["id", ">", lastId]]], { fields: ["id", "job_id", "active"], order: "id asc", limit: BATCH, ...ALL });
        for (const rec of recs) {
          r.lues++; lastId = Math.max(lastId, rec.id);
          const job = m2o(rec.job_id), k = String(job.id ?? "aucun"), camp = job.id != null ? map[String(job.id)] || null : null, l = link(rec.id);
          const p = P[k] ??= { job_id: job.id, job_nom: job.nom || "(sans poste)", campagne: camp, campagneOk: camp ? !!docData("campagnes/" + camp) : null, n: 0, aCreer: 0 };
          p.n++;
          if (rec.active === false) r.archivees++;
          else if (l?.key) r.dejaRecues++;
          else if ((camp && p.campagneOk) || (!camp && cfg.autoCampagne)) { r.aCreer++; p.aCreer++; nouveaux.push(rec.id); if (!camp) p.campagneAuto = true; }
          else r.enAttentePoste++;
        }
        if (recs.length < BATCH) break;
      }
      let cv = 0;
      for (let i = 0; i < nouveaux.length; i += BATCH) { const n = await call("ir.attachment", "search_count", [[["res_model", "=", "hr.applicant"], ["mimetype", "=", "application/pdf"], ["res_id", "in", nouveaux.slice(i, i + BATCH)]]]); if (!Number.isFinite(n)) { cv = null; break; } cv += n; }
      r.avecCv = cv; // PDF attachments among the applicants to create (an applicant may have several)
      r.parPoste = Object.values(P).sort((a, b) => b.n - a.n);
      return r;
    } catch (e) { return { ok: false, aBlanc: true, erreur: e.auth ? "connexion refusée par Odoo : vérifiez ODOO_USER et ODOO_PASSWORD" : transient(e) ? "Odoo injoignable (réseau ou délai dépassé)" : String(e.message || "erreur").slice(0, 200) }; }
    finally { running = false; }
  }

  function status() {
    const n = (st) => db.prepare("SELECT COUNT(*) AS n FROM odoo_links WHERE statut = ?").get(st).n;
    const t = now(), jour = t - ((t + 3600e3) % 864e5); // midnight in Tunis (UTC+1, no daylight saving)
    const recus = (since) => db.prepare("SELECT COUNT(*) AS n FROM odoo_links WHERE key IS NOT NULL AND created_at >= ?").get(since).n;
    const premiere = S.get("premiere_erreur");
    return { configure: configured(), actif: enabled(), depuis: cfg.since || null, toutesLesMinutes: cfg.pollMin, dernierSucces: S.get("dernier_ok"), derniereErreur: S.get("derniere_erreur") || null,
      alerte: premiere && t - Date.parse(premiere) >= ALERT_MS ? `La synchronisation échoue depuis ${Math.round((t - Date.parse(premiere)) / 60000)} minutes.` : null,
      compteurs: { importes: n("importe"), attenteCv: n("attente_cv"), attentePoste: n("attente_poste"), retirees: n("retire_odoo"), supprimees: n("supprime_odoo"), erreurImport: n("erreur_import"),
        recusAujourdhui: recus(jour), recus7j: recus(t - 7 * 864e5),
        cvSansTexte: db.prepare("SELECT COUNT(*) AS n FROM docs WHERE path GLOB 'dossiers/*/c/*' AND json_extract(data, '$.source') = 'odoo' AND json_extract(data, '$.cvAsset') IS NOT NULL AND LENGTH(COALESCE(json_extract(data, '$.cvTexte'), '')) < 200").get().n,
        erreurs24h: db.prepare("SELECT COUNT(*) AS n FROM odoo_events WHERE statut = 'erreur' AND at >= ?").get(t - 864e5).n },
      postesEnAttente: db.prepare("SELECT job_id, job_nom, COUNT(*) AS n FROM odoo_links WHERE statut = 'attente_poste' GROUP BY job_id, job_nom ORDER BY n DESC").all(),
      postesConnus: db.prepare("SELECT job_id, job_nom, COUNT(*) AS n FROM odoo_links WHERE job_id IS NOT NULL GROUP BY job_id, job_nom ORDER BY job_nom").all(),
      // one light query (only the fields shown), not one full dossier read per row
      dernieres: db.prepare(`SELECT l.odoo_id, l.key, l.statut, l.job_nom, l.created_at, l.updated_at, d.path AS dpath,
          json_extract(d.data, '$.prenom') AS prenom, json_extract(d.data, '$.nom') AS nom, json_extract(d.data, '$.email') AS email, json_extract(d.data, '$.campagne') AS campagne,
          json_extract(d.data, '$.cvAsset') AS cvAsset, LENGTH(TRIM(COALESCE(json_extract(d.data, '$.cvTexte'), ''))) AS lt, LOWER(TRIM(COALESCE(json_extract(d.data, '$.cvTexte'), ''))) = 'application' AS app
        FROM odoo_links l LEFT JOIN docs d ON l.key IS NOT NULL AND d.path = 'dossiers/' || substr(l.key, 1, 32) || '/c/' || substr(l.key, 35)
        ORDER BY (l.key IS NULL), l.created_at DESC, l.odoo_id DESC LIMIT 1000`).all().map(r => ({ odoo_id: r.odoo_id, key: r.key, statut: r.statut, job_nom: r.job_nom, created_at: r.created_at, updated_at: r.updated_at,
          lien: odooLien(r.odoo_id), candidat: r.dpath ? `${r.prenom || ""} ${r.nom || ""}`.trim() : null, email: r.dpath ? r.email || null : null, campagne: r.dpath ? r.campagne || null : null,
          cv: r.dpath ? (r.cvAsset ? (r.lt >= 200 && !r.app ? "texte lu" : "texte illisible") : "pas encore déposé") : null })),
      correspondances: postes(), evenements: db.prepare("SELECT at, type, odoo_id, statut, detail FROM odoo_events ORDER BY id DESC LIMIT 30").all() };
  }
  // cfg.autoCampagne: an Odoo job not linked yet gets its own campaign (« Odoo · <job> », INACTIVE: never shown to
  // candidates), so that every application arrives at once with its whole dossier; the recruiter can link the job to
  // another campaign at any time. Never a guess: one campaign per Odoo job, named after it.
  const jobKey = (id) => id == null ? "aucun" : String(id);
  async function autoCampagne(job) {
    const cid = job.id == null ? "odoo-sans-poste" : "odoo-" + job.id, titre = "Odoo · " + (job.nom || "sans poste");
    if (!docData("campagnes/" + cid)) {
      const pfe = /stage|stagiaire|\bpfe\b|intern/i.test(job.nom || "");
      // the job's public page on the Odoo website (mymatine.com/jobs/detail/…), where candidates apply: read only
      let urlPostuler = "";
      if (job.id != null) { try { const [j] = await call("hr.job", "read", [[job.id]], { fields: ["website_url", "website_published"] }); if (j?.website_published && /^\/[\w\/.-]+$/.test(String(j.website_url || ""))) urlPostuler = String(cfg.url).replace(/\/+$/, "") + j.website_url; } catch {} }
      putDoc("campagnes/" + cid, JSON.stringify({ titre: titre.slice(0, 120), typeContrat: pfe ? "stage_pfe" : "cdi", active: false, visibilite: "publique", specialites: ["strategie", "finance", "data", "marketing", "digital"],
        niveauTest: "auto", modeEntretien: "oral_obligatoire", poids: { cv: 20, formation: 15, questionnaire: 10, entretien: 35, logique: 20 }, seuils: { haut: 80, moyen: 60 }, dateDebut: "",
        createdAt: new Date(now()).toISOString(), creePar: "Synchronisation Odoo", source: "odoo", odooJobId: job.id ?? null, ...(urlPostuler ? { urlPostuler } : {}) }));
      journal("Odoo (recueil)", "odoo_campagne", cid, `campagne créée automatiquement (inactive) pour le poste Odoo « ${String(job.nom || "sans poste").slice(0, 80)} »`);
    }
    const m = postes(); m[jobKey(job.id)] = cid; S.set("postes", JSON.stringify(m)); event("correspondance", null, "ok", `poste Odoo ${job.id ?? "aucun"} → ${cid} (automatique)`);
    return cid;
  }
  function setPoste(jobId, campId) {
    const m = postes();
    if (campId) m[String(jobId)] = campId; else delete m[String(jobId)];
    S.set("postes", JSON.stringify(m)); event("correspondance", null, "ok", `poste Odoo ${jobId} → ${campId || "aucune campagne"}`);
    return m;
  }
  const stagesOf = (odooId) => db.prepare("SELECT de, vers, odoo_at, vu_at FROM odoo_stages WHERE odoo_id = ? ORDER BY id").all(odooId);
  async function lireMotivations(max = 300) {
    if (!configured()) return { lues: 0 };
    const fields = await applicantFields(); if (!fields.includes("description")) return { lues: 0, indisponible: true };
    const want = db.prepare("SELECT odoo_id, key FROM odoo_links WHERE key IS NOT NULL").all().filter(l => { const [u, c] = l.key.split("__"); const d = docData(`dossiers/${u}/c/${c}`); return d && d.odooMotivation === undefined; }).slice(0, max);
    let lues = 0;
    for (let i = 0; i < want.length; i += 100) {
      const part = want.slice(i, i + 100), recs = await call("hr.applicant", "read", [part.map(l => l.odoo_id)], { fields: ["id", "description"], ...ALL });
      for (const r of recs) { const l = part.find(x => x.odoo_id === r.id); if (l) { patchDossier(l.key, { odooMotivation: typeof r.description === "string" ? htmlTexte(r.description) : "" }); lues++; } }
    }
    return { lues };
  }
  return { run, aBlanc, status, setPoste, stagesOf, configured, enabled, lireMotivations, odooLien };
}
