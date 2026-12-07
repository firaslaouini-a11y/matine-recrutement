// Written interview mode: Lina silent, questions on screen, written answers, paste detection.
const puppeteer = require("puppeteer-core");
const { spawn } = require("child_process");
const fs = require("fs"), path = require("path");
const APP_DIR = process.argv[2] || require("path").join(__dirname, ".."), HERE = __dirname, DATA = path.join(HERE, "lan-data");
const BASE = "http://192.168.1.215:3116/", PW = "MotDePasseTest-2026-long";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 1500) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
(async () => {
  fs.rmSync(DATA, { recursive: true, force: true });
  const srv = spawn(process.execPath, [path.join(APP_DIR, "server.js")], { cwd: APP_DIR, env: { ...process.env, PORT: "3116", ADMIN_USER: "recruteur", ADMIN_PASSWORD: PW, ANTHROPIC_API_KEY: "", DATA_DIR: DATA, COOKIE_SECURE: "false" }, stdio: "ignore" });
  await sleep(1500);
  const browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
  const errors = [];
  const newPage = async (ctx) => { const p = await ctx.newPage(); p.on("pageerror", e => errors.push(e.message)); p.on("dialog", d => d.accept()); await p.evaluateOnNewDocument(fs.readFileSync(path.join(HERE, "fakespeech.js"), "utf8")); return p; };
  const waitFor = async (page, fn, ms = 6000, arg) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn, arg).catch(() => false)) return true; await sleep(50); } return false; };
  const visible = (page, sel) => page.$eval(sel, e => !e.classList.contains("hidden") && e.offsetParent !== null).catch(() => false);
  try {
    const A = await newPage(await browser.createBrowserContext());
    await A.goto(BASE + "recruteur#admin"); await waitFor(A, () => !document.getElementById("adm-login").classList.contains("hidden"));
    await A.type("#adm-user", "recruteur"); await A.type("#adm-pw", PW); await A.click("#adm-login button");
    await waitFor(A, () => !document.getElementById("adm").classList.contains("hidden"));
    // the campaign form offers the mode, "écrit" by default for a new campaign
    await A.click('.side a[data-tab="camps"]'); await sleep(300);
    await A.evaluate(() => [...document.querySelectorAll("#tab-camps button")].find(b => /Nouvelle campagne/.test(b.textContent))?.click());
    ok("new-campaign form: interview mode defaults to written", await waitFor(A, () => document.getElementById("ce-me")?.value === "ecrit"), await A.evaluate(() => document.getElementById("ce-me")?.value));
    const campId = await A.evaluate(async () => { const db = await claude.use("db"); return (await db.collection("campagnes").add({ titre: "Stage RH écrit", specialites: ["strategie"], active: true, visibilite: "publique", modeEntretien: "ecrit", createdAt: new Date().toISOString() })).id; });

    const C = await newPage(await browser.createBrowserContext());
    await C.goto(BASE + "#c-" + campId); await waitFor(C, () => !document.getElementById("s-welcome").classList.contains("hidden"));
    await C.click("#k-data"); await C.click("#k-keep"); await C.click("#b-begin");
    await waitFor(C, () => !document.getElementById("s-apply").classList.contains("hidden"));
    await C.type("#a-prenom", "Sarra"); await C.type("#a-nom", "Test"); await C.type("#a-mail", "sarra@example.com"); await C.select("#a-sujet0", "STRAT01");
    await C.click("#b-paste"); await C.type("#a-cvtext", "Étudiante en master stratégie. Stage de 4 mois en conseil. Excel, PowerPoint, études de marché. Français et anglais courants.");
    await C.click("#b-apply"); await waitFor(C, () => document.getElementById("ok-title").textContent === "Candidature reçue"); await C.click("#b-next");
    await waitFor(C, () => !document.getElementById("s-quest").classList.contains("hidden"));
    await C.$$eval("#quest .q-block", bs => bs.forEach(b => { const c = b.querySelector(".choices button"); if (c) c.click(); }));
    await C.$eval('#quest input[type="date"]', e => { e.value = "2027-02-01"; e.dispatchEvent(new Event("change")); });
    await C.click("#b-quest"); await waitFor(C, () => document.getElementById("ok-title").textContent === "Présélection terminée"); await C.click("#b-next");
    ok("intro: 'Questions écrites', mic not used", await waitFor(C, () => document.getElementById("chk-voice").textContent === "Questions écrites" && document.getElementById("chk-mic").textContent === "Non utilisé"));
    ok("intro: no voice / mic test buttons", !(await visible(C, "#b-testvoice")) && !(await visible(C, "#b-testmic")));
    ok("intro: written-interview notice", /Entretien écrit/.test(await C.$eval("#iv-env", e => e.textContent)));
    const ext = []; C.on("request", r => { const u = r.url(); if (/googleapis|mediapipe|jsdelivr|unpkg/.test(u)) ext.push(u); });
    await C.click("#b-iv");
    ok("first question on screen", await waitFor(C, () => /présentez-vous/.test(document.getElementById("subtitle").textContent), 5000));
    ok("written answer box shown, mic button and 'Répéter' hidden", await visible(C, "#typed") && !(await visible(C, "#b-answer")) && !(await visible(C, "#b-repeat")) && !(await visible(C, "#b-totext")));
    let n = 0;
    while (n < 45 && !(await visible(C, "#s-ok"))) {
      await waitFor(C, () => { const b = document.getElementById("b-send"); return (!b.disabled && b.offsetParent !== null) || !document.getElementById("s-ok").classList.contains("hidden"); }, 8000);
      if (await visible(C, "#s-ok")) break;
      const before = await C.$eval("#subtitle", e => e.textContent);
      if (n === 1) ok("self-view (camera) shown during the written interview", await visible(C, "#selfview"));
      if (n === 4) { // a block of text injected without typing (extension / auto-fill)
        await C.focus("#typed");
        await C.evaluate((t) => { const e = document.getElementById("typed"); e.value = t; e.dispatchEvent(new InputEvent("input", { inputType: "insertText", data: t, bubbles: true })); }, "Texte injecté d’un bloc par un outil, sans aucune frappe au clavier, assez long pour être repéré.");
        await C.click("#b-send"); await waitFor(C, (b) => document.getElementById("subtitle").textContent !== b, 5000, before); n++; continue;
      }
      if (n === 8) await sleep(6500); // stays 6.5 s in front of the (fake) camera: no face → one absence
      const txt = n === 2 ? "Réponse collée depuis un autre document, avec beaucoup de détails sur mon expérience de stage et mes projets académiques en stratégie."
        : "Lors de mon stage, j’ai analysé un marché, construit un modèle sous Excel et présenté trois recommandations retenues par le client. Réponse " + n + ".";
      await C.evaluate((t, paste) => { const e = document.getElementById("typed"); if (paste) { const dt = new DataTransfer(); dt.setData("text/plain", t); e.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true })); } e.value = t; }, txt, n === 2);
      await C.click("#b-send");
      await waitFor(C, (b) => document.getElementById("subtitle").textContent !== b || !document.getElementById("s-ok").classList.contains("hidden"), 5000, before); n++;
    }
    ok("interview completed in writing (" + n + " answers)", await visible(C, "#s-ok") && n >= 13, n);
    ok("Lina never spoke", await C.evaluate(() => (window.__spoken || []).length === 0), await C.evaluate(() => JSON.stringify(window.__spoken || []).slice(0, 200)));
    ok("microphone never started", await C.evaluate(() => (window.__srInstances || 0) === 0 || (Array.isArray(window.__srInstances) && window.__srInstances.length === 0)));
    await C.click("#b-next"); await waitFor(C, () => !document.getElementById("s-lt-intro").classList.contains("hidden")); await C.click("#b-lt"); await C.waitForFunction(() => !document.getElementById("s-lt").classList.contains("hidden") || /Parcours terminé|indisponible/.test(document.getElementById("ok-title")?.textContent || ""), { timeout: 10000 }).catch(() => {});
    for (let i = 0; i < 12 && await C.evaluate(() => !document.getElementById("s-lt").classList.contains("hidden")); i++) { await waitFor(C, () => document.querySelector("#lt-opts button:not([disabled])")); await C.click("#lt-opts button"); await sleep(420); }
    ok("journey finished", await waitFor(C, () => document.getElementById("ok-title").textContent === "Parcours terminé", 10000));

    await A.click('.side a[data-tab="cands"]');
    await waitFor(A, () => document.getElementById("tbody").textContent.includes("Sarra"), 10000);
    for (let k = 0; k < 4; k++) { try { await A.click("#tbody tr"); break; } catch { await sleep(300); } }
    const sheet = () => A.$eval("#tab-sheet", e => e.textContent);
    ok("sheet: written-interview mention", await waitFor(A, () => /Entretien écrit \(choix de la campagne\)/.test(document.getElementById("tab-sheet").textContent), 8000));
    const sig = async () => ((await sheet()).match(/Signaux à examiner.{0,1500}/)?.[0] || "").replace(/^.{0,400}?Texte collé/, "…Texte collé") + " || camera=" + JSON.stringify(await C.evaluate(() => ({ det: !!FACE?.det, s: FACE?.s, camOk: cam?.ok })).catch(e => "eval: " + e.message));
    ok("sheet: text inserted without typing detected", /Texte apparu sans frappe au clavier 1 fois/.test(await sheet()), await sig());
    ok("sheet: camera presence signal (fake camera = no face)", /Visage non visible pendant \d+ s .*en \d+ absence/.test(await sheet()), await sig());
    ok("transcript marks the inserted answer", /car\. insérés sans frappe/.test(await sheet()));
    ok("detector files served locally, no third-party call", ext.length === 0, ext.join(" "));
    ok("sheet: paste detected", /Texte collé 1 fois/.test(await sheet()));
    ok("sheet: no misleading 'réponses par écrit au lieu de l’oral'", !/au lieu de l’oral/.test(await sheet()));
    await sleep(800); await A.evaluate(() => [...document.querySelectorAll("#tab-sheet button")].find(b => b.textContent.includes("Évaluer via claude.ai")).click());
    await waitFor(A, () => !!document.getElementById("manual-prompt"));
    await A.evaluate(() => [...document.querySelectorAll("#manual-dlg button")].find(b => b.textContent.includes("Enregistrer")) && 0);
    // step 1 (CV) → paste a minimal answer to reach the evaluation instruction
    await A.$eval("#manual-answer", e => { e.value = '{"adequation":70,"formation_experience":65}'; });
    await A.evaluate(() => [...document.querySelectorAll("#manual-dlg button")].find(b => b.textContent.includes("Enregistrer")).click());
    ok("evaluation instruction knows the interview was written", await waitFor(A, () => /Entretien ÉCRIT/.test(document.getElementById("manual-prompt").value) && /collé 1 fois/.test(document.getElementById("manual-prompt").value)));
    ok("no JS errors", errors.length === 0, errors.join(" | "));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  console.log(results.join("\n")); console.log("\n" + results.filter(r => r.startsWith("PASS")).length + "/" + results.length + " passed");
  await browser.close(); srv.kill();
})();
