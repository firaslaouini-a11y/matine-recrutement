// Prints (stdout) the finished applications that have no evaluation yet, ANONYMISED, as JSON. Read-only.
//   node scripts/eval-export.js [--limit 10] [--campaign <id>]
// Run on the server over SSH by the PC wrapper (scripts/eval-local.cjs fetch), never by the server itself.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { anonymisedDossier, RECOMMANDATIONS, PRE_EVAL } from "../evaluation.js";
import { scoreLogic } from "../scoring.js";
import { makeLogger } from "../ops.js";

const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
if (fs.existsSync(path.join(HERE, ".env"))) process.loadEnvFile(path.join(HERE, ".env"));
const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > 0 ? process.argv[i + 1] : d; };
const limit = Math.min(50, Math.max(1, Number(arg("limit", 10)) || 10)), only = arg("campaign", null);
const DATA = path.resolve(HERE, process.env.DATA_DIR || "data"), SECRET = process.env.ADMIN_PASSWORD || "";
if (!SECRET) { console.error("ADMIN_PASSWORD absent du .env : identifiants opaques impossibles."); process.exit(2); }
const db = new DatabaseSync(path.join(DATA, "recrutement.sqlite"), { readOnly: true });
db.exec("PRAGMA busy_timeout = 5000");
const get = db.prepare("SELECT data FROM docs WHERE path = ?");
const json = (p) => { const r = get.get(p); return r ? JSON.parse(r.data) : null; };
const cles = json("config/logique")?.cles || null;
const rows = db.prepare("SELECT path, data, updated FROM docs WHERE path LIKE 'dossiers/%/c/%' ORDER BY updated ASC").all();
const out = [];
let pending = 0;
for (const r of rows) {
  const d = JSON.parse(r.data), [, uid, , camp] = r.path.split("/");
  if (d.statut !== "termine" || d.demo || d.anonymiseAt) continue;
  if (only && camp !== only) continue;
  const key = uid + "__" + camp, ev = json("evaluations/" + key);
  // already evaluated (claude.ai or Claude Code); an automatic pre-evaluation (rules, no AI) not yet validated by a
  // recruiter stays available for a finer AI analysis, which then replaces it
  if (ev?.eval && !(ev.eval.origine === PRE_EVAL && ev.eval.statutValidation === "a_valider")) continue;
  pending++;
  if (out.length >= limit) continue;
  out.push(anonymisedDossier({ key, d, camp: json("campagnes/" + camp), logic: d.logique ? scoreLogic(d.logique, cles, d.ltServeur) : null, secret: SECRET }));
}
db.close();
process.stdout.write(JSON.stringify({ version: 1, genereLe: new Date().toISOString(), restantsApresCeLot: pending - out.length, recommandations: RECOMMANDATIONS, dossiers: out }, null, 1) + "\n");
try { makeLogger(path.join(DATA, "logs"), { quiet: true }).log("info", "eval_export", { dossiers: out.length, restants: pending - out.length }); } catch {}
