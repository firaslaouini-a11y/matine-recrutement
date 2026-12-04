// Mandatory oral interview ("oral_obligatoire"): never a written fallback. Without local speech recognition the
// interview does not start and the candidate is told how to enable it; with it, answers are spoken only (no
// « répondre par écrit »); when the daily cap is reached, the candidate comes back tomorrow.
const puppeteer = require("puppeteer-core");
const { spawn } = require("child_process");
const fs = require("fs"), path = require("path");
const APP_DIR = process.argv[2] || path.join(__dirname, ".."), HERE = __dirname, DATA = path.join(HERE, "lot-g-data");
const PORT = 3125, BASE = `http://localhost:${PORT}/`, PW = "MotDePasseTest-2026-long";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 800) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
(async () => {
  fs.rmSync(DATA, { recursive: true, force: true });
  let log = "";
  const srv = spawn(process.execPath, [path.join(APP_DIR, "server.js")], { cwd: APP_DIR, env: { ...process.env, PORT: String(PORT), ADMIN_USER: "recruteur", ADMIN_PASSWORD: PW, ANTHROPIC_API_KEY: "", DATA_DIR: DATA, COOKIE_SECURE: "false" } });
  srv.stdout.on("data", d => log += d); srv.stderr.on("data", d => log += d);
  await sleep(1500);
  const browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
  const errors = [];
  const newPage = async (pre) => { const p = await (await browser.createBrowserContext()).newPage(); p.on("pageerror", e => errors.push(e.message)); p.on("dialog", d => d.accept()); await p.evaluateOnNewDocument(fs.readFileSync(path.join(HERE, "fakespeech.js"), "utf8")); await p.evaluateOnNewDocument((x) => { window.__MC_TEST = true; Object.assign(window, x || {}); }, pre || {}); return p; };
  const waitFor = async (page, fn, ms = 6000, arg) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn, arg).catch(() => false)) return true; await sleep(50); } return false; };
  try {
    const A = await newPage();
    await A.goto(BASE + "#admin"); await waitFor(A, () => !document.getElementById("adm-login").classList.contains("hidden"));
    await A.type("#adm-user", "recruteur"); await A.type("#adm-pw", PW); await A.click("#adm-login button");
    await waitFor(A, () => !document.getElementById("adm").classList.contains("hidden"));
    await A.click('.side a[data-tab="camps"]'); await sleep(300); await A.click("#b-newcamp");
    ok("new campaigns: mandatory oral by default", await waitFor(A, () => document.getElementById("ce-me")?.value === "oral_obligatoire"));
    await A.evaluate(() => [...document.querySelectorAll("#camp-edit button")].find(b => b.textContent === "Annuler").click());
    const campId = await A.evaluate(async () => (await (await claude.use("db")).collection("campagnes").add({ titre: "Stage oral obligatoire", specialites: ["strategie"], active: true, visibilite: "publique", modeEntretien: "oral_obligatoire", createdAt: new Date().toISOString() })).id);
    const toIntro = async (C, name) => {
      await C.goto(BASE + "#c-" + campId); await waitFor(C, () => !document.getElementById("s-welcome").classList.contains("hidden"));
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

    /* no local speech recognition: blocked, never written */
    const B = await newPage({ __srAvail: "unavailable" });
    await toIntro(B, "Nadia");
    ok("intro: mandatory oral, how to enable dictation", await waitFor(B, () => /obligatoirement à l’oral/.test(document.getElementById("iv-env").textContent) && /Sous-titres instantanés/.test(document.getElementById("iv-env").textContent)));
    await B.click("#b-iv"); await sleep(1500);
    ok("start refused: the interview does not begin, no written interview", await B.evaluate(() => document.getElementById("s-iv").classList.contains("hidden") && /ne peut pas démarrer/.test(document.getElementById("iv-env").textContent)));
    const dB = await B.evaluate(async () => (await (await claude.use("db")).doc("dossiers/" + __mc.UID + "/c/" + __mc.J.campId).get()).data());
    ok("no written mode saved for this candidate", !dB.entretienMode, JSON.stringify(dB.entretienMode));

    /* local recognition available: spoken answers only */
    const C = await newPage();
    await toIntro(C, "Sami");
    await C.click("#b-iv");
    ok("oral interview started", await waitFor(C, () => /présentez-vous/.test(document.getElementById("subtitle").textContent) && document.getElementById("b-answer").offsetParent !== null, 10000));
    ok("no « répondre par écrit » button", await C.evaluate(() => document.getElementById("b-totext").classList.contains("hidden") && document.getElementById("typed").classList.contains("hidden")));
    await C.evaluate(() => window.__srError && null);
    await C.click("#b-answer"); await waitFor(C, () => document.getElementById("b-answer").textContent.includes("terminé"));
    await C.evaluate(() => __srError("not-allowed")); await sleep(400);
    ok("microphone blocked mid-interview: stays oral, asks to allow the microphone", await C.evaluate(() => document.getElementById("typed").classList.contains("hidden") && /autorisez-le/.test(document.getElementById("status").textContent)), await C.$eval("#status", e => e.textContent));
    ok("no JS errors", errors.length === 0, errors.join(" | "));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  console.log(results.join("\n")); console.log("\n" + results.filter(r => r.startsWith("PASS")).length + "/" + results.length + " passed");
  if (results.some(r => !r.startsWith("PASS"))) console.log("\n--- server log ---\n" + log.slice(-3000));
  await browser.close(); srv.kill();
})();
