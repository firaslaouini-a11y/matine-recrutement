// Lot B: contract types (stage PFE and CDI open; CDD and alternance in the data model, hidden), templates copied into
// campaigns, job offers page, adaptive application form, CDI interview and evaluation grid, filters and exports.
const puppeteer = require("puppeteer-core");
const { spawn } = require("child_process");
const fs = require("fs"), path = require("path");
const { DatabaseSync } = require("node:sqlite");
const APP_DIR = process.argv[2] || path.join(__dirname, ".."), HERE = __dirname, DATA = path.join(HERE, "lot-b-data");
const PORT = 3120, BASE = `http://localhost:${PORT}/`, PW = "MotDePasseTest-2026-long";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 800) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
(async () => {
  fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(DATA, { recursive: true });
  /* a version-1 database: one campaign without contract type */
  const v1 = new DatabaseSync(path.join(DATA, "recrutement.sqlite"));
  v1.exec("CREATE TABLE docs (path TEXT PRIMARY KEY, parent TEXT NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL)");
  v1.prepare("INSERT INTO docs VALUES (?, ?, ?, ?)").run("campagnes/v1pfe", "campagnes", JSON.stringify({ titre: "Stage PFE 2027 (v1)", specialites: ["strategie"], active: true, visibilite: "publique", modeEntretien: "ecrit", createdAt: "2026-11-01T00:00:00Z" }), Date.now());
  v1.close();
  let log = "";
  const srv = spawn(process.execPath, [path.join(APP_DIR, "server.js")], { cwd: APP_DIR, env: { ...process.env, PORT: String(PORT), ADMIN_USER: "recruteur", ADMIN_PASSWORD: PW, ANTHROPIC_API_KEY: "", DATA_DIR: DATA, COOKIE_SECURE: "false" } });
  srv.stdout.on("data", d => log += d); srv.stderr.on("data", d => log += d);
  await sleep(1500);
  ok("migration 002 applied at startup", /002-campaign-contract-type/.test(log), log);
  const browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
  const errors = [];
  const newPage = async (ctx) => { const p = await ctx.newPage(); p.on("pageerror", e => errors.push(e.message)); p.on("dialog", d => d.accept()); await p.evaluateOnNewDocument(fs.readFileSync(path.join(HERE, "fakespeech.js"), "utf8")); await p.evaluateOnNewDocument(() => { window.__MC_TEST = true; }); return p; };
  const waitFor = async (page, fn, ms = 6000, arg) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn, arg).catch(() => false)) return true; await sleep(50); } return false; };
  const visible = (page, sel) => page.$eval(sel, e => !e.classList.contains("hidden") && e.offsetParent !== null).catch(() => false);
  try {
    const A = await newPage(await browser.createBrowserContext());
    await A.goto(BASE + "recruteur#admin"); await waitFor(A, () => !document.getElementById("adm-login").classList.contains("hidden"));
    await A.type("#adm-user", "recruteur"); await A.type("#adm-pw", PW); await A.click("#adm-login button");
    await waitFor(A, () => !document.getElementById("adm").classList.contains("hidden"));
    const v1camp = await A.evaluate(async () => (await (await claude.use("db")).doc("campagnes/v1pfe").get()).data());
    ok("v1 campaign migrated to stage_pfe, nothing else changed", v1camp.typeContrat === "stage_pfe" && v1camp.titre === "Stage PFE 2027 (v1)" && v1camp.modeEntretien === "ecrit", JSON.stringify(v1camp));

    /* ---------- campaign editor: type + template + job sheet */
    await A.click('.side a[data-tab="camps"]'); await sleep(300);
    await A.click("#b-newcamp");
    await waitFor(A, () => document.getElementById("ce-ty"));
    const types = await A.$$eval("#ce-ty option", os => os.map(o => o.value));
    ok("contract types offered: stage PFE and CDI only", JSON.stringify(types) === JSON.stringify(["stage_pfe", "cdi"]), types.join(","));
    ok("job sheet hidden for an internship", !(await visible(A, "#ce-lieu")));
    await A.select("#ce-ty", "cdi");
    ok("job sheet fields shown for a CDI", await visible(A, "#ce-lieu") && await visible(A, "#ce-mis"));
    ok("CDI template proposed", await A.$eval("#ce-mo", s => s.options[0]?.textContent) === "CDI consultant (modèle standard)");
    ok("CDI form fields checked by default", JSON.stringify(await A.$$eval("#camp-edit .speccheck input[value=experience], #camp-edit .speccheck input[value=ecole]", is => is.map(i => i.value + ":" + i.checked))) === JSON.stringify(["ecole:false", "experience:true"]));
    await A.type("#ce-t", "Consultant(e) senior stratégie"); await A.type("#ce-lieu", "Tunis (hybride)"); await A.type("#ce-xpr", "3 à 5 ans");
    await A.type("#ce-mis", "Piloter des diagnostics stratégiques\nAnimer des ateliers clients"); await A.type("#ce-pro", "Expérience en conseil\nAnglais professionnel");
    await A.evaluate(() => { document.getElementById("ce-me").value = "ecrit"; });
    await A.evaluate(() => [...document.querySelectorAll("#camp-edit button")].find(b => b.textContent === "Enregistrer").click());
    await waitFor(A, () => __mc.ADM.camps.some(c => c.typeContrat === "cdi"), 6000);
    const cdi = await A.evaluate(() => __mc.ADM.camps.find(c => c.typeContrat === "cdi"));
    ok("CDI campaign saved with a copy of its template", cdi && cdi.modele?.quest?.[0]?.id === "xpconseil" && cdi.modele.grille.some(g => g.id === "experience") && cdi.modele.parts.length === 5, JSON.stringify(cdi?.modele?.nom));
    ok("CDI campaign: job sheet and fields saved", cdi.lieu === "Tunis (hybride)" && /Animer/.test(cdi.missions) && JSON.stringify(cdi.champs) === JSON.stringify(["specialite", "experience", "poste", "preavis"]), JSON.stringify(cdi.champs));
    ok("campaign list shows the contract type", await waitFor(A, () => /Consultant\(e\) senior stratégie\s*CDI/.test(document.getElementById("camp-list").textContent)));

    /* ---------- templates: duplicate, validation, save */
    const dup = await A.evaluate(() => { const c = [...document.querySelectorAll("#modele-list .modele-card")].find(x => /CDI consultant/.test(x.textContent)); [...c.querySelectorAll("button")].find(b => b.textContent === "Dupliquer").click(); return true; });
    await waitFor(A, () => document.getElementById("mo-nom"));
    ok("duplicate opens an editable copy", await A.$eval("#mo-nom", e => e.value) === "CDI consultant (modèle standard) (copie)");
    await A.evaluate(() => { document.getElementById("mo-grille").value = "[{\"id\":\"x\"}]"; });
    await A.evaluate(() => [...document.querySelectorAll("#modele-edit button")].find(b => /Enregistrer/.test(b.textContent)).click());
    ok("invalid template refused with a clear message", await waitFor(A, () => /au moins 3 critères|Critère/.test(document.querySelector("#modele-edit .alert").textContent)));
    await A.evaluate(() => { const g = __mc.modeleOf({ typeContrat: "cdi" }).grille; document.getElementById("mo-grille").value = JSON.stringify(g); document.getElementById("mo-nom").value = "CDI manager"; });
    await A.evaluate(() => [...document.querySelectorAll("#modele-edit button")].find(b => /Enregistrer/.test(b.textContent)).click());
    ok("duplicated template saved", await waitFor(A, () => (__mc.ADM.modeles || []).some(m => m.nom === "CDI manager" && m.type === "cdi"), 6000));
    await A.click("#b-newcamp"); await waitFor(A, () => document.getElementById("ce-ty")); await A.select("#ce-ty", "cdi");
    ok("the saved template can be chosen for a new CDI campaign", (await A.$$eval("#ce-mo option", os => os.map(o => o.textContent))).includes("CDI manager"));
    await A.evaluate(() => [...document.querySelectorAll("#camp-edit button")].find(b => b.textContent === "Annuler").click());

    /* ---------- candidate side: two entries, job page */
    const C = await newPage(await browser.createBrowserContext());
    await C.goto(BASE + "?candidat#accueil"); await sleep(400);
    ok("home: one entry « Découvrir les offres » (4.9.0: no separate PFE button)", await C.evaluate(() => document.querySelectorAll(".cta a").length === 1 && !!document.querySelector('.cta a[href="#offres"]')));
    await C.goto(BASE + "#offres");
    // 4.9.0: « Toutes les offres » disabled; the home page lists every open offer (jobs and internships)
    ok("home « Offres d'emploi » lists the CDI", await waitFor(C, () => /Consultant\(e\) senior stratégie/.test(document.getElementById("ext-offers").textContent), 6000), await C.evaluate(() => document.getElementById("ext-offers").textContent.slice(0, 200)));
    ok("home « Offres d'emploi » lists the internship too", await waitFor(C, () => /Stage PFE 2027/.test(document.getElementById("ext-offers").textContent), 6000));
    ok("the PFE subjects are no longer shown anywhere on the site", await C.evaluate(() => !document.querySelector('a[href="#postuler"],a[href="#stages-pfe"]') && !document.getElementById("v-postuler"))); // 4.9.0: the page itself is gone

    /* apply to the CDI */
    await C.goto(BASE + "#c-" + cdi.id); await waitFor(C, () => !document.getElementById("s-welcome").classList.contains("hidden"));
    await C.click("#k-data"); await C.click("#k-keep"); await C.click("#b-begin");
    await waitFor(C, () => !document.getElementById("s-apply").classList.contains("hidden"));
    ok("CDI form: experience, position, notice shown", await visible(C, "#a-xp") && await visible(C, "#a-poste") && await visible(C, "#a-preavis"));
    ok("CDI form: school, level, PFE subjects hidden", !(await visible(C, "#a-ecole")) && !(await visible(C, "#a-niveau")) && !(await visible(C, "#a-sujets")));
    ok("CDI form: 'Domaine d’expertise'", await C.$eval("#a-spec-lbl", e => e.textContent) === "Domaine d’expertise");
    await C.type("#a-prenom", "Karim"); await C.type("#a-nom", "Test"); await C.type("#a-mail", "karim@example.com");
    await C.click("#b-paste"); await C.type("#a-cvtext", "Consultant en stratégie depuis 4 ans. Diagnostics, business plans, pilotage de projets. Anglais professionnel. Excel, PowerPoint.");
    await C.click("#b-apply");
    ok("missing experience refused", await waitFor(C, () => /expérience/.test(document.getElementById("apply-err").textContent)));
    await C.select("#a-xp", "2 à 5 ans"); await C.type("#a-poste", "Consultant senior"); await C.select("#a-preavis", "2 mois");
    await C.click("#b-apply"); await waitFor(C, () => document.getElementById("ok-title").textContent === "Candidature reçue"); await C.click("#b-next");
    await waitFor(C, () => !document.getElementById("s-quest").classList.contains("hidden"));
    ok("CDI questionnaire", /travaillé dans le conseil/.test(await C.$eval("#quest", e => e.textContent)) && !/durée de stage/.test(await C.$eval("#quest", e => e.textContent)));
    await C.$$eval("#quest .q-block", bs => bs.forEach(b => { const c = b.querySelector(".choices button"); if (c) c.click(); }));
    await C.$eval('#quest input[type="date"]', e => { e.value = "2027-03-01"; e.dispatchEvent(new Event("change")); });
    await C.click("#b-quest"); await waitFor(C, () => document.getElementById("ok-title").textContent === "Présélection terminée"); await C.click("#b-next");
    await waitFor(C, () => !document.getElementById("s-iv-intro").classList.contains("hidden"));
    await C.click("#b-iv");
    ok("CDI interview: first question about the professional background", await waitFor(C, () => /parcours professionnel/.test(document.getElementById("subtitle").textContent), 6000), await C.$eval("#subtitle", e => e.textContent));
    ok("CDI interview: 13 planned questions", await C.evaluate(() => __mc.IV.totalQ === 13 && / \/ 13$/.test(document.getElementById("q-num").textContent)), await C.$eval("#q-num", e => e.textContent));

    /* ---------- recruiter: dashboard, sheet, prompts */
    await A.click('.side a[data-tab="cands"]');
    const typeOpts = await A.$$eval("#f-type option", os => os.map(o => o.textContent));
    ok("dashboard filter by contract type", JSON.stringify(typeOpts) === JSON.stringify(["Tous les contrats", "Stage PFE", "CDI"]), typeOpts.join(","));
    await waitFor(A, () => /Karim/.test(document.getElementById("tbody").textContent), 8000);
    ok("table shows the contract type", await A.evaluate(() => [...document.querySelectorAll("#tbody tr")].some(tr => /Karim/.test(tr.textContent) && /CDI/.test(tr.children[3]?.textContent || ""))));
    await A.select("#f-type", "stage_pfe"); await sleep(200);
    ok("filter 'Stage PFE' hides the CDI candidate", !(await A.$eval("#tbody", e => /Karim/.test(e.textContent))));
    await A.select("#f-type", "cdi"); await sleep(200);
    ok("filter 'CDI' keeps him", await A.$eval("#tbody", e => /Karim/.test(e.textContent)));
    const P = await A.evaluate(() => { const c = __mc.ADM.cands.find(x => x.prenom === "Karim"); const camp = __mc.ADM.camps.find(x => x.id === c.campagneId); return { ev: __mc.evalPrompt(c, camp, true), cv: __mc.cvPrompt(c, camp) }; });
    ok("evaluation prompt: CDI grid and experience first", /poste en CDI/.test(P.ev) && /Pertinence de l’expérience professionnelle/.test(P.ev) && /l’expérience professionnelle démontrée/.test(P.ev) && !/Sujets de PFE/.test(P.ev), P.ev.slice(0, 600));
    ok("anonymised prompt keeps the name out", !/Karim/.test(P.ev) && /2 à 5 ans d’expérience/.test(P.ev));
    ok("CV prompt: experience counts first", /solidité de l’EXPÉRIENCE/.test(P.cv) && /Expérience demandée : 3 à 5 ans/.test(P.cv));
    for (let k = 0; k < 4; k++) { try { await A.click("#tbody tr"); break; } catch { await sleep(300); } }
    ok("sheet: contract type and profile", await waitFor(A, () => /CDI · Consultant senior · 2 à 5 ans d’expérience/.test(document.getElementById("tab-sheet").textContent) && /préavis : 2 mois/.test(document.getElementById("tab-sheet").textContent), 6000));

    /* API: contract type exposed (with an API key) */
    const key = await A.evaluate(async () => (await (await fetch("/api/admin/keys", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ name: "test" }) })).json()).key);
    const api = await (await fetch(BASE + "api/v1/candidates", { headers: { authorization: "Bearer " + key } })).json();
    const k = (api.candidates || api.data || []).find(x => x.first_name === "Karim");
    ok("API: contract type, experience and notice", k && k.campaign.contract_type === "cdi" && k.experience === "2 à 5 ans" && k.notice_period === "2 mois", JSON.stringify(k || api).slice(0, 300));
    ok("no JS errors", errors.length === 0, errors.join(" | "));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  console.log(results.join("\n")); console.log("\n" + results.filter(r => r.startsWith("PASS")).length + "/" + results.length + " passed");
  if (results.some(r => !r.startsWith("PASS"))) console.log("\n--- server log ---\n" + log.slice(-3000));
  await browser.close(); srv.kill();
})();
