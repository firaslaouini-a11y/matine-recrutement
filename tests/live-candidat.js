// Complete journey on the LIVE site as a candidate would live it, then the recruiter side, then cleanup.
// Speech is simulated (no microphone in an automated browser): the local recognition engine is replaced by a fake
// that "hears" prepared answers. Everything else is the real site. The test candidate (ZzCandidatTest) is deleted.
//   node live-candidat.js [chemin/.env.production]
const puppeteer = require("puppeteer-core");
const fs = require("fs"), path = require("path");
const BASE = "https://matine-recrutement.alwaysdata.net", CAMP = "demo-pfe-2027", NAME = "ZzCandidatTest";
const env = fs.readFileSync(process.argv[2] || path.join(__dirname, "..", ".env.production"), "utf8");
const PW = env.match(/^ADMIN_PASSWORD=(.*)$/m)[1].trim();
const results = [], notes = [], timings = {};
const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 300) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function cleanup() {
  const H = { "content-type": "application/json", "x-mc": "1" };
  const lg = await fetch(BASE + "/api/login", { method: "POST", headers: H, body: JSON.stringify({ user: "recruteur", password: PW }) });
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
  const left = await cleanup(); if (left) notes.push(left + " candidat(s) de test d’un essai précédent supprimé(s)");
  const browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", protocolTimeout: 180000,
    args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
  const errors = [], bad = [];
  const watch = (p, who) => { p.on("pageerror", e => errors.push(who + ": " + e.message)); p.on("dialog", d => d.accept());
    p.on("console", m => { if (/Content Security Policy|Refused to/i.test(m.text())) errors.push(who + " CSP: " + m.text().slice(0, 150)); });
    p.on("response", r => { if (r.status() >= 400 && !/favicon/.test(r.url())) bad.push(who + " " + r.status() + " " + r.url().replace(BASE, "")); }); };
  const waitFor = async (page, fn, ms = 15000, arg) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn, arg).catch(() => false)) return true; await sleep(100); } return false; };
  const txt = (p, sel) => p.$eval(sel, e => e.textContent).catch(() => "");
  let A;
  try {
    /* ================= CANDIDATE ================= */
    const ctx = await browser.createBrowserContext(), C = await ctx.newPage(); watch(C, "candidat");
    await C.evaluateOnNewDocument(fs.readFileSync(path.join(__dirname, "fakespeech.js"), "utf8"));
    await C.evaluateOnNewDocument(() => { window.__MC_TEST = true; });
    await C.setViewport({ width: 1366, height: 900 });
    let t = Date.now(); await C.goto(BASE + "/candidat", { waitUntil: "networkidle2", timeout: 90000 }); timings["page candidat"] = Date.now() - t;
    // discovery
    ok("1. PFE Book : 8 sujets, filtres", await waitFor(C, () => document.querySelectorAll("#pfe-grid > *").length === 8 && document.querySelectorAll("#pfe-filters button").length >= 5));
    ok("1. Menu candidat sans espace recruteur", await C.evaluate(() => !/recruteur/i.test(document.querySelector("header nav").textContent)));
    await C.evaluate(() => { location.hash = "#offres"; }); await sleep(1500);
    ok("1. Page Offres d’emploi accessible", /Offres d’emploi/.test(await txt(C, "#v-offres")));
    await C.evaluate(() => { location.hash = "#postuler"; }); await sleep(800);
    await C.evaluate((c) => { location.hash = "#c-" + c; }, CAMP);
    ok("2. Accueil de la candidature : photo réelle de Lina", await waitFor(C, () => !document.getElementById("s-welcome").classList.contains("hidden") && [...document.querySelectorAll("img.avatar")].some(i => /\/avatar\?v=/.test(i.src))));
    ok("2. Transparence : avatar virtuel, recruteur humain", /entretien guidé et automatisé/.test(await txt(C, "#lina-transparence")) && /équipe RH/.test(await txt(C, "#lina-transparence")));
    ok("2. Consentement : loi 2004-63, INPDP, durées 12/24 mois", await waitFor(C, () => /2004-63/.test(document.getElementById("k-info").textContent) && /INPDP/.test(document.getElementById("k-info").textContent) && document.querySelector(".ret-m").textContent === "12"));
    await C.click("#b-begin");
    ok("2. Consentement obligatoire (refus si cases non cochées)", await waitFor(C, () => /Cochez/.test(document.getElementById("w-err").textContent), 4000));
    await C.click("#k-data"); await C.click("#k-keep"); await C.evaluate(() => { document.getElementById("k-photo").checked = true; }); await C.click("#b-begin");
    // application
    ok("3. Formulaire de candidature (stage : école, niveau, sujets)", await waitFor(C, () => !document.getElementById("s-apply").classList.contains("hidden") && !document.querySelector('[data-champ="sujets"]').classList.contains("hidden")));
    const notPdf = path.join(__dirname, "fixtures", "faux-cv.pdf"); fs.writeFileSync(notPdf, "ceci n'est pas un pdf");
    await (await C.$("#a-file")).uploadFile(notPdf);
    ok("3. Un faux PDF est refusé", await waitFor(C, () => /n’est pas un PDF/.test(document.getElementById("cv-state").textContent), 6000));
    await C.type("#a-prenom", NAME); await C.type("#a-nom", "Parcours"); await C.type("#a-mail", "zz-candidat-test@example.com"); await C.type("#a-tel", "+216 00 000 000");
    await C.type("#a-ecole", "ENIT"); await C.select("#a-sujet0", "STRAT01");
    await C.click("#b-paste"); await C.type("#a-cvtext", "Étudiant ingénieur en dernière année à l’ENIT, spécialité génie industriel. Stage de 4 mois chez un industriel : optimisation de la chaîne logistique, modèle Excel, tableau de bord Power BI. Projet de fin d’année sur la stratégie d’expansion d’une PME. Français courant, anglais B2.");
    t = Date.now(); await C.click("#b-apply");
    ok("3. Candidature envoyée", await waitFor(C, () => document.getElementById("ok-title").textContent === "Candidature reçue")); timings["envoi candidature"] = Date.now() - t;
    await C.click("#b-next");
    // pre-selection
    ok("4. Présélection affichée", await waitFor(C, () => !document.getElementById("s-quest").classList.contains("hidden")));
    await C.click("#b-quest");
    ok("4. Questions obligatoires vérifiées", await waitFor(C, () => /sans réponse/.test(document.getElementById("quest-err").textContent), 4000));
    await C.$$eval("#quest .q-block", bs => bs.forEach(b => { const c = b.querySelectorAll(".choices button"); if (c.length) c[Math.min(2, c.length - 1)].click(); }));
    await C.$eval('#quest input[type="date"]', e => { e.value = "2027-02-01"; e.dispatchEvent(new Event("change")); });
    await C.click("#b-quest");
    ok("4. Présélection validée, entretien annoncé 20 min max", await waitFor(C, () => document.getElementById("ok-title").textContent === "Présélection terminée" && /20 minutes au maximum/.test(document.getElementById("s-ok").textContent)));
    await C.click("#b-next");
    // interview intro
    ok("5. Intro entretien : oral obligatoire, dictée locale", await waitFor(C, () => /Entretien oral/.test(document.getElementById("iv-env").textContent) && /fonctionne sur votre ordinateur/.test(document.getElementById("iv-env").textContent)));
    await waitFor(C, () => { const b = [...document.querySelectorAll("#idc-iv button")].find(x => /Prendre/.test(x.textContent)); return b && !b.disabled; }, 15000);
    await C.evaluate(() => [...document.querySelectorAll("#idc-iv button")].find(x => /Prendre/.test(x.textContent))?.click());
    ok("5. Photo d’identité prise", await waitFor(C, () => /Photo enregistrée/.test(document.getElementById("idc-iv").textContent) && !document.getElementById("b-iv").disabled, 15000));
    t = Date.now(); await C.click("#b-iv");
    ok("6. Entretien oral démarré, 1re question à l’écran", await waitFor(C, () => /présentez-vous/.test(document.getElementById("subtitle").textContent) && document.getElementById("b-answer").offsetParent !== null, 20000)); timings["démarrage entretien"] = Date.now() - t;
    ok("6. Compte à rebours ~20:00", /^(20:00|19:[0-5]\d)$/.test(await txt(C, "#timer")), await txt(C, "#timer"));
    ok("6. Pas de bouton « répondre par écrit » (oral obligatoire)", await C.evaluate(() => document.getElementById("b-totext").classList.contains("hidden")));
    ok("6. Caméra active (présence)", await C.evaluate(() => !document.getElementById("selfview").classList.contains("hidden")));
    const REP = {
      fr: "Lors de mon stage chez un industriel, j’ai analysé la chaîne logistique, construit un modèle sous Excel qui a réduit les ruptures de stock de quinze pour cent, et présenté mes recommandations à la direction, qui les a adoptées.",
      en: "During my internship I analysed the supply chain of a manufacturer, built an Excel model that reduced stock outages by fifteen percent, and presented my recommendations to the management team, who adopted them.",
    };
    let n = 0, words = 0, t0 = Date.now();
    while (n < 30 && !(await C.evaluate(() => !document.getElementById("s-ok").classList.contains("hidden")))) {
      if (!(await waitFor(C, () => !document.getElementById("b-answer").disabled && document.getElementById("b-answer").offsetParent !== null || !document.getElementById("s-ok").classList.contains("hidden"), 20000))) break;
      if (await C.evaluate(() => !document.getElementById("s-ok").classList.contains("hidden"))) break;
      const q = await txt(C, "#subtitle"), en = /[A-Za-z]/.test(q) && /\b(you|your|the|Please|Describe|What|Why|Could)\b/.test(q);
      await C.click("#b-answer"); await waitFor(C, () => document.getElementById("b-answer").textContent.includes("terminé"));
      const r = en ? REP.en : REP.fr; words += r.split(" ").length;
      await C.evaluate((x) => __srSay(x), r); await sleep(150);
      await C.click("#b-answer");
      const moved = await waitFor(C, (b) => document.getElementById("subtitle").textContent !== b || !document.getElementById("s-ok").classList.contains("hidden"), 20000, q); n++;
      if (process.env.DEBUG_IV) console.log("iter", n, en ? "en" : "fr", "moved:", moved, "| q:", q.slice(0, 60), "| status:", await txt(C, "#status"), "| btn:", await txt(C, "#b-answer"));
    }
    timings["entretien (" + n + " réponses simulées)"] = Date.now() - t0;
    ok("6. Entretien terminé (" + n + " réponses dictées)", await waitFor(C, () => /Entretien terminé|Temps écoulé/.test(document.getElementById("ok-title").textContent), 20000) && n >= 13, n);
    const D = await C.evaluate(async () => (await (await claude.use("db")).doc("dossiers/" + __mc.UID + "/c/" + __mc.J.campId).get()).data());
    const cand = (D.transcript || []).filter(m => m.who === "cand");
    ok("6. Toutes les réponses enregistrées en entier (aucun mot perdu)", cand.length === n && cand.every(m => m.dicte && m.words >= 30), cand.map(m => m.words).join(","));
    ok("6. Diagnostic de dictée par réponse enregistré", cand.every(m => m.stt && m.stt.sessions >= 1), JSON.stringify(cand[0]?.stt));
    ok("6. Mode oral enregistré, horloge serveur posée", D.entretienMode?.effectif === "oral" && D.ivServeur?.maxMin === 20, JSON.stringify(D.entretienMode));
    // reasoning test
    await C.click("#b-next");
    ok("7. Test : 6 questions annoncées", await waitFor(C, () => /^6 questions/.test(document.getElementById("lt-rules").textContent)));
    await waitFor(C, () => { const b = [...document.querySelectorAll("#idc-lt button")].find(x => /Prendre/.test(x.textContent)); return b && !b.disabled; }, 15000);
    await C.evaluate(() => [...document.querySelectorAll("#idc-lt button")].find(x => /Prendre/.test(x.textContent))?.click());
    await waitFor(C, () => !document.getElementById("b-lt").disabled, 15000);
    await C.click("#b-lt"); await C.waitForFunction(() => !document.getElementById("s-lt").classList.contains("hidden") || /Parcours terminé|indisponible/.test(document.getElementById("ok-title")?.textContent || ""), { timeout: 10000 }).catch(() => {});
    for (let i = 0; i < 12 && await C.evaluate(() => !document.getElementById("s-lt").classList.contains("hidden")); i++) { await waitFor(C, () => document.querySelector("#lt-opts button:not([disabled])")); await C.click("#lt-opts button"); await sleep(450); }
    ok("7. Parcours terminé", await waitFor(C, () => document.getElementById("ok-title").textContent === "Parcours terminé", 20000));
    // candidate space
    await C.evaluate(() => { location.hash = "#espace"; });
    ok("8. Mon espace candidat : suivi « Suite du recrutement »", await waitFor(C, () => /Suite du recrutement/.test(document.getElementById("esp-list").textContent) && /Étape en cours : Dossier en cours d’étude/.test(document.getElementById("esp-list").textContent), 15000));
    ok("8. Création de compte proposée", await C.evaluate(() => !document.getElementById("esp-create").classList.contains("hidden")));
    const acctColour = await C.evaluate(() => { const a = document.getElementById("esp-acct"); a.classList.remove("hidden"); a.innerHTML = '<span>x</span><button class="btn ghost sm">y</button>'; const r = [getComputedStyle(a.querySelector("span")).color, getComputedStyle(a.querySelector("button")).color]; a.innerHTML = ""; a.classList.add("hidden"); return r; });
    ok("8. Barre de compte en blanc", acctColour.every(c => c === "rgb(255, 255, 255)"), acctColour.join(" "));

    /* ================= RECRUITER ================= */
    A = await (await browser.createBrowserContext()).newPage(); watch(A, "recruteur"); await A.setViewport({ width: 1366, height: 900 });
    await A.evaluateOnNewDocument(() => { window.__MC_TEST = true; });
    await A.goto(BASE + "/recruteur#admin", { waitUntil: "networkidle2", timeout: 90000 });
    await A.waitForSelector("#adm-user", { visible: true }); await A.type("#adm-user", "recruteur"); await A.type("#adm-pw", PW); await A.click("#adm-login button");
    ok("9. Connexion recruteur", await waitFor(A, () => !document.getElementById("adm").classList.contains("hidden"), 20000));
    ok("9. Jauge « entretiens oraux aujourd’hui »", await waitFor(A, () => /Entretiens oraux aujourd’hui/.test(document.getElementById("ov-oral").textContent), 20000));
    await A.click('.side a[data-tab="cands"]');
    ok("9. Le candidat apparaît dans le tableau", await waitFor(A, (nm) => document.getElementById("tbody").textContent.includes(nm), 20000, NAME));
    const id = await A.evaluate((nm) => __mc.ADM.cands.find(c => c.prenom === nm)?.id, NAME);
    await A.evaluate((i) => __mc.openSheet(i), id);
    ok("10. Fiche : réponses de l’entretien visibles, marquées « dictée »", await waitFor(A, (k) => /(\d+) réponses enregistrées/.test(document.getElementById("answers-card")?.textContent || "") && /dictée/.test(document.getElementById("answers-card").textContent), 15000));
    ok("10. Fiche : test x/6 et score /100", await waitFor(A, () => /\d\/6 bonnes réponses · score \d+\/100/.test(document.getElementById("tab-sheet").textContent), 15000));
    ok("10. Fiche : signaux oraux (réponses dictées, silence)", /réponses dictées/.test(await txt(A, "#tab-sheet")) && /Silence moyen/.test(await txt(A, "#tab-sheet")));
    ok("10. Fiche : 2 photos d’identité", await A.evaluate(() => document.querySelectorAll("#tab-sheet .photos img").length === 2));
    ok("10. Fiche : évaluation gratuite via claude.ai proposée", /Évaluer via claude\.ai/.test(await txt(A, "#tab-sheet")));
    await A.evaluate(() => document.getElementById("etape-next").click());
    ok("11. Recruteur : passage à « Entretien manager »", await waitFor(A, () => /Passer à l’étape suivante : Entretien partner/.test(document.getElementById("etape-next")?.textContent || ""), 15000));
    await C.reload({ waitUntil: "networkidle2" });
    ok("11. Candidat : voit « Entretien manager » dans son espace", await waitFor(C, () => /Étape en cours : Entretien manager/.test(document.getElementById("esp-list").textContent), 15000));

    /* ================= MOBILE ================= */
    const M = await (await browser.createBrowserContext()).newPage(); watch(M, "mobile");
    await M.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    await M.goto(BASE + "/?candidat#postuler", { waitUntil: "networkidle2", timeout: 90000 });
    ok("12. Mobile : PFE Book lisible, pas de défilement horizontal", await waitFor(M, () => document.querySelectorAll("#pfe-grid > *").length === 8) && await M.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  } catch (e) { results.push("CRASH " + (e.stack || e).toString().slice(0, 600)); }
  try { const n = await cleanup(); notes.push(n + " candidat(s) de test supprimé(s) à la fin"); } catch {}
  ok("Aucune erreur JavaScript ni violation de sécurité (CSP)", errors.length === 0, errors.join(" | "));
  const unexpected = bad.filter(b => !/\/api\/me|\/clips\/manifest/.test(b));
  ok("Aucune requête en erreur", unexpected.length === 0, unexpected.join(" | "));
  console.log(results.join("\n"));
  console.log("\nDurées : " + Object.entries(timings).map(([k, v]) => k + " " + (v / 1000).toFixed(1) + " s").join(" · "));
  if (notes.length) console.log("Notes : " + notes.join(" · "));
  console.log("\n" + results.filter(r => r.startsWith("PASS")).length + "/" + results.length + " passed");
  await browser.close();
})();
