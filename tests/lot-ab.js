// Microsoft Edge and the oral interview (DICTEE_CLOUD_ENABLED, decided by the administrator on 9 December 2026).
// Edge is simulated: a speech engine WITHOUT on-device recognition (no SpeechRecognition.available, no processLocally)
// and Edge's user agent. Off (default): as before, the oral interview needs on-device recognition, but the microphone
// test now asks the permission and measures the sound in every browser. On: Edge is accepted, its voice service
// transcribes, the candidate is told so (consent, notice); Chrome keeps the on-device engine.
const puppeteer = require("puppeteer-core");
const { spawn } = require("child_process");
const fs = require("fs"), path = require("path");
const APP = path.join(__dirname, ".."), HERE = __dirname, PW = "MotDePasseTest-2026-long";
const EDGE_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 500) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
(async () => {
  const procs = []; let browser = null; const errors = [];
  try {
    browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
    const waitFor = async (page, fn, ms = 8000, arg) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn, arg).catch(() => false)) return true; await sleep(80); } return false; };
    const visible = (page, sel) => page.$eval(sel, e => !e.classList.contains("hidden") && e.offsetParent !== null).catch(() => false);
    const start = async (port, cloud) => {
      const DATA = path.join(HERE, "lot-ab-data-" + port); fs.rmSync(DATA, { recursive: true, force: true });
      const p = spawn(process.execPath, [path.join(APP, "server.js")], { cwd: APP, env: { ...process.env, PORT: String(port), ADMIN_USER: "recruteur", ADMIN_PASSWORD: PW, ANTHROPIC_API_KEY: "", DATA_DIR: DATA, COOKIE_SECURE: "false", DICTEE_CLOUD_ENABLED: cloud ? "true" : "" } });
      procs.push(p); const BASE = `http://localhost:${port}/`;
      for (let i = 0; i < 60; i++) { await sleep(250); if (await fetch(BASE + "health").then(r => r.ok).catch(() => false)) break; }
      return BASE;
    };
    const newPage = async (edge) => {
      const p = await (await browser.createBrowserContext()).newPage(); p.on("pageerror", e => errors.push(e.message)); p.on("dialog", d => d.accept());
      if (edge) await p.setUserAgent(EDGE_UA);
      await p.evaluateOnNewDocument(fs.readFileSync(path.join(HERE, "fakespeech.js"), "utf8"));
      // Edge: the browser's speech engine exists, but has no on-device mode
      if (edge) await p.evaluateOnNewDocument(() => { const SR = window.SpeechRecognition; SR.available = undefined; SR.install = undefined; delete SR.prototype.processLocally; });
      await p.evaluateOnNewDocument(() => { window.__MC_TEST = true; });
      return p;
    };
    const campaign = async (BASE) => {
      const A = await newPage(false);
      await A.goto(BASE + "recruteur#admin"); await waitFor(A, () => !document.getElementById("adm-login").classList.contains("hidden"));
      await A.type("#adm-user", "recruteur"); await A.type("#adm-pw", PW); await A.click("#adm-login button");
      await waitFor(A, () => !document.getElementById("adm").classList.contains("hidden"));
      const id = await A.evaluate(async () => (await (await claude.use("db")).collection("campagnes").add({ titre: "Stage oral (test)", specialites: ["strategie"], active: true, visibilite: "publique", modeEntretien: "oral_obligatoire", createdAt: new Date().toISOString() })).id);
      await A.close(); return id;
    };
    const toInterview = async (C, BASE, campId, name) => {
      await C.goto(BASE + "#c-" + campId); await waitFor(C, () => !document.getElementById("s-welcome").classList.contains("hidden"));
      await C.click("#k-data"); await C.click("#k-keep"); await C.click("#b-begin");
      await waitFor(C, () => !document.getElementById("s-apply").classList.contains("hidden"));
      await C.type("#a-prenom", name); await C.type("#a-nom", "Fictif"); await C.type("#a-mail", name.toLowerCase() + "@exemple.test"); await C.select("#a-sujet0", "STRAT01");
      await C.click("#b-paste"); await C.type("#a-cvtext", "Étudiant en master stratégie. Stage de 4 mois en conseil. Excel, PowerPoint, études de marché. Français et anglais courants.");
      await C.click("#b-apply"); await waitFor(C, () => document.getElementById("ok-title").textContent === "Candidature reçue"); await C.click("#b-next");
      await waitFor(C, () => !document.getElementById("s-quest").classList.contains("hidden"));
      await C.$$eval("#quest .q-block", bs => bs.forEach(b => { const c = b.querySelector(".choices button"); if (c) c.click(); }));
      await C.$eval('#quest input[type="date"]', e => { e.value = "2027-02-01"; e.dispatchEvent(new Event("change")); });
      await C.click("#b-quest"); await waitFor(C, () => document.getElementById("ok-title").textContent === "Présélection terminée"); await C.click("#b-next");
      return waitFor(C, () => !document.getElementById("s-iv-intro").classList.contains("hidden"));
    };

    /* ---- switch off (default) */
    {
      const BASE = await start(3155, false), campId = await campaign(BASE);
      ok("désactivé : dicteeCloud à false dans la configuration publique", (await (await fetch(BASE + "api/config/public")).json()).dicteeCloud === false);
      const E = await newPage(true);
      ok("Edge (désactivé) : arrivée à l'écran de l'entretien", await toInterview(E, BASE, campId, "Yasmine"));
      ok("Edge (désactivé) : comme avant, l'oral obligatoire demande la reconnaissance sur l'ordinateur", await waitFor(E, () => /obligatoirement à l’oral/.test(document.getElementById("iv-env").textContent)));
      ok("Edge (désactivé) : le bouton « tester » du micro est visible", await visible(E, "#b-testmic"));
      await E.click("#b-testmic");
      ok("Edge (désactivé) : « tester » demande le micro (getUserMedia) et mesure le son", await waitFor(E, () => /^OK \(son capté\)$|^Rien entendu$/.test(document.getElementById("chk-mic").textContent), 9000), await E.evaluate(() => document.getElementById("chk-mic").textContent));
      ok("Edge (désactivé) : consentement inchangé (transcription sur l'ordinateur)", await E.evaluate(() => /sur mon ordinateur \(reconnaissance vocale locale/.test(document.getElementById("k-data-stt").textContent)));
    }

    /* ---- switch on */
    {
      const BASE = await start(3157, true), campId = await campaign(BASE);
      ok("activé : dicteeCloud à true", (await (await fetch(BASE + "api/config/public")).json()).dicteeCloud === true);
      const E = await newPage(true);
      await E.goto(BASE + "#c-" + campId);
      ok("Edge (activé) : consentement — service vocal de l'éditeur (Microsoft pour Edge) nommé", await waitFor(E, () => /Microsoft pour Edge/.test(document.getElementById("k-data-stt").textContent) && /Microsoft pour Edge/.test(document.getElementById("k-info-stt").textContent)));
      ok("Edge (activé) : notice informative (non bloquante) sur la transcription", await waitFor(E, () => { const b = document.getElementById("nav-check"); return !b.classList.contains("hidden") && !b.classList.contains("warn") && /service vocal de son éditeur/.test(b.textContent) && !/Ouvrez ce lien dans Google Chrome/.test(b.textContent); }));
      ok("Edge (activé) : arrivée à l'écran de l'entretien", await toInterview(E, BASE, campId, "Amel"));
      ok("Edge (activé) : entretien oral proposé, sans bandeau bloquant, avec la notice", await waitFor(E, () => /Entretien oral/.test(document.getElementById("iv-env").textContent) && /Microsoft pour Edge/.test(document.getElementById("iv-env").textContent) && !/obligatoirement à l’oral/.test(document.getElementById("iv-env").textContent)), await E.evaluate(() => document.getElementById("iv-env").textContent.slice(0, 300)));
      await E.click("#b-iv");
      ok("Edge (activé) : l'entretien oral démarre", await waitFor(E, () => !document.getElementById("b-answer").classList.contains("hidden"), 10000));
      await waitFor(E, () => { const b = document.getElementById("b-answer"); return !b.disabled && b.offsetParent !== null; }, 25000); await sleep(300);
      await E.evaluate(() => document.getElementById("b-answer").click()); await waitFor(E, () => document.getElementById("b-answer").textContent.includes("terminé"));
      await E.evaluate(() => __srSay("Je suis étudiante en stratégie"));
      ok("Edge (activé) : la réponse dictée s'affiche", await waitFor(E, () => /étudiante en stratégie/.test(document.getElementById("live").textContent + (document.getElementById("typed")?.value || ""))));
      ok("Edge (activé) : moteur du navigateur utilisé (pas de processLocally)", await E.evaluate(() => (window.__srLocal || []).length > 0 && window.__srLocal.every(x => x !== true)), await E.evaluate(() => JSON.stringify(window.__srLocal)));
      const mode = await E.evaluate(async () => (await (await claude.use("db")).doc("dossiers/" + __mc.UID + "/c/" + __mc.J.campId).get()).data().entretienMode);
      ok("Edge (activé) : diagnostic « service_vocal_navigateur » noté au dossier", mode?.effectif === "oral" && mode?.diag?.transcription === "service_vocal_navigateur", JSON.stringify(mode));
      // Chrome with its on-device model: the local engine stays preferred
      const C = await newPage(false);
      ok("Chrome (activé) : arrivée à l'écran de l'entretien", await toInterview(C, BASE, campId, "Karim"));
      ok("Chrome (activé) : pas de notice de service vocal (transcription sur l'ordinateur)", await C.evaluate(() => /fonctionne sur votre ordinateur/.test(document.getElementById("iv-env").textContent) && document.getElementById("nav-check").classList.contains("hidden")));
      await C.click("#b-iv"); await waitFor(C, () => { const b = document.getElementById("b-answer"); return !b.disabled && b.offsetParent !== null; }, 25000); await sleep(300);
      await C.evaluate(() => document.getElementById("b-answer").click()); await sleep(200);
      ok("Chrome (activé) : reconnaissance sur l'ordinateur (processLocally)", await C.evaluate(() => (window.__srLocal || []).length > 0 && window.__srLocal.every(x => x === true)), await C.evaluate(() => JSON.stringify(window.__srLocal)));
    }
    ok("pas d'erreur JavaScript", errors.length === 0, errors.join(" | "));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  if (browser) await browser.close(); procs.forEach(p => p.kill());
  console.log(results.join("\n")); console.log("\n" + results.filter(x => x.startsWith("PASS")).length + "/" + results.length + " passed");
})();
