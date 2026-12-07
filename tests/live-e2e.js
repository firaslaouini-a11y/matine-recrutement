// Full check of the LIVE site, candidate + recruiter + mobile. The test candidate "ZzTestAuto" is deleted at the end.
const puppeteer = require("puppeteer-core");
const fs = require("fs");
const BASE = "https://matine-recrutement.alwaysdata.net", CAMP = "demo-pfe-2027", NAME = "ZzTestAuto";
const env = fs.readFileSync(process.argv[2] || require("path").join(__dirname, "..", ".env.production"), "utf8");
const PW = env.match(/^ADMIN_PASSWORD=(.*)$/m)[1].trim();
const results = [], notes = [];
const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 400) : ""));
const note = (t) => notes.push(t);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
// removes every leftover test candidate (name NAME) through the recruiter API: run before and after the test,
// so that a crash in the middle never leaves test data on the live site
async function cleanup() {
  const H = { "content-type": "application/json", "x-mc": "1" };
  const lg = await fetch(BASE + "/api/login", { method: "POST", headers: H, body: JSON.stringify({ user: (env.match(/^ADMIN_USER=(.*)$/m) || [])[1]?.trim() || "recruteur", password: PW }) });
  if (!lg.ok) return 0;
  const cookie = (lg.headers.get("set-cookie") || "").split(";")[0];
  const db = (b) => fetch(BASE + "/api/db", { method: "POST", headers: { ...H, cookie }, body: JSON.stringify(b) }).then(r => r.json());
  let n = 0;
  for (const ix of (await db({ op: "list", path: "dossiers" })).docs || []) {
    const d = await db({ op: "get", path: `dossiers/${ix.id}/c/${CAMP}` });
    if (d.data?.prenom !== NAME) continue;
    for (const p of [`dossiers/${ix.id}/c/${CAMP}`, `evaluations/${ix.id}__${CAMP}`, `dossiers/${ix.id}`]) await db({ op: "delete", path: p });
    n++;
  }
  await fetch(BASE + "/api/logout", { method: "POST", headers: { ...H, cookie } });
  return n;
}
(async () => {
  const left = await cleanup(); if (left) note(left + " candidat(s) de test restant(s) d’un essai précédent supprimé(s)");
  const browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", protocolTimeout: 120000,
    args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
  const errors = [], bad = [];
  const watch = (p, who) => { p.on("pageerror", e => errors.push(who + ": " + e.message)); p.on("dialog", d => d.accept());
    p.on("response", r => { if (r.status() >= 400 && !/favicon/.test(r.url())) bad.push(who + " " + r.status() + " " + r.url().replace(BASE, "")); }); };
  const waitFor = async (page, fn, ms = 15000, arg) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn, arg).catch(() => false)) return true; await sleep(100); } return false; };
  const visible = (page, sel) => page.$eval(sel, e => !e.classList.contains("hidden") && e.offsetParent !== null).catch(() => false);
  let A;
  try {
    // ---------------- candidate (desktop, fake camera)
    const C = await (await browser.createBrowserContext()).newPage(); watch(C, "candidat");
    // a test browser without on-device speech recognition: the interview is written whatever the campaign mode
    await C.evaluateOnNewDocument(() => { for (const SR of [window.SpeechRecognition, window.webkitSpeechRecognition]) if (SR) SR.available = async () => "unavailable"; });
    let t = Date.now(); await C.goto(BASE + "/candidat", { waitUntil: "networkidle2", timeout: 90000 });
    note("Chargement page candidat : " + ((Date.now() - t) / 1000).toFixed(1) + " s");
    const weight = await C.evaluate(() => performance.getEntriesByType("resource").reduce((s, r) => s + (r.transferSize || 0), 0) + (performance.getEntriesByType("navigation")[0]?.transferSize || 0));
    note("Poids transféré à l’ouverture : " + Math.round(weight / 1024) + " Ko");
    ok("offres PFE affichées", await waitFor(C, () => location.hash === "#postuler"));
    await C.goto(BASE + "/candidat?c=" + CAMP, { waitUntil: "networkidle2" });
    ok("page d’accueil de la campagne", await waitFor(C, () => !document.getElementById("s-welcome").classList.contains("hidden")));
    await C.click("#k-data"); await C.click("#k-keep"); await C.click("#b-begin");
    await waitFor(C, () => !document.getElementById("s-apply").classList.contains("hidden"));
    await C.type("#a-prenom", NAME); await C.type("#a-nom", "Verification"); await C.type("#a-mail", "zztestauto@example.com"); await C.select("#a-sujet0", "STRAT01");
    await C.click("#b-paste"); await C.type("#a-cvtext", "Étudiant en master stratégie. Stage de 4 mois en conseil. Excel, PowerPoint, études de marché. Français et anglais courants.");
    await C.click("#b-apply");
    ok("candidature envoyée", await waitFor(C, () => document.getElementById("ok-title").textContent === "Candidature reçue"));
    await C.click("#b-next"); await waitFor(C, () => !document.getElementById("s-quest").classList.contains("hidden"));
    await C.$$eval("#quest .q-block", bs => bs.forEach(b => { const c = b.querySelector(".choices button"); if (c) c.click(); }));
    await C.$eval('#quest input[type="date"]', e => { e.value = "2027-02-01"; e.dispatchEvent(new Event("change")); });
    await C.click("#b-quest");
    ok("présélection terminée", await waitFor(C, () => document.getElementById("ok-title").textContent === "Présélection terminée"));
    await C.click("#b-next");
    ok("intro entretien écrit", await waitFor(C, () => document.getElementById("chk-voice").textContent === "Questions écrites"));
    await C.click("#b-iv");
    ok("1re question affichée", await waitFor(C, () => (document.getElementById("subtitle").textContent || "").length > 20, 20000));
    ok("caméra active (aperçu visible)", await visible(C, "#selfview"));
    let n = 0, turnMax = 0;
    while (n < 45 && !(await visible(C, "#s-ok"))) {
      await waitFor(C, () => { const b = document.getElementById("b-send"); return (!b.disabled && b.offsetParent !== null) || !document.getElementById("s-ok").classList.contains("hidden"); }, 20000);
      if (await visible(C, "#s-ok")) break;
      const before = await C.$eval("#subtitle", e => e.textContent);
      if (n === 1) await C.evaluate(() => { const r = document.createRange(); r.selectNodeContents(document.getElementById("subtitle")); const s = getSelection(); s.removeAllRanges(); s.addRange(r); document.dispatchEvent(new Event("copy")); s.removeAllRanges(); });
      const txt = "Lors de mon stage de quatre mois, j’ai analysé un marché régional, construit un modèle financier complet sous Excel, interrogé une dizaine d’acteurs et présenté trois recommandations chiffrées que le client a retenues. Réponse " + n + ".";
      await C.focus("#typed");
      if (n === 2) await C.evaluate((t) => { const e = document.getElementById("typed"); const dt = new DataTransfer(); dt.setData("text/plain", t); e.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true })); e.value = t; }, txt);
      else if (n === 3) await C.evaluate((t) => { const e = document.getElementById("typed"); e.value = t; e.dispatchEvent(new InputEvent("input", { inputType: "insertText", data: t, bubbles: true })); }, txt);
      else await C.$eval("#typed", (e, t) => { e.value = t; }, txt);
      const t0 = Date.now(); await C.click("#b-send");
      await waitFor(C, (b) => document.getElementById("subtitle").textContent !== b || !document.getElementById("s-ok").classList.contains("hidden"), 20000, before);
      turnMax = Math.max(turnMax, Date.now() - t0); n++;
    }
    ok("entretien écrit terminé (" + n + " réponses)", await visible(C, "#s-ok") && n >= 13, n);
    note("Délai max entre une réponse et la question suivante : " + (turnMax / 1000).toFixed(1) + " s");
    await C.click("#b-next"); await waitFor(C, () => !document.getElementById("s-lt-intro").classList.contains("hidden"));
    await C.click("#b-lt"); await C.waitForFunction(() => !document.getElementById("s-lt").classList.contains("hidden") || /Parcours terminé|indisponible/.test(document.getElementById("ok-title")?.textContent || ""), { timeout: 10000 }).catch(() => {});
    for (let i = 0; i < 12 && await C.evaluate(() => !document.getElementById("s-lt").classList.contains("hidden")); i++) { await waitFor(C, () => document.querySelector("#lt-opts button:not([disabled])")); await C.click("#lt-opts button"); await sleep(450); }
    ok("parcours terminé", await waitFor(C, () => document.getElementById("ok-title").textContent === "Parcours terminé", 20000));

    // ---------------- recruiter
    A = await (await browser.createBrowserContext()).newPage(); watch(A, "recruteur");
    await A.goto(BASE + "/recruteur#admin", { waitUntil: "networkidle2" });
    await A.type("#adm-user", "recruteur"); await A.type("#adm-pw", PW); await A.click("#adm-login button");
    ok("connexion recruteur", await waitFor(A, () => !document.getElementById("adm").classList.contains("hidden")));
    await A.click('.side a[data-tab="cands"]');
    t = Date.now();
    ok("dossier visible dans le tableau", await waitFor(A, (nm) => document.getElementById("tbody").textContent.includes(nm), 20000, NAME));
    note("Apparition du dossier côté recruteur : " + ((Date.now() - t) / 1000).toFixed(1) + " s");
    note("Lignes dans le tableau : " + await A.$$eval("#tbody tr", r => r.length));
    await A.evaluate((nm) => [...document.querySelectorAll("#tbody tr")].find(r => r.textContent.includes(nm)).click(), NAME);
    await waitFor(A, () => /Signaux à examiner/.test(document.getElementById("tab-sheet").textContent));
    const sheet = await A.$eval("#tab-sheet", e => e.textContent);
    ok("signal : entretien écrit", /Entretien écrit \(choix de la campagne\)|Entretien passé à l’écrit, car/.test(sheet));
    ok("signal : texte collé", /Texte collé 1 fois/.test(sheet));
    ok("signal : texte inséré sans frappe", /sans frappe au clavier 1 fois/.test(sheet));
    ok("signal : question copiée", /question copié 1 fois/.test(sheet));
    ok("signal : caméra (présence contrôlée)", /Visage non visible|présence vérifiée|Caméra/.test(sheet), (sheet.match(/Signaux à examiner.{0,600}/) || [""])[0]);
    ok("test de raisonnement noté", /Test de raisonnement|bonnes réponses|\/12/.test(sheet));
    const btn = (label) => A.evaluate((l) => !![...document.querySelectorAll("#tab-sheet button")].find(b => b.textContent.includes(l)), label);
    ok("bouton évaluation claude.ai", await btn("Évaluer via claude.ai"));
    ok("bouton rapport PDF", await btn("Rapport PDF"));
    await A.evaluate(() => [...document.querySelectorAll("#tab-sheet button")].find(b => b.textContent.includes("Évaluer via claude.ai")).click());
    ok("fenêtre d’évaluation : consigne CV prête", await waitFor(A, () => /Tu analyses un CV/.test(document.getElementById("manual-prompt")?.value || "")));
    const cvPrompt = await A.$eval("#manual-prompt", e => e.value);
    if (/zztestauto@example\.com|ZzTestAuto/.test(cvPrompt)) note("Confidentialité : la consigne CV envoyée à claude.ai contient encore le nom ou l’e-mail du candidat.");
    await A.evaluate(() => [...document.querySelectorAll("#manual-dlg button")].find(b => b.textContent === "Fermer").click());
    await A.$eval("#tab-sheet textarea", e => { e.value = "Commentaire de test automatique"; });
    await A.evaluate(() => [...document.querySelectorAll("#tab-sheet button")].find(b => b.textContent.includes("Enregistrer le commentaire")).click());
    ok("commentaire enregistré", await waitFor(A, () => [...document.querySelectorAll("#tab-sheet button")].some(b => b.textContent === "Enregistré"), 8000));
    // CSV export
    await A.click('.side a[data-tab="cands"]'); await sleep(500);
    ok("bouton export CSV présent", await A.evaluate(() => !!document.getElementById("b-export-csv")));
    // delete the test candidate
    await A.evaluate((nm) => [...document.querySelectorAll("#tbody tr")].find(r => r.textContent.includes(nm)).click(), NAME);
    await waitFor(A, () => [...document.querySelectorAll("#tab-sheet button")].some(b => b.textContent.includes("Supprimer le dossier")));
    await A.evaluate(() => [...document.querySelectorAll("#tab-sheet button")].find(b => b.textContent.includes("Supprimer le dossier")).click());
    await A.evaluate(() => [...document.querySelectorAll("#tab-sheet button")].find(b => b.textContent.includes("Confirmer la suppression")).click());
    ok("dossier de test supprimé", await waitFor(A, (nm) => !document.getElementById("tbody").textContent.includes(nm), 15000, NAME));

    // ---------------- mobile (phone width)
    const M = await (await browser.createBrowserContext()).newPage(); watch(M, "mobile");
    await M.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    await M.setUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1");
    const over = async (label) => { const w = await M.evaluate(() => document.documentElement.scrollWidth); ok("mobile : pas de défilement horizontal (" + label + ", " + w + " px)", w <= 392, w); };
    await M.goto(BASE + "/candidat", { waitUntil: "networkidle2" }); await sleep(800); await over("offres");
    await M.goto(BASE + "/candidat?c=" + CAMP, { waitUntil: "networkidle2" }); await waitFor(M, () => !document.getElementById("s-welcome").classList.contains("hidden")); await over("accueil");
    await M.click("#k-data"); await M.click("#k-keep"); await M.click("#b-begin"); await waitFor(M, () => !document.getElementById("s-apply").classList.contains("hidden")); await over("formulaire");
    note("Sur mobile, le formulaire n’a pas été envoyé : aucune donnée créée.");
  } catch (e) { results.push("CRASH " + (e.stack || e).toString().slice(0, 600)); }
  try { const n = await cleanup(); if (n) note(n + " candidat(s) de test supprimé(s) par le nettoyage final"); } catch {}
  ok("aucune erreur JavaScript", errors.length === 0, errors.join(" | "));
  ok("aucune requête en erreur (4xx/5xx)", bad.length === 0, [...new Set(bad)].join(" | "));
  console.log(results.join("\n")); console.log("\n" + results.filter(r => r.startsWith("PASS")).length + "/" + results.length + " passed");
  console.log("\nNOTES\n" + notes.join("\n"));
  await browser.close();
})();
