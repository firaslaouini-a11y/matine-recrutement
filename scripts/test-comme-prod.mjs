// Local test environment ALIGNED with production: same code (the git tag deployed), same switches (copied from
// .env.production: only the switches, never a password or the Odoo access), a FAKE Odoo with FICTITIOUS applicants.
//   node scripts/test-comme-prod.mjs              → http://localhost:3400 (candidate site) and /recruteur, fake Odoo on :3401
//   node scripts/test-comme-prod.mjs --verifier   → only compares the local version and switches with production
// Data in tests/preprod-data (recreated at each start). Nothing reaches the real Odoo; no real candidate data on the PC.
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), DATA = path.join(APP, "tests", "preprod-data");
const PORT = 3400, FAKE = 3401, BASE = `http://localhost:${PORT}`, PW = "Test-Matine-2026", USER = "recruteur";
const PROD = "https://matine-recrutement.alwaysdata.net";
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
// the switches copied from production (behaviour only; secrets and the Odoo access are never copied)
const SWITCHES = ["PIPELINE_V2_ENABLED", "ODOO_SYNC_ENABLED", "ODOO_AUTO_CAMPAGNE", "INTERVIEWERS_ENABLED", "KANBAN_ENABLED", "POSTULER_URL", "STAGE_URL", "ODOO_SYNC_MINUTES", "CANDIDAT_LIEN_SEUL_ENABLED", "DICTEE_CLOUD_ENABLED", "QUESTIONS_PERSO_ENABLED", "ODOO_RECLASSEMENT_ENABLED", "ODOO_RECLASSEMENT_AUTO", "ODOO_TOUT_EN_INTERN"];

function prodSwitches() {
  const f = path.join(APP, ".env.production"); if (!fs.existsSync(f)) throw new Error(".env.production introuvable");
  const out = {};
  for (const l of fs.readFileSync(f, "utf8").split(/\r?\n/)) { const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(l); if (m && SWITCHES.includes(m[1])) out[m[1]] = m[2].trim().replace(/^"|"$/g, ""); }
  return out;
}
const git = (...a) => { try { return execFileSync("git", a, { cwd: APP, encoding: "utf8", env: { ...process.env, PATH: process.env.PATH + path.delimiter + path.join(process.env.LOCALAPPDATA || "", "Programs", "Git", "cmd") } }).trim(); } catch { return ""; } };

async function verifier(localBase) {
  const pkg = JSON.parse(fs.readFileSync(path.join(APP, "package.json"), "utf8")).version;
  let prodH = null, prodC = null, locC = null;
  try { prodH = await (await fetch(PROD + "/health", { signal: AbortSignal.timeout(15000) })).json(); prodC = await (await fetch(PROD + "/api/config/public", { signal: AbortSignal.timeout(15000) })).json(); } catch {}
  if (localBase) { try { locC = await (await fetch(localBase + "/api/config/public")).json(); } catch {} }
  const rows = [];
  const add = (k, l, p) => rows.push([k, String(l), String(p), String(l) === String(p) ? "aligné" : "DIFFÉRENT"]);
  add("version", pkg, prodH ? prodH.version.split(" · ")[0] : "?");
  // the code actually served (what the deployment sends): files changed since the production tag, docs and tests excluded
  const prodTag = prodH?.version.split(" · ")[1] || "";
  const servi = (f) => f && !/^(docs\/|tests\/|mcp\/|deploy\/|\.claude\/|evaluations\/|backups\/|scripts\/test-comme-prod\.mjs$)|\.(md|txt)$|^\.env|^\.gitignore$/.test(f);
  const changes = prodTag && git("rev-parse", "-q", "--verify", "refs/tags/" + prodTag)
    ? [...new Set([...git("diff", "--name-only", prodTag, "HEAD").split("\n"), ...git("status", "--porcelain").split("\n").map(l => l.replace(/^\s*\S{1,2}\s+/, "").replace(/^"|"$/g, ""))].filter(servi))]
    : null;
  rows.push(["code servi (vs " + (prodTag || "?") + ")", changes == null ? "?" : changes.length ? changes.length + " fichier(s) modifié(s)" : "identique", "déployé", changes && !changes.length ? "aligné" : "DIFFÉRENT"]);
  if (changes?.length) console.log("  fichiers du code qui diffèrent de la production : " + changes.join(", "));
  if (locC && prodC) for (const k of ["pipelineV2", "odoo", "intervieweurs", "kanban", "postulerUrl", "stageUrl", "lienSeul", "dicteeCloud", "questionsPerso"]) add("réglage " + k, locC[k], prodC[k]);
  const w = [28, 24, 24];
  console.log("\n  Alignement test ↔ production (" + PROD + ")");
  console.log("  " + "élément".padEnd(w[0]) + "test local".padEnd(w[1]) + "production".padEnd(w[2]) + "état");
  for (const r of rows) console.log("  " + r[0].padEnd(w[0]) + r[1].slice(0, w[1] - 2).padEnd(w[1]) + r[2].slice(0, w[2] - 2).padEnd(w[2]) + r[3]);
  const ko = rows.filter(r => r[3] !== "aligné").length;
  console.log(ko ? `\n  ⚠ ${ko} écart(s) : le test ne reflète pas exactement la production.` : "\n  ✓ Test et production alignés (même code, mêmes réglages).");
  return ko;
}

// ---- a small real PDF with a text layer (fictitious CVs)
function pdfWith(lines) {
  const content = "BT /F1 11 Tf 50 800 Td 15 TL " + lines.map(l => `(${l.replace(/[()\\]/g, "")}) Tj T*`).join(" ") + " ET";
  const objs = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
    `<</Length ${content.length}>>\nstream\n${content}\nendstream`, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"];
  let out = "%PDF-1.4\n"; const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length; out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, "0") + " 00000 n \n").join("") + `trailer\n<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
const COMMUN = ["Competences : Excel, Power BI, SQL, gestion de projet, travail en equipe.", "Langues : arabe, francais et anglais courants.", "Centres d interet : lecture, sport, benevolat associatif."];

async function main() {
  if (process.argv.includes("--verifier")) { process.exitCode = (await verifier(null)) ? 1 : 0; return; }
  const { enc, dec } = await import(pathToFileURL(path.join(APP, "odoo-xmlrpc.js")).href);
  const today = new Date().toISOString().slice(0, 10), since = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
  // ---- fake Odoo 13: the same jobs as production (35 Analyste A1, 41 Intern), FICTITIOUS applicants
  const J35 = [35, "Analyste A1"], J41 = [41, "Intern"];
  const P = [
    [9001, "Yasmine Fictive", J35, ["Cycle ingenieur, Ecole Nationale d Ingenieurs de Tunis ENIT, 2021-2024.", "Stage en analyse de donnees chez un operateur telecom."]],
    [9002, "Karim Exemple", J35, ["Diplome d ingenieur, ENISo Sousse, 2023.", "Deux ans d experience en controle de gestion."]],
    [9003, "Nour Demo", J41, ["Etudiante en derniere annee, Ecole Polytechnique de Tunisie EPT.", "Recherche un stage de fin d etudes PFE de six mois."]],
    [9004, "Sami Test", J35, ["Licence en gestion, ISG Tunis, 2022.", "Stage de six mois chez KPMG, mission de conseil en organisation."]],
    [9005, "Lina Fictive", J35, ["Master in Management, ESCP Business School, Paris, 2024.", "Stage en strategie dans une banque."]],
    [9006, "Hedi Exemple", J35, ["Ingenieur agronome, INAT, 2023.", "Experience en production agricole."]],
    [9007, "Rania Demo", J41, ["Licence IHEC (2022-2025).", "Consultante junior SAP chez un integrateur."]],
    [9008, "Omar Scan", J35, null],
  ];
  const APPS = P.map(([id, nom, job], i) => ({ id, partner_name: nom, email_from: nom.split(" ")[0].toLowerCase() + ".test@exemple.test", partner_phone: false, partner_mobile: false, job_id: job, stage_id: [1, "Initial Qualification"],
    create_date: `${today} 0${i}:00:00`, write_date: `${today} 0${i}:00:00`, active: true, x_profil: job[0] === 41 ? "intern" : "analyst", type_id: false, x_year_experience: 0, x_experience_consulting: 0, source_id: [5, "Site web"] }));
  const ATT = P.map(([id, nom, , cv], i) => ({ id: 70000 + i, res_id: id, name: "CV.pdf", data: pdfWith(cv ? [nom + " (CV fictif)", ...cv, ...COMMUN] : []), index_content: "application" }));
  const cmp = (a, op, b) => op === ">=" ? a >= b : op === ">" ? a > b : op === "=" ? a === b : op === "<" ? a < b : op === "in" ? b.includes(a) : op === "!=" ? a !== b : false;
  const match = (rec, dom) => { let i = 0; const one = () => { const t = dom[i++]; if (t === "|") { const a = one(), b = one(); return a || b; } if (t === "&") { const a = one(), b = one(); return a && b; } return cmp(rec[t[0]], t[1], t[2]); }; let r = true; while (i < dom.length) r = one() && r; return r; };
  http.createServer((req, res) => {
    let b = ""; req.on("data", d => b += d); req.on("end", () => {
      const method = /<methodName>([^<]+)<\/methodName>/.exec(b)?.[1], params = b.split("<param>").slice(1).map(c => dec("<param>" + c));
      const reply = (v) => res.end(`<?xml version="1.0"?><methodResponse><params><param>${enc(v)}</param></params></methodResponse>`);
      if (req.url.endsWith("/common")) return reply(method === "authenticate" ? 6 : { server_version: "13.0" });
      const [, , , model, m, args, kw] = params;
      if (model === "hr.applicant" && m === "fields_get") return reply({ ...Object.fromEntries(Object.keys(APPS[0]).filter(k => k !== "id" && k !== "x_profil").map(k => [k, { type: "char" }])), x_profil: { type: "selection", selection: [["analyst", "Analyst"], ["intern", "Intern"]] } });
      if (model === "hr.applicant" && m === "search_read") { const all = kw.context?.active_test === false; const byId = String(kw.order || "").startsWith("id");
        return reply(APPS.filter(r => (all || r.active) && match(r, args[0])).sort((x, y) => byId ? x.id - y.id : x.write_date.localeCompare(y.write_date) || x.id - y.id).slice(0, kw.limit || 1e9).map(r => Object.fromEntries(Object.entries(r).filter(([k]) => k === "id" || kw.fields.includes(k))))); }
      if (model === "ir.attachment" && m === "search_read") { const rid = args[0].find(d => d[0] === "res_id")[2]; return reply(ATT.filter(a => a.res_id === rid).map(a => ({ id: a.id, name: a.name, file_size: a.data.length }))); }
      if (model === "ir.attachment" && m === "read") { const a = ATT.find(x => x.id === args[0][0]); return reply([{ id: a.id, datas: a.data.toString("base64"), index_content: a.index_content }]); }
      if (model === "ir.attachment" && m === "search_count") return reply(ATT.filter(a => args[0].find(d => d[0] === "res_id")[2].includes(a.res_id)).length);
      if (model === "hr.job" && m === "read") return reply(args[0].map(id => ({ id, website_published: true, website_url: id === 41 ? "/jobs/detail/intern-41" : "/jobs/detail/analyste-1-35" })));
      reply([]);
    });
  }).listen(FAKE);
  // ---- the platform: production switches, fake Odoo, fresh data
  const sw = prodSwitches();
  fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(DATA, { recursive: true });
  const ENV = { ...process.env, ...sw, HOST: "127.0.0.1", DATA_DIR: DATA, ADMIN_PASSWORD: PW, ADMIN_USER: USER, ANTHROPIC_API_KEY: "", COOKIE_SECURE: "false", PORT: String(PORT),
    ODOO_ENABLED: "", ODOO_DEPUIS: "", ODOO_URL: `http://localhost:${FAKE}`, ODOO_DB: "Test", ODOO_USER: "test", ODOO_PASSWORD: "test", ODOO_SYNC_SINCE: since };
  const srv = spawn(process.execPath, [path.join(APP, "server.js")], { cwd: APP, env: ENV, stdio: "ignore" });
  process.on("SIGINT", () => { srv.kill(); process.exit(0); });
  for (let i = 0; i < 80; i++) { await sleep(250); if (await fetch(BASE + "/health").then(r => r.ok).catch(() => false)) break; }
  const line = "─".repeat(78);
  console.log(`\n${line}\n  TEST ALIGNÉ SUR LA PRODUCTION — candidats et CV FICTIFS, faux Odoo\n${line}`);
  console.log(`  Site candidat     : ${BASE}`);
  console.log(`  Espace recruteur  : ${BASE}/recruteur   (identifiant ${USER}, mot de passe ${PW})`);
  console.log(`  Faux Odoo         : http://localhost:${FAKE}  (${APPS.length} candidatures fictives, reçues automatiquement dans ~20 s)`);
  console.log(`  Réglages repris de .env.production : ${Object.entries(sw).map(([k, v]) => k + "=" + v).join(", ") || "(aucun)"}`);
  await verifier(BASE);
  console.log(`\n  Laissez cette fenêtre ouverte pendant le test (Ctrl+C pour arrêter).\n${line}`);
}
main().catch(e => { console.error(e); process.exit(1); });
