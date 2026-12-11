// 9 December 2026: home page, « Toutes les offres » (detailed card), no PFE Book, no « Pondérations », preliminary CV score
// (rules, detail, ranking, correction journaled), « Contacts prioritaires », archiving (sheet and batch), idempotent Odoo import.
// Invented people only. CAPTURES=<folder>: screenshots of the home page, offers, priority contacts and archiving (PC + phone).
const puppeteer = require("puppeteer-core");
const http = require("http"), path = require("path"), fs = require("fs");
const { spawn } = require("child_process");
const { DatabaseSync } = require("node:sqlite");
const APP = path.join(__dirname, ".."), DATA = path.join(__dirname, "lot-ae-data"), PORT = 3165, BASE = `http://localhost:${PORT}`, PW = "MotDePasseTest-2026-long";
const CAP = process.env.CAPTURES || "";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 400) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const imp = (f) => import(require("url").pathToFileURL(path.join(APP, f)).href);
const CVS = {
  901: "Élève ingénieure à l'ENIT, cycle ingénieur en génie industriel, dernière année.\nStage de 4 mois chez Roland Berger : analyse de marché et recommandations pour un client.\nCompétences : Excel, PowerPoint, modélisation financière, études de marché.\nLangues : français courant, anglais courant (TOEIC 900).",
  902: "Licence en gestion, Université de Sousse, 2025.\nStage de 2 mois en agence bancaire, service crédit.\nCompétences : Word, Excel.\nLangues : arabe, français, anglais.\nCentres d'intérêt : sport, lecture, voyages et bénévolat associatif dans une association locale.",
  903: "Master en finance, Dauphine Tunis. Stage de 3 mois dans un fonds d'investissement : due diligence et modélisation.\nAnalyse financière, Excel avancé, PowerPoint.\nLangues : français natif, anglais C1.\nProjet : étude de marché pour une PME exportatrice, recommandations au dirigeant.",
};
(async () => {
  const { enc, dec } = await imp("odoo-xmlrpc.js");
  let browser = null, srv = null, s = null; const errors = [];
  try {
    const APPS = [901, 902, 903].map((id, i) => ({ id, partner_name: ["Ines", "Karim", "Salma"][i] + " Fictif", email_from: `c${id}@exemple.tn`, partner_phone: false, partner_mobile: false, job_id: [7, "Analyste A1"], stage_id: [1, "Initial Qualification"], create_date: `2026-12-0${i + 3} 09:00:00`, write_date: `2026-12-0${i + 3} 09:00:00`, active: true }));
    srv = http.createServer((req, res) => {
      let b = ""; req.on("data", d => b += d); req.on("end", () => {
        const method = /<methodName>([^<]+)<\/methodName>/.exec(b)[1], params = b.split("<param>").slice(1).map(c => dec("<param>" + c));
        const reply = (v) => res.end(`<?xml version="1.0"?><methodResponse><params><param>${enc(v)}</param></params></methodResponse>`);
        if (req.url.endsWith("/common")) return reply(method === "authenticate" ? 6 : { server_version: "13.0" });
        const [, , , model, m, , kw] = params;
        if (model === "hr.applicant" && m === "fields_get") return reply(Object.fromEntries(["partner_name", "email_from", "partner_phone", "partner_mobile", "job_id", "stage_id", "create_date", "write_date", "active"].map(f => [f, { type: "char" }])));
        if (model === "hr.applicant" && m === "search_read") return reply(APPS.map(r => Object.fromEntries(Object.entries(r).filter(([k]) => k === "id" || kw.fields.includes(k)))));
        reply([]);
      });
    }).listen(0);
    fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(DATA);
    s = spawn(process.execPath, [path.join(APP, "server.js")], { cwd: APP, env: { ...process.env, DATA_DIR: DATA, ADMIN_PASSWORD: PW, ADMIN_USER: "recruteur", ANTHROPIC_API_KEY: "", COOKIE_SECURE: "false", PORT: String(PORT), PIPELINE_V2_ENABLED: "true", INTERVIEWERS_ENABLED: "false",
      ODOO_ENABLED: "", ODOO_DEPUIS: "", ODOO_URL: `http://localhost:${srv.address().port}`, ODOO_DB: "matine", ODOO_USER: "tech", ODOO_PASSWORD: "x", ODOO_SYNC_SINCE: "2026-11-20", ODOO_SYNC_ENABLED: "false", KANBAN_ENABLED: "false", CANDIDAT_LIEN_SEUL_ENABLED: "true", PFE_BOOK_ENABLED: "true" } });
    for (let i = 0; i < 60; i++) { await sleep(250); if (await fetch(BASE + "/health").then(r => r.ok).catch(() => false)) break; }
    const x0 = await fetch(BASE + "/api/login", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ user: "recruteur", password: PW }) });
    const H = { cookie: x0.headers.get("set-cookie").split(";")[0], "content-type": "application/json", "x-mc": "1" };
    const api = async (p, m = "GET", b) => { const r = await fetch(BASE + p, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, j: await r.json().catch(() => null) }; };
    const dbw = () => new DatabaseSync(path.join(DATA, "recrutement.sqlite"));

    /* ---- idempotent import from Odoo */
    const s1 = (await api("/api/admin/odoo/sync", "POST", { limite: 10 })).j;
    const n1 = (() => { const d = dbw(); const n = d.prepare("SELECT COUNT(*) AS n FROM docs WHERE path GLOB 'dossiers/*/c/*' AND path NOT GLOB 'dossiers/*/c/*/*'").get().n; d.close(); return n; })();
    const s2 = (await api("/api/admin/odoo/sync", "POST", { limite: 10 })).j;
    const n2 = (() => { const d = dbw(); const n = d.prepare("SELECT COUNT(*) AS n FROM docs WHERE path GLOB 'dossiers/*/c/*' AND path NOT GLOB 'dossiers/*/c/*/*'").get().n; d.close(); return n; })();
    ok("import Odoo : 3 candidatures reçues", n1 === 3, JSON.stringify(s1).slice(0, 200));
    ok("import Odoo idempotent : un second passage ne crée aucun dossier", n2 === 3, JSON.stringify(s2).slice(0, 200));
    // the CVs (the fake Odoo sends no PDF): written as the synchronisation would
    const keyOf = {}; { const d = dbw(); for (const id of [901, 902, 903]) { const r = d.prepare("SELECT path, data FROM docs WHERE path GLOB 'dossiers/*/c/*' AND json_extract(data, '$.odooId') = ?").get(id); const x = JSON.parse(r.data); x.cvTexte = CVS[id]; d.prepare("UPDATE docs SET data = ? WHERE path = ?").run(JSON.stringify(x), r.path); keyOf[id] = r.path.split("/")[1] + "__" + r.path.split("/")[3]; } d.close(); }

    /* ---- preliminary score */
    let C = (await api("/api/admin/contacts")).j;
    const sc = (id) => C.items.find(x => x.key === keyOf[id]);
    ok("score préliminaire : calculé pour chaque dossier, 5 critères notés (30, 25, 15, 20, 10)", [901, 902, 903].every(id => sc(id)?.criteres?.length === 5) && sc(901).criteres.map(k => k.max).join(",") === "30,25,15,20,10", JSON.stringify(sc(901)?.criteres?.map(k => k.max)));
    ok("détail : école cœur de cible (ENIT) 30/30, Roland Berger 25/25, ingénieur 15/15, français et anglais courants 9/10", (() => { const k = Object.fromEntries(sc(901).criteres.map(x => [x.id, x.points])); return k.ecole === 30 && k.conseil === 25 && k.diplome === 15 && k.langues === 9; })(), JSON.stringify(sc(901).criteres));
    ok("détail : chaque critère a son motif ; l'extrait du CV appuie l'école", sc(901).criteres.every(k => k.motif) && /ENIT/.test(sc(901).criteres[0].extrait));
    ok("classement : ENIT + Roland Berger > fonds d'investissement > licence sans conseil", sc(901).score > sc(903).score && sc(903).score > sc(902).score && sc(902).score < 40, [sc(901).score, sc(903).score, sc(902).score].join(" > "));
    ok("le score ne rejette personne : aucun statut ni avis modifié", (() => { const d = dbw(); const n = d.prepare("SELECT COUNT(*) AS n FROM avis_cv WHERE valide IS NOT NULL").get().n; d.close(); return n === 0; })());
    // correction
    ok("correction sans motif : refusée", (await api("/api/admin/contacts/corriger", "POST", { key: keyOf[902], score: 55 })).status === 400);
    ok("correction hors bornes : refusée", (await api("/api/admin/contacts/corriger", "POST", { key: keyOf[902], score: 140, motif: "x" })).status === 400);
    const r = await api("/api/admin/contacts/corriger", "POST", { key: keyOf[902], score: 55, motif: "expérience bancaire pertinente pour le poste" });
    C = (await api("/api/admin/contacts")).j;
    ok("correction : score 55 (calculé gardé), notée au journal", r.status === 200 && sc(902).score === 55 && sc(902).calcule < 40 && (() => { const d = dbw(); const n = d.prepare("SELECT COUNT(*) AS n FROM journal_ecritures WHERE outil = 'score_cv' AND resume LIKE '%→ 55/100%'").get().n; d.close(); return n === 1; })());

    // school tiers (9 December 2026): IHEC Carthage, TBS, ENIT 30; other core-target schools 24
    { const { scoreCv } = await imp("score-cv.js"), { loadReferentiels } = await imp("avis-cv.js"), REF = loadReferentiels(null);
      const tail = "\nStage de 3 mois en entreprise industrielle, analyse des coûts.\nCompétences : Excel, PowerPoint.\nLangues : français courant, anglais courant.\nProjet de fin d'études sur la logistique et l'optimisation des flux.";
      const pts = (l) => scoreCv({ texte: l + tail }, REF).criteres[0].points;
      ok("école : IHEC Carthage, TBS et ENIT 30/30 ; INSAT et SUP'COM (cœur de cible) 24/30", pts("Diplômé de l'IHEC Carthage, master.") === 30 && pts("Étudiant à TBS (Tunis Business School).") === 30 && pts("Élève ingénieur à l'ENIT.") === 30 && pts("Élève ingénieur à l'INSAT.") === 24 && pts("Élève ingénieur à SUP COM.") === 24); }

    /* ---- the pages */
    browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox"] });
    const waitFor = async (page, fn, ms = 10000, arg) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn, arg).catch(() => false)) return true; await sleep(120); } return false; };
    const shot = async (pg, name) => { if (CAP) { fs.mkdirSync(CAP, { recursive: true }); await sleep(900); /* the view fades in */ await pg.screenshot({ path: path.join(CAP, name + ".png"), fullPage: true }); } };
    const pc = await (await browser.createBrowserContext()).newPage(); pc.on("pageerror", e => errors.push(e.message)); await pc.setViewport({ width: 1366, height: 900 });
    await pc.goto(BASE + "/#accueil");
    ok("accueil : titre « Plateforme de recrutement Matine Consulting »", await waitFor(pc, () => /^Plateforme de recrutement Matine Consulting$/.test(document.querySelector("#v-accueil h1").textContent.trim())));
    ok("accueil : sous-titre demandé", await pc.evaluate(() => document.querySelector("#v-accueil .lede").textContent.trim() === "Stages, postes d’Analyst et de consultant. Choisissez une offre, déposez votre CV, puis passez un entretien avec Lina et un test de raisonnement."));
    ok("accueil : aucun sous-titre sous les titres de section", await pc.evaluate(() => [...document.querySelectorAll("#v-accueil section.band h2")].every(h => !(h.nextElementSibling?.tagName === "P" && h.nextElementSibling.classList.contains("muted")))));
    ok("accueil : rien sous la section « Offres d'emploi » (ni pondération, ni seuils)", await pc.evaluate(() => { const S = [...document.querySelectorAll("#v-accueil section")]; return /Offres d’emploi/.test(S.at(-1).querySelector("h2")?.textContent || "") && !document.getElementById("vit-weights") && !/pondérée par poste|Trois issues possibles/.test(document.getElementById("v-accueil").textContent); }));
    ok("accueil : plus de PFE Book ni de bouton « Postuler à un stage PFE »", await pc.evaluate(() => !/PFE Book|Postuler à un stage PFE/.test(document.body.innerText)));
    await shot(pc, "1-accueil-ordinateur");
    await pc.evaluate(() => document.getElementById("cta-offres").click());
    // « Toutes les offres » disabled: the button goes down to the « Offres d'emploi » section of the home page
    ok("« Découvrir les offres » descend à la section « Offres d'emploi » de l'accueil", await waitFor(pc, () => location.hash === "#accueil" && document.getElementById("v-accueil").classList.contains("on") && scrollY > 300 && document.getElementById("offres-emploi").getBoundingClientRect().top < innerHeight / 2)); // the section is the last of the page: it stops lower than the top
    ok("page « Toutes les offres » désactivée : ni page, ni menu", await pc.evaluate(() => !document.getElementById("v-offres") && !document.getElementById("jobs") && /^\s*Accueil\s*$/.test(document.querySelector("header nav").textContent.replace(/\s+/g, " "))));
    await pc.goto(BASE + "/#offres");
    ok("ancienne adresse #offres : l'accueil, section « Offres d'emploi »", await waitFor(pc, () => location.hash === "#accueil" && document.getElementById("v-accueil").classList.contains("on")));
    await pc.goto(BASE + "/#accueil"); await waitFor(pc, () => document.querySelectorAll("#ext-offers a").length > 0);
    // the home page leads straight to the offer on the careers site (Analyst included)
    ok("accueil : chaque offre (Analyst, stage) mène directement à sa page sur mymatine.com", await pc.evaluate(() => { const A = [...document.querySelectorAll("#hero-offers a, #ext-offers a")]; return A.length >= 4 && A.every(a => a.href.startsWith("https://mymatine.com/jobs/detail/") && a.target === "_blank") && A.some(a => /Analyst/.test(a.textContent) && a.href === "https://mymatine.com/jobs/detail/analyste-1-35"); }), await pc.evaluate(() => [...document.querySelectorAll("#hero-offers a, #ext-offers a")].map(a => a.getAttribute("href")).join(" ")));
    // phone
    const pm = await (await browser.createBrowserContext()).newPage(); pm.on("pageerror", e => errors.push(e.message)); await pm.setViewport({ width: 390, height: 844, isMobile: true });
    await pm.goto(BASE + "/#accueil"); await waitFor(pm, () => document.querySelectorAll("#hero-offers a").length > 0);
    ok("téléphone : accueil sans défilement horizontal", await pm.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    await shot(pm, "3-accueil-telephone");

    /* recruiter */
    const pg = await (await browser.createBrowserContext()).newPage(); pg.on("pageerror", e => errors.push(e.message)); pg.on("dialog", d => d.accept()); await pg.setViewport({ width: 1366, height: 900 });
    await pg.evaluateOnNewDocument(() => { window.__MC_TEST = true; });
    await pg.setCookie({ name: H.cookie.split("=")[0], value: H.cookie.split("=")[1], url: BASE + "/" });
    await pg.goto(BASE + "/recruteur#admin/contacts");
    ok("onglet « Contacts prioritaires » : les 3 dossiers classés par score (55 corrigé, puis…)", await waitFor(pg, () => document.querySelectorAll("#ct-table tr[data-key]").length === 3, 15000), await pg.evaluate(() => document.getElementById("contacts-box")?.innerText.slice(0, 300)));
    const order = await pg.evaluate(() => [...document.querySelectorAll("#ct-table tr[data-key]")].map(r => r.dataset.key));
    ok("classement décroissant : ENIT/Roland Berger en tête", order[0] === keyOf[901], JSON.stringify(order));
    ok("détail du calcul disponible sur chaque ligne", await pg.evaluate(() => [...document.querySelectorAll("#ct-table tr[data-key]")].every(r => r.querySelector("details .score-detail"))));
    await pg.select("#ct-origine", "plateforme");
    ok("filtre origine « Plateforme » : aucun dossier (tous reçus d'Odoo)", await waitFor(pg, () => /Aucun dossier dans cette liste/.test(document.getElementById("contacts-box").textContent)));
    await pg.select("#ct-origine", "odoo"); await waitFor(pg, () => document.querySelectorAll("#ct-table tr[data-key]").length === 3);
    await pg.$eval("#ct-score-min", el => { el.value = "50"; el.dispatchEvent(new Event("change", { bubbles: true })); });
    await pg.waitForSelector("#ct-score-max");
    await pg.$eval("#ct-score-max", el => { el.value = "60"; el.dispatchEvent(new Event("change", { bubbles: true })); });
    ok("filtre score inclusif de 50 à 60 : conserve le score corrigé à 55", await waitFor(pg, k => [...document.querySelectorAll("#ct-table tr[data-key]")].map(r => r.dataset.key).join() === k, 10000, keyOf[902]), JSON.stringify(await pg.evaluate(() => ({ min: document.getElementById("ct-score-min")?.value, max: document.getElementById("ct-score-max")?.value, rows: [...document.querySelectorAll("#ct-table tr[data-key]")].map(r => r.dataset.key), text: document.getElementById("contacts-box")?.innerText.slice(0, 180) }))));
    await pg.$eval("#ct-score-min", el => { el.value = ""; el.dispatchEvent(new Event("change", { bubbles: true })); });
    await pg.waitForSelector("#ct-score-max");
    await pg.$eval("#ct-score-max", el => { el.value = ""; el.dispatchEvent(new Event("change", { bubbles: true })); });
    await waitFor(pg, () => document.querySelectorAll("#ct-table tr[data-key]").length === 3);
    await shot(pg, "5-contacts-prioritaires-ordinateur");
    // batch archiving
    await pg.evaluate((k) => { const cb = document.querySelector(`#ct-table tr[data-key="${k}"] input[type=checkbox]`); cb.click(); }, keyOf[902]);
    await pg.evaluate(() => document.getElementById("ct-archiver").click());
    ok("archivage en lot : le dossier disparaît de la liste par défaut", await waitFor(pg, () => document.querySelectorAll("#ct-table tr[data-key]").length === 2));
    await pg.select("#ct-arch", "1");
    ok("filtre « Archivés » : le dossier archivé s'y retrouve", await waitFor(pg, (k) => [...document.querySelectorAll("#ct-table tr[data-key]")].map(r => r.dataset.key).join() === k, 8000, keyOf[902]));
    await shot(pg, "6-archives-ordinateur");
    { const d = dbw(); ok("archivé, jamais supprimé ; noté au journal", d.prepare("SELECT COUNT(*) AS n FROM archives WHERE key = ?").get(keyOf[902]).n === 1 && d.prepare("SELECT COUNT(*) AS n FROM docs WHERE path = ?").get(`dossiers/${keyOf[902].split("__")[0]}/c/${keyOf[902].split("__")[1]}`).n === 1 && d.prepare("SELECT COUNT(*) AS n FROM journal_ecritures WHERE outil = 'archivage'").get().n === 1); d.close(); }
    await pg.goto(BASE + "/recruteur#admin/cands"); await waitFor(pg, () => window.__mc?.ADM.cands.length >= 3 && window.__mc.ADM.archives);
    ok("liste des candidats : le dossier archivé est masqué par défaut", await waitFor(pg, () => document.querySelectorAll("#tbody tr").length === 2));
    await pg.select("#f-arch", "1");
    ok("liste des candidats : filtre « Archivés »", await waitFor(pg, () => document.querySelectorAll("#tbody tr").length === 1));
    // sheet: score card, unarchive
    await pg.evaluate((k) => { const c = __mc.ADM.cands.find(x => x.key === k); __mc.openSheet(c.id); }, keyOf[902]);
    ok("fiche : carte « Score préliminaire du CV » (55 / 100 corrigé, détail, motif)", await waitFor(pg, () => { const k = document.getElementById("score-card"); return k && /55 \/ 100/.test(k.textContent) && /corrigé par/.test(k.textContent) && k.querySelectorAll(".score-detail tr").length === 6; }), await pg.evaluate(() => document.getElementById("score-card")?.innerText.slice(0, 300)));
    await pg.evaluate(() => document.getElementById("sheet-archiver").click());
    ok("fiche : « Désarchiver »", await waitFor(pg, () => document.getElementById("sheet-archiver")?.textContent === "Archiver"));
    { const d = dbw(); ok("désarchivé ; noté au journal", d.prepare("SELECT COUNT(*) AS n FROM archives").get().n === 0 && d.prepare("SELECT COUNT(*) AS n FROM journal_ecritures WHERE outil = 'desarchivage'").get().n === 1); d.close(); }
    // the phone views of the recruiter lists
    const pr = await (await browser.createBrowserContext()).newPage(); pr.on("pageerror", e => errors.push(e.message)); await pr.setViewport({ width: 390, height: 844, isMobile: true });
    await pr.setCookie({ name: H.cookie.split("=")[0], value: H.cookie.split("=")[1], url: BASE + "/" });
    await pr.goto(BASE + "/recruteur#admin/contacts"); await waitFor(pr, () => document.querySelectorAll("#ct-table tr[data-key]").length === 3, 15000);
    ok("téléphone : « Contacts prioritaires » sans défilement horizontal de la page", await pr.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), await pr.evaluate(() => document.documentElement.scrollWidth));
    await shot(pr, "7-contacts-prioritaires-telephone");
    /* no « Pondérations » any more; existing scores unchanged */
    await pg.goto(BASE + "/recruteur#admin/camps"); await waitFor(pg, () => !document.getElementById("adm").classList.contains("hidden"));
    ok("campagnes : plus de « Pondération » affichée", await waitFor(pg, () => document.getElementById("tab-camps") && !/Pondération/.test(document.getElementById("tab-camps").textContent)));
    const w = await pg.evaluate(() => { const camp = { poids: { cv: 40, formation: 10, questionnaire: 10, entretien: 20, logique: 20 } }; return JSON.stringify([__mc.W ? __mc.W(camp) : null]); }).catch(() => "null");
    ok("poids enregistrés d'une campagne gardés tels quels (scores inchangés)", fs.readFileSync(path.join(APP, "Matine Consulting · Recrutement IA.html"), "utf8").includes("const poids = { ...W(v) };"));
    ok("pas d'erreur JavaScript", errors.length === 0, errors.join(" | "));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  if (browser) await browser.close(); if (s) s.kill(); if (srv) srv.close();
  console.log(results.join("\n")); console.log("\n" + results.filter(x => x.startsWith("PASS")).length + "/" + results.length + " passed");
})();
