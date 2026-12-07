// Oral answers collected directly at « J’ai terminé » (default), and the recruitment stages after the online journey:
// the recruiter moves the candidate from one stage to the next, the candidate follows them and cannot change them.
const puppeteer = require("puppeteer-core");
const { spawn } = require("child_process");
const fs = require("fs"), path = require("path");
const APP_DIR = process.argv[2] || path.join(__dirname, ".."), HERE = __dirname, DATA = path.join(HERE, "lot-f-data");
const PORT = 3124, BASE = `http://localhost:${PORT}/`, PW = "MotDePasseTest-2026-long", MIN = 60000;
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 800) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
(async () => {
  fs.rmSync(DATA, { recursive: true, force: true });
  let log = "";
  const srv = spawn(process.execPath, [path.join(APP_DIR, "server.js")], { cwd: APP_DIR, env: { ...process.env, PORT: String(PORT), ADMIN_USER: "recruteur", ADMIN_PASSWORD: PW, ANTHROPIC_API_KEY: "", DATA_DIR: DATA, COOKIE_SECURE: "false", TEST_CLOCK: "1" } });
  srv.stdout.on("data", d => log += d); srv.stderr.on("data", d => log += d);
  await sleep(1500);
  const H = { "content-type": "application/json", "x-mc": "1" };
  const browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
  const errors = [];
  const newPage = async (ctx) => { const p = await ctx.newPage(); p.on("pageerror", e => errors.push(e.message)); p.on("dialog", d => d.accept()); await p.evaluateOnNewDocument(fs.readFileSync(path.join(HERE, "fakespeech.js"), "utf8")); await p.evaluateOnNewDocument(() => { window.__MC_TEST = true; const g = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); window.__streams = []; navigator.mediaDevices.getUserMedia = async (c) => { const s = await g(c); window.__streams.push({ c, s }); return s; }; }); return p; };
  const waitFor = async (page, fn, ms = 6000, arg) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn, arg).catch(() => false)) return true; await sleep(50); } return false; };
  try {
    const A = await newPage(await browser.createBrowserContext());
    await A.goto(BASE + "recruteur#admin"); await waitFor(A, () => !document.getElementById("adm-login").classList.contains("hidden"));
    await A.type("#adm-user", "recruteur"); await A.type("#adm-pw", PW); await A.click("#adm-login button");
    await waitFor(A, () => !document.getElementById("adm").classList.contains("hidden"));
    await A.click('.side a[data-tab="camps"]'); await sleep(300); await A.click("#b-newcamp");
    ok("campaign form: review of the transcript off by default, default stages", await waitFor(A, () => document.getElementById("ce-relecture")?.checked === false && /Dossier en cours d’étude\nEntretien manager\nEntretien partner\nEntretien RH/.test(document.getElementById("ce-etapes")?.value || "")));
    await A.evaluate(() => [...document.querySelectorAll("#camp-edit button")].find(b => b.textContent === "Annuler").click());
    const campId = await A.evaluate(async () => (await (await claude.use("db")).collection("campagnes").add({ titre: "Stage oral direct", specialites: ["strategie"], active: true, visibilite: "publique", modeEntretien: "auto",
      etapesRecrutement: ["Dossier en cours d’étude", "Entretien manager", "Proposition d’embauche", "Embauché"], nbQuestionsTest: 4, createdAt: new Date().toISOString() })).id);

    /* ---------- candidate: oral, the spoken answer is collected at « J’ai terminé » */
    const C = await newPage(await browser.createBrowserContext());
    await C.goto(BASE + "#c-" + campId); await waitFor(C, () => !document.getElementById("s-welcome").classList.contains("hidden"));
    await C.click("#k-data"); await C.click("#k-keep"); await C.click("#b-begin");
    await waitFor(C, () => !document.getElementById("s-apply").classList.contains("hidden"));
    await C.type("#a-prenom", "Mehdi"); await C.type("#a-nom", "Test"); await C.type("#a-mail", "mehdi@example.com"); await C.select("#a-sujet0", "STRAT01");
    await C.click("#b-paste"); await C.type("#a-cvtext", "Étudiant en master stratégie. Stage de 4 mois en conseil. Excel, PowerPoint, études de marché. Français et anglais courants.");
    await C.click("#b-apply"); await waitFor(C, () => document.getElementById("ok-title").textContent === "Candidature reçue"); await C.click("#b-next");
    await waitFor(C, () => !document.getElementById("s-quest").classList.contains("hidden"));
    await C.$$eval("#quest .q-block", bs => bs.forEach(b => { const c = b.querySelector(".choices button"); if (c) c.click(); }));
    await C.$eval('#quest input[type="date"]', e => { e.value = "2027-02-01"; e.dispatchEvent(new Event("change")); });
    await C.click("#b-quest"); await waitFor(C, () => document.getElementById("ok-title").textContent === "Présélection terminée"); await C.click("#b-next");
    await waitFor(C, () => !document.getElementById("s-iv-intro").classList.contains("hidden"));
    ok("intro: speak, « J’ai terminé », the answer is transcribed and recorded", await waitFor(C, () => /« J’ai terminé » : votre réponse est transcrite et enregistrée\./.test(document.getElementById("iv-env").textContent)));
    await C.click("#b-iv");
    ok("oral interview started", await waitFor(C, () => /présentez-vous/.test(document.getElementById("subtitle").textContent) && !document.getElementById("b-answer").disabled && document.getElementById("b-answer").offsetParent !== null, 10000));
    ok("no microphone kept open by the page during the interview (left to the speech engine)", await C.evaluate(() => window.__streams.every(x => x.s.getAudioTracks().every(t => t.readyState === "ended"))), await C.evaluate(() => JSON.stringify(window.__streams.map(x => [x.c, x.s.getAudioTracks().map(t => t.readyState)]))));
    const q1 = await C.$eval("#subtitle", e => e.textContent);
    await C.click("#b-answer"); await waitFor(C, () => document.getElementById("b-answer").textContent.includes("terminé"));
    await C.evaluate(() => __srSay("Je suis étudiant en master de stratégie à Tunis, passionné par le conseil, et pendant mon stage de quatre mois j’ai construit un modèle financier et présenté trois recommandations au client."));
    ok("live transcript shown while speaking", await waitFor(C, () => /modèle financier/.test(document.getElementById("live").textContent)));
    await C.click("#b-answer");
    ok("« J’ai terminé » sends the answer: next question, no review step", await waitFor(C, (q) => document.getElementById("subtitle").textContent !== q, 6000, q1) && await C.evaluate(() => document.getElementById("typed").classList.contains("hidden")));
    await sleep(400);
    const iv = await C.evaluate(async () => (await (await claude.use("db")).doc("dossiers/" + __mc.UID + "/c/" + __mc.J.campId).get()).data().iv);
    const a1 = (iv?.log || []).find(m => m.who === "cand");
    ok("answer stored as dictated, with its text", a1 && a1.dicte === true && !a1.typed && /modèle financier/.test(a1.text), JSON.stringify(a1));

    /* finish quickly: time limit, then the 4-question test */
    await fetch(BASE + "api/test/clock", { method: "POST", headers: H, body: JSON.stringify({ offsetMs: 25 * MIN }) });
    await C.reload(); await waitFor(C, () => !document.getElementById("s-iv-intro").classList.contains("hidden"), 8000); await C.click("#b-iv");
    await waitFor(C, () => /Temps écoulé/.test(document.getElementById("ok-title").textContent), 10000);
    await fetch(BASE + "api/test/clock", { method: "POST", headers: H, body: JSON.stringify({ offsetMs: 0 }) });
    await C.click("#b-next"); await waitFor(C, () => !document.getElementById("s-lt-intro").classList.contains("hidden")); await C.click("#b-lt"); await C.waitForFunction(() => !document.getElementById("s-lt").classList.contains("hidden") || /Parcours terminé|indisponible/.test(document.getElementById("ok-title")?.textContent || ""), { timeout: 10000 }).catch(() => {});
    for (let i = 0; i < 12 && await C.evaluate(() => !document.getElementById("s-lt").classList.contains("hidden")); i++) { await waitFor(C, () => document.querySelector("#lt-opts button:not([disabled])")); await C.click("#lt-opts button"); await sleep(420); }
    ok("journey finished", await waitFor(C, () => document.getElementById("ok-title").textContent === "Parcours terminé", 10000));

    /* ---------- candidate follows: first stage */
    await C.goto(BASE + "#espace");
    ok("candidate space: « Suite du recrutement », first stage current", await waitFor(C, () => /Suite du recrutement/.test(document.getElementById("esp-list").textContent) && /Étape en cours : Dossier en cours d’étude/.test(document.getElementById("esp-list").textContent), 8000),
      await C.$eval("#esp-list", e => e.textContent.slice(0, 400)));
    const uid = await C.evaluate(() => __mc.UID);
    const P = `dossiers/${uid}/c/${campId}`;
    await C.evaluate(async (p) => { try { await (await claude.use("db")).doc(p).update({ etape: { index: 3, label: "Embauché" } }); } catch {} }, P);
    const self = await C.evaluate(async (p) => (await (await claude.use("db")).doc(p).get()).data().etape, P);
    ok("the candidate cannot move themselves to another stage", !self, JSON.stringify(self));

    /* ---------- recruiter moves the candidate */
    await A.click('.side a[data-tab="cands"]');
    await waitFor(A, () => /Mehdi/.test(document.getElementById("tbody").textContent), 8000);
    await A.evaluate(() => [...document.querySelectorAll("#tbody tr")].find(tr => /Mehdi/.test(tr.textContent)).click());
    ok("sheet: stages card, first stage after the journey", await waitFor(A, () => /Étapes du recrutement/.test(document.getElementById("etape-card")?.textContent || "") && /Passer à l’étape suivante : Entretien manager/.test(document.getElementById("etape-next")?.textContent || ""), 8000));
    await A.evaluate(() => document.getElementById("etape-next").click());
    ok("recruiter: candidate moved to « Entretien manager »", await waitFor(A, () => /Passer à l’étape suivante : Proposition d’embauche/.test(document.getElementById("etape-next")?.textContent || ""), 8000));
    ok("recruiter decision follows the stage", await waitFor(A, () => document.getElementById("dec-sel")?.value === "Entretien manager planifié", 6000), await A.$eval("#dec-sel", e => e.value));
    await C.reload();
    ok("candidate sees « Entretien manager » as the current stage", await waitFor(C, () => /Étape en cours : Entretien manager/.test(document.getElementById("esp-list").textContent), 8000));
    await A.evaluate(() => document.getElementById("etape-next").click()); await waitFor(A, () => /Passer à l’étape suivante : Embauché/.test(document.getElementById("etape-next")?.textContent || ""), 8000);
    await A.evaluate(() => document.getElementById("etape-next").click());
    ok("last stage « Embauché »: no next step, decision « Embauché »", await waitFor(A, () => !document.getElementById("etape-next") && document.getElementById("dec-sel")?.value === "Embauché", 8000));
    ok("stage history kept", await A.evaluate(() => /Historique : Entretien manager .* › Proposition d’embauche .* › Embauché/.test(document.getElementById("etape-card").textContent)));
    ok("sheet: answers card open, with the dictated answer and how it was given", await A.evaluate(() => /Réponses de l’entretien/.test(document.getElementById("answers-card")?.textContent || "") && /modèle financier/.test(document.getElementById("answers-card").textContent) && /dictée/.test(document.getElementById("answers-card").textContent)));
    await A.click('.side a[data-tab="cands"]'); ok("table shows the stage", await waitFor(A, () => /étape : Embauché/.test(document.getElementById("tbody").textContent), 6000)); await A.evaluate(() => [...document.querySelectorAll("#tbody tr")].find(tr => /Mehdi/.test(tr.textContent)).click()); await waitFor(A, () => !!document.getElementById("etape-card"), 6000);
    const key = await A.evaluate(async () => (await (await fetch("/api/admin/keys", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ name: "t" }) })).json()).key);
    const api = await (await fetch(BASE + "api/v1/candidates", { headers: { authorization: "Bearer " + key } })).json();
    const m = (api.candidates || api.data || []).find(x => x.first_name === "Mehdi");
    ok("API: recruitment stage", m?.recruitment_stage?.label === "Embauché", JSON.stringify(m?.recruitment_stage));

    /* ---------- not retained */
    await A.evaluate(() => [...document.querySelectorAll("#etape-card button")].find(b => /Revenir/.test(b.textContent)).click());
    await waitFor(A, () => !!document.getElementById("etape-non"), 8000);
    await A.evaluate(() => document.getElementById("etape-non").click());
    ok("recruiter: « Ne pas retenir » → decision « Non retenu »", await waitFor(A, () => document.getElementById("dec-sel")?.value === "Non retenu" && /Candidature non retenue/.test(document.getElementById("etape-card").textContent), 8000));
    await C.reload();
    ok("candidate is told, kindly", await waitFor(C, () => /n’a pas été retenue pour ce poste/.test(document.getElementById("esp-list").textContent), 8000));
    /* ---------- real portrait of Lina instead of the drawn avatar */
    const JPG = fs.readFileSync(path.join(HERE, "fixtures", "portrait.jpg")).toString("base64");
    const st = await A.evaluate(async (b64) => { const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0)); const bad = await fetch("/api/admin/avatar", { method: "POST", headers: { "content-type": "image/jpeg", "x-mc": "1" }, body: new TextEncoder().encode("pas une image") }); const good = await fetch("/api/admin/avatar", { method: "POST", headers: { "content-type": "image/jpeg", "x-mc": "1" }, body: bytes }); return [bad.status, good.status]; }, JPG);
    ok("portrait: a non-image refused, a real JPEG accepted (recruiter only)", st[0] === 400 && st[1] === 200, JSON.stringify(st));
    const anon = await fetch(BASE + "api/admin/avatar", { method: "POST", headers: { "content-type": "image/jpeg", "x-mc": "1" }, body: Buffer.from(JPG, "base64") });
    ok("portrait: candidates cannot set it", anon.status === 401, anon.status);
    const pub = await (await fetch(BASE + "avatar")).headers.get("content-type");
    ok("portrait served publicly as an image", pub === "image/jpeg", pub);
    const C2 = await newPage(await browser.createBrowserContext());
    await C2.goto(BASE + "#c-" + campId);
    ok("candidate page shows the real portrait instead of the drawing", await waitFor(C2, () => [...document.querySelectorAll("img.avatar")].every(i => /\/avatar\?v=/.test(i.src)), 6000));
    ok("no JS errors", errors.length === 0, errors.join(" | "));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  console.log(results.join("\n")); console.log("\n" + results.filter(r => r.startsWith("PASS")).length + "/" + results.length + " passed");
  if (results.some(r => !r.startsWith("PASS"))) console.log("\n--- server log ---\n" + log.slice(-3000));
  await browser.close(); srv.kill();
})();
