// Stores ONE evaluation (JSON on stdin) for the application with this opaque id, as « IA, à valider ».
//   node scripts/eval-import.js <id> [--force] < resultat.json
// Checks the result against the strict schema (evaluation.js); refuses to overwrite an existing evaluation without
// --force; writes in one SQLite transaction (WAL + busy_timeout) next to the running server, which shows it live.
// Exit code 0 = stored; 1 = invalid input or refused; 2 = unknown id or database error.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { opaqueId, gridOf, validateEvaluation, verifyQuotes, anonymisedDossier, toStoredEval, ORIGINES, replaceable, PRE_EVAL } from "../evaluation.js";
import { makeLogger } from "../ops.js";

const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
if (fs.existsSync(path.join(HERE, ".env"))) process.loadEnvFile(path.join(HERE, ".env"));
const id = process.argv[2], force = process.argv.includes("--force");
const fail = (code, msg) => { console.error("REFUSÉ : " + msg); process.exit(code); };
if (!/^d_[a-f0-9]{20}$/.test(id || "")) fail(1, "identifiant attendu : d_ suivi de 20 caractères hexadécimaux (celui de l’export)");
const DATA = path.resolve(HERE, process.env.DATA_DIR || "data"), SECRET = process.env.ADMIN_PASSWORD || "";
let input;
try { input = JSON.parse(fs.readFileSync(0, "utf8").replace(/^﻿/, "")); } catch (e) { fail(1, "JSON illisible sur l’entrée standard (" + e.message + ")"); }
if (input?.id !== undefined && input.id !== id) fail(1, "l’« id » du JSON ne correspond pas à l’identifiant demandé");

const db = new DatabaseSync(path.join(DATA, "recrutement.sqlite"));
db.exec("PRAGMA busy_timeout = 5000");
try {
  const rows = db.prepare("SELECT path, data FROM docs WHERE path LIKE 'dossiers/%/c/%'").all();
  const hit = rows.map(r => { const [, uid, , camp] = r.path.split("/"); return { uid, camp, key: uid + "__" + camp, d: JSON.parse(r.data) }; }).find(x => opaqueId(x.key, SECRET) === id);
  if (!hit) fail(2, "aucune candidature ne correspond à cet identifiant (nouvel export nécessaire ?)");
  if (hit.d.statut !== "termine") fail(1, "cette candidature n’est pas terminée");
  const get = db.prepare("SELECT data FROM docs WHERE path = ?");
  const camp = (() => { const r = get.get("campagnes/" + hit.camp); return r ? JSON.parse(r.data) : null; })();
  const grille = gridOf(camp), errs = validateEvaluation(input, grille);
  // quotes checked against the same anonymised dossier that was exported for the evaluation
  if (!errs.length) errs.push(...verifyQuotes(input, anonymisedDossier({ key: hit.key, d: hit.d, camp, logic: null, secret: SECRET })));
  if (errs.length) fail(1, "résultat non conforme au schéma :\n  - " + errs.join("\n  - "));
  const p = "evaluations/" + hit.key;
  db.exec("BEGIN IMMEDIATE");
  try {
    const cur = get.get(p), ev = cur ? JSON.parse(cur.data) : { uid: hit.uid, campagneId: hit.camp };
    if (!replaceable(ev.eval) && !force) { db.exec("ROLLBACK"); fail(1, "une évaluation existe déjà pour cette candidature (" + (ev.eval.origine || "origine inconnue") + ") : relancez avec --force pour la remplacer"); }
    ev.eval = toStoredEval(input, grille, ORIGINES.ssh);
    // Claude's CV analysis replaces the automatic one (rules), as the evaluation does
    if (input.cv && (!ev.cv || force || ev.cv.origine === PRE_EVAL)) ev.cv = { adequation: input.cv.adequation, formation_experience: input.cv.formation_experience, score10: Math.round(input.cv.adequation) / 10, resume: input.cv.resume || "", origine: ORIGINES.ssh, at: new Date().toISOString() };
    ev.erreur = null;
    db.prepare("INSERT INTO docs(path, parent, data, updated) VALUES(?, 'evaluations', ?, ?) ON CONFLICT(path) DO UPDATE SET data = excluded.data, updated = excluded.updated").run(p, JSON.stringify(ev), Date.now());
    // journal of writes (Système tab): who, which tool, which application (opaque id), a summary without content
    try { db.prepare("INSERT INTO journal_ecritures(at, par, outil, cible, resume) VALUES(?, ?, ?, ?, ?)").run(Date.now(), "Claude Code", "submit_evaluation", id, `évaluation « IA, à valider » : score ${input.score}, recommandation ${input.recommandation}${force ? " (remplacement forcé)" : ""}`); } catch {}
    db.exec("COMMIT");
  } catch (e) { try { db.exec("ROLLBACK"); } catch {} throw e; }
  console.log("ENREGISTRÉ : " + id + " (statut « IA, à valider »)");
  try { makeLogger(path.join(DATA, "logs"), { quiet: true }).log("info", "eval_import", { dossiers: 1, force }); } catch {}
} catch (e) { fail(2, "base de données : " + e.message); }
finally { try { db.close(); } catch {} }
