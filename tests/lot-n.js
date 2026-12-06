// Final verification (security review + code review): server-side draw of the reasoning test (scored on the drawn
// questions only, options shuffled per candidate), protected application documents, hidden photos, MCP arguments,
// campaign creation always closed, agreement measured on Claude's evaluations only.
const { spawn, spawnSync } = require("child_process");
const fs = require("fs"), path = require("path"), readline = require("readline");
const { DatabaseSync } = require("node:sqlite");
const APP_DIR = process.argv[2] || path.join(__dirname, ".."), DATA = path.join(__dirname, "lot-n-data");
const PORT = 3132, BASE = `http://localhost:${PORT}/`, PW = "MotDePasseTest-2026-long";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 500) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const ENV = { ...process.env, DATA_DIR: DATA, ADMIN_PASSWORD: PW, ADMIN_USER: "recruteur", ANTHROPIC_API_KEY: "", COOKIE_SECURE: "false" };

(async () => {
  fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(path.join(DATA, "uploads"), { recursive: true });
  let srv = spawn(process.execPath, [path.join(APP_DIR, "server.js")], { cwd: APP_DIR, env: { ...ENV, PORT: String(PORT) } });
  await sleep(1500); srv.kill(); await sleep(400);
  const db = new DatabaseSync(path.join(DATA, "recrutement.sqlite"));
  const put = db.prepare("INSERT OR REPLACE INTO docs(path, parent, data, updated) VALUES(?, ?, ?, ?)");
  const doc = (p, d) => put.run(p, p.split("/").slice(0, -1).join("/"), JSON.stringify(d), Date.now());
  doc("campagnes/campN", { titre: "PFE N", typeContrat: "stage_pfe", active: true, niveauTest: "standard" });
  const U = "a1b2".repeat(8), V = "c3d4".repeat(8);
  doc(`dossiers/${U}/c/campN`, { uid: U, campagneId: "campN", statut: "entretien", prenom: "Test", niveau: "bac5" }); doc(`dossiers/${U}`, { etats: { campN: "entretien" } });
  doc(`dossiers/${V}/c/campN`, { uid: V, campagneId: "campN", statut: "termine", prenom: "Photo", termineAt: new Date().toISOString() }); doc(`dossiers/${V}`, { etats: { campN: "termine" } });
  doc(`evaluations/${V}__campN`, { uid: V, campagneId: "campN", eval: { entretienScore: 70, criteres: [] } }); // built-in AI: no validation status
  const JPG = fs.readFileSync(path.join(__dirname, "fixtures", "portrait.jpg")), PH = "e5f6".repeat(8);
  fs.writeFileSync(path.join(DATA, "uploads", PH), JPG); db.prepare("INSERT INTO assets(id, owner, type, size, created) VALUES(?, ?, ?, ?, ?)").run(PH, V, "image/jpeg", JPG.length, Date.now()); // listed in no dossier
  db.close();
  srv = spawn(process.execPath, [path.join(APP_DIR, "server.js")], { cwd: APP_DIR, env: { ...ENV, PORT: String(PORT) } });
  await sleep(1500);
  const C = { cookie: "mc_id=" + U, "content-type": "application/json", "x-mc": "1" };
  const api = (p, body, h = C) => fetch(BASE + p, { method: body ? "POST" : "GET", headers: h, body: body ? JSON.stringify(body) : undefined });
  try {
    /* ---------- reasoning test drawn by the server */
    const bank = JSON.parse(fs.readFileSync(path.join(APP_DIR, "banques", "logique.json"), "utf8")).items;
    const pub = await (await api("api/banques/logique")).json();
    ok("banque publique : ni clés ni options", pub.items.length === bank.length && pub.items.every(x => !("r" in x) && !("o" in x)));
    const s1 = await (await api("api/lt/start", { camp: "campN" })).json(), s2 = await (await api("api/lt/start", { camp: "campN" })).json();
    ok("tirage serveur : 6 questions équilibrées (1 à 2 par type), niveau de la campagne", s1.items.length === 6 && ["S", "N", "P", "V"].every(c => { const n = s1.items.filter(x => x.cat === c).length; return n >= 1 && n <= 2; }) && s1.niveau === "standard" && s1.items.every(x => x.lvl === 1), JSON.stringify(s1).slice(0, 200));
    ok("reprise : les mêmes questions, dans le même ordre d’options", JSON.stringify(s1) === JSON.stringify(s2));
    ok("options mélangées pour ce candidat (mêmes textes que la banque)", s1.items.every(x => { const b = bank.find(y => y.id === x.id); return [...x.o].sort().join() === [...b.o].sort().join(); }));
    // the candidate tries to rewrite the draw: ignored
    const getDoc = async (p) => (await (await api("api/db", { op: "get", path: p })).json()).data;
    let d = await getDoc(`dossiers/${U}/c/campN`);
    await api("api/db", { op: "set", path: `dossiers/${U}/c/campN`, data: { ...d, ltServeur: { items: [{ id: "S1", perm: [0, 1, 2, 3] }] } } });
    const db2 = new DatabaseSync(path.join(DATA, "recrutement.sqlite"), { readOnly: true });
    const stored = JSON.parse(db2.prepare("SELECT data FROM docs WHERE path = ?").get(`dossiers/${U}/c/campN`).data); db2.close();
    ok("le candidat ne peut pas réécrire le tirage", stored.ltServeur.items.length === 6 && JSON.stringify(stored.ltServeur.items.map(x => x.id)) === JSON.stringify(s1.items.map(x => x.id)));
    // scoring: only the drawn questions, each once, answers mapped back to the bank's order
    const { scoreLogic } = await import(require("url").pathToFileURL(path.join(APP_DIR, "scoring.js")).href);
    const keys = Object.fromEntries(bank.map(x => [x.id, x.r]));
    const right = (it) => stored.ltServeur.items.find(x => x.id === it.id).perm.indexOf(keys[it.id]); // served index of the right answer
    const all = scoreLogic({ reponses: s1.items.map(it => ({ id: it.id, choix: right(it) })) }, keys, stored.ltServeur);
    ok("bonnes réponses (ordre servi) → 6/6, score 100", all.bonnes === 6 && all.score === 100, JSON.stringify(all));
    const notDrawn = bank.find(x => !s1.items.some(y => y.id === x.id)).id; // a question that was NOT drawn
    const cheat = scoreLogic({ reponses: [{ id: notDrawn, choix: keys[notDrawn] }, { id: notDrawn, choix: keys[notDrawn] }, { id: s1.items[0].id, choix: right(s1.items[0]) }, { id: s1.items[0].id, choix: right(s1.items[0]) }] }, keys, stored.ltServeur);
    ok("question non tirée ignorée, doublon compté une fois, questions manquantes = fausses", cheat.total === 6 && cheat.bonnes === 1, JSON.stringify(cheat));
    /* ---------- application documents: no delete by the candidate */
    const del = await api("api/db", { op: "delete", path: `dossiers/${U}/c/campN` });
    ok("le candidat ne peut pas supprimer son dossier par l’API des documents (étape, horloge et tirage préservés)", del.status === 403, del.status);
    /* ---------- photos */
    const lr = await fetch(BASE + "api/login", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ user: "recruteur", password: PW }) });
    const A = { cookie: (lr.headers.get("set-cookie") || "").split(";")[0] };
    const ph = await fetch(BASE + "_blob/" + PH, { headers: A });
    ok("photo d’un candidat absente de son dossier, évaluation sans validation : toujours masquée", ph.status === 403, ph.status);
    /* ---------- MCP: arguments and creation */
    const mcp = spawn(process.execPath, [path.join(APP_DIR, "mcp", "matine-server.mjs")], { cwd: APP_DIR, env: { ...ENV, MATINE_MCP_LOCAL_APP: APP_DIR } });
    const pend = new Map(); let nid = 1;
    readline.createInterface({ input: mcp.stdout }).on("line", l => { const m = JSON.parse(l); pend.get(m.id)?.(m); });
    const rpc = (method, params) => new Promise(r => { const id = nid++; pend.set(id, r); mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
    const call = async (name, a) => (await rpc("tools/call", { name, arguments: a })).result;
    await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
    let r = await call("campaign_config_preview", { campaign_id: "--apply", patch: { typeContrat: "cdi", titre: "X" }, create: true });
    ok("aperçu : un identifiant « --apply » est refusé (jamais lu comme une option)", r.isError && /argument refusé/.test(r.content[0].text), r.content[0].text);
    r = await call("campaign_config_update", { campaign_id: "nouvelle-camp", patch: { typeContrat: "cdi", titre: "Ouverte ?", active: true }, create: true });
    const db3 = new DatabaseSync(path.join(DATA, "recrutement.sqlite"), { readOnly: true });
    const nc = JSON.parse(db3.prepare("SELECT data FROM docs WHERE path = 'campagnes/nouvelle-camp'").get()?.data || "{}"); db3.close();
    ok("création : toujours fermée, même si le patch demande active: true", !r.isError && nc.active === false, JSON.stringify(nc).slice(0, 120));
    mcp.kill();
    /* ---------- Microsoft Edge (no speech recognition on the computer): told at once, with the link to copy */
    const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
    if (fs.existsSync(EDGE)) {
      const puppeteer = require("puppeteer-core");
      const eb = await puppeteer.launch({ executablePath: EDGE, headless: "new", args: ["--no-sandbox"] });
      const ep = await eb.newPage(); await ep.goto(BASE + "#c-campN", { waitUntil: "domcontentloaded" });
      const seen = await ep.waitForFunction(() => { const b = document.getElementById("nav-check"); return b && !b.classList.contains("hidden") && /Microsoft Edge/.test(b.textContent) && /Google Chrome/.test(b.textContent) && !!document.getElementById("b-copy-link"); }, { timeout: 10000 }).then(() => true).catch(() => false);
      ok("Edge : message immédiat « ouvrez ce lien dans Google Chrome » + bouton pour copier le lien", seen, await ep.evaluate(() => document.getElementById("nav-check")?.outerHTML.slice(0, 300)));
      await eb.close();
    }
    /* ---------- switches of the next parts: off by default, Odoo routes closed */
    const sys = await (await fetch(BASE + "api/admin/system", { headers: A })).json();
    ok("interrupteurs : PIPELINE_V2_ENABLED et ODOO_ENABLED désactivés par défaut", sys.interrupteurs?.PIPELINE_V2_ENABLED === false && sys.interrupteurs?.ODOO_ENABLED === false, JSON.stringify(sys.interrupteurs));
    ok("ODOO_ENABLED désactivé : /api/odoo/* répond 404", (await fetch(BASE + "api/odoo/events", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: "{}" })).status === 404);
    /* ---------- restore.cjs: a sub-folder among the attachments is skipped, never a crash */
    { const B = path.join(DATA, "bk-test"); fs.mkdirSync(path.join(B, "uploads", "dossier-parasite"), { recursive: true });
      const zlib = require("zlib"); fs.writeFileSync(path.join(B, "recrutement.sqlite.gz"), zlib.gzipSync(fs.readFileSync(path.join(DATA, "recrutement.sqlite"))));
      fs.writeFileSync(path.join(B, "uploads", PH), JPG);
      const rs = spawnSync(process.execPath, [path.join(APP_DIR, "scripts", "restore.cjs"), B, path.join(DATA, "restaure")], { encoding: "utf8" });
      ok("restore.cjs : sous-dossier parmi les fichiers joints ignoré, restauration complète", rs.status === 0 && /1 photo/.test(rs.stdout) && /Ignoré/.test(rs.stdout), rs.stdout + rs.stderr); }
    /* ---------- launcher: Windows line endings */
    const cmd = fs.readFileSync(path.join(APP_DIR, "Analyse-IA-Claude.cmd"));
    ok("Analyse-IA-Claude.cmd : fins de ligne Windows, identifiant vérifié", cmd.includes(Buffer.from("\r\n")) && !/[^\r]\n/.test(cmd.toString("latin1")) && /findstr/.test(cmd.toString()));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  console.log(results.join("\n")); console.log("\n" + results.filter(r => r.startsWith("PASS")).length + "/" + results.length + " passed");
  srv.kill();
})();
