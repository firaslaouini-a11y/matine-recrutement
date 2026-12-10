// Lot C: oral interview with a daily cap. On-device speech recognition only, review of the transcript before sending,
// automatic written fallback (no local recognition, microphone refused, cap reached), "come back tomorrow" option,
// atomic reservation, place freed by an early abandonment, oral integrity signals, recruiter gauge and settings.
const puppeteer = require("puppeteer-core");
const { spawn } = require("child_process");
const fs = require("fs"), path = require("path");
const APP_DIR = process.argv[2] || path.join(__dirname, ".."), HERE = __dirname, DATA = path.join(HERE, "lot-c-data");
const PORT = 3121, BASE = `http://localhost:${PORT}/`, PW = "MotDePasseTest-2026-long", MIN = 60000;
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 800) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
(async () => {
  fs.rmSync(DATA, { recursive: true, force: true });
  let log = "";
  const srv = spawn(process.execPath, [path.join(APP_DIR, "server.js")], { cwd: APP_DIR, env: { ...process.env, PORT: String(PORT), ADMIN_USER: "recruteur", ADMIN_PASSWORD: PW, ANTHROPIC_API_KEY: "", DATA_DIR: DATA, COOKIE_SECURE: "false", TEST_CLOCK: "1" } });
  srv.stdout.on("data", d => log += d); srv.stderr.on("data", d => log += d);
  await sleep(1500);
  const H = { "content-type": "application/json", "x-mc": "1" };
  const clock = (offsetMs) => fetch(BASE + "api/test/clock", { method: "POST", headers: H, body: JSON.stringify({ offsetMs }) });
  const browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
  const errors = [];
  const newPage = async (ctx, pre) => { const p = await ctx.newPage(); p.on("pageerror", e => errors.push(e.message)); p.on("dialog", d => d.accept()); await p.evaluateOnNewDocument(fs.readFileSync(path.join(HERE, "fakespeech.js"), "utf8")); await p.evaluateOnNewDocument((x) => { window.__MC_TEST = true; Object.assign(window, x || {}); }, pre || {}); return p; };
  const waitFor = async (page, fn, ms = 6000, arg) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn, arg).catch(() => false)) return true; await sleep(50); } return false; };
  const visible = (page, sel) => page.$eval(sel, e => !e.classList.contains("hidden") && e.offsetParent !== null).catch(() => false);
  // a candidate driven through the HTTP API only (for the concurrency test)
  const apiCand = async (camp) => {
    const me = await fetch(BASE + "api/me"); const cookie = me.headers.get("set-cookie").split(";")[0]; const { id } = await me.json();
    const call = (p, body) => fetch(BASE + p.slice(1), { method: "POST", headers: { ...H, cookie }, body: JSON.stringify(body) }).then(r => r.json());
    await call("/api/db", { op: "set", path: `dossiers/${id}/c/${camp}`, data: { statut: "presel" } });
    return { id, reserve: () => call("/api/oral/reserve", { camp }) };
  };
  try {
    /* ---------- recruiter: settings */
    const A = await newPage(await browser.createBrowserContext());
    await A.goto(BASE + "recruteur#admin"); await waitFor(A, () => !document.getElementById("adm-login").classList.contains("hidden"));
    await A.type("#adm-user", "recruteur"); await A.type("#adm-pw", PW); await A.click("#adm-login button");
    await waitFor(A, () => !document.getElementById("adm").classList.contains("hidden"));
    await A.click('.side a[data-tab="systeme"]');
    ok("Système tab: default cap 20 per day, written fallback", await waitFor(A, () => document.getElementById("set-max")?.value === "20" && document.getElementById("set-beh")?.value === "ecrit"));
    ok("Système tab: gauge 0 / 20 and no paid provider", await A.evaluate(() => /Entretiens oraux aujourd’hui\s*0 \/ 20/.test(document.getElementById("sys-quota").textContent) && /aucun appel payant \(0 €\)/.test(document.getElementById("sys-quota").textContent)));
    await A.evaluate(() => { document.getElementById("set-max").value = "1"; });
    await A.evaluate(() => [...document.querySelectorAll("#sys-settings button")].find(b => /Enregistrer/.test(b.textContent)).click());
    ok("cap set to 1 from the recruiter space", await waitFor(A, () => document.getElementById("set-max")?.value === "1" && /0 \/ 1/.test(document.getElementById("sys-quota").textContent)));
    const bad = await A.evaluate(async () => (await fetch("/api/admin/settings", { method: "PUT", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ oral_interviews_max_per_day: -5 }) })).status);
    ok("out-of-range setting refused", bad === 400, bad);
    const campId = await A.evaluate(async () => (await (await claude.use("db")).collection("campagnes").add({ titre: "Stage oral", specialites: ["strategie"], active: true, visibilite: "publique", modeEntretien: "auto", relectureTranscription: true, createdAt: new Date().toISOString() })).id);

    const toInterview = async (C, name) => {
      await C.goto(BASE + "#c-" + campId); await waitFor(C, () => !document.getElementById("s-welcome").classList.contains("hidden"));
      ok(name + ": no video-recording consent any more", !(await C.$("#k-video")));
      await C.click("#k-data"); await C.click("#k-keep"); await C.click("#b-begin");
      await waitFor(C, () => !document.getElementById("s-apply").classList.contains("hidden"));
      await C.type("#a-prenom", name); await C.type("#a-nom", "Test"); await C.type("#a-mail", name.toLowerCase() + "@example.com"); await C.select("#a-sujet0", "STRAT01");
      await C.click("#b-paste"); await C.type("#a-cvtext", "Étudiant en master stratégie. Stage de 4 mois en conseil. Excel, PowerPoint, études de marché. Français et anglais courants.");
      await C.click("#b-apply"); await waitFor(C, () => document.getElementById("ok-title").textContent === "Candidature reçue"); await C.click("#b-next");
      await waitFor(C, () => !document.getElementById("s-quest").classList.contains("hidden"));
      await C.$$eval("#quest .q-block", bs => bs.forEach(b => { const c = b.querySelector(".choices button"); if (c) c.click(); }));
      await C.$eval('#quest input[type="date"]', e => { e.value = "2027-02-01"; e.dispatchEvent(new Event("change")); });
      await C.click("#b-quest"); await waitFor(C, () => document.getElementById("ok-title").textContent === "Présélection terminée"); await C.click("#b-next");
      await waitFor(C, () => !document.getElementById("s-iv-intro").classList.contains("hidden"));
    };
    const dossier = (C) => C.evaluate(async () => (await (await claude.use("db")).doc("dossiers/" + __mc.UID + "/c/" + __mc.J.campId).get()).data());

    /* ---------- downloadable speech model: starting never waits for installation */
    const C0 = await newPage(await browser.createBrowserContext(), { __srAvail: "downloadable" });
    await toInterview(C0, "Test");
    ok("downloadable model: explicit activation button is offered", await visible(C0, "#b-sttinstall"));
    await C0.click("#b-iv");
    ok("downloadable model: optional interview starts in writing without installing", await waitFor(C0, () => !document.getElementById("typed").classList.contains("hidden") && /présentez-vous/.test(document.getElementById("subtitle").textContent), 8000));
    ok("downloadable model: start did not install or wait for speech model", await C0.evaluate(() => window.__srInstallCalls || 0) === 0);

    /* ---------- candidate 1: oral, review and correction of the transcript */
    const C1 = await newPage(await browser.createBrowserContext());
    await toInterview(C1, "Ines");
    ok("C1 intro: oral interview announced, on-device recognition", await waitFor(C1, () => /Entretien oral/.test(document.getElementById("iv-env").textContent) && /fonctionne sur votre ordinateur/.test(document.getElementById("iv-env").textContent)));
    await C1.click("#b-iv");
    ok("C1: oral interview started (answer by voice)", await waitFor(C1, () => !document.getElementById("b-answer").classList.contains("hidden") && /présentez-vous/.test(document.getElementById("subtitle").textContent), 8000));
    ok("C1: the browser was asked for ON-DEVICE recognition in fr and en", await C1.evaluate(() => (window.__srAvailAsked || []).some(o => o.processLocally === true && o.langs.includes("fr-FR") && o.langs.includes("en-US"))));
    await waitFor(C1, () => !document.getElementById("b-answer").disabled);
    await sleep(1200); // a short silence before answering
    await C1.click("#b-answer"); await waitFor(C1, () => document.getElementById("b-answer").textContent.includes("terminé"));
    await C1.evaluate(() => __srSay("Je suis étudiante en stratégie et passionnée de conseil"));
    await C1.click("#b-answer");
    ok("C1: transcript shown for review before sending", await waitFor(C1, () => !document.getElementById("typed").classList.contains("hidden") && /passionnée de conseil/.test(document.getElementById("typed").value) && /Envoyer ma réponse/.test(document.getElementById("b-send").textContent)));
    ok("C1: recognition ran with processLocally = true", await C1.evaluate(() => (window.__srLocal || []).length > 0 && window.__srLocal.every(x => x === true)), await C1.evaluate(() => JSON.stringify(window.__srLocal)));
    const before = await C1.$eval("#subtitle", e => e.textContent);
    await C1.evaluate(() => { const t = document.getElementById("typed"), add = " (texte ajouté depuis un autre document pour compléter la réponse)"; const dt = new DataTransfer(); dt.setData("text/plain", add); t.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true })); t.value = t.value.replace("étudiante", "étudiante en master") + add; });
    await C1.click("#b-send");
    await waitFor(C1, (b) => document.getElementById("subtitle").textContent !== b, 6000, before);
    await sleep(500);
    let D1 = await dossier(C1);
    const a1 = (D1.iv?.log || []).find(m => m.who === "cand");
    ok("C1: answer stored as dictated AND corrected, with the paste counted", a1 && a1.dicte === true && a1.corrige === true && a1.typed === false && a1.colle > 0 && /en master/.test(a1.text), JSON.stringify(a1));
    ok("C1: silence before the answer measured", a1 && typeof a1.silenceAvantSec === "number" && a1.silenceAvantSec >= 1, JSON.stringify(a1?.silenceAvantSec));
    ok("C1: effective mode kept in the dossier", D1.entretienMode?.effectif === "oral", JSON.stringify(D1.entretienMode));
    ok("C1: no audio or video stored", !(await A.evaluate(async () => (await fetch("/api/assets").then(r => r.json()).catch(() => ({}))).assets?.some(a => /audio|video/.test(a.type)))));

    /* ---------- candidate 2: cap reached → written, explicitly */
    const C2 = await newPage(await browser.createBrowserContext());
    await toInterview(C2, "Omar");
    await C2.click("#b-iv");
    ok("C2: cap reached → written interview, reason shown", await waitFor(C2, () => !document.getElementById("typed").classList.contains("hidden") && /nombre maximal d’entretiens oraux du jour/.test(document.getElementById("iv-mode").textContent), 8000), await C2.$eval("#iv-mode", e => e.textContent));
    ok("C2: Lina silent in the written fallback", await C2.evaluate(() => (window.__spoken || []).length === 0));
    ok("C2: fallback reason in the dossier", (await dossier(C2)).entretienMode?.raison === "plafond");

    /* ---------- candidate 3: no on-device recognition in this browser → written, no place used */
    const C3 = await newPage(await browser.createBrowserContext(), { __srAvail: "unavailable" });
    await toInterview(C3, "Sami");
    ok("C3 intro: written announced, local recognition unavailable", await waitFor(C3, () => /Entretien écrit, car la reconnaissance vocale sur l’appareil n’est pas disponible/.test(document.getElementById("iv-env").textContent)));
    await C3.click("#b-iv");
    ok("C3: written interview", await waitFor(C3, () => !document.getElementById("typed").classList.contains("hidden"), 8000));
    ok("C3: the speech engine was never started", await C3.evaluate(() => (window.__srLocal || []).length === 0));
    const u1 = await A.evaluate(async () => (await fetch("/api/admin/usage").then(r => r.json())).oral.used);
    ok("only the oral interview uses a place (1)", u1 === 1, u1);

    /* ---------- "come back tomorrow" behaviour */
    await A.evaluate(async () => fetch("/api/admin/settings", { method: "PUT", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ oral_cap_behavior: "report" }) }));
    const C4 = await newPage(await browser.createBrowserContext());
    await toInterview(C4, "Lina");
    await C4.click("#b-iv");
    ok("C4: cap reached with 'report' → come back tomorrow", await waitFor(C4, () => document.getElementById("ok-title").textContent === "Revenez demain pour votre entretien", 8000), await C4.$eval("#ok-title", e => e.textContent));
    ok("C4: no mode fixed, the interview can start tomorrow", !(await dossier(C4)).entretienMode);
    await A.evaluate(async () => fetch("/api/admin/settings", { method: "PUT", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ oral_cap_behavior: "ecrit", oral_interviews_max_per_day: 2 }) }));

    /* ---------- atomic reservation: two simultaneous starts for the last place */
    const X = await apiCand(campId), Y = await apiCand(campId);
    const [rx, ry] = await Promise.all([X.reserve(), Y.reserve()]);
    ok("two simultaneous starts for 1 remaining place: exactly one gets it", [rx, ry].filter(r => r.ok).length === 1, JSON.stringify([rx, ry]));
    const again = await (rx.ok ? X : Y).reserve();
    ok("resuming the same interview reuses its place", again.ok && again.resumed, JSON.stringify(again));

    /* ---------- abandoned in the first 2 minutes (no answer): the place is freed */
    await clock(3 * MIN);
    const u2 = await A.evaluate(async () => (await fetch("/api/admin/usage").then(r => r.json())).oral);
    ok("abandoned start freed after 2 min; the started interview keeps its place", u2.used === 1, JSON.stringify(u2));
    const Z = await apiCand(campId);
    ok("the freed place can be taken", (await Z.reserve()).ok);

    /* ---------- recruiter: gauge on the dashboard */
    await A.click('.side a[data-tab="overview"]');
    ok("dashboard gauge 'entretiens oraux aujourd’hui'", await waitFor(A, () => /Entretiens oraux aujourd’hui\s*2 \/ 2/.test(document.getElementById("ov-oral").textContent), 20000), await A.$eval("#ov-oral", e => e.textContent));

    /* ---------- C1 closes (time limit) and the oral signals reach the sheet */
    await clock(25 * MIN);
    await C1.reload(); await waitFor(C1, () => !document.getElementById("s-iv-intro").classList.contains("hidden"), 8000);
    await C1.click("#b-iv");
    await waitFor(C1, () => /Temps écoulé/.test(document.getElementById("ok-title").textContent), 10000);
    D1 = await dossier(C1);
    ok("C1 integrity: oral, 1 dictated, 1 corrected, silence measured", D1.integrite?.modeEntretien === "oral" && D1.integrite.reponsesDictees === 1 && D1.integrite.reponsesCorrigees === 1 && D1.integrite.silenceMoyenSec >= 1, JSON.stringify(D1.integrite));
    await A.click('.side a[data-tab="cands"]');
    await waitFor(A, () => /Ines/.test(document.getElementById("tbody").textContent), 8000);
    await A.evaluate(() => [...document.querySelectorAll("#tbody tr")].find(tr => /Ines/.test(tr.textContent)).click());
    ok("sheet: dictated / corrected answers and silence", await waitFor(A, () => /1 réponse dictée, dont 1 corrigée par le candidat avant l’envoi/.test(document.getElementById("tab-sheet").textContent) && /Silence moyen avant de répondre/.test(document.getElementById("tab-sheet").textContent), 8000));
    ok("sheet transcript marks 'dictée puis corrigée'", await A.evaluate(() => /CANDIDAT \(dictée puis corrigée, \d+ car\. collés\)/.test(document.getElementById("tab-sheet").textContent)));
    await A.evaluate(() => [...document.querySelectorAll("#tbody tr")].find(tr => /Omar/.test(tr.textContent))?.click());
    ok("no JS errors", errors.length === 0, errors.join(" | "));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  console.log(results.join("\n")); console.log("\n" + results.filter(r => r.startsWith("PASS")).length + "/" + results.length + " passed");
  if (results.some(r => !r.startsWith("PASS"))) console.log("\n--- server log ---\n" + log.slice(-3000));
  await browser.close(); srv.kill();
})();
