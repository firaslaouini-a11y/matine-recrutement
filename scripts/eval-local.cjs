// PC side of the batch evaluation (used by the Claude Code command /evaluer-candidatures). The ONLY two SSH commands:
//   node scripts/eval-local.cjs fetch [--limit 10]   → ssh matine-prod "… eval-export.js" → evaluations/a-evaluer.json
//   node scripts/eval-local.cjs send <id>            → checks evaluations/<id>.json against the schema, then
//                                                      ssh matine-prod "… eval-import.js <id>" (JSON on stdin);
//                                                      deletes the file once stored
//   node scripts/eval-local.cjs clean                → deletes everything left in evaluations/ (no candidate data kept)
// Host alias "matine-prod" in ~/.ssh/config (see docs/EVALUATION-SSH.md). No connection detail lives in this repository.
const fs = require("fs"), path = require("path"), { spawnSync } = require("child_process");
const ROOT = path.join(__dirname, ".."), DIR = path.join(ROOT, "evaluations"), BATCH = path.join(DIR, "a-evaluer.json");
const HOST = process.env.EVAL_SSH_HOST || "matine-prod", APP = process.env.EVAL_APP_DIR || "recrutement";
const [cmd, a1] = process.argv.slice(2);
const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > 0 ? process.argv[i + 1] : d; };
const ssh = (remote, input) => spawnSync("ssh", ["-o", "BatchMode=yes", HOST, remote], { input, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
fs.mkdirSync(DIR, { recursive: true });
(async () => {
  if (cmd === "fetch") {
    const n = Math.min(50, Math.max(1, Number(arg("limit", 10)) || 10));
    const r = ssh(`cd ${APP} && node scripts/eval-export.js --limit ${n}`);
    if (r.status !== 0) { console.error("Export impossible :\n" + (r.stderr || r.error?.message || "")); process.exit(2); }
    const data = JSON.parse(r.stdout);
    fs.writeFileSync(BATCH, JSON.stringify(data, null, 1));
    console.log(`${data.dossiers.length} dossier(s) à évaluer dans evaluations/a-evaluer.json (restant ensuite sur la plateforme : ${data.restantsApresCeLot}).`);
    for (const d of data.dossiers) console.log(`  ${d.id} · ${d.campagne.type} · ${d.campagne.titre} · ${d.grille.length} critères`);
    return;
  }
  if (cmd === "send") {
    if (!/^d_[a-f0-9]{20}$/.test(a1 || "")) { console.error("Usage : node scripts/eval-local.cjs send <id>"); process.exit(1); }
    const file = path.join(DIR, a1 + ".json");
    if (!fs.existsSync(file)) { console.error("Fichier absent : evaluations/" + a1 + ".json"); process.exit(1); }
    const batch = fs.existsSync(BATCH) ? JSON.parse(fs.readFileSync(BATCH, "utf8")) : null;
    const dossier = batch?.dossiers.find(d => d.id === a1);
    if (!dossier) { console.error("Ce dossier n’est pas dans evaluations/a-evaluer.json : relancez fetch."); process.exit(1); }
    let result; try { result = JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, "")); } catch (e) { console.error("JSON illisible : " + e.message); process.exit(1); }
    const { validateEvaluation, verifyQuotes } = await import("../evaluation.js");
    const errs = validateEvaluation(result, dossier.grille);
    if (!errs.length) errs.push(...verifyQuotes(result, dossier));
    if (errs.length) { console.error("Non conforme au schéma (rien n’a été envoyé) :\n  - " + errs.join("\n  - ")); process.exit(1); }
    const r = ssh(`cd ${APP} && node scripts/eval-import.js ${a1}${process.argv.includes("--force") ? " --force" : ""}`, JSON.stringify(result));
    process.stdout.write(r.stdout || ""); process.stderr.write(r.stderr || "");
    if (r.status !== 0) process.exit(r.status || 2);
    fs.rmSync(file); // stored: nothing of the candidate stays on this PC
    return;
  }
  if (cmd === "clean") {
    let n = 0; for (const f of fs.readdirSync(DIR)) { fs.rmSync(path.join(DIR, f), { recursive: true, force: true }); n++; }
    console.log(n + " fichier(s) supprimé(s) de evaluations/.");
    return;
  }
  console.error("Usage : node scripts/eval-local.cjs fetch [--limit 10] | send <id> [--force] | clean"); process.exit(1);
})();
