// Rollback n°2 (docs/NON-REGRESSION.md), tested on a LOCAL copy: data written by the v4 code (pipeline v2 on: stages,
// decisions, feedback, prepared e-mails, interviewers) are then served by the v3 code (tag v3-avant-pipeline).
// Expected: v3 starts, keeps every application, the candidate sees the right stage, the recruiter space works;
// then v4 again on the same data (back to the new version): nothing lost.
// Not in run-all (it needs a git worktree of the tag):  node tests/retour-arriere.js
const puppeteer = require("puppeteer-core");
const { spawn, spawnSync } = require("child_process");
const fs = require("fs"), path = require("path"), os = require("os");
const { DatabaseSync } = require("node:sqlite");
const APP = path.join(__dirname, ".."), V3 = path.join(os.tmpdir(), "matine-v3-retour"), DATA = path.join(__dirname, "retour-data");
const PORT = 3136, BASE = `http://localhost:${PORT}`, PW = "MotDePasseTest-2026-long";
const GIT = path.join(process.env.LOCALAPPDATA || "", "Programs", "Git", "cmd", "git.exe");
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 400) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const ENV = { ...process.env, DATA_DIR: DATA, ADMIN_PASSWORD: PW, ADMIN_USER: "recruteur", ANTHROPIC_API_KEY: "", COOKIE_SECURE: "false", PORT: String(PORT) };
const start = async (dir, env) => { const s = spawn(process.execPath, [path.join(dir, "server.js")], { cwd: dir, env }); let log = ""; s.stdout.on("data", d => log += d); s.stderr.on("data", d => log += d); await sleep(1800); return { s, log: () => log }; };
const login = async () => { const r = await fetch(BASE + "/api/login", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ user: "recruteur", password: PW }) }); return { cookie: r.headers.get("set-cookie").split(";")[0], "content-type": "application/json", "x-mc": "1" }; };

(async () => {
  spawnSync(GIT, ["worktree", "remove", "--force", V3], { cwd: APP });
  const wt = spawnSync(GIT, ["worktree", "add", "--detach", V3, "v3-avant-pipeline"], { cwd: APP, encoding: "utf8" });
  if (wt.status !== 0) { console.log("CRASH worktree: " + wt.stderr); console.log("\n0/1 passed"); return; }
  fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(DATA);
  // ---- 1. v4, pipeline on: some activity
  let srv = await start(APP, ENV); srv.s.kill(); await sleep(400);
  const db = new DatabaseSync(path.join(DATA, "recrutement.sqlite"));
  const put = db.prepare("INSERT OR REPLACE INTO docs(path, parent, data, updated) VALUES(?, ?, ?, ?)"), doc = (p, d) => put.run(p, p.split("/").slice(0, -1).join("/"), JSON.stringify(d), Date.now());
  doc("campagnes/campR", { titre: "Analyste CDI", typeContrat: "cdi", active: true });
  const U = ["a1", "b2", "c3", "d4"].map(s => s.repeat(16)), K = U.map(u => u + "__campR");
  U.forEach((u, i) => { doc(`dossiers/${u}/c/campR`, { uid: u, campagneId: "campR", statut: "termine", prenom: "Fictif" + i, nom: "Test", email: `f${i}@exemple.test`, termineAt: new Date().toISOString() }); doc(`dossiers/${u}`, { etats: { campR: "termine" } }); });
  db.close();
  srv = await start(APP, { ...ENV, PIPELINE_V2_ENABLED: "true" });
  let H = await login();
  const api = async (p, m = "GET", b) => (await fetch(BASE + p, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined })).json();
  const adv = async (k, from, to) => { await api("/api/admin/pipeline/decision", "POST", { key: k, etape: from, decision: "passe" }); return api("/api/admin/pipeline/move", "POST", { key: k, to }); };
  await adv(K[0], "evaluation", "entretien_rh");                                          // 0: Entretien RH
  await adv(K[1], "evaluation", "entretien_rh"); await adv(K[1], "entretien_rh", "entretien_manager"); // 1: Entretien manager
  await api("/api/admin/pipeline/decision", "POST", { key: K[2], etape: "evaluation", decision: "ne_passe_pas", motif: "Profil éloigné du poste" }); // 2: Non retenu
  await api("/api/admin/pipeline/feedback", "POST", { key: K[0], etape: "entretien_rh", intervieweur: "RH Une", date: "2026-12-05", mode: "teams", notes: { motivation: 4, communication: 4, conditions: 3, valeurs: 4 }, decision: "passe" });
  await api("/api/admin/interviewers", "POST", { login: "m@exemple.test", nom: "Manager Un", role: "manager" });
  const P4 = await api("/api/admin/pipeline");
  ok("v4 : activité du pipeline créée (étapes, décision, feedback, e-mails)", P4.items.length === 4, JSON.stringify(P4).slice(0, 300));
  srv.s.kill(); await sleep(500);

  // ---- 2. rollback: v3 code on the same data
  srv = await start(V3, ENV);
  const cfg = await fetch(BASE + "/api/config/public").then(r => r.ok, () => false);
  ok("v3 démarre sur les données écrites par la v4", cfg && !/Error|SyntaxError|migration.*(échec|failed)/i.test(srv.log()), srv.log().slice(-400));
  const browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox"] });
  const errors = [];
  const espace = async (u) => { const C = await (await browser.createBrowserContext()).newPage(); C.on("pageerror", e => errors.push(e.message)); await C.setCookie({ name: "mc_id", value: u, url: BASE + "/" }); await C.goto(BASE + "/#espace"); const t0 = Date.now(); let t = ""; while (Date.now() - t0 < 10000) { t = await C.evaluate(() => document.getElementById("v-espace")?.textContent || ""); if (/Suite du recrutement|pas été retenue/.test(t)) break; await sleep(150); } await C.close(); return t; };
  let t = await espace(U[0]); ok("v3 : candidat en Entretien RH voit « Entretien RH »", /Étape en cours : Entretien RH/.test(t), t.slice(0, 300));
  t = await espace(U[1]); ok("v3 : candidat en Entretien manager voit « Entretien manager »", /Étape en cours : Entretien manager/.test(t), t.slice(0, 300));
  t = await espace(U[2]); ok("v3 : candidat non retenu voit le message de non-retenue", /pas été retenue/.test(t), t.slice(0, 300));
  t = await espace(U[3]); ok("v3 : candidat jamais déplacé voit la première étape", /Étape en cours : Dossier en cours d’étude/.test(t), t.slice(0, 300));
  const A = await browser.newPage(); A.on("pageerror", e => errors.push(e.message)); await A.evaluateOnNewDocument(() => { window.__MC_TEST = true; });
  await A.goto(BASE + "/recruteur#admin"); await A.waitForSelector("#adm-user", { visible: true, timeout: 10000 }); await A.type("#adm-user", "recruteur"); await A.type("#adm-pw", PW); await A.click("#adm-login button");
  const t0 = Date.now(); let n = 0; while (Date.now() - t0 < 10000) { n = await A.evaluate(() => (window.__mc?.ADM?.cands || []).filter(c => c.campagneId === "campR").length).catch(() => 0); if (n === 4) break; await sleep(150); }
  ok("v3 : espace recruteur, les 4 candidatures sont là", n === 4, n);
  ok("v3 : aucune erreur JavaScript", errors.length === 0, errors.join(" | "));
  await browser.close(); srv.s.kill(); await sleep(500);

  // ---- 3. back to v4 on the same data: nothing lost
  srv = await start(APP, { ...ENV, PIPELINE_V2_ENABLED: "true" }); H = await login();
  const P = await api("/api/admin/pipeline"), D0 = await api("/api/admin/pipeline/dossier?key=" + K[0]);
  const byKey = Object.fromEntries(P.items.map(i => [i.key, i.etape]));
  ok("retour à la v4 : étapes, feedback et e-mails intacts", byKey[K[0]] === "entretien_rh" && byKey[K[1]] === "entretien_manager" && byKey[K[2]] === "non_retenu" && D0.feedback.length === 1 && D0.emails.length >= 1, JSON.stringify(byKey));
  srv.s.kill();
  spawnSync(GIT, ["worktree", "remove", "--force", V3], { cwd: APP });
  console.log(results.join("\n")); console.log("\n" + results.filter(r => r.startsWith("PASS")).length + "/" + results.length + " passed");
})().catch(e => { console.log("CRASH " + (e.stack || e)); process.exit(1); });
