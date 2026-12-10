// Server side of the local MCP server "matine-recrutement" (mcp/matine-server.mjs on the PC, over SSH).
// Prints JSON on stdout. Applications are only designated by their opaque id (d_…): no name, e-mail, phone or answer
// text ever leaves the server through these actions (evaluation exports go through eval-export.js, anonymised).
//   node scripts/mcp-remote.js stats [--campaign <id>]   funnel, stages, scores, oral/written: aggregates + opaque ids
//   node scripts/mcp-remote.js status                    version, storage, backups, today's oral quota, errors, retention
//   node scripts/mcp-remote.js oral-diag [--days 7]      speech-recognition diagnostics per interview (counts only)
//   node scripts/mcp-remote.js retention                 applications anonymised within 30 days
//   node scripts/mcp-remote.js move-stage <id> <stage>   WRITE: recruitment stage (number from 0, or "non_retenu")
//   v3, lot B:
//   node scripts/mcp-remote.js dossier <id>                       one anonymised application (CV, answers, test, signals, grid)
//   node scripts/mcp-remote.js agreement [--campaign] [--days]    Claude's score vs the recruiter's validated/corrected one
//   node scripts/mcp-remote.js vivier --campaign <id> [--limit]   talent-pool profiles (24-month consent) matched to a campaign
//   node scripts/mcp-remote.js integrity --campaign <id>          integrity signals + near-identical answers across dossiers
//   node scripts/mcp-remote.js grids                              evaluation grid of each campaign (MCP resources)
//   node scripts/mcp-remote.js config-get --campaign <id>         editable configuration of a campaign
//   node scripts/mcp-remote.js config-update --campaign <id> [--apply] [--force] < patch.json
//                                                                 diff preview; WRITE only with --apply (journaled)
//   pipeline v2 (PIPELINE_V2_ENABLED), part 1 lot 1C:
//   node scripts/mcp-remote.js pipeline [--campaign <id>]         applications per stage, decisions, feedback expected
//   node scripts/mcp-remote.js move-stage <id> <stage id> [< {"motif":…}]   WRITE: needs « Passe » taken by the recruiter
//   node scripts/mcp-remote.js feedback-draft <id> < feedback.json          WRITE: a feedback DRAFT, to be validated
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { opaqueId, anonymisedDossier, gridOf, redact, PRE_EVAL } from "../evaluation.js";
import { scoreCandidate, scoreLogic, logicAnswers } from "../scoring.js";
import { configOf, applyPatch, diffLines } from "../campaign-config.js";
import "../evaluation-regles.js"; // globalThis.EvaluationRegles.niveauLangue (shared with the recruiter page)
import { makeLogger, dirSize, listBackups, retentionScan } from "../ops.js";
import * as PL from "../pipeline.js";
import { makeStore } from "../pipeline-store.js";
import * as QPM from "../questions-perso.js";
import { loadReferentiels } from "../avis-cv.js";

const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
if (fs.existsSync(path.join(HERE, ".env"))) process.loadEnvFile(path.join(HERE, ".env"));
const [action, a1, a2] = process.argv.slice(2);
const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > 0 ? process.argv[i + 1] : d; };
const DATA = path.resolve(HERE, process.env.DATA_DIR || "data"), SECRET = process.env.ADMIN_PASSWORD || "";
const TZ = process.env.TZ_REF || "Africa/Tunis";
const out = (o) => { process.stdout.write(JSON.stringify(o, null, 1) + "\n"); };
const fail = (code, msg) => { console.error("REFUSÉ : " + msg); process.exit(code); };
if (!SECRET) fail(2, "ADMIN_PASSWORD absent du .env");
const write = action === "move-stage" || action === "feedback-draft" || action === "questions-draft" || action === "stage-proposal" || (action === "config-update" && process.argv.includes("--apply")); // also --create --apply
const PIPELINE_V2 = /^(1|true|yes|oui)$/i.test(String(process.env.PIPELINE_V2_ENABLED || "").trim());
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
// journal of writes (shown in the Système tab): when, who, which tool, which target, a short summary — no content
const journal = (outil, cible, resume) => { try { db.prepare("INSERT INTO journal_ecritures(at, par, outil, cible, resume) VALUES(?, ?, ?, ?, ?)").run(Date.now(), "Claude Code (MCP)", outil, String(cible).slice(0, 80), String(resume).slice(0, 300)); } catch (e) { log("journal_failed", { msg: e.message }); } };
const byId = (id) => {
  if (!/^d_[a-f0-9]{20}$/.test(id || "")) fail(1, "identifiant attendu : d_ suivi de 20 caractères hexadécimaux");
  const hit = applications().find(x => opaqueId(x.key, SECRET) === id);
  if (!hit) fail(2, "aucune candidature ne correspond à cet identifiant");
  return hit;
};
// pipeline v2: the same store as the server (rules, history, prepared e-mails, journal)
const putDocRaw = (p, data) => db.prepare("INSERT INTO docs(path, parent, data, updated) VALUES(?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET data = excluded.data, updated = excluded.updated").run(p, p.split("/").slice(0, -1).join("/"), data, Date.now());
const PS = makeStore({ db, docData: json, putDoc: putDocRaw, opaque: (k) => opaqueId(k, SECRET),
  publicUrl: () => process.env.PUBLIC_URL || (() => { try { return db.prepare("SELECT v FROM settings WHERE k = 'public_base'").get()?.v || ""; } catch { return ""; } })(),
  journal: (par, outil, cible, resume) => { try { db.prepare("INSERT INTO journal_ecritures(at, par, outil, cible, resume) VALUES(?, ?, ?, ?, ?)").run(Date.now(), String(par).slice(0, 80), outil, String(cible).slice(0, 80), String(resume).slice(0, 300)); } catch (e) { log("journal_failed", { msg: e.message }); } } });
const stdinJson = () => { try { const s = fs.readFileSync(0, "utf8").replace(/^﻿/, "").trim(); return s ? JSON.parse(s) : {}; } catch (e) { if (e instanceof SyntaxError) fail(1, "données JSON illisibles (" + e.message + ")"); return {}; } };
const needQP = () => { if (!/^(1|true|yes|oui)$/i.test(String(process.env.QUESTIONS_PERSO_ENABLED || "").trim())) fail(1, "les questions personnalisées ne sont pas activées sur cette plateforme (QUESTIONS_PERSO_ENABLED)"); };
const needV2 = () => { if (!PIPELINE_V2) fail(1, "le pipeline v2 n’est pas activé sur cette plateforme (PIPELINE_V2_ENABLED)"); };
const campArg = () => { const c = arg("campaign", null); if (!c || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(c)) fail(1, "--campaign <identifiant de campagne> requis"); const camp = json("campagnes/" + c); if (!camp) fail(2, "campagne inconnue : " + c); return [c, camp]; };
const answersOf = (d) => (d.transcript?.length ? d.transcript : d.iv?.log || []);
const NORM = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const STOP = new Set("les des une pour dans avec sur par que qui est sont aux ces ses son mon mes vos nos leur plus pas tout tous etre avoir fait faire comme mais donc car elle elles nous vous ils the and for with that this from have has are was were you your our their will can not its into about poste stage candidat profil equipe matine consulting mission missions".split(" "));
const words = (s) => NORM(s).split(/[^a-z0-9+#]+/).filter(w => w.length >= 4 && !STOP.has(w));

if (action === "stats") {
  const cles = json("config/logique")?.cles || null, only = arg("campaign", null), by = {};
  for (const x of applications(only)) {
    const k = x.camp, s = by[k] ??= { campagne: x.c?.titre || k, type: x.c?.typeContrat || "stage_pfe", modeEntretien: x.c?.modeEntretien || "oral", statuts: {}, etapes: {}, evaluation: { a_evaluer: 0, pre_evaluation_a_valider: 0, ia_a_valider: 0, validees: 0 }, oral: 0, ecrit: 0, scores: [], dossiers: [] };
    s.statuts[x.d.statut || "?"] = (s.statuts[x.d.statut || "?"] || 0) + 1;
    const fini = x.d.statut === "termine", L = etapesOf(x.c), et = x.d.etape?.index ?? (fini ? 0 : null);
    if (et != null) { const lab = et === -1 ? "Non retenu" : L[et]; s.etapes[lab] = (s.etapes[lab] || 0) + 1; }
    // v3.1: the automatic pre-evaluation (rules, no AI) is told apart from an AI analysis: both wait for the recruiter,
    // but only the first is still offered to the AI analysis (list_pending_evaluations)
    const pre = x.ev.eval?.origine === PRE_EVAL, evLabel = !x.ev.eval ? "à évaluer" : x.ev.eval.statutValidation === "a_valider" ? (pre ? "pré-évaluation automatique, à valider" : "IA, à valider") : "validée";
    if (fini) { if (!x.ev.eval) s.evaluation.a_evaluer++; else if (x.ev.eval.statutValidation === "a_valider") s.evaluation[pre ? "pre_evaluation_a_valider" : "ia_a_valider"]++; else s.evaluation.validees++; }
    const m = x.d.integrite?.modeEntretien; if (m === "oral") s.oral++; else if (m === "ecrit") s.ecrit++;
    const sc = scoreCandidate(x.d, x.ev, x.c, cles);
    if (fini && sc.score != null) s.scores.push(sc.score); // mean over finished applications only
    if (fini) s.dossiers.push({ id: opaqueId(x.key, SECRET), score: sc.score, complet: sc.complete, reco: sc.reco, etape: et == null ? null : et === -1 ? "Non retenu" : L[et], evaluation: evLabel, termineLe: (x.d.termineAt || "").slice(0, 10) });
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
      // the last blocked starts in detail (browser version and its exact answer), without any candidate data
      (bloc.derniers ??= []).push({ id: opaqueId(x.key, SECRET), le: (b.derniere?.at || "").slice(0, 16), cause: b.derniere?.raison || null, navigateur: b.derniere?.navigateur || null,
        reponseNavigateur: b.derniere?.reponseNavigateur ?? "non enregistrée (version antérieure)", installation: b.derniere?.installation ?? null, langues: b.derniere?.langues ?? null, tentatives: b.n });
    }
  }
  for (const x of applications()) {
    if (!x.d.entretienMode || Date.parse(x.d.entretienMode.at || 0) < since) continue;
    const log = (x.d.transcript?.length ? x.d.transcript : x.d.iv?.log || []).filter(m => m.who === "cand");
    const stt = log.filter(m => m.stt), dict = log.filter(m => m.dicte);
    rows.push({ id: opaqueId(x.key, SECRET), le: (x.d.entretienMode.at || "").slice(0, 16), campagneMode: x.d.integrite?.modeCampagne || x.c?.modeEntretien || "oral", campagneModeActuel: x.c?.modeEntretien || "oral", modeEffectif: x.d.entretienMode.effectif, raisonEcrit: x.d.entretienMode.raison || null, navigateur: x.d.entretienMode.diag?.navigateur || null, diagnosticDemarrage: x.d.entretienMode.diag || null,
      reponses: log.length, dictees: dict.length, tapees: log.filter(m => m.typed).length, motsMoyens: log.length ? Math.round(log.reduce((a, m) => a + (m.words || 0), 0) / log.length) : 0,
      reponsesTresCourtes: dict.filter(m => (m.words || 0) < 8).length, redemarragesMoteur: stt.reduce((a, m) => a + (m.stt.restarts || 0), 0), erreursMoteur: [...new Set(stt.map(m => m.stt.err).filter(Boolean))], tentativesSansParole: x.d.integrite?.silences ?? null, statut: x.d.statut });
  }
  out({ depuis: new Date(since).toISOString().slice(0, 10), demarragesBloques: { ...bloc, debloques: bloc.debloques || 0 }, entretiens: rows.sort((a, b) => b.le.localeCompare(a.le)) });
} else if (action === "retention") {
  const r = retentionScan(db, { months: setting("retention_months", 12), monthsPool: setting("retention_months_vivier", 24), now: Date.now() });
  const map = (l) => l.map(x => ({ id: opaqueId(x.key, SECRET), campagne: x.campagne, le: x.dueAt.slice(0, 10), vivier: x.vivier }));
  out({ maintenant: map(r.due), dans30Jours: map(r.soon) });
} else if (action === "move-stage" && PIPELINE_V2) {
  // pipeline v2: the stage id (entretien_rh, entretien_manager…, non_retenu); the same rules as the recruiter space —
  // moving on needs the decision « Passe » taken BY THE RECRUITER on the current stage (never by Claude), a skipped
  // stage, a step back or « Non retenu » need a reason; the e-mail is only PREPARED (queue « E-mails à envoyer »)
  const x0 = byId(a1), x = PS.dossier(x0.key), S = PL.stagesOf(x.c);
  if (!S.some(s => s.id === a2) && a2 !== PL.NON_RETENU.id) fail(1, `étape attendue : ${S.map(s => s.id).join(", ")} ou ${PL.NON_RETENU.id}`);
  const { motif } = stdinJson();
  // Claude never decides: one step forward only, after the recruiter's « Passe » on the current stage during this stay;
  // « Non retenu », a jump, a step back or placing a dossier « à décider » stay in the recruiter's hands (ATS)
  const st = PS.state(x), i = S.findIndex(s => s.id === st.etape), j = S.findIndex(s => s.id === a2);
  if (a2 === PL.NON_RETENU.id) fail(1, "« Non retenu » est décidé par le recruteur dans l’ATS (décision « Ne passe pas »), jamais par Claude");
  if (i < 0) fail(1, "ce dossier est « à décider » : le recruteur le place lui-même dans l’ATS");
  if (j !== i + 1) fail(1, `Claude ne peut avancer que d’une étape (${PL.stageLabel(x.c, st.etape)} → ${S[i + 1] ? S[i + 1].label : "aucune"}) ; sauter ou revenir en arrière se fait dans l’ATS`);
  const dec = PS.decision(x.key, st.etape, st.derive ? 0 : st.entered_at);
  if (dec?.decision !== "passe" || dec.par === "Claude Code (MCP)") fail(1, `décision « Passe » du recruteur requise à l’étape « ${PL.stageLabel(x.c, st.etape)} » (dans l’ATS)`);
  const r = PS.move(x, a2, { motif, par: "Claude Code (MCP)" });
  if (r.error) fail(1, r.error);
  log("mcp_move_stage", { etape: a2 });
  out({ ok: true, id: a1, de: PL.stageLabel(x.c, r.de), etape: PL.stageLabel(x.c, r.etape), emailPrepare: r.emailId ? "oui, à relire dans « E-mails à envoyer » (jamais envoyé automatiquement)" : "non" });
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
  journal("move_stage", a1, `étape « ${label} » (${hit.d.etape?.label || "Dossier en cours d’étude"} auparavant)`);
  out({ ok: true, id: a1, etape: label });
} else if (action === "dossier") {
  const x = byId(a1), cles = json("config/logique")?.cles || null;
  const sc = scoreCandidate(x.d, x.ev, x.c, cles), E = x.ev.eval;
  log("mcp_dossier", {});
  out({ ...anonymisedDossier({ key: x.key, d: x.d, camp: x.c, logic: x.d.logique ? scoreLogic(x.d.logique, cles, x.d.ltServeur) : null, secret: SECRET }),
    statut: x.d.statut || null, etape: x.d.etape?.label || (x.d.statut === "termine" ? etapesOf(x.c)[0] : null), // same default as campaign_stats
    evaluation: E ? { statut: E.statutValidation === "a_valider" ? (E.origine === PRE_EVAL ? "pré-évaluation automatique, à valider" : "IA, à valider") : E.statutValidation === "corrigee" ? "corrigée par le recruteur" : "validée", scoreEntretien: E.entretienScore ?? null, recommandationIA: E.recommandationIA || null, origine: E.origine || null } : null,
    scoreGlobal: sc.score, recommandation: sc.reco, complet: sc.complete });
} else if (action === "langues") {
  // language level of one application: the same indicative calculation as the recruiter sheet (no AI), per language,
  // with the candidate's answers ANONYMISED so that Claude can refine the level (skill /evaluer-langues)
  const x = byId(a1), who = { prenom: x.d.prenom, nom: x.d.nom };
  const partsLang = new Map((Array.isArray(x.c?.modele?.parts) ? x.c.modele.parts : []).map(p => [p.id, p.langue]));
  const langOf = (part) => partsLang.get(part) || (part === 3 ? "en" : "fr"); // standard templates: part 3 = English
  const ans = answersOf(x.d).filter(m => m.who === "cand" && String(m.text || "").trim());
  const out1 = {};
  for (const [code, nom] of [["fr", "francais"], ["en", "anglais"]]) {
    const t = ans.filter(m => langOf(m.part) === code).map(m => String(m.text));
    out1[nom] = { ...globalThis.EvaluationRegles.niveauLangue(t, code), reponses: t.map(s => redact(s, who)) };
  }
  const q = x.d.questionnaire?.reponses || {};
  log("mcp_langues", {});
  out({ id: a1, declare: { francais: q.fr || null, anglais: q.en || null }, mode: x.d.integrite?.modeEntretien || null, ...out1,
    lecture: "« niveau » = estimation indicative A2 à C1 calculée sans IA (quantité, diversité du vocabulaire, longueur des phrases, connecteurs, part de la bonne langue). Les réponses dictées sont transcrites automatiquement : ne jugez pas l’orthographe ni la ponctuation. « declare » = niveau déclaré par le candidat au questionnaire." });
} else if (action === "agreement") {
  const only = arg("campaign", null), since = arg("days", null) ? Date.now() - Math.max(1, Number(arg("days"))) * 864e5 : 0, cles = json("config/logique")?.cles || null;
  const rows = [], crit = {};
  for (const x of applications(only)) {
    const E = x.ev.eval;
    // Claude's evaluations only (Claude Code, claude.ai): the automatic pre-evaluation by rules is not Claude's
    if (!E || !["validee", "corrigee"].includes(E.statutValidation) || !E.origine || E.origine === PRE_EVAL) continue;
    if (since && Date.parse(E.valideeAt || 0) < since) continue;
    const ia = E.ia || { entretienScore: E.entretienScore, criteres: E.criteres, recommandation: E.recommandationIA };
    // recommendation from the global score over the parts available (an application may lack its CV analysis or test)
    const t = { haut: 80, moyen: 60, ...(x.c?.seuils || {}) }, recoOf = (s) => s == null ? "na" : s >= t.haut ? "rec" : s >= t.moyen ? "rev" : "np";
    const recoFinal = recoOf(scoreCandidate(x.d, x.ev, x.c, cles).score);
    const recoIA = recoOf(scoreCandidate(x.d, { ...x.ev, eval: { ...E, entretienScore: ia.entretienScore } }, x.c, cles).score);
    const diffs = [];
    for (const c of E.criteres || []) {
      const a = (ia.criteres || []).find(y => y.id === c.id)?.note; if (typeof a !== "number") continue;
      const s = crit[c.id] ??= { n: 0, somme: 0, sommeAbs: 0 }; s.n++; s.somme += c.note - a; s.sommeAbs += Math.abs(c.note - a);
      if (c.note !== a) diffs.push({ critere: c.id, claude: a, recruteur: c.note });
    }
    rows.push({ id: opaqueId(x.key, SECRET), campagne: x.camp, statut: E.statutValidation, scoreClaude: ia.entretienScore, scoreValide: E.entretienScore, ecart: E.entretienScore - ia.entretienScore, recoClaude: recoIA, recoValidee: recoFinal, criteresDifferents: diffs });
  }
  const n = rows.length, avg = (f) => n ? +(rows.reduce((a, r) => a + f(r), 0) / n).toFixed(1) : null;
  const known = rows.filter(r => r.recoClaude !== "na" && r.recoValidee !== "na");
  out({ dossiers: n, corriges: rows.filter(r => r.statut === "corrigee").length, ecartMoyen: avg(r => r.ecart), ecartAbsoluMoyen: avg(r => Math.abs(r.ecart)),
    tauxAccordRecommandation: known.length ? Math.round(known.filter(r => r.recoClaude === r.recoValidee).length / known.length * 100) : null,
    parCritere: Object.fromEntries(Object.entries(crit).map(([k, s]) => [k, { dossiers: s.n, ecartMoyen: +(s.somme / s.n).toFixed(2), ecartAbsoluMoyen: +(s.sommeAbs / s.n).toFixed(2) }])),
    lesPlusDivergents: [...rows].sort((a, b) => Math.abs(b.ecart) - Math.abs(a.ecart) || b.criteresDifferents.length - a.criteresDifferents.length).slice(0, 10),
    lecture: "ecart = score validé − score de Claude (positif : Claude a sous-noté). Sans « ia » enregistré, un dossier validé sans correction compte comme un accord parfait." });
} else if (action === "vivier") {
  const [cid, camp] = campArg(), limit = Math.min(50, Math.max(1, Number(arg("limit", 10)) || 10)), cles = json("config/logique")?.cles || null;
  const monthsPool = setting("retention_months_vivier", 24), now = Date.now();
  const target = [camp.titre, camp.description, camp.exigences, camp.missions, camp.profil, camp.experienceRequise, ...gridOf(camp).map(g => g.label + " " + g.desc)].join(" ");
  const tw = new Map(); for (const w of words(target)) tw.set(w, (tw.get(w) || 0) + 1);
  const res = [];
  for (const x of applications()) {
    if (x.camp === cid || !x.d.consentement?.vivier || x.d.anonymiseAt || x.d.statut !== "termine") continue;
    if (x.ev.decision?.statut === "Embauché") continue;
    const last = Math.max(Date.parse(x.d.termineAt || 0) || 0, x.updated || 0);
    if (now - last > monthsPool * 30.44 * 864e5) continue; // consent expired
    const who = { prenom: x.d.prenom, nom: x.d.nom };
    const text = redact([x.d.cvTexte, ...answersOf(x.d).filter(m => m.who === "cand").map(m => m.text), x.d.specialite, x.d.poste].join(" "), who);
    const cw = new Set(words(text));
    const common = [...tw.keys()].filter(w => cw.has(w));
    const weight = [...tw.values()].reduce((a, b) => a + b, 0) || 1;
    const sc = scoreCandidate(x.d, x.ev, x.c, cles);
    res.push({ id: opaqueId(x.key, SECRET), campagneOrigine: x.c?.titre || x.camp, termineLe: (x.d.termineAt || "").slice(0, 10),
      profil: { niveau: x.d.niveau || null, specialite: x.d.specialite || null, experience: x.d.experience || null },
      scoreOrigine: sc.score, recommandationOrigine: sc.reco, correspondance: Math.round(common.reduce((a, w) => a + tw.get(w), 0) / weight * 100),
      termesCommuns: common.sort((a, b) => tw.get(b) - tw.get(a)).slice(0, 15), cvExtrait: redact(x.d.cvTexte || "", who).slice(0, 1500) });
  }
  log("mcp_vivier", { profils: res.length });
  out({ campagne: { id: cid, titre: camp.titre }, consentement: `vivier accepté, actif (${monthsPool} mois au plus après la dernière activité)`, profils: res.sort((a, b) => b.correspondance - a.correspondance || (b.scoreOrigine ?? 0) - (a.scoreOrigine ?? 0)).slice(0, limit),
    lecture: "correspondance = part des termes de l’offre et de sa grille présents dans le CV et les réponses (indicatif) ; à confirmer par une lecture du dossier (get_dossier)." });
} else if (action === "integrity") {
  const [cid] = campArg(), list = applications(cid).filter(x => ["entretien", "termine"].includes(x.d.statut));
  const tot = { dossiers: list.length, avecCollages: 0, avecInsertions: 0, avecSortiesOnglet: 0, avecCopiesQuestion: 0, cameraRefusee: 0, cameraIndisponible: 0, absencesVisage: 0 }, per = [];
  const byQ = new Map();
  for (const x of list) {
    const I = x.d.integrite || {}, id = opaqueId(x.key, SECRET);
    if (I.collages) tot.avecCollages++; if (I.insertions) tot.avecInsertions++; if (I.sortiesOnglet) tot.avecSortiesOnglet++; if (I.copiesQuestion) tot.avecCopiesQuestion++;
    if (I.camera?.etat === "refusee") tot.cameraRefusee++; if (I.camera?.etat === "indisponible") tot.cameraIndisponible++; if (I.camera?.absencesSec || I.camera?.sansVisageSec) tot.absencesVisage++;
    const s = { collages: I.collages || 0, caracteresColles: I.collageCar || 0, insertions: I.insertions || 0, sortiesOnglet: I.sortiesOnglet || 0, tempsHorsOngletSec: I.tempsHorsOngletSec || 0, copiesQuestion: I.copiesQuestion || 0, camera: I.camera?.etat || null };
    if (Object.values(s).some(v => v && v !== "active" && v !== "ok")) per.push({ id, ...s });
    let q = null;
    for (const m of answersOf(x.d)) {
      if (m.who === "ai") { if (m.kind !== "relance") q = NORM(m.text).replace(/\s+/g, " ").trim(); continue; }
      const w = NORM(m.text).split(/[^a-z0-9]+/).filter(Boolean);
      if (!q || w.length < 15) continue;
      const sh = new Set(); for (let i = 0; i + 2 < w.length; i++) sh.add(w[i] + " " + w[i + 1] + " " + w[i + 2]);
      (byQ.get(q) || byQ.set(q, []).get(q)).push({ id, sh });
    }
  }
  const pairs = []; let qi = 0;
  for (const [q, arr] of byQ) {
    qi++;
    for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++) {
      if (arr[i].id === arr[j].id) continue;
      let inter = 0; for (const s of arr[i].sh) if (arr[j].sh.has(s)) inter++;
      const sim = inter / (arr[i].sh.size + arr[j].sh.size - inter || 1);
      if (sim >= 0.5) pairs.push({ question: q.slice(0, 160), dossiers: [arr[i].id, arr[j].id], similarite: +sim.toFixed(2) });
    }
  }
  log("mcp_integrity", { dossiers: list.length, paires: pairs.length });
  out({ campagne: cid, totaux: tot, dossiersAvecSignaux: per, reponsesQuasiIdentiques: pairs.sort((a, b) => b.similarite - a.similarite).slice(0, 50),
    lecture: "Indices, jamais des preuves. Des réponses quasi identiques entre dossiers (similarité ≥ 0,5 sur des suites de 3 mots) peuvent signaler une fuite des questions ou une réponse préparée en commun : à vérifier en entretien." });
} else if (action === "logic-stats") {
  // success rate per question of the reasoning test: too easy, too hard, or a sudden rise (possible leak)
  const only = arg("campaign", null), cles = json("config/logique")?.cles || {}, recent = Date.now() - 30 * 864e5, st = {};
  let bank = []; try { bank = JSON.parse(fs.readFileSync(path.join(HERE, "banques", "logique.json"), "utf8")).items; } catch {}
  for (const x of applications(only)) {
    const L = x.d.logique; if (!Array.isArray(L?.reponses)) continue;
    const isRecent = Date.parse(L.at || x.d.termineAt || 0) >= recent;
    for (const a of logicAnswers(L, x.d.ltServeur)) { // the drawn questions, answers mapped back to the bank's order
      const s = st[a.id] ??= { posee: 0, bonnes: 0, sansReponse: 0, temps: 0, recentes: 0, bonnesRecentes: 0 };
      const ok = typeof cles[a.id] === "number" && a.choix === cles[a.id];
      s.posee++; if (ok) s.bonnes++; if (a.choix == null) s.sansReponse++; s.temps += a.sec || 0;
      if (isRecent) { s.recentes++; if (ok) s.bonnesRecentes++; }
    }
  }
  const rows = bank.map(it => {
    const s = st[it.id] || { posee: 0, bonnes: 0, sansReponse: 0, temps: 0, recentes: 0, bonnesRecentes: 0 };
    const taux = s.posee ? Math.round(s.bonnes / s.posee * 100) : null, before = s.posee - s.recentes;
    const tauxAvant = before ? Math.round((s.bonnes - s.bonnesRecentes) / before * 100) : null, tauxRecent = s.recentes ? Math.round(s.bonnesRecentes / s.recentes * 100) : null;
    const alertes = [];
    if (s.posee >= 5 && taux >= 90) alertes.push("trop facile");
    if (s.posee >= 5 && taux <= 15) alertes.push("trop difficile");
    if (s.recentes >= 5 && before >= 5 && tauxRecent - tauxAvant >= 30) alertes.push("hausse brutale sur 30 jours : fuite possible");
    if (typeof cles[it.id] !== "number") alertes.push("clé de correction absente");
    return { id: it.id, type: it.cat, niveau: it.lvl, posee: s.posee, tauxReussite: taux, tauxAvant30j: tauxAvant, taux30j: tauxRecent, sansReponse: s.sansReponse, tempsMoyenSec: s.posee ? Math.round(s.temps / s.posee) : null, alertes };
  });
  out({ questions: rows.length, tirage: "6 questions par candidat, équilibrées par type (S suites, N numérique, P problèmes, V verbal)", parQuestion: rows,
    lecture: "Une question signalée peut être retirée d’une campagne avec campaign_config_update { testExclues: [\"S1\", …] }. Alerte à partir de 5 passages." });
} else if (action === "grids") {
  const rows = db.prepare("SELECT path, data FROM docs WHERE parent = 'campagnes'").all();
  out({ campagnes: rows.map(r => { const c = JSON.parse(r.data); return { id: r.path.split("/")[1], titre: c.titre || "", typeContrat: c.typeContrat || "stage_pfe", active: c.active !== false, grille: gridOf(c) }; }) });
} else if (action === "config-update" && process.argv.includes("--create")) {
  // a NEW campaign (skill creer-campagne): created INACTIVE, the recruiter activates it in the recruiter space
  const cid = arg("campaign", null);
  if (!cid || !/^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/.test(cid)) fail(1, "--campaign <identifiant> : 3 à 64 caractères (lettres, chiffres, - et _), en commençant par une lettre ou un chiffre");
  if (json("campagnes/" + cid)) fail(1, "une campagne porte déjà cet identifiant : " + cid);
  let patch; try { patch = JSON.parse(fs.readFileSync(0, "utf8").replace(/^﻿/, "")); } catch (e) { fail(1, "patch JSON illisible (" + e.message + ")"); }
  const typeContrat = patch?.typeContrat; delete patch?.typeContrat;
  if (!["stage_pfe", "cdi"].includes(typeContrat)) fail(1, "« typeContrat » requis pour une création : stage_pfe ou cdi");
  if (!patch?.titre) fail(1, "« titre » requis pour une création");
  // the same defaults as a campaign created in the recruiter space (all specialties, automatic test level, mandatory oral)
  const base = { typeContrat, active: false, visibilite: "publique", specialites: ["strategie", "finance", "data", "marketing", "digital"], niveauTest: "auto", modeEntretien: "oral_obligatoire",
    poids: { cv: 20, formation: 15, questionnaire: 10, entretien: 35, logique: 20 }, seuils: { haut: 80, moyen: 60 }, dateDebut: "", createdAt: new Date().toISOString(), creePar: "Claude Code (MCP)" };
  const { errors, next } = applyPatch(base, patch);
  if (errors.length) fail(1, "patch refusé (rien n’a été créé) :\n  - " + errors.join("\n  - "));
  next.active = false; // always created closed: only the recruiter opens it, in the recruiter space
  const lines = diffLines({}, configOf(next));
  if (!process.argv.includes("--apply")) out({ id: cid, creation: true, apercu: lines, applique: false });
  else {
    db.exec("BEGIN IMMEDIATE");
    try { db.prepare("INSERT INTO docs(path, parent, data, updated) VALUES(?, 'campagnes', ?, ?)").run("campagnes/" + cid, JSON.stringify(next), Date.now()); db.exec("COMMIT"); }
    catch (e) { try { db.exec("ROLLBACK"); } catch {} fail(2, "base de données : " + e.message); }
    journal("campaign_config_update", cid, `campagne créée (${typeContrat}, inactive) : « ${String(next.titre).slice(0, 80)} »`);
    log("mcp_config_create", {});
    out({ id: cid, creation: true, applique: true, active: false, aActiver: "Activez la campagne dans l’espace recruteur (onglet Campagnes) quand elle est prête." });
  }
} else if (action === "config-get" || action === "config-update") {
  const [cid, camp] = campArg();
  // interviews in progress: an application of this campaign in its interview, active within the last 2 hours
  const enCours = applications(cid).filter(x => x.d.statut === "entretien" || (x.d.entretienAt && !x.d.termineAt && ["presel", "candidature"].includes(x.d.statut))).filter(x => Date.now() - (x.updated || 0) < 2 * 3600e3).length;
  if (action === "config-get") { out({ id: cid, entretiensEnCours: enCours, config: configOf(camp) }); }
  else {
    let patch; try { patch = JSON.parse(fs.readFileSync(0, "utf8").replace(/^﻿/, "")); } catch (e) { fail(1, "patch JSON illisible (" + e.message + ")"); }
    const { errors, next } = applyPatch(camp, patch);
    if (errors.length) fail(1, "patch refusé (rien n’a été modifié) :\n  - " + errors.join("\n  - "));
    const lines = diffLines(configOf(camp), configOf(next));
    if (!process.argv.includes("--apply")) out({ id: cid, apercu: lines.length ? lines : ["aucun changement"], entretiensEnCours: enCours, applique: false });
    else {
      if (!lines.length) fail(1, "aucun changement à appliquer");
      if (enCours && !process.argv.includes("--force")) fail(1, `${enCours} entretien(s) en cours sur cette campagne : modification refusée (relancez avec force si c’est voulu)`);
      db.exec("BEGIN IMMEDIATE");
      try { db.prepare("UPDATE docs SET data = ?, updated = ? WHERE path = ?").run(JSON.stringify({ ...next, majConfigAt: new Date().toISOString() }), Date.now(), "campagnes/" + cid); db.exec("COMMIT"); }
      catch (e) { try { db.exec("ROLLBACK"); } catch {} fail(2, "base de données : " + e.message); }
      journal("campaign_config_update", cid, `${lines.length} modification(s) : ${[...new Set(lines.map(l => l.split(/[ .:]/)[0]))].join(", ")}${enCours ? " (forcé, entretiens en cours)" : ""}`);
      log("mcp_config_update", { lignes: lines.length });
      out({ id: cid, applique: true, modifications: lines });
    }
  }
} else if (action === "odoo-status") {
  // Odoo → platform synchronisation, read only: last success, failure, counters, jobs not linked. No personal data and
  // no applicant id: only the jobs' titles (from Odoo) and counts. Read from the database: Odoo itself is not called.
  const has = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'odoo_links'").get();
  const S = (k) => db.prepare("SELECT v FROM settings WHERE k = ?").get("odoo:" + k)?.v || null;
  const n = (st) => has ? db.prepare("SELECT COUNT(*) AS n FROM odoo_links WHERE statut = ?").get(st).n : 0, now = Date.now();
  const premiere = S("premiere_erreur");
  out({ activeSurLeServeur: /^(1|true|yes|oui)$/i.test(String(process.env.ODOO_SYNC_ENABLED ?? process.env.ODOO_ENABLED ?? "").trim()),
    depuis: process.env.ODOO_SYNC_SINCE || process.env.ODOO_DEPUIS || null, dernierSucces: S("dernier_ok"), derniereErreur: S("derniere_erreur"),
    alerte: premiere && now - Date.parse(premiere) >= 30 * 60e3 ? `échecs depuis ${Math.round((now - Date.parse(premiere)) / 60000)} minutes` : null,
    compteurs: { recues: n("importe") + n("attente_cv") + n("retire_odoo"), cvPasEncoreDepose: n("attente_cv"), enAttenteDUneCampagne: n("attente_poste"), retireesDansOdoo: n("retire_odoo"), supprimeesDansOdoo: n("supprime_odoo"), erreursImport: n("erreur_import"),
      recues24h: has ? db.prepare("SELECT COUNT(*) AS n FROM odoo_links WHERE key IS NOT NULL AND created_at >= ?").get(now - 864e5).n : 0,
      recues7j: has ? db.prepare("SELECT COUNT(*) AS n FROM odoo_links WHERE key IS NOT NULL AND created_at >= ?").get(now - 7 * 864e5).n : 0,
      cvSansTexte: db.prepare("SELECT COUNT(*) AS n FROM docs WHERE path GLOB 'dossiers/*/c/*' AND json_extract(data, '$.source') = 'odoo' AND json_extract(data, '$.cvAsset') IS NOT NULL AND LENGTH(COALESCE(json_extract(data, '$.cvTexte'), '')) < 200").get().n,
      erreurs24h: has ? db.prepare("SELECT COUNT(*) AS n FROM odoo_events WHERE statut = 'erreur' AND at >= ?").get(now - 864e5).n : 0 },
    postesNonRelies: has ? db.prepare("SELECT job_id AS posteOdoo, job_nom AS intitule, COUNT(*) AS candidatures FROM odoo_links WHERE statut = 'attente_poste' GROUP BY job_id, job_nom ORDER BY candidatures DESC").all() : [] });
  log("mcp_odoo_status", {});
} else if (action === "pipeline") {
  // pipeline v2 overview: per stage, the applications (opaque ids), days in the stage, decision, interviewers,
  // feedback expected and drafts to validate. No name, e-mail, CV or answer.
  needV2();
  const only = arg("campaign", null), now = Date.now(), etapes = {}, dossiers = [];
  const asg = db.prepare("SELECT a.key, a.etape, i.nom FROM stage_assignment a JOIN interviewers i ON i.id = a.interviewer").all();
  for (const a of applications(only)) {
    const x = PS.dossier(a.key); if (!x) continue;
    const st = PS.state(x), S = PL.stagesOf(x.c), lab = PL.stageLabel(x.c, st.etape);
    const ivs = asg.filter(r => r.key === x.key && r.etape === st.etape).map(r => r.nom);
    const fb = PS.feedback(x.key).filter(f => !f.remplace_par);
    const recus = fb.filter(f => f.etape === st.etape && !f.brouillon);
    const dec = PS.decision(x.key, st.etape);
    etapes[lab] = (etapes[lab] || 0) + 1;
    dossiers.push({ id: opaqueId(x.key, SECRET), campagne: x.camp, etape: lab, etapeId: st.etape, joursDansEtape: Math.floor((now - st.entered_at) / 864e5),
      aDecider: st.a_decider ? true : undefined, decision: dec ? PL.DECISIONS[dec.decision] : null, intervieweurs: ivs,
      entretien: S.find(s => s.id === st.etape)?.entretien ? { feedbacksRecus: recus.map(f => ({ intervieweur: f.intervieweur, avis: PL.DECISIONS[f.data.decision] })), enAttenteDe: ivs.filter(n => !recus.some(f => f.intervieweur === n)) } : undefined,
      brouillonsAValider: fb.filter(f => f.brouillon).length });
  }
  const emails = db.prepare("SELECT COUNT(*) AS n FROM email_queue WHERE statut = 'brouillon'").get().n;
  log("mcp_pipeline", { dossiers: dossiers.length });
  out({ genereLe: new Date().toISOString(), parEtape: etapes, emailsAEnvoyer: emails, dossiers: dossiers.sort((a, b) => b.joursDansEtape - a.joursDansEtape),
    lecture: "Les décisions (« Passe », « Ne passe pas », « En attente ») sont prises par le recruteur dans l’onglet Pipeline. Un brouillon de feedback (submit_stage_feedback_draft) attend la validation du recruteur sur la fiche du candidat." });
} else if (action === "feedback-draft") {
  // a DRAFT of an interviewer's feedback (skill /synthese-entretien, from the notes of a meeting): it waits on the
  // candidate's sheet, marked « brouillon à valider »; it counts nowhere (no decision, no move, no e-mail) until the
  // recruiter validates or corrects it. Never the candidate's name or contact details in the text.
  needV2();
  const x0 = byId(a1), x = PS.dossier(x0.key), f = stdinJson();
  const S = PL.stagesOf(x.c);
  if (!S.some(s => s.id === f.etape && s.entretien)) fail(1, `« etape » attendue : ${S.filter(s => s.entretien).map(s => s.id).join(", ")}`);
  // whole words only (a first name « Ali » must not match « qualité »), and the phone compared on its digits
  const txt = NORM([f.forts, f.vigilance, f.commentaire, f.motif].join(" ")), words = " " + txt.replace(/[^a-z0-9@.+]+/g, " ") + " ";
  const names = [x.d.prenom, x.d.nom].map(v => NORM(v).replace(/[^a-z0-9]+/g, " ").trim()).filter(v => v.length >= 2);
  const mail = NORM(x.d.email || "").trim(), digits = String(x.d.tel || x.d.telephone || "").replace(/\D/g, "").slice(-8);
  const hit = names.some(n => words.includes(" " + n + " ")) || (mail.length >= 5 && txt.includes(mail)) || (digits.length >= 8 && txt.replace(/\D/g, "").includes(digits));
  if (hit) fail(1, "le texte contient le nom ou les coordonnées du candidat : désignez-le par « le candidat » (rien n’a été enregistré)");
  const r = PS.saveFeedback(x, f.etape, f, "Claude Code (MCP)", { source: "brouillon Claude", brouillon: 1 });
  if (r.error) fail(1, "brouillon refusé (rien n’a été enregistré) : " + r.error);
  journal("submit_stage_feedback_draft", a1, `${PL.stageLabel(x.c, f.etape)} : brouillon du feedback de ${String(f.intervieweur).slice(0, 80)} (à valider)`);
  log("mcp_feedback_draft", {});
  out({ ok: true, id: a1, etape: PL.stageLabel(x.c, f.etape), statut: "brouillon à valider", ouEstIl: "fiche du candidat, onglet Pipeline : bouton « Valider ou corriger »" });
} else if (action === "questions-list") {
  // lot 8 (QUESTIONS_PERSO_ENABLED): applications whose interview has not started, ANONYMISED, for the skill
  // /preparer-questions (Claude Code, run by the recruiter): CV, questionnaire, the template's questions (to avoid
  // repeating them) and the questions currently planned. Received from Odoo: only once the opinion « éligible » is validated.
  needQP();
  const only = arg("campaign", null), limit = Math.min(20, Math.max(1, Number(arg("limit", 10)) || 10));
  let elig = new Set(); try { elig = new Set(db.prepare("SELECT key FROM avis_cv WHERE valide = 'eligible'").all().map(r => r.key)); } catch {}
  const REF = loadReferentiels(DATA), dossiers = [];
  for (const x of applications(only)) {
    if (dossiers.length >= limit) break;
    if (x.d.ivServeur || x.d.iv?.log?.length || x.d.transcript?.length || ["entretien", "termine"].includes(x.d.statut)) continue;
    if (x.d.source === "odoo" && !elig.has(x.key)) continue;
    const P = x.ev.questionsPerso;
    if (P?.statut === "validees" || P?.statut === "retirees" || (P?.statut === "a_valider" && !process.argv.includes("--force"))) continue;
    const A = anonymisedDossier({ key: x.key, d: x.d, camp: x.c, logic: null, secret: SECRET });
    dossiers.push({ id: A.id, campagne: A.campagne, profil: A.profil, questionnaire: A.questionnaire, cv: A.cv.slice(0, 6000),
      questionsTireesDuCv: QPM.autoQuestions(x.d.cvTexte || "", REF).map(q => q.q), brouillonExistant: P?.statut === "a_valider" });
  }
  log("mcp_questions_list", { n: dossiers.length });
  out({ genereLe: new Date().toISOString(), dossiers, questionsDejaPosees: "Lina pose déjà : présentez-vous ; pourquoi cette spécialité ; un projet universitaire ; une notion de votre domaine ; croissance ou rentabilité ; questions en anglais (présentation, projet, forces et faiblesse, pourquoi le conseil) ; un cas pratique ; motivation pour Matine Consulting ; disponibilité.", consignes: "3 à 5 questions par dossier, en français, chacune liée à un élément précis du CV ou du questionnaire (expérience, projet, compétence, motivation), ouvertes, sans question personnelle (âge, origine, religion, famille, santé), sans le nom du candidat ni d’une personne. Avec 3 à 6 mots-clés attendus et, si utile, une relance. Envoyer avec submit_questions_draft : un brouillon que le recruteur valide sur la fiche." });
} else if (action === "questions-draft") {
  // lot 8: a DRAFT of personalised questions (skill /preparer-questions); Lina asks nothing of it before the recruiter
  // validates it on the sheet. Refused once the interview has started or when the recruiter already decided.
  needQP();
  const x = byId(a1), f = stdinJson(), v = QPM.validItems(f.items);
  if (v.error) fail(1, "questions refusées (rien n’a été enregistré) : " + v.error);
  if (v.items.length < 3) fail(1, "3 à 5 questions attendues (rien n’a été enregistré)");
  if (x.d.ivServeur || x.d.iv?.log?.length || ["entretien", "termine"].includes(x.d.statut)) fail(1, "l’entretien a déjà commencé : trop tard pour des questions personnalisées");
  const P0 = x.ev.questionsPerso; if (P0?.statut === "validees" || P0?.statut === "retirees") fail(1, "le recruteur a déjà décidé pour ce dossier (questions " + (P0.statut === "validees" ? "validées" : "retirées") + ") : rien n’a été modifié");
  const txt = NORM(v.items.map(i => [i.q, i.relance, i.mots.join(" ")].join(" ")).join(" ")), wordsT = " " + txt.replace(/[^a-z0-9@.+]+/g, " ") + " ";
  const names = [x.d.prenom, x.d.nom].map(s => NORM(s).replace(/[^a-z0-9]+/g, " ").trim()).filter(s => s.length >= 2);
  const mail = NORM(x.d.email || "").trim(), digits = String(x.d.tel || x.d.telephone || "").replace(/\D/g, "").slice(-8);
  if (names.some(n => wordsT.includes(" " + n + " ")) || (mail.length >= 5 && txt.includes(mail)) || (digits.length >= 8 && txt.replace(/\D/g, "").includes(digits))) fail(1, "une question contient le nom ou les coordonnées du candidat (rien n’a été enregistré)");
  const pth = "evaluations/" + x.key, ev = json(pth) || {}, at = new Date().toISOString();
  putDocRaw(pth, JSON.stringify({ ...ev, ...(ev.createdAt ? {} : { createdAt: at }), questionsPerso: { statut: "a_valider", source: "claude", items: v.items, at, par: "Claude Code (MCP)" } }));
  journal("submit_questions_draft", a1, `${v.items.length} question(s) personnalisée(s) proposée(s) (à valider)`);
  log("mcp_questions_draft", { n: v.items.length });
  out({ ok: true, id: a1, questions: v.items.length, statut: "brouillon à valider", ouEstIl: "fiche du candidat, carte « Questions personnalisées de l’entretien » : le recruteur corrige, valide ou retire" });
} else if (action === "stages-list") {
  // 10 December 2026: applications received from Odoo on a job (Analyst, Senior…), interview not started, ANONYMISED,
  // for the skill /reclasser-stages: does the candidate ask for an internship? The rules' verdict is given; Claude
  // decides the ambiguous cases. A proposal never moves anything: the recruiter reclassifies on the sheet.
  const only = arg("campaign", null), limit = Math.min(30, Math.max(1, Number(arg("limit", 20)) || 20)), dossiers = [];
  const SD = await import("../stage-detect.js");
  for (const x of applications(only)) {
    if (dossiers.length >= limit) break;
    if (x.d.source !== "odoo" || x.c?.typeContrat === "stage_pfe" || x.d.ivServeur || x.d.iv?.log?.length || ["entretien", "termine"].includes(x.d.statut)) continue;
    if (x.ev.propositionStage && !process.argv.includes("--force")) continue;
    const who = { prenom: x.d.prenom, nom: x.d.nom }, v = SD.detecterStage({ motivation: x.d.odooMotivation || "", cv: x.d.cvTexte || "", camp: x.c });
    dossiers.push({ id: opaqueId(x.key, SECRET), poste: x.d.odooPoste || x.c?.titre || x.camp, motivation: redact(x.d.odooMotivation || "", who).slice(0, 2500), motivationLue: x.d.odooMotivation !== undefined,
      cv: redact(x.d.cvTexte || "", who).slice(0, 3500), regles: { vise: v.vise, niveau: v.niveau, extraits: v.extraits.map(e => ({ source: e.source, texte: redact(e.texte, who) })) } });
  }
  log("mcp_stages_list", { n: dossiers.length });
  out({ genereLe: new Date().toISOString(), dossiers, consignes: "Pour chaque dossier : le candidat demande-t-il un STAGE (stage de fin d’études, PFE, stage de quelques mois) plutôt que le poste sur lequel il a postulé ? Un stage déjà effectué dans le CV n’est PAS un signal ; seul le souhait compte (motivation, objectif du CV, statut d’étudiant qui doit faire son PFE). Répondre par submit_stage_proposal : vise (true/false), justification courte, citation exacte de la motivation ou du CV. En cas de doute, vise = false." });
} else if (action === "stage-proposal") {
  // a PROPOSAL (skill /reclasser-stages): shown on the sheet; the recruiter reclassifies (Odoo then the platform) by a click
  const x = byId(a1), f = stdinJson();
  if (typeof f.vise !== "boolean") fail(1, "« vise » attendu (true ou false)");
  const just = String(f.justification || "").replace(/\s+/g, " ").trim().slice(0, 400), cit = String(f.citation || "").replace(/\s+/g, " ").trim().slice(0, 300);
  if (just.length < 10) fail(1, "justification attendue (10 caractères au moins)");
  if (cit) { const hay = NORM((x.d.odooMotivation || "") + " " + (x.d.cvTexte || "")).replace(/\s+/g, " "), needle = NORM(cit).replace(/\s+/g, " "); if (!hay.includes(needle)) fail(1, "citation introuvable mot pour mot dans la motivation ou le CV (rien n’a été enregistré)"); }
  const txt = NORM(just + " " + cit), names = [x.d.prenom, x.d.nom].map(s => NORM(s).replace(/[^a-z0-9]+/g, " ").trim()).filter(s => s.length >= 2);
  if (names.some(n => (" " + txt.replace(/[^a-z0-9]+/g, " ") + " ").includes(" " + n + " "))) fail(1, "le texte contient le nom du candidat (rien n’a été enregistré)");
  const pth = "evaluations/" + x.key, ev = json(pth) || {}, at = new Date().toISOString();
  putDocRaw(pth, JSON.stringify({ ...ev, ...(ev.createdAt ? {} : { createdAt: at }), propositionStage: { vise: f.vise, justification: just, citation: cit, at, par: "Claude Code (MCP)" } }));
  journal("submit_stage_proposal", a1, `proposition : ${f.vise ? "vise un stage (à reclasser en Intern)" : "ne vise pas un stage"} — à confirmer par le recruteur`);
  out({ ok: true, id: a1, proposition: f.vise ? "vise un stage" : "ne vise pas un stage", ouEstIl: "fiche du candidat, carte « Cette candidature vise-t-elle un stage ? » : le recruteur reclasse (Odoo puis plateforme)" });
} else {
  fail(1, "action inconnue. Actions : stats, status, oral-diag, retention, move-stage, dossier, agreement, vivier, integrity, grids, config-get, config-update, pipeline, feedback-draft, questions-list, questions-draft, stages-list, stage-proposal");
}
db.close();
