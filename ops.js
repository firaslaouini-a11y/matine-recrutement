/* Operations (lot E): structured logs with rotation, storage measurement, daily backups with rotation,
   data retention (anonymisation), deletion at the candidate's request. No personal data in the logs. */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { DatabaseSync } from "node:sqlite";

/* ------------------------------------------------------------------ logs
   One JSON object per line: { t, level, event, ...fields }. Fields must never hold personal data (no name, e-mail,
   answer…): identifiers and counts only. app.log rotates at 512 KB, 3 files kept (about 2 MB at most). */
export function makeLogger(dir, { maxBytes = 512 * 1024, keep = 3, quiet = false } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "app.log");
  // shared with the deployment account (same group): the SSH evaluation scripts append their own line
  try { fs.chmodSync(dir, 0o2770); } catch {}
  try { if (fs.existsSync(file)) fs.chmodSync(file, 0o660); } catch {}
  function rotate() {
    try {
      if (fs.statSync(file).size < maxBytes) return;
      for (let i = keep - 1; i >= 1; i--) { const a = path.join(dir, `app.${i}.log`), b = path.join(dir, `app.${i + 1}.log`); if (fs.existsSync(a)) fs.renameSync(a, b); }
      fs.renameSync(file, path.join(dir, "app.1.log"));
      const last = path.join(dir, `app.${keep + 1}.log`); if (fs.existsSync(last)) fs.rmSync(last);
    } catch {}
  }
  function log(level, event, fields = {}) {
    const line = JSON.stringify({ t: new Date().toISOString(), level, event, ...fields });
    if (!quiet) (level === "error" ? console.error : console.log)(line); // quiet: command-line scripts whose stdout is data
    try { rotate(); fs.appendFileSync(file, line + "\n"); } catch {}
  }
  // events of the last `ms` milliseconds (current file and the previous one)
  function recent(ms) {
    const since = Date.now() - ms, out = [];
    for (const f of [path.join(dir, "app.1.log"), file]) {
      let txt = ""; try { txt = fs.readFileSync(f, "utf8"); } catch { continue; }
      for (const l of txt.split("\n")) { if (!l) continue; try { const o = JSON.parse(l); if (Date.parse(o.t) >= since) out.push(o); } catch {} }
    }
    return out;
  }
  return { log, recent, dir };
}

/* ------------------------------------------------------------------ storage */
export function dirSize(dir, skip = () => false) {
  let n = 0;
  let list = []; try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return 0; }
  for (const e of list) {
    const p = path.join(dir, e.name); if (skip(p, e)) continue;
    try { if (e.isDirectory()) n += dirSize(p, skip); else if (e.isFile()) n += fs.statSync(p).size; } catch {}
  }
  return n;
}

/* ------------------------------------------------------------------ backups
   One folder per day: <dir>/<YYYY-MM-DD>/ with recrutement.sqlite.gz (consistent copy, VACUUM INTO, then gzip),
   uploads/ (hard links: no extra space for files that never change) and meta.json.
   Rotation: the last 7 days, plus the most recent backup of each of the 4 previous weeks. */
export function backupNow({ db, dataDir, backupDir, day, log }) {
  const dest = path.join(backupDir, day);
  if (fs.existsSync(path.join(dest, "meta.json"))) return { skipped: true, day };
  fs.mkdirSync(dest, { recursive: true });
  const tmp = path.join(dest, "copie.sqlite");
  try { fs.rmSync(tmp, { force: true }); db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`); }
  catch (e) { log?.("error", "backup_failed", { step: "vacuum", message: String(e.message).slice(0, 200) }); fs.rmSync(dest, { recursive: true, force: true }); throw e; }
  const gz = path.join(dest, "recrutement.sqlite.gz");
  fs.writeFileSync(gz, zlib.gzipSync(fs.readFileSync(tmp), { level: 9 }));
  const check = new DatabaseSync(tmp); const docs = check.prepare("SELECT COUNT(*) AS n FROM docs").get().n; check.close();
  fs.rmSync(tmp);
  let files = 0; const up = path.join(dataDir, "uploads");
  if (fs.existsSync(up)) {
    fs.mkdirSync(path.join(dest, "uploads"), { recursive: true });
    for (const f of fs.readdirSync(up)) {
      const a = path.join(up, f), b = path.join(dest, "uploads", f);
      try { fs.linkSync(a, b); } catch { try { fs.copyFileSync(a, b); } catch { continue; } }
      files++;
    }
  }
  const meta = { day, at: new Date().toISOString(), docs, uploads: files, bytes: fs.statSync(gz).size };
  fs.writeFileSync(path.join(dest, "meta.json"), JSON.stringify(meta));
  log?.("info", "backup_done", { day, docs, uploads: files, bytes: meta.bytes });
  rotateBackups(backupDir, day, log);
  return meta;
}
const isoWeek = (d) => { const t = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10))); const n = (t.getUTCDay() + 6) % 7; t.setUTCDate(t.getUTCDate() - n + 3); const y = t.getUTCFullYear(); const w = 1 + Math.round(((t - Date.UTC(y, 0, 4)) / 864e5 - 3 + ((new Date(Date.UTC(y, 0, 4)).getUTCDay() + 6) % 7)) / 7); return y + "-W" + String(w).padStart(2, "0"); };
export function rotateBackups(backupDir, today, log) {
  const days = listBackups(backupDir).map(b => b.day).sort().reverse(); // newest first
  const keep = new Set(days.slice(0, 7)), weeks = new Map();
  for (const d of days.slice(7)) { const w = isoWeek(d); if (!weeks.has(w) && weeks.size < 4 && w !== isoWeek(today)) weeks.set(w, d); }
  weeks.forEach(d => keep.add(d));
  for (const d of days) if (!keep.has(d)) { fs.rmSync(path.join(backupDir, d), { recursive: true, force: true }); log?.("info", "backup_rotated", { day: d }); }
}
export function listBackups(backupDir) {
  let list = []; try { list = fs.readdirSync(backupDir).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)); } catch { return []; }
  return list.map(d => { try { return JSON.parse(fs.readFileSync(path.join(backupDir, d, "meta.json"), "utf8")); } catch { return null; } }).filter(Boolean).sort((a, b) => a.day.localeCompare(b.day));
}

/* ------------------------------------------------------------------ retention
   A candidate's application that was not hired is ANONYMISED after `months` of inactivity (`monthsPool` when the
   candidate ticked « conserver ma candidature pour d'autres offres »), unless the recruiter postponed it.
   Anonymised: identity, contact, CV text, answers' wording, photos, free-text evaluation, comments, account.
   Kept for statistics: campaign, dates, statuses, scores, categorical answers, integrity counters. */
const KEEP_DOSSIER = ["uid", "campagneId", "campagne", "statut", "createdAt", "ouvertAt", "candidatureAt", "entretienAt", "entretienFin", "termineAt", "testAt", "source", "demo",
  "niveau", "specialite", "experience", "preavis", "questionnaire", "logique", "integrite", "discours", "entretienMode", "entretienFinMotif", "dureeEntretienSec", "dureeMaxEntretienMin", "ivServeur", "consentement"];
export function anonymiseDossier(d) {
  const out = {};
  for (const k of KEEP_DOSSIER) if (d[k] !== undefined) out[k] = d[k];
  out.prenom = "Anonyme"; out.nom = ""; out.transcript = (d.transcript || []).map(m => ({ who: m.who, part: m.part, words: m.words || 0, typed: !!m.typed }));
  out.anonymiseAt = new Date().toISOString();
  return out;
}
export function anonymiseEval(e) {
  const out = {};
  if (e.cv) out.cv = { adequation: e.cv.adequation, formation_experience: e.cv.formation_experience, score10: e.cv.score10 };
  if (e.eval) out.eval = { entretienScore: e.eval.entretienScore, criteres: (e.eval.criteres || []).map(c => ({ id: c.id, note: c.note, justification: "" })), synthese: "", forts: [], vigilance: [], lacunes: [], questions_manager: [] };
  if (e.decision) out.decision = { statut: e.decision.statut, at: e.decision.at };
  for (const k of ["uid", "campagneId"]) if (e[k] !== undefined) out[k] = e[k];
  out.anonymiseAt = new Date().toISOString();
  return out;
}
// applications due for anonymisation now, or within `soonMs`
export function retentionScan(db, { months, monthsPool, now, soonMs = 30 * 864e5 }) {
  const rows = db.prepare("SELECT path, data, updated FROM docs WHERE path LIKE 'dossiers/%/c/%'").all();
  const getEval = db.prepare("SELECT data FROM docs WHERE path = ?");
  const due = [], soon = [];
  for (const r of rows) {
    const d = JSON.parse(r.data); if (d.anonymiseAt || d.demo) continue;
    const [, uid, , camp] = r.path.split("/"), key = uid + "__" + camp;
    const ev = getEval.get("evaluations/" + key); const e = ev ? JSON.parse(ev.data) : {};
    if (e.decision?.statut === "Embauché") continue; // hired: the HR file is kept elsewhere
    const m = d.consentement?.vivier ? monthsPool : months;
    let at = r.updated + m * 30.44 * 864e5;
    if (d.conservationJusqua && Date.parse(d.conservationJusqua) > at) at = Date.parse(d.conservationJusqua);
    const item = { key, uid, camp, campagne: d.campagne || camp, dueAt: new Date(at).toISOString(), vivier: !!d.consentement?.vivier };
    if (at <= now) due.push(item); else if (at <= now + soonMs) soon.push(item);
  }
  return { due, soon };
}
export function anonymiseApplication(db, { uid, camp }, deleteAssetsOf) {
  const p = `dossiers/${uid}/c/${camp}`, ek = `evaluations/${uid}__${camp}`;
  const get = db.prepare("SELECT data FROM docs WHERE path = ?"), put = db.prepare("UPDATE docs SET data = ?, updated = ? WHERE path = ?");
  const d = get.get(p); if (!d) return false;
  put.run(JSON.stringify(anonymiseDossier(JSON.parse(d.data))), Date.now(), p);
  const e = get.get(ek); if (e) put.run(JSON.stringify(anonymiseEval(JSON.parse(e.data))), Date.now(), ek);
  purgePipeline(db, `${uid}__${camp}`, false);
  // when every application of this person is anonymised: photos and account go too
  const left = db.prepare("SELECT data FROM docs WHERE path LIKE ? ").all(`dossiers/${uid}/c/%`).filter(r => !JSON.parse(r.data).anonymiseAt).length;
  if (!left) { deleteAssetsOf(uid); db.prepare("DELETE FROM cand_accounts WHERE uid = ?").run(uid); }
  return true;
}
// the candidate asks for deletion: everything about this identity goes, at once
export function deleteCandidate(db, uid, deleteAssetsOf) {
  const like = (s) => s.replace(/[\\%_]/g, "\\$&");
  const a = db.prepare("DELETE FROM docs WHERE path = ? OR path LIKE ? ESCAPE '\\'").run(`dossiers/${uid}`, like(`dossiers/${uid}/`) + "%").changes;
  const b = db.prepare("DELETE FROM docs WHERE path LIKE ? ESCAPE '\\'").run(like(`evaluations/${uid}__`) + "%").changes;
  deleteAssetsOf(uid);
  db.prepare("DELETE FROM cand_accounts WHERE uid = ?").run(uid);
  try { db.prepare("UPDATE oral_sessions SET released = ? WHERE uid = ? AND released IS NULL").run(Date.now(), uid); } catch {}
  purgePipelineOfUid(db, uid);
  return a + b;
}
/* pipeline v2 data of one application (tables of migration 008): what can identify the candidate goes.
   anonymisation: e-mails deleted, feedback texts and reasons emptied, notes and stages kept (statistics);
   erasure (the candidate's request): every row of the application goes. The Odoo link keeps its opaque key only, so
   that the Odoo applicant is not imported again. Tables absent (pipeline never installed): nothing to do. */
// every application of one person (erasure, or the recruiter deleting the whole dossier)
export function purgePipelineOfUid(db, uid) {
  if (!/^[a-f0-9]{32}$/.test(String(uid))) return;
  try { for (const r of db.prepare("SELECT DISTINCT key FROM (SELECT key FROM pipeline_state UNION SELECT key FROM email_queue UNION SELECT key FROM stage_feedback UNION SELECT key FROM stage_decision UNION SELECT key FROM pipeline_history UNION SELECT key FROM stage_assignment) WHERE key LIKE ?").all(uid + "__%")) purgePipeline(db, r.key, true); } catch {} // pipeline tables absent: nothing to purge
  // opinion on the CV (migration 010): it quotes the CV, so it goes with the person
  for (const t of ["avis_cv", "avis_historique", "liens_candidat", "rdv_lina", "score_cv", "archives"]) { try { db.prepare(`DELETE FROM ${t} WHERE key LIKE ?`).run(uid + "__%"); } catch {} }
}
export function purgePipeline(db, key, all) {
  const run = (sql, ...a) => { try { db.prepare(sql).run(...a); } catch {} };
  run("DELETE FROM email_queue WHERE key = ?", key);
  run("DELETE FROM stage_assignment WHERE key = ?", key);
  // opinion on the CV: anonymisation keeps the status only (statistics), erasure removes everything
  run("DELETE FROM liens_candidat WHERE key = ?", key); // a personal link never outlives the application's data
  // preliminary CV score: its detail quotes the CV, so it goes on erasure and on anonymisation; the archiving goes with erasure
  run("DELETE FROM score_cv WHERE key = ?", key);
  if (all) { run("DELETE FROM avis_cv WHERE key = ?", key); run("DELETE FROM avis_historique WHERE key = ?", key); run("DELETE FROM rdv_lina WHERE key = ?", key); run("DELETE FROM archives WHERE key = ?", key); }
  else { run("UPDATE avis_cv SET propose = json_object('statut', json_extract(propose, '$.statut'), 'regle', json_extract(propose, '$.regle')), motif = NULL WHERE key = ?", key); run("UPDATE avis_historique SET motif = NULL, propose = NULL WHERE key = ?", key); }
  if (all) {
    for (const t of ["stage_feedback", "stage_decision", "pipeline_history", "pipeline_state"]) run(`DELETE FROM ${t} WHERE key = ?`, key);
    return;
  }
  try {
    for (const r of db.prepare("SELECT id, data FROM stage_feedback WHERE key = ?").all(key)) {
      const d = JSON.parse(r.data); db.prepare("UPDATE stage_feedback SET data = ? WHERE id = ?").run(JSON.stringify({ date: d.date, mode: d.mode, notes: d.notes, decision: d.decision, forts: "", vigilance: "", commentaire: "", motif: "" }), r.id);
    }
  } catch {}
  run("UPDATE stage_decision SET motif = NULL WHERE key = ?", key);
  run("UPDATE pipeline_history SET motif = NULL WHERE key = ?", key);
}
