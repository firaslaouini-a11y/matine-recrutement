// Batch evaluation over SSH (run locally, without SSH): anonymised export, strict import, origin and « IA, à valider »
// status, no blocking of the running server, live display, validation by the recruiter, PC-side schema check.
const puppeteer = require("puppeteer-core");
const { spawn, spawnSync } = require("child_process");
const fs = require("fs"), path = require("path");
const { DatabaseSync } = require("node:sqlite");
const APP_DIR = process.argv[2] || path.join(__dirname, ".."), HERE = __dirname, DATA = path.join(HERE, "lot-h-data");
const PORT = 3126, BASE = `http://localhost:${PORT}/`, PW = "MotDePasseTest-2026-long";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 600) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const ENV = { ...process.env, DATA_DIR: DATA, ADMIN_PASSWORD: PW, ADMIN_USER: "recruteur" };
const run = (script, args, input) => spawnSync(process.execPath, [path.join(APP_DIR, "scripts", script), ...args], { cwd: APP_DIR, env: ENV, input, encoding: "utf8" });
(async () => {
  fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(path.join(DATA, "uploads"), { recursive: true });
  // a server once to create the schema, then seed applications directly
  let srv = spawn(process.execPath, [path.join(APP_DIR, "server.js")], { cwd: APP_DIR, env: { ...ENV, PORT: String(PORT), ANTHROPIC_API_KEY: "", COOKIE_SECURE: "false" } });
  await sleep(1500); srv.kill(); await sleep(400);
  const db = new DatabaseSync(path.join(DATA, "recrutement.sqlite"));
  const put = db.prepare("INSERT OR REPLACE INTO docs(path, parent, data, updated) VALUES(?, ?, ?, ?)");
  const doc = (p, d) => put.run(p, p.split("/").slice(0, -1).join("/"), JSON.stringify(d), Date.now());
  doc("campagnes/campH", { titre: "Stage PFE test", typeContrat: "stage_pfe", exigences: "Analyse, anglais", active: true, modeEntretien: "oral_obligatoire" });
  doc("config/logique", { cles: { S1: 1, N1: 1, P1: 2, V1: 1, S2: 1, N2: 3 } });
  const U1 = "a1".repeat(16), U2 = "b2".repeat(16), U3 = "c3".repeat(16);
  doc(`dossiers/${U1}/c/campH`, { uid: U1, campagneId: "campH", campagne: "Stage PFE test", statut: "termine", prenom: "Yasmine", nom: "Ben Salah", email: "yasmine.bensalah@example.com", tel: "+216 22 333 444", ecole: "ENIT", cvFichier: "CV_Yasmine_BenSalah.pdf",
    cvTexte: "Yasmine Ben Salah — yasmine.bensalah@example.com — +216 22 333 444 — linkedin.com/in/yasmine-bs. Étudiante ingénieure, stage de 4 mois en conseil, modèle Excel, études de marché.",
    identite: { photos: [{ id: "photoid123", etape: "entretien" }] }, niveau: "bac5", specialite: "strategie",
    questionnaire: { reponses: { fr: "C1", en: "B2" } }, logique: { reponses: [{ id: "S1", choix: 1 }, { id: "N1", choix: 0 }], niveau: "standard" },
    transcript: [{ who: "ai", text: "Pour commencer, présentez-vous en quelques mots.", part: 1, kind: "question" }, { who: "cand", text: "Bonjour, je m'appelle Yasmine Ben Salah, joignable au 22 333 444, et j'ai fait un stage en conseil où j'ai construit un modèle financier.", part: 1, dicte: true, words: 25 }],
    integrite: { modeEntretien: "oral", collages: 1, reponsesDictees: 1 }, termineAt: new Date().toISOString() });
  doc(`dossiers/${U1}`, { etats: { campH: "termine" } });
  doc(`dossiers/${U2}/c/campH`, { uid: U2, campagneId: "campH", statut: "entretien", prenom: "Pas", nom: "Fini" });
  doc(`dossiers/${U2}`, { etats: { campH: "entretien" } });
  doc(`dossiers/${U3}/c/campH`, { uid: U3, campagneId: "campH", statut: "termine", prenom: "Deja", nom: "Evalue", transcript: [] });
  doc(`dossiers/${U3}`, { etats: { campH: "termine" } });
  doc(`evaluations/${U3}__campH`, { uid: U3, campagneId: "campH", eval: { entretienScore: 60, criteres: [], origine: "claude.ai (manuel)" } });
  db.close();

  let log = "";
  srv = spawn(process.execPath, [path.join(APP_DIR, "server.js")], { cwd: APP_DIR, env: { ...ENV, PORT: String(PORT), ANTHROPIC_API_KEY: "", COOKIE_SECURE: "false" } });
  srv.stdout.on("data", d => log += d); srv.stderr.on("data", d => log += d);
  await sleep(1500);
  const browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox"] });
  const errors = [];
  const waitFor = async (page, fn, ms = 6000, arg) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn, arg).catch(() => false)) return true; await sleep(100); } return false; };
  try {
    /* ---------- export */
    const ex = run("eval-export.js", ["--limit", "10"]);
    ok("export: exit 0", ex.status === 0, ex.stderr);
    const out = JSON.parse(ex.stdout || "{}"), d = out.dossiers?.[0], txt = ex.stdout;
    ok("export: only finished applications not yet evaluated (1 of 3)", out.dossiers?.length === 1, out.dossiers?.length);
    ok("export: no first name, last name, e-mail, phone, CV file name, photo, link", !/Yasmine|Ben Salah|Salah|bensalah|@example|22 333 444|333 444|CV_Yasmine|photoid123|linkedin/i.test(txt), txt.match(/Yasmine|Salah|@example|333 444|CV_|photoid|linkedin/i)?.[0]);
    ok("export: masks are shown in place", /\[NOM\]/.test(txt) && /\[EMAIL\]/.test(txt) && /\[TEL\]/.test(txt));
    ok("export: no internal key (uid / dossier path)", !txt.includes(U1) && !txt.includes("dossiers/"));
    ok("export: opaque id, grid, transcript, test score, integrity", /^d_[a-f0-9]{20}$/.test(d?.id) && d.grille.length === 9 && d.transcription.length === 2 && d.test?.total === 2 && d.integrite?.collages === 1, JSON.stringify(d || {}).slice(0, 300));
    const before = fs.readFileSync(path.join(DATA, "recrutement.sqlite")).length;
    run("eval-export.js", []); ok("export: read-only (database unchanged)", fs.readFileSync(path.join(DATA, "recrutement.sqlite")).length === before);
    /* ---------- import: refusals */
    const valid = { id: d.id, score: 74, criteres: d.grille.map((g, i) => ({ id: g.id, note: 3 + (i % 2), justification: "Réponse structurée sur ce point.", exemple: "j'ai construit un modèle financier" })),
      preuves: d.grille.map(g => ({ critere: g.id, citation: "j'ai fait un stage en conseil où j'ai construit un modèle financier", source: "reponse" })),
      forts: ["Expérience concrète en conseil"], vigilance: ["Texte collé une fois : à vérifier"], recommandation: "rec", analyse: "Profil solide, réponses factuelles.", cv: { adequation: 70, formation_experience: 65, resume: "Stage en conseil." } };
    let r = run("eval-import.js", [d.id], "{ pas du json");
    ok("import: malformed JSON refused (exit 1)", r.status === 1 && /JSON illisible/.test(r.stderr), r.stderr);
    r = run("eval-import.js", [d.id], JSON.stringify({ ...valid, criteres: valid.criteres.slice(1), recommandation: "oui", extra: 1 }));
    ok("import: schema refused with clear messages", r.status === 1 && /exactement une note/.test(r.stderr) && /recommandation/.test(r.stderr) && /champ inconnu/.test(r.stderr), r.stderr);
    r = run("eval-import.js", ["d_" + "0".repeat(20)], JSON.stringify({ ...valid, id: "d_" + "0".repeat(20) }));
    ok("import: unknown id refused (exit 2)", r.status === 2, r.stderr);
    /* ---------- import while the server serves requests, and live display */
    const A = await browser.newPage(); A.on("pageerror", e => errors.push(e.message)); await A.evaluateOnNewDocument(() => { window.__MC_TEST = true; });
    await A.goto(BASE + "#admin"); await waitFor(A, () => !document.getElementById("adm-login").classList.contains("hidden"));
    await A.type("#adm-user", "recruteur"); await A.type("#adm-pw", PW); await A.click("#adm-login button");
    await waitFor(A, () => !document.getElementById("adm").classList.contains("hidden"));
    ok("banner: guided interviews, evaluation via claude.ai or Claude Code, no API key mentioned", await waitFor(A, () => /mode guidé/.test(document.getElementById("adm-warn").textContent) && /Claude Code/.test(document.getElementById("adm-warn").textContent) && !/ANTHROPIC/.test(document.getElementById("adm-warn").textContent)));
    await A.click('.side a[data-tab="cands"]');
    ok("dashboard: « 1 dossier à évaluer »", await waitFor(A, () => /^1 dossier à évaluer/.test(document.getElementById("eval-count").textContent)), await A.$eval("#eval-count", e => e.textContent));
    let busy = true, maxMs = 0;
    const pinger = (async () => { while (busy) { const t = Date.now(); await fetch(BASE + "healthz"); maxMs = Math.max(maxMs, Date.now() - t); await sleep(20); } })();
    r = run("eval-import.js", [d.id], JSON.stringify(valid)); busy = false; await pinger;
    ok("import: stored (exit 0)", r.status === 0 && /ENREGISTRÉ/.test(r.stdout), r.stderr);
    ok("import: the running server kept answering (< 500 ms)", maxMs < 500, maxMs);
    ok("dashboard: shows it without reloading (« IA, à valider »)", await waitFor(A, () => /0 dossier à évaluer · 1 IA à valider/.test(document.getElementById("eval-count").textContent), 10000), await A.$eval("#eval-count", e => e.textContent));
    await A.select("#f-eval", "avalider"); await sleep(300);
    ok("filter « IA, à valider »", await A.evaluate(() => document.querySelectorAll("#tbody tr").length === 1 && /Yasmine/.test(document.getElementById("tbody").textContent)));
    const stored = await A.evaluate(async (k) => (await (await claude.use("db")).doc("evaluations/" + k).get()).data(), U1 + "__campH");
    ok("stored: origin « Claude Code (SSH) », status « à valider », 9 criteria, CV analysis", stored.eval?.origine === "Claude Code (SSH)" && stored.eval.statutValidation === "a_valider" && stored.eval.criteres.length === 9 && stored.eval.entretienScore === 74 && stored.cv?.adequation === 70, JSON.stringify(stored).slice(0, 300));
    r = run("eval-import.js", [d.id], JSON.stringify(valid));
    ok("import: no overwrite without --force", r.status === 1 && /--force/.test(r.stderr), r.stderr);
    r = run("eval-import.js", [d.id, "--force"], JSON.stringify({ ...valid, score: 80 }));
    ok("import: overwrite with --force", r.status === 0, r.stderr);
    /* ---------- sheet: origin and validation */
    await A.evaluate((k) => __mc.openSheet(k), U1 + "__campH");
    ok("sheet: origin and status shown", await waitFor(A, () => /Origine : Claude Code \(SSH\) · statut : IA, à valider/.test(document.getElementById("eval-status")?.textContent || ""), 8000));
    await A.evaluate(() => document.getElementById("eval-corriger").click());
    await A.evaluate(() => { const s = document.querySelector("#eval-status select"); s.value = "1"; });
    await A.evaluate(() => document.getElementById("eval-save").click());
    ok("sheet: correction saved (status « corrigée », score recomputed)", await waitFor(A, () => /statut : corrigée par le recruteur/.test(document.getElementById("eval-status")?.textContent || ""), 8000));
    /* ---------- grids in sync with the page */
    const pageGrids = await A.evaluate(() => [__mc.modeleOf({ typeContrat: "stage_pfe" }).grille, __mc.modeleOf({ typeContrat: "cdi" }).grille].map(g => g.map(x => [x.id, x.label, x.desc, x.niveau, x.indices])));
    const { GRID9, GRID_CDI } = await import(require("url").pathToFileURL(path.join(APP_DIR, "evaluation.js")).href);
    ok("evaluation.js grids identical to the page's (with mandatory/desirable and hints)", JSON.stringify(pageGrids) === JSON.stringify([GRID9, GRID_CDI].map(g => g.map(x => [x.id, x.label, x.desc, x.niveau, x.indices]))));
    /* ---------- PC side: schema checked before anything is sent */
    const EV = path.join(APP_DIR, "evaluations"); fs.mkdirSync(EV, { recursive: true });
    fs.writeFileSync(path.join(EV, "a-evaluer.json"), JSON.stringify(out));
    fs.writeFileSync(path.join(EV, d.id + ".json"), JSON.stringify({ ...valid, score: 150 }));
    const loc = spawnSync(process.execPath, [path.join(APP_DIR, "scripts", "eval-local.cjs"), "send", d.id], { cwd: APP_DIR, encoding: "utf8", env: { ...process.env, EVAL_SSH_HOST: "hote-inexistant.invalid" } });
    ok("PC: invalid result refused before SSH (nothing sent)", loc.status === 1 && /Non conforme/.test(loc.stderr) && /score/.test(loc.stderr), loc.stderr);
    const cl = spawnSync(process.execPath, [path.join(APP_DIR, "scripts", "eval-local.cjs"), "clean"], { cwd: APP_DIR, encoding: "utf8" });
    ok("PC: clean leaves no candidate data", cl.status === 0 && fs.readdirSync(EV).length === 0, cl.stdout);
    /* ---------- journal */
    const lg = fs.readFileSync(path.join(DATA, "logs", "app.log"), "utf8");
    ok("journal: export and import lines, without content", /"event":"eval_export","dossiers":1/.test(lg) && /"event":"eval_import"/.test(lg) && !/Yasmine|Salah/.test(lg));
    ok("no JS errors", errors.length === 0, errors.join(" | "));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  console.log(results.join("\n")); console.log("\n" + results.filter(r => r.startsWith("PASS")).length + "/" + results.length + " passed");
  if (results.some(r => !r.startsWith("PASS"))) console.log("\n--- server log ---\n" + log.slice(-2000));
  await browser.close(); srv.kill();
})();
