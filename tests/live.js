// Read-only check of the live site: pages, detector, recruiter login. Creates no data.
const puppeteer = require("puppeteer-core");
const fs = require("fs");
const BASE = "https://matine-recrutement.alwaysdata.net";
const env = fs.readFileSync(process.argv[2] || require("path").join(__dirname, "..", ".env.production"), "utf8");
const PW = (env.match(/^ADMIN_PASSWORD=(.*)$/m) || [])[1].trim(), USER = ((env.match(/^ADMIN_USER=(.*)$/m) || [])[1] || "recruteur").trim();
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 300) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
(async () => {
  const browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
  const errors = [];
  const waitFor = async (page, fn, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn).catch(() => false)) return true; await sleep(100); } return false; };
  try {
    const r = await fetch("http://matine-recrutement.alwaysdata.net/healthz", { redirect: "manual" });
    ok("http → https redirect", r.status === 301 && /^https:/.test(r.headers.get("location") || ""), r.status + " " + r.headers.get("location"));
    const C = await (await browser.createBrowserContext()).newPage(); C.on("pageerror", e => errors.push(e.message));
    await C.goto(BASE + "/candidat", { waitUntil: "networkidle2", timeout: 60000 });
    ok("candidate space: PFE Book offers shown", await waitFor(C, () => location.hash === "#postuler" && document.querySelectorAll("#v-postuler .card, #v-postuler article, #v-postuler [class*=pfe]").length > 0), await C.url());
    ok("secure context (camera allowed)", await C.evaluate(() => window.isSecureContext && !!navigator.mediaDevices?.getUserMedia));
    const t0 = Date.now();
    const det = await C.evaluate(async () => { const mp = await import("/vendor/face/vision_bundle.mjs"); const f = await mp.FilesetResolver.forVisionTasks("/vendor/face/wasm"); const d = await mp.FaceDetector.createFromOptions(f, { baseOptions: { modelAssetPath: "/vendor/face/face.tflite", delegate: "CPU" }, runningMode: "IMAGE" }); return !!d; }).catch(e => "ERR " + e.message);
    ok("face detector loads from the site (" + Math.round((Date.now() - t0) / 1000) + " s)", det === true, det);
    const A = await (await browser.createBrowserContext()).newPage(); A.on("pageerror", e => errors.push(e.message));
    await A.goto(BASE + "/recruteur#admin", { waitUntil: "networkidle2", timeout: 60000 });
    await waitFor(A, () => !document.getElementById("adm-login").classList.contains("hidden"));
    await A.type("#adm-user", USER); await A.type("#adm-pw", PW); await A.click("#adm-login button");
    ok("recruiter login with the production password", await waitFor(A, () => !document.getElementById("adm").classList.contains("hidden")));
    await A.click('.side a[data-tab="cands"]'); await sleep(2500);
    const n = await A.evaluate(() => document.querySelectorAll("#tbody tr").length);
    ok("existing dossiers visible to the recruiter (" + n + ")", n > 0, n);
    ok("no JS errors", errors.length === 0, errors.join(" | "));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  console.log(results.join("\n")); console.log("\n" + results.filter(r => r.startsWith("PASS")).length + "/" + results.length + " passed");
  await browser.close();
})();
