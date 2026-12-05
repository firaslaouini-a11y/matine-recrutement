// Server side of the local MCP server "matine-recrutement" (mcp/matine-server.mjs on the PC, over SSH).
// Prints JSON on stdout. Applications are only designated by their opaque id (d_…): no name, e-mail, phone or answer
// text ever leaves the server through these actions (evaluation exports go through eval-export.js, anonymised).
//   node scripts/mcp-remote.js stats [--campaign <id>]   funnel, stages, scores, oral/written: aggregates + opaque ids
//   node scripts/mcp-remote.js status                    version, storage, backups, today's oral quota, errors, retention
//   node scripts/mcp-remote.js oral-diag [--days 7]      speech-recognition diagnostics per interview (counts only)
//   node scripts/mcp-remote.js retention                 applications anonymised within 30 days
//   node scripts/mcp-remote.js move-stage <id> <stage>   WRITE: recruitment stage (number from 0, or "non_retenu")
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { opaqueId } from "../evaluation.js";
import { scoreCandidate } from "../scoring.js";
import { makeLogger, dirSize, listBackups, retentionScan } from "../ops.js";

const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
if (fs.existsSync(path.join(HERE, ".env"))) process.loadEnvFile(path.join(HERE, ".env"));
const [action, a1, a2] = process.argv.slice(2);
const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > 0 ? process.argv[i + 1] : d; };
const DATA = path.resolve(HERE, process.env.DATA_DIR || "data"), SECRET = process.env.ADMIN_PASSWORD || "";
const TZ = process.env.TZ_REF || "Africa/Tunis";
const out = (o) => { process.stdout.write(JSON.stringify(o, null, 1) + "\n"); };
const fail = (code, msg) => { console.error("REFUSÉ : " + msg); process.exit(code); };
if (!SECRET) fail(2, "ADMIN_PASSWORD absent du .env");
const write = action === "move-stage";
const db = new DatabaseSync(path.join(DATA, "recrutement.sqlite"), write ? {} : { readOnly: true });
db.exec("PRAGMA busy_timeout = 5000");
const get = db.prepare("SELECT data FROM docs WHERE path = ?");
const json = (p) => { const r = get.get(p); return r ? JSON.parse(r.data) : null; };
const setting = (k, def) => { try { const r = db.prepare("SELECT v FROM settings WHERE k = ?").get("cfg:" + k); return r ? (isNaN(+r.v) ? r.v : +r.v) : def; } catch { return def; } };
const dayOf = (ms) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
const ETAPES_DEF = ["Dossier en cours d’étude", "Entretien manager", "Entretien partner", "Entretien RH", "Proposition d’embauche", "Embauché"];
const etapesOf = (camp) => Array.isArray(camp?.etapesRecrutement) && camp.etapesRecrutement.filter(Boolean).length ? camp.etapesRecrutement.filter(Boolean) : ETAPES_DEF;
function applications(only) {
  const camps = {};
  return db.prepare("SELECT path, data, updated FROM docs WHERE path LIKE 'dossiers/%/c/%'").all().map(r => {
    const [, uid, , camp] = r.path.split("/"), key = uid + "__" + camp;
    if (only && camp !== only) return null;
    const d = JSON.parse(r.data); if (d.demo) return null;
    camps[camp] ??= json("campagnes/" + camp);
    return { key, uid, camp, d, c: camps[camp], ev: json("evaluations/" + key) || {}, updated: r.updated };
  }).filter(Boolean);
}
const log = (event, f) => { try { makeLogger(path.join(DATA, "logs"), { quiet: true }).log("info", event, f); } catch {} };

if (action === "stats") {
  const cles = json("config/logique")?.cles || null, only = arg("campaign", null), by = {};
  for (const x of applications(only)) {
    const k = x.camp, s = by[k] ??= { campagne: x.c?.titre || k, type: x.c?.typeContrat || "stage_pfe", modeEntretien: x.c?.modeEntretien || "oral", statuts: {}, etapes: {}, evaluation: { a_evaluer: 0, ia_a_valider: 0, validees: 0 }, oral: 0, ecrit: 0, scores: [], dossiers: [] };
    s.statuts[x.d.statut || "?"] = (s.statuts[x.d.statut || "?"] || 0) + 1;
    const fini = x.d.statut === "termine", L = etapesOf(x.c), et = x.d.etape?.index ?? (fini ? 0 : null);
    if (et != null) { const lab = et === -1 ? "Non retenu" : L[et]; s.etapes[lab] = (s.etapes[lab] || 0) + 1; }
    if (fini) { if (!x.ev.eval) s.evaluation.a_evaluer++; else if (x.ev.eval.statutValidation === "a_valider") s.evaluation.ia_a_valider++; else s.evaluation.validees++; }
    const m = x.d.integrite?.modeEntretien; if (m === "oral") s.oral++; else if (m === "ecrit") s.ecrit++;
    const sc = scoreCandidate(x.d, x.ev, x.c, cles);
    if (sc.score != null) s.scores.push(sc.score);
    if (fini) s.dossiers.push({ id: opaqueId(x.key, SECRET), score: sc.score, complet: sc.complete, reco: sc.reco, etape: et == null ? null : et === -1 ? "Non retenu" : L[et], evaluation: !x.ev.eval ? "à évaluer" : x.ev.eval.statutValidation === "a_valider" ? "IA, à valider" : "validée", termineLe: (x.d.termineAt || "").slice(0, 10) });
  }
  for (const s of Object.values(by)) { s.scoreMoyen = s.scores.length ? Math.round(s.scores.reduce((a, b) => a + b, 0) / s.scores.length) : null; s.nbScores = s.scores.length; delete s.scores; s.dossiers.sort((a, b) => (b.score ?? -1) - (a.score ?? -1)); }
  log("mcp_stats", { campagnes: Object.keys(by).length });
  out({ genereLe: new Date().toISOString(), campagnes: by });
} else if (action === "status") {
  const now = Date.now(), day = dayOf(now);
  let oralUsed = null; try { oralUsed = db.prepare("SELECT COUNT(*) AS n FROM oral_sessions WHERE day = ? AND released IS NULL").get(day).n; } catch {}
  const BK = process.env.BACKUP_DIR ? path.resolve(HERE, process.env.BACKUP_DIR) : "";
  const bk = BK ? listBackups(BK) : [];
  let errors = 0, mail = 0; const since = now - 86400000;
  for (const f of ["app.1.log", "app.log"]) { try { for (const l of fs.readFileSync(path.join(DATA, "logs", f), "utf8").split("\n")) { if (!l) continue; const o = JSON.parse(l); if (Date.parse(o.t) < since) continue; if (o.level === "error") errors++; if (o.event === "mail_failed") mail++; } } catch {} }
  const r = retentionScan(db, { months: setting("retention_months", 12), monthsPool: setting("retention_months_vivier", 24), now });
  const used = dirSize(HERE, (p) => p.endsWith(path.sep + ".git")) + (BK ? dirSize(path.dirname(BK), (p, e) => e.isDirectory() && e.name === "uploads") : 0);
  let version = "?"; try { version = fs.readFileSync(path.join(HERE, "VERSION"), "utf8").trim(); } catch {}
  out({ version, jour: day, fuseau: TZ, entretiensOraux: { aujourdhui: oralUsed, max: setting("oral_interviews_max_per_day", 20) },
    stockage: { utiliseMo: +(used / 1048576).toFixed(1), quotaMo: setting("storage_quota_mb", 100) }, sauvegardes: { nombre: bk.length, derniere: bk.at(-1) || null },
    erreurs24h: errors, emailsEnErreur24h: mail, retention: { aAnonymiserMaintenant: r.due.length, dans30Jours: r.soon.length } });
} else if (action === "oral-diag") {
  const since = Date.now() - Math.max(1, Number(arg("days", 7))) * 864e5, rows = [];
  // mandatory oral interview: starts that could not happen (no on-device dictation, microphone refused…), by cause
  // and browser; the candidate was told how to fix it and could retry (never a signal, never a penalty)
  const bloc = { tentatives: 0, candidats: 0, parCause: {}, parNavigateur: {} };
  for (const x of applications()) {
    const b = x.d.oralBlocages;
    if (b?.n && Date.parse(b.derniere?.at || 0) >= since) {
      bloc.tentatives += b.n; bloc.candidats++;
      for (const [k, v] of Object.entries(b.parCause || {})) bloc.parCause[k] = (bloc.parCause[k] || 0) + v;
      const nv = String(b.derniere?.navigateur || "autre").replace(/ \d+$/, ""); bloc.parNavigateur[nv] = (bloc.parNavigateur[nv] || 0) + 1;
      bloc.debloques = (bloc.debloques || 0) + (x.d.entretienMode?.effectif === "oral" ? 1 : 0);
    }
  }
  for (const x of applications()) {
    if (!x.d.entretienMode || Date.parse(x.d.entretienMode.at || 0) < since) continue;
    const log = (x.d.transcript?.length ? x.d.transcript : x.d.iv?.log || []).filter(m => m.who === "cand");
    const stt = log.filter(m => m.stt), dict = log.filter(m => m.dicte);
    rows.push({ id: opaqueId(x.key, SECRET), le: (x.d.entretienMode.at || "").slice(0, 16), campagneMode: x.c?.modeEntretien || "oral", modeEffectif: x.d.entretienMode.effectif, raisonEcrit: x.d.entretienMode.raison || null, navigateur: x.d.entretienMode.diag?.navigateur || null, diagnosticDemarrage: x.d.entretienMode.diag || null,
      reponses: log.length, dictees: dict.length, tapees: log.filter(m => m.typed).length, motsMoyens: log.length ? Math.round(log.reduce((a, m) => a + (m.words || 0), 0) / log.length) : 0,
      reponsesTresCourtes: dict.filter(m => (m.words || 0) < 8).length, redemarragesMoteur: stt.reduce((a, m) => a + (m.stt.restarts || 0), 0), erreursMoteur: [...new Set(stt.map(m => m.stt.err).filter(Boolean))], tentativesSansParole: x.d.integrite?.silences ?? null, statut: x.d.statut });
  }
  out({ depuis: new Date(since).toISOString().slice(0, 10), demarragesBloques: { ...bloc, debloques: bloc.debloques || 0 }, entretiens: rows.sort((a, b) => b.le.localeCompare(a.le)) });
} else if (action === "retention") {
  const r = retentionScan(db, { months: setting("retention_months", 12), monthsPool: setting("retention_months_vivier", 24), now: Date.now() });
  const map = (l) => l.map(x => ({ id: opaqueId(x.key, SECRET), campagne: x.campagne, le: x.dueAt.slice(0, 10), vivier: x.vivier }));
  out({ maintenant: map(r.due), dans30Jours: map(r.soon) });
} else if (action === "move-stage") {
  if (!/^d_[a-f0-9]{20}$/.test(a1 || "")) fail(1, "identifiant attendu : d_ suivi de 20 caractères hexadécimaux");
  const hit = applications().find(x => opaqueId(x.key, SECRET) === a1);
  if (!hit) fail(2, "aucune candidature ne correspond à cet identifiant");
  if (hit.d.statut !== "termine") fail(1, "le parcours en ligne de ce candidat n’est pas terminé");
  const L = etapesOf(hit.c), index = a2 === "non_retenu" ? -1 : Number(a2);
  if (!(index === -1 || (Number.isInteger(index) && index >= 0 && index < L.length))) fail(1, `étape attendue : 0 à ${L.length - 1} (${L.map((l, i) => i + " = " + l).join(", ")}) ou non_retenu`);
  const label = index === -1 ? "Non retenu" : L[index], at = new Date().toISOString();
  db.exec("BEGIN IMMEDIATE");
  try {
    const dp = `dossiers/${hit.uid}/c/${hit.camp}`, d = json(dp);
    d.etape = { index, label, at, par: "Claude Code (MCP)", historique: [...(d.etape?.historique || []), { index, label, at }].slice(-30) };
    const putDoc = db.prepare("INSERT INTO docs(path, parent, data, updated) VALUES(?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET data = excluded.data, updated = excluded.updated");
    putDoc.run(dp, dp.split("/").slice(0, -1).join("/"), JSON.stringify(d), Date.now());
    // the recruiter's decision follows the stage, as in the recruiter space
    const dec = index === -1 ? "Non retenu" : /embauch/i.test(label) && index === L.length - 1 ? "Embauché" : /entretien manager/i.test(label) ? "Entretien manager planifié" : null;
    if (dec) { const ep = "evaluations/" + hit.key, ev = json(ep) || { uid: hit.uid, campagneId: hit.camp }; ev.decision = { ...(ev.decision || {}), statut: dec, at }; putDoc.run(ep, "evaluations", JSON.stringify(ev), Date.now()); }
    db.exec("COMMIT");
  } catch (e) { try { db.exec("ROLLBACK"); } catch {} fail(2, "base de données : " + e.message); }
  log("mcp_move_stage", { etape: index });
  out({ ok: true, id: a1, etape: label });
} else {
  fail(1, "action inconnue. Actions : stats, status, oral-diag, retention, move-stage");
}
db.close();
