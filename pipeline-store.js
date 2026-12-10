/* Pipeline v2 (part 1): reads and writes of the pipeline tables (migration 008), shared by the server (recruiter and
   interviewer spaces) and scripts/mcp-remote.js (Claude Code's MCP tools), so that both apply the SAME rules:
   « Passe » required to move on, a reason for a skipped stage or « Non retenu », versioned feedback, e-mails PREPARED
   (never sent by the ATS), the stage mirrored in the candidate's dossier, every write journaled.
   makeStore({ db, docData, putDoc, bump, journal, opaque, publicUrl }) — all functions take the dossier x = plDossier(key). */
import * as PL from "./pipeline.js";

const APP_KEY_RE = /^([a-f0-9]{32})__([A-Za-z0-9_-]{1,64})$/; // « uid__campaign »

export function makeStore({ db, docData, putDoc, bump = () => {}, journal = () => {}, opaque = (k) => k, publicUrl = "" }) {
  function dossier(key) {
    const m = APP_KEY_RE.exec(String(key || "")); if (!m) return null;
    const d = docData(`dossiers/${m[1]}/c/${m[2]}`); if (!d) return null;
    return { key, uid: m[1], camp: m[2], d, c: docData("campagnes/" + m[2]) || {} };
  }
  // no row yet: the stage comes from the dossier. A stage set by the v3 code AFTER migration 008 (switch off, or a
  // rollback period) is read with the same rule as the migration: mapped by its label, « Entretien RH » of v3 (which came
  // after partner) or an unknown stage left « à décider »
  const state = (x) => {
    const row = db.prepare("SELECT * FROM pipeline_state WHERE key = ?").get(x.key); if (row) return row;
    const e = x.d.etape, base = { key: x.key, derive: true };
    if (e?.label && !e.v2) {
      const to = e.index === -1 ? PL.NON_RETENU.id : PL.V3_TO_V2[e.label] || null, at = Date.parse(e.at || "") || Date.now();
      return { ...base, etape: to, entered_at: at, a_decider: to ? null : `étape v3 « ${e.label} » : à décider (l’ordre est désormais RH, puis manager, puis partner)` };
    }
    return { ...base, etape: PL.defaultStage(x.d), entered_at: Date.parse(x.d.termineAt || x.d.candidatureAt || x.d.createdAt || 0) || Date.now(), a_decider: null };
  };
  const decision = (key, etape, since = 0) => db.prepare("SELECT decision, motif, par, at FROM stage_decision WHERE key = ? AND etape = ? AND at >= ? ORDER BY id DESC LIMIT 1").get(key, etape, since) || null;
  function templates() { const t = docData("config/emails")?.modeles || {}; const out = {}; for (const [k, v] of Object.entries(PL.EMAIL_TEMPLATES_DEF)) out[k] = { ...v, ...(t[k] || {}) }; return out; }
  function prepareEmail(x, modele, par, extra = {}) {
    if (!modele) return null; const t = templates()[modele]; if (!t) return null;
    // publicUrl: the site address (a string, or a function when the server learns it from the recruiter's requests)
    const lien = String((typeof publicUrl === "function" ? publicUrl() : publicUrl) || "").replace(/\/$/, "") + "/#espace";
    const prenom = String(x.d.prenom || "").replace(/(https?:\/\/|www\.)\S*/gi, "").replace(/[\r\n<>]/g, " ").trim().slice(0, 60);
    const dest = /^[^\s@<>,;"']{1,64}@[^\s@<>,;"']{1,190}\.[A-Za-z]{2,24}$/.test(String(x.d.email || "").trim()) ? String(x.d.email).trim() : null;
    const f = PL.fillTemplate(t, { prenom, poste: String(x.c.titre || x.d.campagne || "").replace(/^Odoo\s*·\s*/, ""), lien, etape: extra.etape || "", date: extra.date || "" });
    const r = db.prepare("INSERT INTO email_queue(key, modele, destinataire, objet, corps, statut, cree_par, cree_at, maj_at) VALUES(?, ?, ?, ?, ?, 'brouillon', ?, ?, ?)").run(x.key, modele, dest, f.objet, f.corps, par, Date.now(), Date.now());
    return Number(r.lastInsertRowid);
  }
  // the stage the candidate sees in « Mon espace candidat » (a mirror in the dossier; « etape » is server-owned)
  function mirror(x, to, at) {
    // index: position in the v3 stage list (rollback safety, see PL.v3Index); v2: the stage id, read by the v4 page
    const label = PL.stageLabel(x.c, to), index = to === PL.NON_RETENU.id ? -1 : PL.v3Index(x.c, label);
    const p = `dossiers/${x.uid}/c/${x.camp}`, cur = docData(p) || x.d, iso = new Date(at).toISOString();
    cur.etape = { index, label, at: iso, v2: to, historique: [...(cur.etape?.historique || []), { index, label, at: iso }].slice(-30) };
    putDoc(p, JSON.stringify(cur));
    const ix = docData("dossiers/" + x.uid); if (ix) putDoc("dossiers/" + x.uid, JSON.stringify({ ...ix, maj: iso }));
    bump();
  }
  function move(x, to, { motif, par, decision: dec0 }) {
    const st = state(x), from = st.etape, dec = dec0 || decision(x.key, from, st.derive ? 0 : st.entered_at)?.decision;
    const err = PL.checkMove(x.c, from, to, { decision: dec, motif });
    if (err) return { error: err };
    const S = PL.stagesOf(x.c), i = S.findIndex(s => s.id === from), j = S.findIndex(s => s.id === to), now = Date.now();
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("INSERT INTO pipeline_state(key, uid, camp, etape, entered_at, updated_at, a_decider) VALUES(?, ?, ?, ?, ?, ?, NULL) ON CONFLICT(key) DO UPDATE SET etape = excluded.etape, entered_at = excluded.entered_at, updated_at = excluded.updated_at, a_decider = NULL").run(x.key, x.uid, x.camp, to, now, now);
      db.prepare("INSERT INTO pipeline_history(key, from_etape, to_etape, motif, saut, par, at) VALUES(?, ?, ?, ?, ?, ?, ?)").run(x.key, from, to, String(motif || "").trim() || null, i >= 0 && j > i + 1 ? 1 : 0, par, now);
      db.exec("COMMIT");
    } catch (e) { try { db.exec("ROLLBACK"); } catch {} throw e; }
    mirror(x, to, now);
    const emailId = prepareEmail(x, PL.templateForMove(to), par, { etape: PL.stageLabel(x.c, to) });
    journal(par, "pipeline_etape", opaque(x.key), `${PL.stageLabel(x.c, from)} → ${PL.stageLabel(x.c, to)}${i >= 0 && j > i + 1 ? " (étape sautée : motif saisi)" : ""}`);
    return { ok: true, de: from, etape: to, emailId };
  }
  const feedback = (key) => db.prepare("SELECT id, etape, intervieweur, version, data, auteur, source, brouillon, remplace_par, at FROM stage_feedback WHERE key = ? ORDER BY etape, intervieweur, version").all(key).map(r => ({ ...r, data: JSON.parse(r.data) }));
  // a validated feedback replaces the interviewer's previous VALIDATED version; a draft (Claude Code) replaces nothing:
  // it waits beside it until the recruiter validates or corrects it (brouillonId in the server route)
  function saveFeedback(x, etape, f, auteur, { source = "saisie", brouillon = 0 } = {}) {
    const S = PL.stagesOf(x.c); if (!S.some(s => s.id === etape && s.entretien)) return { error: "étape sans entretien" };
    const errs = PL.checkFeedback(f, PL.gridOfStage(x.c, etape)); if (errs.length) return { error: errs.join(" ; ") };
    const iv = String(f.intervieweur).slice(0, 80);
    const au = String(auteur || "");
    const prev = db.prepare("SELECT id, version FROM stage_feedback WHERE key = ? AND etape = ? AND intervieweur = ? AND auteur = ? AND remplace_par IS NULL AND brouillon = 0 ORDER BY version DESC LIMIT 1").get(x.key, etape, iv, au);
    const top = db.prepare("SELECT MAX(version) AS v FROM stage_feedback WHERE key = ? AND etape = ? AND intervieweur = ? AND auteur = ?").get(x.key, etape, iv, au)?.v || 0;
    const data = { date: f.date, mode: f.mode, notes: f.notes, forts: f.forts || "", vigilance: f.vigilance || "", commentaire: f.commentaire || "", decision: f.decision, motif: String(f.motif || "").trim() };
    db.exec("BEGIN IMMEDIATE");
    try {
      const r = db.prepare("INSERT INTO stage_feedback(key, etape, intervieweur, version, data, auteur, source, brouillon, at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)").run(x.key, etape, iv, top + 1, JSON.stringify(data), auteur, source, brouillon ? 1 : 0, Date.now());
      if (prev && !brouillon) db.prepare("UPDATE stage_feedback SET remplace_par = ? WHERE id = ?").run(Number(r.lastInsertRowid), prev.id); // the older version stays, marked as replaced
      db.exec("COMMIT");
      return { ok: true, id: Number(r.lastInsertRowid), version: top + 1 };
    } catch (e) { try { db.exec("ROLLBACK"); } catch {} throw e; }
  }
  function decide(x, etape, dec, motif, par) {
    if (!Object.hasOwn(PL.DECISIONS, dec)) return { error: "décision : passe, ne_passe_pas ou en_attente" };
    if (dec !== "passe" && String(motif || "").trim().length < 3) return { error: "motif obligatoire pour « Ne passe pas » ou « En attente »" };
    db.prepare("INSERT INTO stage_decision(key, etape, decision, motif, par, at) VALUES(?, ?, ?, ?, ?, ?)").run(x.key, etape, dec, String(motif || "").trim() || null, par, Date.now());
    journal(par, "pipeline_decision", opaque(x.key), `${PL.stageLabel(x.c, etape)} : ${PL.DECISIONS[dec]}`);
    if (dec === "ne_passe_pas") return move(x, PL.NON_RETENU.id, { motif, par });
    return { ok: true };
  }
  return { dossier, state, decision, templates, prepareEmail, mirror, move, feedback, saveFeedback, decide };
}
