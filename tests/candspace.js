// Recruiter tab + candidate tab in the SAME browser (the reported bug), and the session watchdog.
const puppeteer = require("puppeteer-core");
const { spawn } = require("child_process");
const fs = require("fs"), path = require("path");
const APP_DIR = process.argv[2] || require("path").join(__dirname, ".."), DATA = path.join(__dirname, "candspace-data"), PW = "MotDePasseTest-2026-long";
const BASE = "http://localhost:3115";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 300) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
(async () => {
  fs.rmSync(DATA, { recursive: true, force: true });
  const srv = spawn(process.execPath, [path.join(APP_DIR, "server.js")], { cwd: APP_DIR, env: { ...process.env, PORT: "3115", ADMIN_USER: "recruteur", ADMIN_PASSWORD: PW, ANTHROPIC_API_KEY: "", DATA_DIR: DATA, COOKIE_SECURE: "false" }, stdio: "ignore" });
  await sleep(1500);
  const browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox"] });
  const errors = [];
  const waitFor = async (page, fn, ms = 6000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn).catch(() => false)) return true; await sleep(100); } return false; };
  try {
    const ctx = await browser.createBrowserContext(); // ONE browser profile, like the recruiter's own Chrome
    const A = await ctx.newPage(); A.on("pageerror", e => errors.push(e.message)); A.on("dialog", d => d.accept());
    await A.goto(BASE + "/recruteur#admin"); await waitFor(A, () => !document.getElementById("adm-login").classList.contains("hidden"));
    await A.type("#adm-user", "recruteur"); await A.type("#adm-pw", PW); await A.click("#adm-login button");
    await waitFor(A, () => !document.getElementById("adm").classList.contains("hidden"));
    const href = await A.$eval("#adm-candtest", a => a.href);
    ok("menu link opens /candidat on the same site", href === BASE + "/candidat", href);
    const campId = await A.evaluate(async () => { const db = await claude.use("db"); return (await db.collection("campagnes").add({ titre: "Stage RH test", specialites: ["strategie"], active: true, visibilite: "publique", modeEntretien: "ecrit", createdAt: new Date().toISOString() })).id; });
    await A.click('.side a[data-tab="cands"]');

    // candidate tab in the same browser, while the recruiter tab stays open
    const C = await ctx.newPage(); C.on("pageerror", e => errors.push(e.message)); C.on("dialog", d => d.accept());
    await C.goto(BASE + "/candidat");
    ok("/candidat lands on the offers page", await waitFor(C, () => location.hash === "#postuler"), C.url());
    const id1 = await C.evaluate(() => fetch("/api/me").then(r => r.json()));
    await C.goto(BASE + "/candidat?c=" + campId);
    await waitFor(C, () => !document.getElementById("s-welcome").classList.contains("hidden"));
    const id2 = await C.evaluate(() => fetch("/api/me").then(r => r.json()));
    ok("each visit = a brand-new candidate", id2.id && id2.id !== id1.id, id1.id + " / " + id2.id);
    ok("recruiter session kept in the same browser", id2.admin === true, JSON.stringify(id2));
    await C.click("#k-data"); await C.click("#k-keep"); await C.click("#b-begin");
    await waitFor(C, () => !document.getElementById("s-apply").classList.contains("hidden"));
    await C.type("#a-prenom", "Nadia"); await C.type("#a-nom", "MemeNavigateur"); await C.type("#a-mail", "nadia@example.com"); await C.select("#a-sujet0", "STRAT01");
    await C.click("#b-paste"); await C.type("#a-cvtext", "Étudiante en master stratégie. Stage de 4 mois en conseil. Excel, PowerPoint, études de marché. Français et anglais courants.");
    await C.click("#b-apply"); await waitFor(C, () => document.getElementById("ok-title").textContent === "Candidature reçue");
    await A.bringToFront(); // the recruiter goes back to their tab
    const tBack = Date.now();
    ok("THE BUG: application appears in the recruiter tab open in the same browser", await waitFor(A, () => document.getElementById("tbody").textContent.includes("MemeNavigateur"), 10000));
    ok("…within 5 s of coming back to the tab (" + Math.round((Date.now() - tBack) / 100) / 10 + " s)", Date.now() - tBack < 5000);

    // session lost elsewhere (logout in another tab) → the dashboard must say so, not freeze silently
    await C.evaluate(() => fetch("/api/logout", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: "{}" }));
    ok("lost session detected (≤ 25 s) and login asked again", await waitFor(A, () => !document.getElementById("adm-login").classList.contains("hidden") && /session recruteur a expiré/.test(document.getElementById("adm-denied-t").textContent), 25000));
    await A.$eval("#adm-user", e => { e.value = ""; }); await A.type("#adm-user", "recruteur"); await A.type("#adm-pw", PW); await A.click("#adm-login button");
    await waitFor(A, () => !document.getElementById("adm").classList.contains("hidden"));
    await A.click('.side a[data-tab="cands"]').catch(() => {});
    ok("after logging in again, the applications are back", await waitFor(A, () => !document.getElementById("adm").classList.contains("hidden") && document.getElementById("tbody").textContent.includes("MemeNavigateur"), 10000));
    ok("no JS errors", errors.length === 0, errors.join(" | "));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  console.log(results.join("\n")); console.log("\n" + results.filter(r => r.startsWith("PASS")).length + "/" + results.length + " passed");
  await browser.close(); srv.kill();
})();
