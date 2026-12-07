// Pre-evaluation by rules, WITHOUT AI, in the recruiter page: schema of an evaluation, real evidence (exact sentences),
// mandatory criterion without evidence → « à examiner », strong vs weak dossier, one-click and batch evaluation, plain
// words for HR (nothing technical shown).
const puppeteer = require("puppeteer-core");
const { spawn } = require("child_process");
const fs = require("fs"), path = require("path");
const { DatabaseSync } = require("node:sqlite");
const APP_DIR = process.argv[2] || path.join(__dirname, ".."), DATA = path.join(__dirname, "lot-m-data");
const PORT = 3131, BASE = `http://localhost:${PORT}/`, PW = "MotDePasseTest-2026-long";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 600) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const url = (f) => require("url").pathToFileURL(path.join(APP_DIR, f)).href;

const PARTS = [{ id: 1, titre: "Présentation et parcours", langue: "fr" }, { id: 2, titre: "Français", langue: "fr" }, { id: 3, titre: "English", langue: "en" }, { id: 4, titre: "Raisonnement", langue: "fr" }, { id: 5, titre: "Motivation", langue: "fr" }];
const Q = {
  p1: "Pour commencer, présentez-vous en quelques mots.",
  p2: "Au démarrage, une entreprise doit-elle privilégier la croissance ou la rentabilité ? Défendez une position avec deux arguments.",
  p3: "Describe a project you worked on: what was your role, and what was the result?",
  p4: "Un groupe agroalimentaire tunisien envisage de s’implanter en Côte d’Ivoire. Quelles questions vous poseriez-vous pour décider, et dans quel ordre ?",
  p5: "Pourquoi souhaitez-vous rejoindre Matine Consulting ?",
};
const STRONG = [
  ["p1", 1, "Je suis étudiante en dernière année de master en finance à l’IHEC. J’ai fait un stage de six mois en audit, où j’ai construit un modèle de prévision de trésorerie pour un client industriel. Mon objectif est de rejoindre le conseil en stratégie."],
  ["p2", 2, "D’abord, je privilégierais la rentabilité, car une entreprise jeune doit préserver sa trésorerie. Ensuite, une marge saine permet de financer la croissance sans dépendre des investisseurs. Enfin, en conclusion, la croissance vient après la preuve du modèle économique."],
  ["p3", 3, "I led a market study for a retail client during my internship. My role was to analyse the sales data and build the dashboard. The result was a ten percent increase in conversion for the pilot stores."],
  ["p4", 4, "D’abord, j’estimerais la taille du marché et la demande des consommateurs ivoiriens. Ensuite, j’analyserais la concurrence et les parts de marché des acteurs locaux. Puis je regarderais les coûts logistiques, la distribution et l’investissement nécessaire. Enfin, j’évaluerais les risques réglementaires et de change, avec des hypothèses chiffrées."],
  ["p5", 5, "Je souhaite rejoindre Matine pour ses missions en Afrique et au Moyen-Orient, et pour apprendre auprès de consultants expérimentés sur des projets à fort impact."],
];
const WEAK = [["p1", 1, "Je suis étudiant."], ["p2", 2, "La croissance je pense."], ["p4", 4, "Il faut voir."], ["p5", 5, "Pour travailler."]];
const transcript = (rows) => rows.flatMap(([k, part, text]) => [{ who: "ai", text: Q[k], part, kind: "question" }, { who: "cand", text, part, dicte: true, words: text.split(" ").length }]);
const CV = "Yasmine Ben Salah\nMaster finance d’entreprise, IHEC Carthage (2021-2026)\nStage audit financier, KPMG Tunis (2025, 6 mois) : modèle de trésorerie, Power BI\nLangues : français, anglais C1";

(async () => {
  await import(url("relances.js")); await import(url("evaluation-regles.js"));
  const R = globalThis.Relances, ER = globalThis.EvaluationRegles;
  const { GRID9, validateEvaluation } = await import(url("evaluation.js"));
  const rb = JSON.parse(fs.readFileSync(path.join(APP_DIR, "banques", "relances.json"), "utf8"));
  const notions = (q) => R.notionsOf(null, rb.questions[q] || null).mots;
  const ctx = (rows, extra = {}) => ({ grille: GRID9, parts: PARTS, transcript: transcript(rows), cvTexte: CV, questionnaire: { score: 80, reponses: { en: "C1" } }, logique: { score: 83, bonnes: 5, total: 6 }, integrite: {}, offre: "Stage conseil en stratégie, finance, analyse de marché, Excel, anglais", specialite: "Finance et économie", notions, ...extra });
  const strong = ER.evaluer(ctx(STRONG)), weak = ER.evaluer(ctx(WEAK, { cvTexte: "", logique: { score: 17, bonnes: 1, total: 6 } }));
  ok("format identique à une évaluation IA (schéma strict, preuve par critère)", validateEvaluation(strong, GRID9).length === 0 && validateEvaluation(weak, GRID9).length === 0, [...validateEvaluation(strong, GRID9), ...validateEvaluation(weak, GRID9)].join(" | "));
  const raw = [CV, ...STRONG.map(x => x[2])].join("\n");
  const cited = strong.preuves.filter(p => p.source === "cv" || p.source === "reponse");
  ok("preuves : phrases réelles, recopiées mot pour mot du CV ou des réponses", cited.length >= 6 && cited.every(p => raw.includes(p.citation)), cited.filter(p => !raw.includes(p.citation)).map(p => p.critere + ": " + p.citation).join(" | "));
  ok("dossier solide > dossier faible (score et recommandation)", strong.score >= weak.score + 25 && strong.recommandation !== "np" && weak.recommandation !== "rec", strong.score + " / " + weak.score + " " + strong.recommandation + " / " + weak.recommandation);
  const en = weak.preuves.find(p => p.critere === "anglais");
  ok("critère obligatoire sans preuve (anglais absent) → « non trouvé », 2/5 au plus, « à examiner »", en.source === "non_trouve" && weak.criteres.find(c => c.id === "anglais").note <= 2 && weak.recommandation === "rev" && weak.vigilance.some(v => /obligatoire/.test(v)));
  ok("raisonnement : preuve tirée du test", strong.preuves.find(p => p.critere === "raisonnement").source === "test" && /5\/6/.test(strong.preuves.find(p => p.critere === "raisonnement").citation));
  ok("analyse du CV : correspondance avec l’offre", strong.cv && strong.cv.adequation > 0 && /finance/.test(strong.cv.resume));
  /* indicative language level (CEFR), without AI */
  const nl = (t, l) => ER.niveauLangue(t, l).niveau;
  ok("niveau de langue : réponses développées et structurées > réponses minimales", ["B2", "C1"].includes(nl(STRONG.filter(x => x[1] !== 3).map(x => x[2]), "fr")) && [null, "A2"].includes(nl(WEAK.map(x => x[2]), "fr")), nl(STRONG.filter(x => x[1] !== 3).map(x => x[2]), "fr") + " / " + nl(WEAK.map(x => x[2]), "fr"));
  ok("niveau d’anglais : partie anglaise répondue en français → A2", nl(["Je pense que ce projet était intéressant pour moi et pour toute mon équipe de travail au quotidien, avec beaucoup de choses à faire."], "en") === "A2");
  /* v3.1, patterns seen in production (6 December), with SYNTHETIC answers: keyboard noise, hesitant dictated English */
  const NOISE = ["kkkkkkkkkkkkkkk", "lllllllllllllllllllllll", "dddddddddddddddddddd", "ddddddddddddddddddddddddddddddddd", "dddddddddddddddd", "sss", "ssss"];
  ok("suites de lettres : aucun niveau (réponses inexploitables), ni A2 ni B1", nl(NOISE, "fr") === null && /inexploitables/.test(ER.niveauLangue(NOISE, "fr").raison) && nl(NOISE, "en") === null);
  const DICT_EN = ["Okay so I am a student in in business school and I did many many internships In in audit and in in marketing and I was working on data and reporting for the the clients",
    "During my my last internship I worked on sales data euh I extracted the data and and I cleaned it and finally I make a dashboard to to show to show the results to my manager",
    "My main strengths my main strengths are communication and adaptability to to any situation and one weakness is I I check many times the same work the same work before I send it",
    "I find consulting very very interesting and I think it is a a good place where I can learn learn many things and develop my skills and and work with with many clients"];
  ok("anglais dicté, hésitant (mots répétés, « euh ») : pas C1 ni B2", ["A2", "B1"].includes(nl(DICT_EN, "en")), nl(DICT_EN, "en") + " " + JSON.stringify(ER.niveauLangue(DICT_EN, "en")));
  ok("« je ne sais pas » : ne compte pas comme du français", ER.niveauLangue(["je ne sais pas", "je ne sais pas je ne sais pas"], "fr").niveau === null);
  const noisy = ER.evaluer(ctx(STRONG.filter(x => x[1] !== 3).map(([k, p]) => [k, p, "dddddddddddddddd"]).concat([["p3", 3, "ddddddddddddd"]]), { questionnaire: { score: 80, reponses: { en: "C2", fr: "Langue maternelle" } } }));
  ok("dossier « dddd » : français et anglais 1/5, signalé (réponses inexploitables, écart avec le niveau déclaré)", noisy.criteres.find(c => c.id === "francais").note === 1 && noisy.criteres.find(c => c.id === "anglais").note === 1 && noisy.vigilance.some(v => /inexploitables/.test(v)) && noisy.vigilance.some(v => /niveau déclaré C2/.test(v)), JSON.stringify(noisy.vigilance));
  const lvl = (r, k) => (r.langues[k].match(/Niveau estimé (A2|B1|B2|C1)/) || [])[1], NOTE = { A2: 2, B1: 3, B2: 4, C1: 5 };
  ok("fiche cohérente : la note de langue suit le niveau estimé (jamais « C1 » à côté de 2/5)", ["francais", "anglais"].every(k => !lvl(strong, k) || strong.criteres.find(c => c.id === k).note === NOTE[lvl(strong, k)]), JSON.stringify(strong.langues) + " " + JSON.stringify(strong.criteres.slice(0, 2)));
  ok("le niveau déclaré n’est pas un bonus : même note d’anglais en déclarant A2 ou C2", ER.evaluer(ctx(STRONG, { questionnaire: { score: 80, reponses: { en: "A2" } } })).criteres.find(c => c.id === "anglais").note === ER.evaluer(ctx(STRONG, { questionnaire: { score: 80, reponses: { en: "C2" } } })).criteres.find(c => c.id === "anglais").note);
  ok("fiche : le niveau estimé figure dans la partie langues", /Niveau estimé (A2|B1|B2|C1) \(indicatif, sans IA\)/.test(strong.langues.francais));
  ok("textes sans jargon technique", !/IA générative|JSON|API|MCP|Claude/.test(JSON.stringify(strong)));

  /* ---------- in the page */
  fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(DATA, { recursive: true });
  const ENV = { ...process.env, DATA_DIR: DATA, ADMIN_PASSWORD: PW, ADMIN_USER: "recruteur", ANTHROPIC_API_KEY: "", COOKIE_SECURE: "false", PORT: String(PORT) };
  let srv = spawn(process.execPath, [path.join(APP_DIR, "server.js")], { cwd: APP_DIR, env: ENV });
  await sleep(1500); srv.kill(); await sleep(400);
  const db = new DatabaseSync(path.join(DATA, "recrutement.sqlite"));
  const put = db.prepare("INSERT OR REPLACE INTO docs(path, parent, data, updated) VALUES(?, ?, ?, ?)");
  const doc = (p, d) => put.run(p, p.split("/").slice(0, -1).join("/"), JSON.stringify(d), Date.now());
  doc("campagnes/campM", { titre: "Stage PFE M", typeContrat: "stage_pfe", active: true, exigences: "Finance, analyse de marché, Excel, anglais" });
  const U1 = "a7".repeat(16), U2 = "b8".repeat(16);
  const base = (uid, rows, extra) => ({ uid, campagneId: "campM", campagne: "Stage PFE M", statut: "termine", specialite: "finance", niveau: "bac5", transcript: transcript(rows), termineAt: new Date().toISOString(), questionnaire: { reponses: { en: "C1", fr: "C2" } }, ...extra });
  doc(`dossiers/${U1}/c/campM`, base(U1, STRONG, { prenom: "Yasmine", nom: "Ben Salah", cvTexte: CV, logique: { reponses: [{ id: "S1", choix: 1 }, { id: "N1", choix: 1 }, { id: "P1", choix: 2 }, { id: "V1", choix: 0 }] } }));
  doc(`dossiers/${U1}`, { etats: { campM: "termine" } });
  doc(`dossiers/${U2}/c/campM`, base(U2, WEAK, { prenom: "Karim", nom: "Test" }));
  doc(`dossiers/${U2}`, { etats: { campM: "termine" } });
  // 30 applications in progress on another campaign: the list is paginated (25 per page)
  doc("campagnes/campP", { titre: "Stage PFE pagination", typeContrat: "stage_pfe", active: true });
  for (let i = 0; i < 30; i++) { const u = (i.toString(16).padStart(2, "0")).repeat(16); doc(`dossiers/${u}/c/campP`, { uid: u, campagneId: "campP", statut: "candidature", prenom: "Page" + i, nom: "Test", candidatureAt: new Date(Date.now() - i * 60000).toISOString() }); doc(`dossiers/${u}`, { etats: { campP: "candidature" } }); }
  const U3 = "c9".repeat(16); // finished later: evaluated automatically when the recruiter space opens
  doc(`dossiers/${U3}/c/campM`, base(U3, STRONG.slice(0, 3), { prenom: "Auto", nom: "Eval", cvTexte: CV }));
  db.close();
  srv = spawn(process.execPath, [path.join(APP_DIR, "server.js")], { cwd: APP_DIR, env: ENV });
  await sleep(1500);
  const browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox"] });
  const errors = [];
  const waitFor = async (page, fn, ms = 8000, arg) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn, arg).catch(() => false)) return true; await sleep(100); } return false; };
  try {
    const A = await browser.newPage(); A.on("pageerror", e => errors.push(e.message)); await A.evaluateOnNewDocument(() => { window.__MC_TEST = true; });
    await A.goto(BASE + "recruteur#admin"); await waitFor(A, () => !document.getElementById("adm-login").classList.contains("hidden"));
    await A.type("#adm-user", "recruteur"); await A.type("#adm-pw", PW); await A.click("#adm-login button");
    await waitFor(A, () => !document.getElementById("adm").classList.contains("hidden"));
    ok("bandeau : en mots simples, rien de technique", await waitFor(A, () => { const t = document.getElementById("adm-warn").textContent; return /« Évaluer »/.test(t) && !/Claude Code|MCP|SSH|docs\/|API|config\//.test(t); }), await A.$eval("#adm-warn", e => e.textContent));
    await waitFor(A, (u) => __mc.ADM.cands?.some(c => c.uid === u), 8000, U1);
    await A.evaluate((k) => __mc.openSheet(k), U1 + "__campM");
    ok("fiche : bouton « Évaluer ce dossier » ; l’analyse IA est rangée dans « Analyse IA (administrateur) »", await waitFor(A, () => /Évaluer ce dossier/.test(document.getElementById("b-eval-regles")?.textContent || "") && !document.querySelector("details.adv-ia")?.open && ![...document.querySelectorAll("#tab-sheet button")].some(b => /Générer l’évaluation/.test(b.textContent))));
    await A.click("#b-eval-regles");
    ok("un clic : pré-évaluation immédiate, « à valider »", await waitFor(A, () => /Origine : pré-évaluation automatique \(sans IA\) · statut : à valider/.test(document.getElementById("eval-status")?.textContent || "")), await A.evaluate(() => document.getElementById("eval-status")?.textContent));
    ok("fiche : preuves cliquables et critère obligatoire signalé", await waitFor(A, () => document.querySelectorAll("#tab-sheet button.preuve").length >= 6 && !!document.querySelector("#tab-sheet .crit-niv")));
    const pv = await A.$$("#tab-sheet button.preuve"); await pv[0].click();
    ok("clic sur une preuve : passage surligné", await waitFor(A, () => !!document.querySelector("mark.hl")));
    const stored = await A.evaluate(async (k) => (await (await claude.use("db")).doc("evaluations/" + k).get()).data(), U1 + "__campM");
    ok("enregistrée comme toute évaluation (critères, preuves, score, analyse du CV)", stored.eval?.origine === "Pré-évaluation automatique" && stored.eval.statutValidation === "a_valider" && stored.eval.criteres.length === 9 && stored.eval.criteres.every(c => c.preuve) && stored.cv?.adequation >= 0, JSON.stringify(stored).slice(0, 300));
    /* a pre-evaluation not yet validated stays open to the finer AI analysis (Claude Code), which replaces it */
    const { spawnSync } = require("child_process"), EENV = { ...process.env, DATA_DIR: DATA, ADMIN_PASSWORD: PW };
    const ex = spawnSync(process.execPath, [path.join(APP_DIR, "scripts", "eval-export.js"), "--limit", "5"], { cwd: APP_DIR, env: EENV, encoding: "utf8" });
    const dx = (JSON.parse(ex.stdout || "{}").dossiers || []).find(d => /Yasmine|\[NOM\]/.test(JSON.stringify(d.transcription)) || d.cv);
    ok("pré-évaluation non validée : toujours proposée à l’analyse IA (export)", !!dx, ex.stderr || ex.stdout.slice(0, 200));
    if (dx) {
      const res = { score: 40, criteres: dx.grille.map(g => ({ id: g.id, note: 2, justification: "Analyse IA de test." })), preuves: dx.grille.map(g => ({ critere: g.id, citation: "non trouvé", source: "non_trouve" })), forts: ["Test"], vigilance: [], recommandation: "rev", analyse: "Analyse IA de test." };
      const im = spawnSync(process.execPath, [path.join(APP_DIR, "scripts", "eval-import.js"), dx.id], { cwd: APP_DIR, env: EENV, input: JSON.stringify(res), encoding: "utf8" });
      ok("l’analyse IA remplace la pré-évaluation sans --force", im.status === 0, im.stderr);
      const im2 = spawnSync(process.execPath, [path.join(APP_DIR, "scripts", "eval-import.js"), dx.id], { cwd: APP_DIR, env: EENV, input: JSON.stringify(res), encoding: "utf8" });
      ok("mais une évaluation IA n’est jamais écrasée sans --force", im2.status === 1 && /--force/.test(im2.stderr), im2.stderr);
    }
    /* batch: the other finished dossier */
    await A.click('.side a[data-tab="cands"]');
    ok("liste : « 1 dossier à évaluer · 1 à valider » et bouton d’évaluation en lot", await waitFor(A, () => /^1 dossier à évaluer · 1 à valider/.test(document.getElementById("eval-count").textContent) && !document.getElementById("b-eval-all").classList.contains("hidden")), await A.$eval("#eval-count", e => e.textContent));
    await A.click("#b-eval-all");
    ok("évaluation en lot : tous les dossiers évalués", await waitFor(A, () => /^0 dossier à évaluer · 2 à valider/.test(document.getElementById("eval-count").textContent) && document.getElementById("b-eval-all").classList.contains("hidden"), 10000), await A.$eval("#eval-count", e => e.textContent));
    /* the HR view (as a recruiter sees it by default): nothing technical, assistants as buttons, sheets complete */
    const H = await browser.newPage(); H.on("pageerror", e => errors.push(e.message));
    await H.evaluateOnNewDocument(() => { window.__MC_TEST = true; window.__MC_HRVIEW = true; window.__MC_AUTOEVAL = true; });
    await H.goto(BASE + "recruteur#admin"); await waitFor(H, () => !document.getElementById("adm").classList.contains("hidden"), 8000);
    // the U3 dossier appears in the index only now, as a candidate finishing while the recruiter space is open
    { const d3 = new DatabaseSync(path.join(DATA, "recrutement.sqlite")); d3.exec("PRAGMA busy_timeout = 5000"); d3.prepare("INSERT OR REPLACE INTO docs(path, parent, data, updated) VALUES(?, 'dossiers', ?, ?)").run(`dossiers/${U3}`, JSON.stringify({ etats: { campM: "termine" }, maj: new Date().toISOString() }), Date.now()); d3.close(); }
    ok("dossier terminé : pré-évaluation automatique à l’ouverture de l’espace recruteur (fiche complète)", await waitFor(H, async (k) => { const s = await (await claude.use("db")).doc("evaluations/" + k).get(); return s.exists && s.data().eval?.origine === "Pré-évaluation automatique" && (s.data().cv?.diplomes || []).length > 0; }, 12000, U3 + "__campM"));
    ok("vue RH : ni onglet Intégrations, ni éditeur de modèles (JSON), ni analyse IA", await waitFor(H, () => getComputedStyle(document.querySelector('.side a[data-tab="integ"]')).display === "none" && getComputedStyle(document.getElementById("modele-list").parentElement).display === "none"));
    await H.evaluate(() => { const t = document.getElementById("adm-tech"); t.click(); });
    ok("« Mode administrateur » : les réglages techniques réapparaissent", await waitFor(H, () => getComputedStyle(document.querySelector('.side a[data-tab="integ"]')).display !== "none"));
    await H.evaluate(() => document.getElementById("adm-tech").click());
    await waitFor(H, (u) => __mc.ADM.cands?.some(c => c.uid === u), 8000, U2);
    await H.evaluate((k) => __mc.openSheet(k), U2 + "__campM");
    await H.waitForSelector("#b-guide", { timeout: 8000 }).catch(() => {});
    await H.evaluate(() => document.getElementById("b-guide")?.click());
    ok("« Préparer l’entretien manager » : guide avec 8 questions au plus et les points à creuser", await waitFor(H, () => { const d = document.getElementById("guide-dlg"); return d && /À creuser en priorité/.test(d.textContent) && d.querySelectorAll("ol li").length >= 3 && d.querySelectorAll("ol li").length <= 8 && /Questions interdites/.test(d.textContent); }));
    await H.evaluate(() => document.querySelector("#guide-dlg .dlg-close").click());
    await H.click('.side a[data-tab="camps"]');
    await H.waitForSelector('button[data-vivier="campM"]', { timeout: 8000 });
    await H.evaluate(() => document.querySelector('button[data-vivier="campM"]').click()); // the list re-renders live
    ok("« Profils du vivier » : liste (vide ici, aucun accord vivier)", await waitFor(H, () => /Aucun profil du vivier/.test(document.getElementById("vivier-dlg")?.textContent || "")));
    await H.evaluate(() => document.querySelector("#vivier-dlg .dlg-close").click());
    await H.click('.side a[data-tab="cands"]');
    ok("liste des candidats paginée : 10 par page, pages numérotées", await waitFor(H, () => document.querySelectorAll("#tbody tr").length === 10 && !document.getElementById("c-pages").classList.contains("hidden") && /1–10 sur 33 candidats/.test(document.getElementById("c-pages").textContent)), await H.evaluate(() => document.querySelectorAll("#tbody tr").length + " " + document.getElementById("c-pages").textContent));
    await H.evaluate(() => [...document.querySelectorAll("#c-pages button")].find(b => b.textContent === "4").click());
    ok("dernière page : les 3 derniers", await waitFor(H, () => document.querySelectorAll("#tbody tr").length === 3 && /31–33 sur 33/.test(document.getElementById("c-pages").textContent)));
    await H.select("#f-camp", "campM");
    ok("un filtre ramène à la page 1 (3 candidats, sans pagination)", await waitFor(H, () => document.querySelectorAll("#tbody tr").length === 3 && document.getElementById("c-pages").classList.contains("hidden")));
    await H.click('.side a[data-tab="audit"]');
    ok("« Audit et contrôles » : accord, réponses proches, questions du test", await waitFor(H, () => ["ctl-accord", "ctl-integrite", "ctl-test"].every(id => document.getElementById(id))));
    ok("pas d’erreur JavaScript", errors.length === 0, errors.join(" | "));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  console.log(results.join("\n")); console.log("\n" + results.filter(r => r.startsWith("PASS")).length + "/" + results.length + " passed");
  await browser.close(); srv.kill();
})();
