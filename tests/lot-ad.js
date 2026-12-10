// Lot 8: personalised interview questions WITHOUT AI during the interview (QUESTIONS_PERSO_ENABLED).
// CV questions (avis-cv lists), keyword tree, draft prepared through the MCP script (Claude Code) and validated by the
// recruiter on the sheet, then asked by Lina after « présentez-vous ». Invented people only.
const puppeteer = require("puppeteer-core");
const { spawn, spawnSync } = require("child_process");
const fs = require("fs"), path = require("path"), os = require("os");
const APP = path.join(__dirname, ".."), HERE = __dirname, PW = "MotDePasseTest-2026-long", PORT = 3161, BASE = `http://localhost:${PORT}/`;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "recrutement-lot-ad-"));
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 500) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const imp = (f) => import(require("url").pathToFileURL(path.join(APP, f)).href);
const CV = (extra) => `Étudiant ingénieur à l'ENIT, filière génie industriel, dernière année.\nExpérience : stage de 4 mois chez Roland Berger, analyse de marché pour un client industriel.\nCompétences : Excel, PowerPoint, Python, études de marché, modélisation financière. ${extra}\nLangues : français, anglais courant, arabe.`;
(async () => {
  let s = null, browser = null; const errors = [];
  try {
    /* ---- the module, alone */
    const QPM = await imp("questions-perso.js"), { loadReferentiels } = await imp("avis-cv.js"), REF = loadReferentiels(null);
    const auto = QPM.autoQuestions(CV(""), REF);
    ok("CV : 2 questions au plus, la première sur le cabinet (Roland Berger), la seconde sur l'école (ENIT)", auto.length === 2 && /Roland Berger/.test(auto[0].q) && /ENIT/.test(auto[1].q), JSON.stringify(auto));
    ok("CV illisible ou trop court : aucune question", QPM.autoQuestions("trop court", REF).length === 0);
    ok("validItems : 6 questions refusées, question trop courte refusée", !!QPM.validItems(Array(6).fill({ q: "Une question assez longue pour passer ?" })).error && !!QPM.validItems([{ q: "Court ?" }]).error);
    ok("arbre par défaut : 4 thèmes (données, client, équipe, stratégie)", QPM.arbreOf({}).map(b => b.id).join(",") === "donnees,client,equipe,strategie");

    /* ---- the platform */
    s = spawn(process.execPath, [path.join(APP, "server.js")], { cwd: APP, env: { ...process.env, PORT: String(PORT), ADMIN_USER: "recruteur", ADMIN_PASSWORD: PW, ANTHROPIC_API_KEY: "", DATA_DIR: DATA, COOKIE_SECURE: "false", QUESTIONS_PERSO_ENABLED: "true" } });
    for (let i = 0; i < 60; i++) { await sleep(250); if (await fetch(BASE + "health").then(r => r.ok).catch(() => false)) break; }
    ok("configuration publique : questionsPerso activé", (await (await fetch(BASE + "api/config/public")).json()).questionsPerso === true);
    ok("candidat sans dossier : questions refusées", (await fetch(BASE + "api/cand/questions-perso?camp=x")).status === 401);
    browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
    const waitFor = async (page, fn, ms = 10000, arg) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn, arg).catch(() => false)) return true; await sleep(100); } return false; };
    const newPage = async () => { const p = await (await browser.createBrowserContext()).newPage(); p.on("pageerror", e => errors.push(e.message)); p.on("dialog", d => d.accept());
      await p.evaluateOnNewDocument(fs.readFileSync(path.join(HERE, "fakespeech.js"), "utf8")); await p.evaluateOnNewDocument(() => { window.__MC_TEST = true; }); return p; };
    const A = await newPage(); await A.setViewport({ width: 1366, height: 900 });
    await A.goto(BASE + "recruteur#admin"); await waitFor(A, () => !document.getElementById("adm-login").classList.contains("hidden"));
    await A.type("#adm-user", "recruteur"); await A.type("#adm-pw", PW); await A.click("#adm-login button");
    await waitFor(A, () => !document.getElementById("adm").classList.contains("hidden"));
    const campId = await A.evaluate(async () => (await (await claude.use("db")).collection("campagnes").add({ titre: "Stage questions (test)", specialites: ["strategie"], active: true, visibilite: "publique", modeEntretien: "auto", createdAt: new Date().toISOString() })).id);
    const apply = async (C, name, cv) => {
      await C.goto(BASE + "#c-" + campId); await waitFor(C, () => !document.getElementById("s-welcome").classList.contains("hidden"));
      await C.click("#k-data"); await C.click("#k-keep"); await C.click("#b-begin");
      await waitFor(C, () => !document.getElementById("s-apply").classList.contains("hidden"));
      await C.type("#a-prenom", name); await C.type("#a-nom", "Fictif"); await C.type("#a-mail", name.toLowerCase() + "@exemple.test"); await C.select("#a-sujet0", "STRAT01");
      await C.click("#b-paste"); await C.$eval("#a-cvtext", (e, v) => { e.value = v; e.dispatchEvent(new Event("input")); }, cv);
      await C.click("#b-apply"); await waitFor(C, () => document.getElementById("ok-title").textContent === "Candidature reçue"); await C.click("#b-next");
      await waitFor(C, () => !document.getElementById("s-quest").classList.contains("hidden"));
      await C.$$eval("#quest .q-block", bs => bs.forEach(b => { const c = b.querySelector(".choices button"); if (c) c.click(); }));
      await C.$eval('#quest input[type="date"]', e => { e.value = "2027-02-01"; e.dispatchEvent(new Event("change")); });
      await C.click("#b-quest"); await waitFor(C, () => document.getElementById("ok-title").textContent === "Présélection terminée"); await C.click("#b-next");
      await waitFor(C, () => !document.getElementById("s-iv-intro").classList.contains("hidden"));
      return C.evaluate(() => __mc.UID + "__" + __mc.J.campId);
    };
    const sub = (C) => C.evaluate(() => document.getElementById("subtitle").textContent);
    const answer = async (C, text) => {
      await waitFor(C, () => { const b = document.getElementById("b-answer"); return !b.disabled && b.offsetParent !== null; }, 25000); await sleep(300);
      await C.evaluate(() => document.getElementById("b-answer").click()); await waitFor(C, () => document.getElementById("b-answer").textContent.includes("terminé"));
      await C.evaluate((t) => __srSay(t), text); await sleep(150);
      const before = await sub(C);
      await C.evaluate(() => document.getElementById("b-answer").click());
      await waitFor(C, (b) => document.getElementById("subtitle").textContent !== b, 20000, before);
      return sub(C);
    };
    // a follow-up (relance) may come first: answered, then the next QUESTION is returned
    const answerQ = async (C, text) => { let q = await answer(C, text);
      for (let i = 0; i < 2 && await C.evaluate(() => /Relance/.test(document.getElementById("q-num").textContent)); i++) q = await answer(C, "Pour préciser, j'ai mené ce travail seul pendant trois mois, avec un résultat mesuré et présenté au client final de la mission");
      return q; };

    /* candidate 1: CV questions + tree */
    const C1 = await newPage();
    const k1 = await apply(C1, "Sana", CV(""));
    await C1.click("#b-iv");
    ok("C1 : première question « présentez-vous »", await waitFor(C1, () => /présentez-vous/.test(document.getElementById("subtitle").textContent), 15000));
    const q2 = await answerQ(C1, "Je suis élève ingénieur, j'aime analyser des données avec Excel et Python, et je souhaite travailler en conseil auprès de clients industriels exigeants");
    ok("C1 : la réponse parle de données → question de l'arbre « Vous parlez de données »", /Vous parlez de données/.test(q2), q2);
    const q3 = await answerQ(C1, "J'ai analysé les ventes d'une entreprise sur trois ans avec Excel, en croisant les données par région, et ma conclusion a permis de recentrer les efforts commerciaux");
    ok("C1 : puis la question tirée du CV (Roland Berger)", /Roland Berger/.test(q3), q3);
    const log1 = await C1.evaluate(() => __mc.IV ? __mc.IV.log : null).catch(() => null);
    const iv1 = await C1.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k => /iv/.test(k)) || "null"))).catch(() => null);
    ok("C1 : questions marquées dans la transcription (arbre, CV)", !!iv1 && iv1.log.some(m => m.perso === "arbre:donnees") && iv1.log.some(m => m.perso === "cv"), JSON.stringify(iv1?.log?.filter(m => m.who === "ai").map(m => m.perso || "-")));

    /* candidate 2: a draft prepared « with Claude Code » (MCP script), validated by the recruiter */
    const C2 = await newPage();
    const k2 = await apply(C2, "Malek", CV("Projet : automatisation d'un reporting mensuel."));
    const { opaqueId } = await imp("evaluation.js"), id2 = opaqueId(k2, PW);
    const mcp = (args, input) => spawnSync(process.execPath, [path.join(APP, "scripts", "mcp-remote.js"), ...args], { cwd: APP, input, encoding: "utf8", env: { ...process.env, DATA_DIR: DATA, ADMIN_PASSWORD: PW, QUESTIONS_PERSO_ENABLED: "true" } });
    const L = mcp(["questions-list", "--limit", "10"]);
    const LJ = (() => { try { return JSON.parse(L.stdout); } catch { return null; } })();
    ok("MCP questions-list : le dossier dont l'entretien n'a pas commencé (pas celui déjà en cours), anonymisé, avec le CV et les questions du CV", LJ?.dossiers?.length === 1 && LJ.dossiers[0].id === id2 && !/Malek|Sana|exemple\.test/.test(L.stdout) && LJ.dossiers[0].questionsTireesDuCv.length === 2 && /Roland Berger/.test(LJ.dossiers[0].cv), (L.stderr || L.stdout).slice(0, 300));
    const Q = [{ q: "Vous avez automatisé un reporting mensuel : comment avez-vous procédé, et qu’est-ce que cela a changé pour l’équipe ?", mots: ["automatisation", "reporting", "gain"], relance: "Quel gain de temps avez-vous mesuré ?" },
      { q: "Pendant votre stage en cabinet, quelle analyse de marché avez-vous menée, et avec quelles sources ?", mots: ["marche", "sources", "analyse"] },
      { q: "Pourquoi avoir choisi le génie industriel, et qu’est-ce qui vous attire vers le conseil ?", mots: ["conseil", "choix", "motivation"] }];
    const bad = mcp(["questions-draft", id2], JSON.stringify({ items: [{ q: "Malek, pouvez-vous nous parler de votre stage en cabinet ?" }, ...Q.slice(1)] }));
    ok("MCP questions-draft : refusé si une question contient le prénom du candidat", bad.status !== 0 && /nom ou les coordonnées/.test(bad.stderr), bad.stderr);
    const good = mcp(["questions-draft", id2], JSON.stringify({ items: Q }));
    ok("MCP questions-draft : brouillon de 3 questions enregistré (à valider)", good.status === 0 && /brouillon à valider/.test(good.stdout), good.stderr || good.stdout);
    await A.reload(); await waitFor(A, () => window.__mc?.ADM.cands.length >= 2);
    await A.evaluate((k) => { const c = __mc.ADM.cands.find(x => x.key === k); __mc.openSheet(c.id); }, k2);
    ok("fiche : carte « Questions personnalisées », brouillon à valider, 3 questions modifiables", await waitFor(A, () => { const k = document.getElementById("qperso-card"); return k && /à valider/.test(k.textContent) && k.querySelectorAll("#qperso-items textarea").length === 3; }), await A.evaluate(() => (document.getElementById("qperso-card")?.innerText || "absente : QP.on=" + (typeof QP) + " / tab=" + __mc.ADM.tab).slice(0, 300)));
    ok("avant validation, le candidat reçoit les questions du CV (pas le brouillon)", await C2.evaluate(async () => { const r = await (await fetch("/api/cand/questions-perso?camp=" + __mc.J.campId)).json(); return r.items.length === 2 && r.items.every(x => x.source === "cv"); }));
    await A.evaluate(() => { const t = document.querySelectorAll("#qperso-items textarea"); t[2].value = ""; }); // the recruiter removes the third one
    await A.evaluate(() => document.getElementById("qperso-valider").click());
    ok("validation : « Questions validées » (2 questions)", await waitFor(A, () => /Questions validées/.test(document.getElementById("qperso-card").textContent) && document.querySelectorAll("#qperso-items p").length === 2));
    await C2.click("#b-iv");
    await waitFor(C2, () => /présentez-vous/.test(document.getElementById("subtitle").textContent), 15000);
    const r2 = await answerQ(C2, "Bonjour, je termine mes études d'ingénieur et je me prépare à une carrière de consultant avec beaucoup d'envie et de curiosité");
    ok("C2 : après « présentez-vous », la 1re question validée (reporting)", /automatisé un reporting mensuel/.test(r2), r2);
    const r3 = await answerQ(C2, "J'ai construit des macros et un tableau croisé, ce qui a réduit le temps de préparation de deux jours à deux heures chaque mois pour tout le service");
    ok("C2 : puis la 2e question validée (analyse de marché)", /analyse de marché avez-vous menée/.test(r3), r3);
    const d2 = new (require("node:sqlite").DatabaseSync)(path.join(DATA, "recrutement.sqlite"), { readOnly: true });
    ok("journal : brouillon Claude Code et validation du recruteur notés", d2.prepare("SELECT COUNT(*) AS n FROM journal_ecritures WHERE outil IN ('submit_questions_draft','questions_perso')").get().n >= 2);
    d2.close();
    const late = mcp(["questions-draft", id2], JSON.stringify({ items: Q }));
    ok("MCP : trop tard une fois l'entretien commencé (ou les questions validées)", late.status !== 0, late.stdout);
    ok("pas d'erreur JavaScript", errors.length === 0, errors.join(" | "));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  if (browser) await browser.close();
  if (s && s.exitCode === null && s.signalCode === null) {
    s.kill();
    await new Promise(resolve => s.once("exit", resolve));
  }
  fs.rmSync(DATA, { recursive: true, force: true });
  console.log(results.join("\n")); console.log("\n" + results.filter(x => x.startsWith("PASS")).length + "/" + results.length + " passed");
})();
