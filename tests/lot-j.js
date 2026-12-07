// v3 lot A: CV anonymisation (trapped CVs), blind review of identity photos (hidden server-side until the score is
// validated, each early opening journaled), anonymised copy-paste text for claude.ai, diagnostics of blocked oral starts.
const puppeteer = require("puppeteer-core");
const { spawn, spawnSync } = require("child_process");
const fs = require("fs"), path = require("path");
const { DatabaseSync } = require("node:sqlite");
const APP_DIR = process.argv[2] || path.join(__dirname, ".."), DATA = path.join(__dirname, "lot-j-data");
const PORT = 3128, BASE = `http://localhost:${PORT}/`, PW = "MotDePasseTest-2026-long";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 600) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const ENV = { ...process.env, DATA_DIR: DATA, ADMIN_PASSWORD: PW, ADMIN_USER: "recruteur", ANTHROPIC_API_KEY: "", COOKIE_SECURE: "false" };

/* ---------- 6 trapped CVs: every personal detail listed must disappear, the useful content must stay */
const CVS = [
  { who: { prenom: "Mohamed Amine", nom: "Ben Hadj Ali" },
    text: "MOHAMED AMINE BEN HADJ ALI\nAnalyste financier junior\nTél. : +216 98 765 432 · 00216 71 234 567 · mohamed.benhadjali@gmail.com\nAdresse : 12, rue de Marseille, 1001 Tunis\nNé le 14/03/2000 à Sfax · Nationalité : tunisienne · Célibataire\nExpérience : stage de 6 mois chez KPMG (2022-2023), modèle de valorisation sous Excel, 3 ans d’expérience associative.\nM. Ben Hadj Ali a présenté ses travaux au comité.",
    pii: ["MOHAMED", "Mohamed", "Amine", "AMINE", "Hadj", "HADJ", "98 765 432", "71 234 567", "benhadjali", "gmail", "rue de Marseille", "14/03/2000", "Sfax", "tunisienne", "Célibataire"],
    keep: ["KPMG", "2022-2023", "Excel", "3 ans d’expérience", "valorisation"] },
  { who: { prenom: "Yasmine", nom: "El Mansouri-Trabelsi" },
    text: "Yasmine EL MANSOURI-TRABELSI — Consultante\nyasmine [at] mansouri-consulting [dot] com | linkedin.com/in/yasmine-elm | github.com/yasm\nDate de naissance : 02 mai 1998 · 26 ans · Mariée, 2 enfants\nCIN : 08765432 · Passeport n° X1234567\nMissions de due diligence (2018–2021). Yasmine a piloté 4 consultants.",
    pii: ["Yasmine", "MANSOURI", "TRABELSI", "mansouri-consulting", "yasmine-elm", "github.com", "02 mai 1998", "26 ans", "Mariée", "2 enfants", "08765432", "X1234567"],
    keep: ["due diligence", "2018–2021", "4 consultants"] },
  { who: { prenom: "John", nom: "Smith" },
    text: "JOHN SMITH\nBusiness Analyst — London\nPhone: +44 20 7946 0958 · Email: j.smith@company.co.uk · Portfolio: https://johnsmith.dev/work\nAddress: 221B Baker Street, London NW1\nDate of birth: 1995-07-12 · Nationality: British · Married\nLed a pricing study for a telecom operator; reduced churn by 12% in 2021.\nReferences: John Smith's former manager.",
    pii: ["JOHN", "John", "SMITH", "Smith", "7946 0958", "j.smith", "johnsmith.dev", "Baker Street", "1995-07-12", "British", "Married"],
    keep: ["pricing study", "12%", "2021", "telecom"] },
  { who: { prenom: "Inès", nom: "Gharbi" },
    text: "Projet de fin d’études — Ines GHARBI\nCompétences : Power BI, SQL, Python.\n\n\n\n\n\n\n\n\nContact : ines.gharbi@etudiant-enit.utm.tn — 22 333 444 — Instagram @ines.gh — Âge : 23\nInès Gharbi, Lieu de naissance : Bizerte.",
    pii: ["Ines", "Inès", "GHARBI", "Gharbi", "ines.gharbi", "22 333 444", "@ines.gh", "Âge : 23", "Bizerte"],
    keep: ["Power BI", "SQL", "Python", "Projet de fin d’études"] },
  { who: { prenom: "Karim", nom: "Haddad" },
    text: "Nom : Haddad\nPrénom : Karim\nSituation familiale : divorcé\nDomicile : Cité El Khadra, Tunis\nkarim.haddad@outlook.fr\n06 12 34 56 78\nJ’ai dirigé une équipe de 5 personnes pendant 2 ans ; Karim est reconnu pour sa rigueur (évaluation 2020).",
    pii: ["Haddad", "Karim", "divorcé", "Cité El Khadra", "karim.haddad", "06 12 34 56 78"],
    keep: ["équipe de 5 personnes", "2 ans", "rigueur", "2020"] },
  { who: { prenom: "Salma", nom: "Ben Youssef" },
    text: "Salma Ben Youssef - Data analyst\nPied de page : salma.benyoussef@yahoo.fr | +216 55 111 222 | www.salmaby.tn\nNationality: Tunisian. Born in Nabeul.\nBen Youssef S. — 5 years of experience in retail analytics.",
    pii: ["Salma", "Youssef", "salma.benyoussef", "55 111 222", "salmaby.tn", "Tunisian", "Nabeul"],
    keep: ["Data analyst", "5 years of experience", "retail analytics"] },
];

(async () => {
  /* ---------- unit: anonymise.js */
  await import(require("url").pathToFileURL(path.join(APP_DIR, "anonymise.js")).href);
  const { redact } = globalThis.Anonymise;
  CVS.forEach((cv, i) => {
    const out = redact(cv.text, cv.who);
    const leaked = cv.pii.filter(s => out.includes(s));
    ok(`CV piégé ${i + 1} : aucune donnée personnelle ne passe`, !leaked.length, leaked.join(" | ") + "  ⇒  " + out);
    const lost = cv.keep.filter(s => !out.includes(s));
    ok(`CV piégé ${i + 1} : le contenu utile reste`, !lost.length, lost.join(" | ") + "  ⇒  " + out);
  });
  ok("marqueurs : [NOM] [EMAIL] [TEL] [ADRESSE] [NAISSANCE] [AGE] [NATIONALITE] [SITUATION] [URL] [ID]",
    ["[NOM]", "[EMAIL]", "[TEL]", "[ADRESSE]", "[NAISSANCE]", "[AGE]", "[NATIONALITE]", "[SITUATION]", "[URL]", "[ID]"].every(m => CVS.some(cv => redact(cv.text, cv.who).includes(m))));
  ok("particules seules non masquées (« le », « de », « Ben » hors nom complet)", redact("Le directeur de la stratégie", { prenom: "Ali", nom: "Ben Ali" }) === "Le directeur de la stratégie", redact("Le directeur de la stratégie", { prenom: "Ali", nom: "Ben Ali" }));

  /* ---------- seeded server: photos, export, page text */
  fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(path.join(DATA, "uploads"), { recursive: true });
  let srv = spawn(process.execPath, [path.join(APP_DIR, "server.js")], { cwd: APP_DIR, env: { ...ENV, PORT: String(PORT) } });
  await sleep(1500); srv.kill(); await sleep(400);
  const db = new DatabaseSync(path.join(DATA, "recrutement.sqlite"));
  const put = db.prepare("INSERT OR REPLACE INTO docs(path, parent, data, updated) VALUES(?, ?, ?, ?)");
  const doc = (p, d) => put.run(p, p.split("/").slice(0, -1).join("/"), JSON.stringify(d), Date.now());
  const JPG = fs.readFileSync(path.join(__dirname, "fixtures", "portrait.jpg"));
  const asset = (id, owner) => { fs.writeFileSync(path.join(DATA, "uploads", id), JPG); db.prepare("INSERT OR REPLACE INTO assets(id, owner, type, size, created) VALUES(?, ?, ?, ?, ?)").run(id, owner, "image/jpeg", JPG.length, Date.now()); };
  doc("campagnes/campJ", { titre: "Stage PFE J", typeContrat: "stage_pfe", active: true, modeEntretien: "oral_obligatoire" });
  const U1 = "d1".repeat(16), U2 = "e2".repeat(16), P1 = "p1".repeat(16).replace(/p/g, "a"), P2 = "b7".repeat(16);
  const cv = CVS[0];
  doc(`dossiers/${U1}/c/campJ`, { uid: U1, campagneId: "campJ", campagne: "Stage PFE J", statut: "termine", prenom: cv.who.prenom, nom: cv.who.nom, email: "x@example.com", cvTexte: cv.text,
    consentement: { photo: true }, identite: { photos: [{ id: P1, etape: "entretien", at: new Date().toISOString() }] },
    transcript: [{ who: "ai", text: "Présentez-vous.", part: 1 }, { who: "cand", text: "Je suis Mohamed Amine Ben Hadj Ali, joignable au 98 765 432, j’ai fait un stage chez KPMG.", part: 1, dicte: true, words: 16 }],
    integrite: { modeEntretien: "oral" }, oralBlocages: { n: 2, parCause: { dictee_indisponible: 2 }, derniere: { raison: "dictee_indisponible", navigateur: "Safari", at: new Date().toISOString() } },
    entretienMode: { effectif: "oral", at: new Date().toISOString(), diag: { navigateur: "Chrome 140" } }, termineAt: new Date().toISOString() });
  doc(`dossiers/${U1}`, { etats: { campJ: "termine" } });
  doc(`evaluations/${U1}__campJ`, { uid: U1, campagneId: "campJ", eval: { entretienScore: 70, origine: "Claude Code (SSH)", statutValidation: "a_valider",
    criteres: [{ id: "parcours", note: 4, justification: "Stage pertinent.", niveau: "souhaitable", preuve: { citation: "stage de 6 mois chez KPMG", source: "cv" } },
               { id: "communication", note: 3, justification: "Présente ses travaux.", niveau: "souhaitable", preuve: { citation: "M. [NOM] a présenté ses travaux au comité", source: "cv" } },
               { id: "anglais", note: 2, justification: "Aucun élément.", niveau: "obligatoire", preuve: { citation: "non trouvé", source: "non_trouve" } }] } });
  doc(`dossiers/${U2}/c/campJ`, { uid: U2, campagneId: "campJ", statut: "termine", prenom: "Lina", nom: "Validee", consentement: { photo: true }, identite: { photos: [{ id: P2, etape: "test", at: new Date().toISOString() }] }, transcript: [], termineAt: new Date().toISOString() });
  doc(`dossiers/${U2}`, { etats: { campJ: "termine" } });
  doc(`evaluations/${U2}__campJ`, { uid: U2, campagneId: "campJ", eval: { entretienScore: 66, criteres: [], statutValidation: "validee" } });
  // a finished application not evaluated yet (the batch export only takes those), with trapped CV n° 2
  const U3 = "f3".repeat(16), cv2 = CVS[1];
  doc(`dossiers/${U3}/c/campJ`, { uid: U3, campagneId: "campJ", statut: "termine", prenom: cv2.who.prenom, nom: cv2.who.nom, cvTexte: cv2.text, consentement: { photo: true }, identite: { photos: [{ id: P1.replace(/a/g, "c"), etape: "entretien" }] },
    transcript: [{ who: "cand", text: "Yasmine, 26 ans, joignable sur linkedin.com/in/yasmine-elm.", part: 1, dicte: true }], termineAt: new Date().toISOString() });
  doc(`dossiers/${U3}`, { etats: { campJ: "termine" } });
  asset(P1, U1); asset(P2, U2);
  db.close();

  let log = "";
  srv = spawn(process.execPath, [path.join(APP_DIR, "server.js")], { cwd: APP_DIR, env: { ...ENV, PORT: String(PORT) } });
  srv.stdout.on("data", d => log += d); srv.stderr.on("data", d => log += d);
  await sleep(1500);
  const browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox"] });
  const errors = [];
  const waitFor = async (page, fn, ms = 6000, arg) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn, arg).catch(() => false)) return true; await sleep(100); } return false; };
  try {
    /* photos: hidden from the recruiter until validation */
    const lr = await fetch(BASE + "api/login", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ user: "recruteur", password: PW }) });
    const adm = (lr.headers.get("set-cookie") || "").split(";")[0];
    const H = { cookie: adm };
    let r = await fetch(BASE + "_blob/" + P1, { headers: H });
    ok("photo : masquée au recruteur tant que le score n’est pas validé (403)", r.status === 403, r.status);
    r = await fetch(BASE + "_blob/" + P2, { headers: H });
    ok("photo : visible quand le score est validé, jamais en cache", r.status === 200 && r.headers.get("cache-control") === "no-store", r.status + " " + r.headers.get("cache-control"));
    r = await fetch(BASE + "_blob/" + P1, { headers: { cookie: "mc_id=" + U1 } });
    ok("photo : le candidat voit toujours sa propre photo", r.status === 200, r.status);
    r = await fetch(BASE + "api/admin/photo/reveal", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ key: U1 + "__campJ" }) });
    ok("« Afficher la photo » : réservé au recruteur", r.status === 401, r.status);
    r = await fetch(BASE + "api/admin/photo/reveal", { method: "POST", headers: { ...H, "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ key: "../../x__campJ" }) });
    ok("« Afficher la photo » : clé invalide refusée", r.status === 400, r.status);
    r = await fetch(BASE + "api/admin/photo/reveal", { method: "POST", headers: { ...H, "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ key: U1 + "__campJ" }) });
    const r2 = await fetch(BASE + "_blob/" + P1, { headers: H });
    ok("« Afficher la photo » : ouverte ensuite (une heure)", r.status === 200 && r2.status === 200, r.status + " / " + r2.status);
    const jr = await (await fetch(BASE + "api/admin/journal", { headers: H })).json();
    const e0 = jr.entries?.[0];
    ok("journal : qui, quand, quelle candidature (identifiant opaque), avant validation", e0 && e0.par === "recruteur" && e0.outil === "afficher_photo" && /^d_[a-f0-9]{20}$/.test(e0.cible) && /AVANT validation/.test(e0.resume) && !JSON.stringify(jr).includes(U1), JSON.stringify(jr).slice(0, 300));
    const csv = await (await fetch(BASE + "api/admin/journal?format=csv", { headers: H })).text();
    ok("journal : export CSV", /^\ufeff?date;par;outil;cible;resume/.test(csv) && /afficher_photo/.test(csv), csv.slice(0, 200));
    ok("journal : réservé au recruteur", (await fetch(BASE + "api/admin/journal")).status === 401);

    /* export for MCP / SSH: CV included, anonymised */
    const ex = spawnSync(process.execPath, [path.join(APP_DIR, "scripts", "eval-export.js"), "--limit", "5"], { cwd: APP_DIR, env: ENV, encoding: "utf8" });
    const exD = JSON.parse(ex.stdout || "{}").dossiers || [];
    const leakedEx = cv2.pii.filter(s => ex.stdout.includes(s));
    ok("export MCP/SSH : CV inclus, sans aucune donnée personnelle (CV et réponses), sans photo", exD.length === 1 && /due diligence/.test(exD[0].cv) && /\[ID\]/.test(exD[0].cv) && !leakedEx.length && !/photo|"identite"/i.test(ex.stdout), leakedEx.join(" | ") || ex.stderr || ex.stdout.slice(0, 300));

    /* copy-paste text for claude.ai */
    const A = await browser.newPage(); A.on("pageerror", e => errors.push(e.message)); await A.evaluateOnNewDocument(() => { window.__MC_TEST = true; });
    await A.goto(BASE + "recruteur#admin"); await waitFor(A, () => !document.getElementById("adm-login").classList.contains("hidden"));
    await A.type("#adm-user", "recruteur"); await A.type("#adm-pw", PW); await A.click("#adm-login button");
    await waitFor(A, () => !document.getElementById("adm").classList.contains("hidden"));
    await waitFor(A, (u) => __mc.ADM.cands?.some(c => c.uid === u), 8000, U1);
    const P = await A.evaluate((u) => { const c = __mc.ADM.cands.find(x => x.uid === u); const camp = __mc.ADM.camps.find(x => x.id === c.campagneId); return { ev: __mc.evalPrompt(c, camp, true), cv: __mc.cvPrompt(c, camp, true) }; }, U1);
    const leakedP = cv.pii.filter(s => P.ev.includes(s) || P.cv.includes(s));
    ok("texte claude.ai (CV et évaluation) : anonymisé, avec le CV et les marqueurs", !leakedP.length && /\[NOM\]/.test(P.ev) && /\[TEL\]/.test(P.ev) && /KPMG/.test(P.ev) && /\[EMAIL\]/.test(P.cv), leakedP.join(" | "));

    /* sheet: photo hidden, then shown after an explicit, confirmed opening */
    await A.evaluate((k) => __mc.openSheet(k), U1 + "__campJ");
    ok("fiche : photo masquée, bouton « Afficher la photo »", await waitFor(A, () => !!document.getElementById("b-photo-reveal") && !document.querySelector(".photos img"), 8000));
    /* v3 lot C: evidence on the sheet, highlighted in the CV text (anonymisation markers match the original name) */
    const pv = await A.$$("#tab-sheet button.preuve");
    ok("preuves : une par critère cité, « non trouvée » pour le critère obligatoire sans preuve", pv.length === 2 && /non trouvée dans le dossier \(critère obligatoire/.test(await A.$eval("#tab-sheet", e => e.textContent)));
    await pv[0].click();
    ok("clic sur une preuve du CV : texte du CV ouvert, passage surligné", await waitFor(A, () => document.getElementById("cv-text-box")?.open && document.querySelector("#cv-text mark.hl")?.textContent === "stage de 6 mois chez KPMG"));
    await pv[1].click();
    ok("citation avec marqueur [NOM] retrouvée dans le texte original", await waitFor(A, () => /^M\. Ben Hadj Ali a présenté ses travaux au comité$/.test(document.querySelector("#cv-text mark.hl")?.textContent || "") && document.querySelectorAll("mark.hl").length === 1), await A.evaluate(() => document.querySelector("mark.hl")?.textContent));
    A.once("dialog", d => d.accept());
    await A.click("#b-photo-reveal");
    ok("fiche : photo affichée après confirmation", await waitFor(A, () => !!document.querySelector(".photos img") && document.querySelector(".photos img").naturalWidth > 0, 8000));

    /* oral diagnostics: blocked starts by cause and browser (the oral interview stays mandatory) */
    const od = spawnSync(process.execPath, [path.join(APP_DIR, "scripts", "mcp-remote.js"), "oral-diag", "--days", "7"], { cwd: APP_DIR, env: ENV, encoding: "utf8" });
    const o = JSON.parse(od.stdout || "{}").demarragesBloques || {};
    ok("oral_diagnostics : démarrages bloqués comptés par cause et navigateur", o.tentatives === 2 && o.parCause?.dictee_indisponible === 2 && o.parNavigateur?.Safari === 1 && o.debloques === 1, od.stdout.slice(0, 300) || od.stderr);
    ok("pas d’erreur JavaScript", errors.length === 0, errors.join(" | "));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  console.log(results.join("\n")); console.log("\n" + results.filter(r => r.startsWith("PASS")).length + "/" + results.length + " passed");
  if (results.some(r => !r.startsWith("PASS"))) console.log("\n--- server log ---\n" + log.slice(-2000));
  await browser.close(); srv.kill();
})();
