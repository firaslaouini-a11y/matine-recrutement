// Part 1, lot 1B: the pipeline screens with PIPELINE_V2_ENABLED on (and hidden when off): kanban on a computer, list on a
// phone, move refused until the decision « Passe » (the decision form opens), feedback form, e-mail queue (no sending),
// interviewer space, the stage in « Mon espace candidat ».
const puppeteer = require("puppeteer-core");
const { spawn } = require("child_process");
const fs = require("fs"), path = require("path");
const { DatabaseSync } = require("node:sqlite");
const APP_DIR = process.argv[2] || path.join(__dirname, ".."), DATA = path.join(__dirname, "lot-p-data");
const PORT = 3134, BASE = `http://localhost:${PORT}/`, PW = "MotDePasseTest-2026-long";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 400) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const ENV = { ...process.env, DATA_DIR: DATA, ADMIN_PASSWORD: PW, ADMIN_USER: "recruteur", ANTHROPIC_API_KEY: "", COOKIE_SECURE: "false", PORT: String(PORT) };

(async () => {
  fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(DATA, { recursive: true });
  let srv = spawn(process.execPath, [path.join(APP_DIR, "server.js")], { cwd: APP_DIR, env: ENV }); await sleep(1500);
  const browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox"] });
  const errors = [];
  const waitFor = async (page, fn, ms = 8000, arg) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn, arg).catch(() => false)) return true; await sleep(100); } return false; };
  const adminPage = async (vp = { width: 1366, height: 860 }) => { const A = await browser.newPage(); await A.setViewport(vp); A.on("pageerror", e => errors.push(e.message)); A.on("dialog", d => d.accept());
    await A.evaluateOnNewDocument(() => { window.__MC_TEST = true; }); await A.goto(BASE + "recruteur#admin");
    await waitFor(A, () => !document.getElementById("adm-login").classList.contains("hidden") || !document.getElementById("adm").classList.contains("hidden"));
    if (await A.evaluate(() => document.getElementById("adm").classList.contains("hidden"))) { await A.type("#adm-user", "recruteur"); await A.type("#adm-pw", PW); await A.click("#adm-login button"); }
    await waitFor(A, () => !document.getElementById("adm").classList.contains("hidden")); return A; };
  try {
    let A = await adminPage();
    ok("interrupteur désactivé : ni onglet Pipeline ni E-mails (comme avant)", await waitFor(A, () => getComputedStyle(document.querySelector('.side a[data-tab="pipeline"]')).display === "none" && getComputedStyle(document.querySelector('.side a[data-tab="emails"]')).display === "none"));
    await A.close(); srv.kill(); await sleep(400);
    const db = new DatabaseSync(path.join(DATA, "recrutement.sqlite"));
    const put = db.prepare("INSERT OR REPLACE INTO docs(path, parent, data, updated) VALUES(?, ?, ?, ?)"), doc = (p, d) => put.run(p, p.split("/").slice(0, -1).join("/"), JSON.stringify(d), Date.now());
    doc("campagnes/campP", { titre: "Analyste PFE", typeContrat: "stage_pfe", active: true });
    const U1 = "c1".repeat(16), U2 = "d2".repeat(16);
    for (const [u, p] of [[U1, "Alice"], [U2, "Bruno"]]) { doc(`dossiers/${u}/c/campP`, { uid: u, campagneId: "campP", campagne: "Analyste PFE", statut: "termine", prenom: p, nom: "Test", email: p.toLowerCase() + "@example.org", cvTexte: "Master finance", transcript: [{ who: "ai", text: "Présentez-vous." }, { who: "cand", text: "Je suis " + p + ", étudiante en finance." }], termineAt: new Date().toISOString() }); doc(`dossiers/${u}`, { etats: { campP: "termine" } }); }
    // a dossier moved by the v3 code before the pipeline v2 (index = position in the v3 list: 1 = Entretien manager)
    const U3 = "e3".repeat(16);
    doc(`dossiers/${U3}/c/campP`, { uid: U3, campagneId: "campP", campagne: "Analyste PFE", statut: "termine", prenom: "Chloe", nom: "Test", email: "chloe@example.org", termineAt: new Date().toISOString(), etape: { index: 1, label: "Entretien manager", at: new Date().toISOString() } }); doc(`dossiers/${U3}`, { etats: { campP: "termine" } });
    db.close();
    srv = spawn(process.execPath, [path.join(APP_DIR, "server.js")], { cwd: APP_DIR, env: { ...ENV, PIPELINE_V2_ENABLED: "true" } }); await sleep(1500);
    A = await adminPage();
    await waitFor(A, () => getComputedStyle(document.querySelector('.side a[data-tab="pipeline"]')).display !== "none");
    await A.click('.side a[data-tab="pipeline"]');
    ok("Pipeline : une colonne par étape (Nouveau → Embauché, Non retenu), 2 dossiers en Évaluation, le dossier déplacé en v3 en Entretien manager", await waitFor(A, () => { const cols = [...document.querySelectorAll("#kanban .kb-col")].map(c => c.dataset.stage); const n = (st) => document.querySelector('#kanban .kb-col[data-stage="' + st + '"]').querySelectorAll(".kb-card").length; return cols.join() === "nouveau,evaluation,entretien_rh,entretien_manager,entretien_partner,proposition,embauche,non_retenu" && n("evaluation") === 2 && n("entretien_manager") === 1; }), await A.evaluate(() => [...document.querySelectorAll("#kanban .kb-col")].map(c => c.dataset.stage + ":" + c.querySelectorAll(".kb-card").length).join(" ")));
    ok("carte : nom, poste, jours dans l’étape", await A.evaluate(() => { const c = document.querySelector('#kanban .kb-card'); return /Analyste PFE/.test(c.textContent) && /\d+ j/.test(c.textContent); }));
    // move without decision: the decision form opens (no move yet)
    await A.evaluate((u) => { const c = __mc.ADM.cands.find(x => x.uid === u); __mc.openSheet(c.id); }, U1);
    await A.waitForSelector("#pl-next", { timeout: 8000 });
    await A.click("#pl-next");
    ok("« Avancer » sans décision : le formulaire de décision s’ouvre", await waitFor(A, () => /Décision : Évaluation/.test(document.querySelector("dialog.pl-dlg")?.textContent || "")));
    await A.evaluate(() => [...document.querySelectorAll("dialog.pl-dlg button")].find(b => /Enregistrer la décision/.test(b.textContent)).click()); // « Passe » (default)
    ok("décision « Passe » enregistrée puis dossier en Entretien RH", await waitFor(A, () => /Étape : Entretien RH/.test(document.getElementById("pipeline-card")?.textContent || ""), 10000), await A.evaluate(() => document.getElementById("pipeline-card")?.textContent.slice(0, 200)));
    // feedback form
    await A.waitForSelector("#pl-fb", { timeout: 8000 }); await A.click("#pl-fb");
    await waitFor(A, () => document.querySelectorAll("dialog.pl-dlg select").length >= 5);
    await A.evaluate(() => { const d = document.querySelector("dialog.pl-dlg"); d.querySelector('input[type="text"]').value = "RH Une"; d.querySelectorAll("select").forEach((s, i) => { if (i > 0 && [...s.options].some(o => o.value === "4")) s.value = "4"; }); d.querySelector("textarea").value = "Très bonne présentation"; });
    await A.evaluate(() => [...document.querySelectorAll("dialog.pl-dlg button")].find(b => /Enregistrer le feedback/.test(b.textContent)).click());
    ok("feedback saisi : affiché sur la fiche avec l’avis et les notes", await waitFor(A, () => /RH Une/.test(document.getElementById("pipeline-card")?.textContent || "") && /Avis : Passe/.test(document.getElementById("pipeline-card").textContent), 10000));
    ok("chronologie du dossier : étapes, décision et e-mail", await A.evaluate(() => /Chronologie/.test(document.getElementById("pipeline-card").textContent)));
    ok("fiche : noms des étapes lisibles sur fond clair", await A.evaluate(() => { const s = document.querySelector("#pipeline-card .stepper .now span"); return !!s && /Entretien RH/.test(s.textContent) && !/255, 255, 255/.test(getComputedStyle(s).color); }));
    // e-mail queue
    await A.click('.side a[data-tab="emails"]');
    ok("file des e-mails : l’invitation à l’entretien RH est à relire ; « Envoyer » désactivé (Odoo pas actif)", await waitFor(A, () => { const it = document.querySelector("#em-list .em-item"); return it && /Entretien RH/.test(it.querySelector("input").value) && /Bonjour Alice/.test(it.querySelector("textarea").value) && it.querySelector("textarea").value.includes("http://localhost:3134/#espace") && [...it.querySelectorAll("button")].find(b => b.textContent === "Envoyer").disabled; }));
    await A.evaluate(() => [...document.querySelectorAll("#em-list .em-item button")].find(b => /Marquer comme envoyé/.test(b.textContent)).click());
    ok("« Marquer comme envoyé manuellement » : retiré de la liste à envoyer", await waitFor(A, () => !document.querySelector("#em-list .em-item textarea")));
    // interviewer: account, assignment, own space
    const iv = await A.evaluate(async () => { const r = await fetch("/api/admin/interviewers", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ login: "manager@matine.test", nom: "Manager Un", role: "manager" }) }); return r.json(); });
    await A.evaluate(async (u) => { const c = __mc.ADM.cands.find(x => x.uid === u); await fetch("/api/admin/pipeline/assign", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ key: c.key, etape: "entretien_rh", interviewer: (await (await fetch("/api/admin/interviewers")).json()).intervieweurs[0].id }) }); }, U1);
    const ctx = await browser.createBrowserContext(), I = await ctx.newPage(); I.on("pageerror", e => errors.push(e.message));
    await I.goto(BASE + "recruteur#intervieweur"); await I.waitForSelector("#int-user", { timeout: 8000 });
    await I.type("#int-user", "manager@matine.test"); await I.type("#int-pw", iv.motDePasseProvisoire); await I.click("#int-go");
    ok("espace intervieweur : uniquement le dossier assigné, avec CV et réponses", await waitFor(I, () => document.querySelectorAll("#int-box .card[data-key]").length === 1 && /Alice/.test(document.getElementById("int-box").textContent) && !/Bruno/.test(document.getElementById("int-box").textContent)));
    await I.click("#int-box .int-fb"); await waitFor(I, () => document.querySelectorAll("dialog.pl-dlg select").length >= 4);
    await I.evaluate(() => { const d = document.querySelector("dialog.pl-dlg"); d.querySelectorAll("select").forEach(s => { if ([...s.options].some(o => o.value === "3")) s.value = "3"; }); });
    await I.evaluate(() => [...document.querySelectorAll("dialog.pl-dlg button")].find(b => /Enregistrer/.test(b.textContent)).click());
    ok("intervieweur : son feedback enregistré à son nom", await waitFor(I, () => /Manager Un/.test(document.getElementById("int-box").textContent) && /Avis : Passe/.test(document.getElementById("int-box").textContent)));
    // phone: list per stage, « Déplacer vers… » instead of drag and drop
    const M = await adminPage({ width: 390, height: 844 });
    await M.click('.side a[data-tab="pipeline"]');
    ok("téléphone : étapes en liste, menu « Déplacer vers… » sur chaque carte", await waitFor(M, () => { const k = document.getElementById("kanban"); const sel = k.querySelector(".kb-card .kb-move"); return k.querySelector(".kb-card") && getComputedStyle(sel).display !== "none" && k.scrollWidth <= document.documentElement.clientWidth + 2; }));
    // the candidate sees the stage
    const C = await (await browser.createBrowserContext()).newPage();
    await C.setCookie({ name: "mc_id", value: U1, url: BASE }); await C.goto(BASE + "#espace");
    ok("Mon espace candidat : étape « Entretien RH » affichée", await waitFor(C, () => /Entretien RH/.test(document.getElementById("v-espace").textContent), 10000), await C.evaluate(() => document.getElementById("v-espace").textContent.slice(0, 300)));
    const C3 = await (await browser.createBrowserContext()).newPage();
    await C3.setCookie({ name: "mc_id", value: U3, url: BASE }); await C3.goto(BASE + "#espace");
    ok("dossier déplacé en v3 (Entretien manager) : même étape affichée avec le pipeline v2", await waitFor(C3, () => /Étape en cours : Entretien manager/.test(document.getElementById("v-espace").textContent), 10000), await C3.evaluate(() => document.getElementById("v-espace").textContent.slice(0, 300)));
    ok("pas d’erreur JavaScript", errors.length === 0, errors.join(" | "));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  console.log(results.join("\n")); console.log("\n" + results.filter(r => r.startsWith("PASS")).length + "/" + results.length + " passed");
  await browser.close(); srv.kill();
})();
