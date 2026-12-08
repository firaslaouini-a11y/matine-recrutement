// Lot 2: opinion on the CV (proposed by the platform, validated by the recruiter) and archive of the interviewers.
// Part 1, in process: the rule decided on 7 December 2026 on invented CVs (school, consulting or fund, foreign school,
// ambiguous, unreadable). Part 2, the server: opinion proposed at once for an Odoo applicant, kept apart from the dossier
// (never readable by the candidate), validation one by one and in a batch with history and journal, « à vérifier » cannot
// be confirmed blindly, erasure removes it; INTERVIEWERS_ENABLED=false closes the interviewer routes; the page.
const puppeteer = require("puppeteer-core");
const http = require("http"), path = require("path"), fs = require("fs");
const { spawn } = require("child_process");
const { DatabaseSync } = require("node:sqlite");
const APP = path.join(__dirname, ".."), DATA = path.join(__dirname, "lot-u-data");
const PORT = 3141, BASE = `http://localhost:${PORT}`, PW = "MotDePasseTest-2026-long";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 400) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const imp = (f) => import(require("url").pathToFileURL(path.join(APP, f)).href);
const PAD = "\nCompetences : Excel, Power BI, SQL, gestion de projet, communication, travail en equipe, anglais courant, francais courant.\nCentres d interet : lecture, sport, benevolat associatif.\nLangues : arabe langue maternelle, francais et anglais courants, notions d italien.";

function pdfWith(lines) {
  const content = "BT /F1 11 Tf 50 800 Td 14 TL " + lines.map(l => `(${l.replace(/[()\\]/g, "")}) Tj T*`).join(" ") + " ET";
  const objs = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
    `<</Length ${content.length}>>\nstream\n${content}\nendstream`, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"];
  let out = "%PDF-1.4\n"; const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length; out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, "0") + " 00000 n \n").join("") + `trailer\n<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

(async () => {
  const { avisCv, loadReferentiels } = await imp("avis-cv.js");
  const { enc, dec } = await imp("odoo-xmlrpc.js");
  let browser = null, s = null, srv = null;
  try {
    // ================= part 1: the rule
    const ref = loadReferentiels(null);
    const A = (t, odoo) => avisCv({ texte: t + PAD, odoo }, ref);
    let a = A("Formation\nDiplome d ingenieur, Ecole Nationale d'Ingénieurs de Tunis (2021-2024)");
    ok("ENIT en toutes lettres : éligible (règle 1), raison et extrait", a.statut === "eligible" && a.regle === 1 && /ENIT/.test(a.raison) && /Ingénieurs de Tunis/.test(a.preuves[0].extrait), JSON.stringify(a));
    ok("sigle seul (ENIT, Tunis) : éligible", A("2020-2023 : Cycle ingenieur, ENIT, Tunis").statut === "eligible");
    ok("autres écoles d'ingénieurs publiques (INSAT, SUP'COM, ENSI, EPT, ENISo) : éligibles", ["Ingenieur INSAT 2024", "Diplome SUP'COM", "Ingenieur ENSI en informatique", "Ecole Polytechnique de Tunisie, ingenieur", "Cycle ingenieur ENISo"].every(t => A(t).regle === 1));
    ok("cœur de cible (EPT, SUP'COM, ENIT, ESSAI, INSAT, ENSI, TBS, IHEC Carthage, ENSIT, ENIS, ENIM) : priorité 1", ["Ecole Polytechnique de Tunisie", "Diplome SUP'COM", "Ingenieur ENIT", "Diplome ESSAI", "Ingenieur INSAT", "Ingenieur ENSI", "Bachelor, Tunis Business School", "Master IHEC Carthage", "Ingenieur ENSIT", "Ingenieur ENIS", "Ingenieur ENIM"].every(t => { const a = A(t); return a.priorite === 1 && a.niveauEcole === "coeur" && /cœur de cible/.test(a.raison); }));
    ok("liste complémentaire (ENISo, ENIG, ENIB…) : priorité 2", ["Cycle ingenieur ENISo", "Ingenieur ENIG", "Ingenieur ENIB"].every(t => { const a = A(t); return a.priorite === 2 && a.niveauEcole === "complementaire"; }));
    ok("INAT : hors critères (plus reconnue)", A("Ingenieur agronome INAT").statut === "non_eligible");
    { const { scoreCandidate } = await imp("scoring.js"), ev = { cv: { adequation: 80, formation_experience: 70 }, eval: { entretienScore: 75 } }, camp = { poids: { cv: 20, formation: 15, questionnaire: 10, entretien: 35, logique: 20 } };
      const o = scoreCandidate({ source: "odoo" }, ev, camp, null), p = scoreCandidate({}, ev, camp, null);
      ok("score côté serveur (API, MCP) : questionnaire sans objet pour une candidature Odoo, comme sur la fiche", !o.missing.includes("questionnaire") && o.missing.join() === "logique" && p.missing.includes("questionnaire"), JSON.stringify({ o: o.missing, p: p.missing })); }
    ok("classement : cœur (1) < complémentaire (2) < conseil (3) < étranger (4) < à vérifier (5) < non éligible (6)", A("Ingenieur ENIT").priorite < A("Ingenieur ENIG").priorite && A("Ingenieur ENIG").priorite < A("Licence ISG Tunis\nStage chez KPMG").priorite && A("Licence ISG Tunis\nStage chez KPMG").priorite < A("Master ESCP Business School, Paris").priorite && A("Master ESCP Business School, Paris").priorite < A("Licence IHEC").priorite && A("Licence IHEC").priorite < A("Licence ISG Tunis").priorite);
    ok("TBS et IHEC Carthage (dite IHEC Tunis) : éligibles", A("Bachelor, Tunis Business School").regle === 1 && A("Master, IHEC Carthage").regle === 1 && A("Licence IHEC Tunis").regle === 1);
    ok("IHEC sans ville : à vérifier", A("Licence en finance, IHEC (2019-2022)").statut === "a_verifier");
    ok("IHEC Sousse : hors des critères (non éligible)", A("Licence en finance, IHEC Sousse").statut === "non_eligible");
    ok("ENSI ne se confond pas avec ENSIT, ni ENIG avec ENIGa (sigles en mot entier)", /ENSIT/.test(A("Ingenieur ENSIT, Tunis").raison) && !/ENSI \(/.test(A("Ingenieur ENSIT, Tunis").raison) && /ENIGa/.test(A("Ingenieur ENIGa").raison));
    a = A("Licence ISG Tunis\nStage de 6 mois chez Deloitte, mission de conseil en organisation");
    ok("stage chez un cabinet de la liste : éligible (règle 2)", a.statut === "eligible" && a.regle === 2 && /Deloitte/.test(a.raison), JSON.stringify(a));
    ok("fonds d'investissement (liste ou « private equity ») : éligible (règle 2)", A("Master FSEG\nAnalyste stagiaire chez AfricInvest").regle === 2 && A("Master FSEG\nAnalyste en private equity").regle === 2);
    ok("Odoo « expérience en consulting » > 0 : éligible (règle 2)", A("Licence en gestion, ISG Tunis", { anneesConseil: 2 }).regle === 2);
    ok("école étrangère de la liste (ESCP) : éligible (règle 3)", A("Master in Management, ESCP Business School, Paris").regle === 3);
    ok("université dans une ville étrangère (Montréal, Canada) : éligible (règle 3)", A("Master Finance, Universite de Montreal, Canada").regle === 3);
    ok("simple mention « consultant » : à vérifier", A("Licence ISG Tunis\nConsultant junior SAP chez un integrateur").statut === "a_verifier");
    ok("aucun critère : non éligible, avec la raison", /ni conseil/.test(A("Licence en gestion, ISG Tunis (2019-2022)\nStage commercial dans une banque").raison) && A("Licence en gestion, ISG Tunis").statut === "non_eligible");
    ok("CV illisible ou absent : à vérifier (jamais non éligible)", avisCv({ texte: "" }, ref).statut === "a_verifier" && avisCv({ texte: "application" }, ref).statut === "a_verifier");
    ok("ordre de la règle : école reconnue d'abord, même avec du conseil", A("Ingenieur ENIT\nStage chez KPMG").regle === 1);
    a = A("Licence ISG Tunis\nStage de 6 mois chez Deloitte, mission de conseil en organisation");
    ok("les 3 conditions sont toujours examinées : école non, conseil oui (Deloitte, avec l'extrait), étranger non", a.criteres.length === 3 && a.criteres[0].etat === "non" && /ISG/.test(a.criteres[0].detail) && a.criteres[1].etat === "oui" && /Deloitte/.test(a.criteres[1].detail) && /Deloitte/.test(a.criteres[1].extrait) && a.criteres[2].etat === "non", JSON.stringify(a.criteres));
    a = A("Ingenieur ENIT\nStage chez KPMG\nEchange a l Universite de Montreal, Canada");
    ok("plusieurs conditions remplies : toutes affichées (école, conseil, étranger)", a.criteres.every(k => k.etat === "oui"), JSON.stringify(a.criteres.map(k => k.etat)));
    ok("CV illisible : conditions « inconnues »", avisCv({ texte: "" }, ref).criteres.every(k => k.etat === "inconnu"));

    // ================= part 2: the server, with an Odoo applicant
    const APPS = [{ id: 301, partner_name: "Lina Testeuse", email_from: "lina.t@exemple.tn", partner_phone: false, partner_mobile: false, job_id: [7, "Analyste A1"], stage_id: [1, "Initial Qualification"], create_date: "2026-12-05 09:00:00", write_date: "2026-12-05 09:00:00", active: true },
                  { id: 302, partner_name: "Omar Essai", email_from: "omar.e@exemple.tn", partner_phone: false, partner_mobile: false, job_id: [7, "Analyste A1"], stage_id: [1, "Initial Qualification"], create_date: "2026-12-05 09:10:00", write_date: "2026-12-05 09:10:00", active: true }];
    const ATT = [{ id: 9301, res_id: 301, data: pdfWith(["Lina Testeuse", "Cycle ingenieur, Ecole Nationale d Ingenieurs de Sfax ENIS, 2021-2024.", "Stage en analyse de donnees, Power BI, SQL, Python, anglais courant.", "Projet de fin d etudes sur la prevision de la demande, gestion de projet agile."]) },
                 { id: 9302, res_id: 302, data: pdfWith(["Omar Essai", "Licence en gestion, Institut superieur de gestion, ISG Tunis, 2019-2022.", "Stage commercial dans une agence bancaire, relation client, ventes.", "Excel, Word, anglais intermediaire, permis B, sport et lecture."]) }];
    srv = http.createServer((req, res) => {
      let b = ""; req.on("data", d => b += d); req.on("end", () => {
        const method = /<methodName>([^<]+)<\/methodName>/.exec(b)[1], params = b.split("<param>").slice(1).map(c => dec("<param>" + c));
        const reply = (v) => res.end(`<?xml version="1.0"?><methodResponse><params><param>${enc(v)}</param></params></methodResponse>`);
        if (req.url.endsWith("/common")) return reply(method === "authenticate" ? 6 : { server_version: "13.0" });
        const [, , , model, m, args, kw] = params;
        if (model === "hr.applicant" && m === "fields_get") return reply(Object.fromEntries(["partner_name", "email_from", "partner_phone", "partner_mobile", "job_id", "stage_id", "create_date", "write_date", "active"].map(f => [f, { type: "char" }])));
        if (model === "hr.applicant" && m === "search_read") { const ids = args[0].find(d => d[0] === "id" && d[1] === "in"); return reply(APPS.filter(r => !ids || ids[2].includes(r.id)).map(r => Object.fromEntries(Object.entries(r).filter(([k]) => k === "id" || kw.fields.includes(k))))); }
        if (model === "ir.attachment" && m === "search_read") { const rid = args[0].find(d => d[0] === "res_id")[2]; return reply(ATT.filter(a => a.res_id === rid).map(a => ({ id: a.id, name: "CV.pdf", file_size: a.data.length }))); }
        if (model === "ir.attachment" && m === "read") { const a = ATT.find(x => x.id === args[0][0]); return reply([{ id: a.id, datas: a.data.toString("base64"), index_content: "application" }]); }
        reply([]);
      });
    }).listen(0);
    fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(DATA);
    const ENV = { ...process.env, DATA_DIR: DATA, ADMIN_PASSWORD: PW, ADMIN_USER: "recruteur", ANTHROPIC_API_KEY: "", COOKIE_SECURE: "false", PORT: String(PORT), PIPELINE_V2_ENABLED: "true", INTERVIEWERS_ENABLED: "false",
      ODOO_ENABLED: "", ODOO_DEPUIS: "", ODOO_URL: `http://localhost:${srv.address().port}`, ODOO_DB: "matine", ODOO_USER: "tech", ODOO_PASSWORD: "x", ODOO_SYNC_SINCE: "2026-12-01", ODOO_SYNC_MINUTES: "60", ODOO_SYNC_ENABLED: "false" };
    s = spawn(process.execPath, [path.join(APP, "server.js")], { cwd: APP, env: ENV }); for (let i = 0; i < 60; i++) { await sleep(250); if (await fetch(BASE + "/health").then(r => r.ok).catch(() => false)) break; } s.kill(); await sleep(500);
    { const w = new DatabaseSync(path.join(DATA, "recrutement.sqlite")); w.prepare("INSERT OR REPLACE INTO docs(path, parent, data, updated) VALUES(?, 'campagnes', ?, ?)").run("campagnes/campU", JSON.stringify({ titre: "Analyste A1 (test)", typeContrat: "cdi", active: true }), Date.now()); w.close(); }
    s = spawn(process.execPath, [path.join(APP, "server.js")], { cwd: APP, env: ENV }); for (let i = 0; i < 60; i++) { await sleep(250); if (await fetch(BASE + "/health").then(r => r.ok).catch(() => false)) break; }
    const login = async () => { const x = await fetch(BASE + "/api/login", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ user: "recruteur", password: PW }) }); return { cookie: x.headers.get("set-cookie").split(";")[0], "content-type": "application/json", "x-mc": "1" }; };
    const H = await login();
    const api = async (p, m = "GET", b, h = H) => { const x = await fetch(BASE + p, { method: m, headers: h, body: b ? JSON.stringify(b) : undefined }); return { status: x.status, j: await x.json().catch(() => null) }; };

    ok("archivage : routes intervieweur fermées (INTERVIEWERS_ENABLED=false)", (await api("/api/admin/interviewers")).status === 404 && (await api("/api/int/me")).status === 404);
    ok("archivage : le pipeline reste ouvert", (await api("/api/admin/pipeline")).status === 200);
    ok("avis : réservé au recruteur", (await api("/api/admin/avis", "GET", null, { "x-mc": "1" })).status === 401);
    await api("/api/admin/odoo/postes", "PUT", { job_id: 7, campagne: "campU" });
    const lot = (await api("/api/admin/odoo/sync", "POST", { limite: 2 })).j;
    ok("2 candidatures reçues d'Odoo", lot.ok && lot.importes === 2, JSON.stringify(lot));
    const kL = lot.recues.find(x => x.odooId === 301).key, kO = lot.recues.find(x => x.odooId === 302).key;
    let db = new DatabaseSync(path.join(DATA, "recrutement.sqlite"), { readOnly: true });
    const rowL = db.prepare("SELECT propose FROM avis_cv WHERE key = ?").get(kL);
    ok("avis proposé dès la réception (sans ouvrir la page) : ENIS → éligible", rowL && JSON.parse(rowL.propose).statut === "eligible" && /ENIS/.test(JSON.parse(rowL.propose).raison), rowL?.propose);
    const dossierL = db.prepare("SELECT data FROM docs WHERE path = ?").get(`dossiers/${kL.split("__")[0]}/c/campU`).data;
    ok("l'avis n'est PAS dans le dossier (le candidat ne peut pas le lire)", !/avis|eligible|ENIS \(/.test(JSON.stringify(JSON.parse(dossierL).avis || "")) && !("avis" in JSON.parse(dossierL)));
    db.close();
    let L = (await api("/api/admin/avis")).j;
    const iL = L.items.find(x => x.key === kL), iO = L.items.find(x => x.key === kO);
    ok("liste des avis : 2 dossiers, Lina éligible, Omar non éligible, à valider", iL?.propose.statut === "eligible" && iO?.propose.statut === "non_eligible" && !iL.valide && !iO.valide, JSON.stringify(L.items.map(x => [x.propose?.statut, x.valide])));
    ok("référentiels annoncés (écoles reconnues, cabinets et fonds)", L.referentiels.ecoles.reconnues.length === 19 && !L.referentiels.ecoles.reconnues.some(n => /INAT/.test(n)) && L.referentiels.structures.n >= 40 && /fonds/.test(L.referentiels.regle) && /cœur de cible/.test(L.referentiels.regle), JSON.stringify(L.referentiels).slice(0, 200));
    ok("validation : statut inconnu refusé", (await api("/api/admin/avis/valider", "POST", { keys: [kL], statut: "peut-etre" })).status === 400);
    let v = (await api("/api/admin/avis/valider", "POST", { keys: [kL, kO] })).j;
    ok("validation par lot : avis proposés confirmés tous les deux", v.ok && v.valides === 2, JSON.stringify(v));
    v = (await api("/api/admin/avis/valider", "POST", { keys: [kO], statut: "eligible", motif: "Stage de conseil vérifié en entretien téléphonique" })).j;
    ok("correction d'un avis avec motif", v.ok && v.resultats[0].valide === "eligible" && v.resultats[0].de === "non_eligible");
    const one = (await api("/api/admin/avis?key=" + kO)).j;
    ok("historique de l'avis : qui, quand, ancien et nouveau, motif", one.historique.length === 2 && one.historique[1].de === "non_eligible" && one.historique[1].vers === "eligible" && one.historique[1].par === "recruteur" && /conseil vérifié/.test(one.historique[1].motif), JSON.stringify(one.historique));
    db = new DatabaseSync(path.join(DATA, "recrutement.sqlite"), { readOnly: true });
    const jr = db.prepare("SELECT * FROM journal_ecritures").all().filter(r => /avis sur le CV/.test(JSON.stringify(r)));
    ok("journal : une ligne par validation, sans nom du candidat", jr.length === 3 && !/Lina|Omar|exemple\.tn/.test(JSON.stringify(jr)), JSON.stringify(jr).slice(0, 300));
    db.close();
    // « à vérifier » is never confirmed blindly
    { const w = new DatabaseSync(path.join(DATA, "recrutement.sqlite")); const p = `dossiers/${kL.split("__")[0]}/c/campU`; const d = JSON.parse(w.prepare("SELECT data FROM docs WHERE path = ?").get(p).data);
      w.prepare("UPDATE docs SET data = ? WHERE path = ?").run(JSON.stringify({ ...d, cvTexte: "" }), p); w.close(); }
    const re = (await api("/api/admin/avis/recalculer", "POST", { key: kL })).j;
    ok("recalcul sur un CV sans texte : à vérifier", re.propose.statut === "a_verifier", JSON.stringify(re.propose));
    const { DatabaseSync: D2 } = require("node:sqlite"); void D2;
    { const w = new DatabaseSync(path.join(DATA, "recrutement.sqlite")); w.prepare("UPDATE avis_cv SET valide = NULL WHERE key = ?").run(kL); w.close(); }
    v = (await api("/api/admin/avis/valider", "POST", { keys: [kL] })).j;
    ok("« à vérifier » : confirmation aveugle refusée, il faut choisir", v.valides === 0 && /à vérifier/.test(v.refuses[0]?.erreur || ""), JSON.stringify(v));

    // the page
    browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox"] });
    const errors = [];
    const waitFor = async (page, fn, ms = 10000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn).catch(() => false)) return true; await sleep(150); } return false; };
    const pg = await browser.newPage(); pg.on("pageerror", e => errors.push(e.message)); await pg.setViewport({ width: 1366, height: 900 });
    await pg.evaluateOnNewDocument(() => { window.__MC_TEST = true; });
    await pg.setCookie({ name: H.cookie.split("=")[0], value: H.cookie.split("=")[1], url: BASE + "/" });
    await pg.goto(BASE + "/recruteur#admin"); await waitFor(pg, () => !document.getElementById("adm").classList.contains("hidden"));
    ok("archivage : gestion des intervieweurs masquée dans la page", await waitFor(pg, () => !document.body.classList.contains("int-on") && getComputedStyle(document.getElementById("iv-admin")).display === "none"));
    await pg.click('.side a[data-tab="avis"]');
    ok("onglet Avis CV : 1 dossier à valider (à vérifier), raison affichée", await waitFor(pg, () => document.querySelectorAll("#av-table tr[data-key]").length === 1 && /illisible/.test(document.getElementById("av-table").textContent) && document.getElementById("av-count").textContent === "1"), await pg.evaluate(() => document.getElementById("avis-box").textContent.slice(0, 300)));
    await pg.click('#av-top button[data-f="tous"]');
    ok("filtre « Tous » : les 2 dossiers, avec l'avis validé", await waitFor(pg, () => document.querySelectorAll("#av-table tr[data-key]").length === 2 && /Éligible/.test(document.getElementById("av-table").textContent)));
    await pg.click(`#av-table tr[data-key="${kL}"] input[type="checkbox"]`);
    await pg.click("#av-eligible");
    ok("validation par lot depuis la page (case cochée, « Valider : éligible »)", await waitFor(pg, () => document.getElementById("av-count").textContent === ""), await pg.evaluate(() => document.getElementById("av-count").textContent));
    await pg.click('.side a[data-tab="cands"]');
    ok("tableau des candidats : pastille d'avis, bouton « ✉ E-mail » (invitation avec le corps rempli) et bouton PDF", await waitFor(pg, () => { const a = [...document.querySelectorAll("#tbody button[data-mail]")]; return a.length === 2 && a.every(x => x.dataset.href.startsWith("mailto:") && /subject=/.test(x.dataset.href)) && a.some(x => x.dataset.mail === "eligible" && /Merci d’avoir postulé/.test(decodeURIComponent(x.dataset.href)) && /deuxième étape/.test(decodeURIComponent(x.dataset.href))) && document.querySelectorAll("#tbody .avis-chip").length === 2 && document.querySelectorAll("#tbody a[data-pdf]").length === 2 && [...document.querySelectorAll("#tbody a[data-pdf]")].every(x => /^\/_blob\/[a-f0-9]{32}$/.test(x.getAttribute("href"))); }), await pg.evaluate(() => [...document.querySelectorAll("#tbody button[data-mail]")].map(a => a.dataset.mail + ":" + decodeURIComponent(a.dataset.href).slice(0, 200)).join(" || ")));
    await pg.evaluate((k) => { const c = __mc.ADM.cands.find(x => x.key === k); __mc.openSheet(c.id); }, kO);
    ok("fiche : carte « Avis sur le CV » avec les 3 conditions, l'historique et les boutons", await waitFor(pg, () => { const k = document.getElementById("avis-card"); return k && /Historique de l’avis/.test(k.textContent) && document.getElementById("av-card-non") && k.querySelectorAll(".crit-list li").length === 3 && /École reconnue/.test(k.textContent) && /fonds d’investissement/.test(k.textContent) && /École étrangère/.test(k.textContent); }), await pg.evaluate(() => document.getElementById("avis-card")?.textContent.slice(0, 300)));
    ok("pastille d'avis : petite (pas le grand cadre de l'avatar de Lina)", await pg.evaluate(() => { const r = document.querySelector("#avis-card .avis-chip")?.getBoundingClientRect(); return !!r && r.height < 30 && r.width < 220; }), await pg.evaluate(() => JSON.stringify(document.querySelector("#avis-card .avis-chip")?.getBoundingClientRect())));
    ok("pas d'erreur JavaScript", errors.length === 0, errors.join(" | "));

    // erasure: the opinion goes with the person
    const r = await api("/api/db", "POST", { op: "delete", path: `dossiers/${kO.split("__")[0]}` });
    db = new DatabaseSync(path.join(DATA, "recrutement.sqlite"), { readOnly: true });
    ok("suppression du dossier : l'avis et son historique sont effacés", (r.status === 200 || r.status === 204) && db.prepare("SELECT COUNT(*) AS n FROM avis_cv WHERE key = ?").get(kO).n === 0 && db.prepare("SELECT COUNT(*) AS n FROM avis_historique WHERE key = ?").get(kO).n === 0, r.status);
    db.close();
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  if (browser) await browser.close(); if (s) s.kill(); if (srv) srv.close();
  console.log(results.join("\n")); console.log("\n" + results.filter(x => x.startsWith("PASS")).length + "/" + results.length + " passed");
})();
