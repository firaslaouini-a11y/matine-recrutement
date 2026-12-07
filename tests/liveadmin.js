// Read-only: what does the live recruiter dashboard show?
const puppeteer = require("puppeteer-core");
const fs = require("fs");
const BASE = "https://matine-recrutement.alwaysdata.net";
const env = fs.readFileSync(process.argv[2] || require("path").join(__dirname, "..", ".env.production"), "utf8");
const PW = env.match(/^ADMIN_PASSWORD=(.*)$/m)[1].trim();
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
(async () => {
  const browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox"] });
  const A = await browser.newPage(); const errs = []; A.on("pageerror", e => errs.push(e.message)); A.on("console", m => { if (m.type() === "error") errs.push("console: " + m.text()); });
  const api = []; A.on("response", r => { if (r.url().includes("/api/") && r.status() >= 400) api.push(r.status() + " " + r.url()); });
  await A.goto(BASE + "/recruteur#admin", { waitUntil: "networkidle2" });
  await A.type("#adm-user", "recruteur"); await A.type("#adm-pw", PW); await A.click("#adm-login button");
  await sleep(4000);
  await A.click('.side a[data-tab="cands"]'); await sleep(4000);
  const rows = await A.$$eval("#tbody tr", trs => trs.map(t => t.innerText.replace(/\s+/g, " ").slice(0, 90)));
  console.log("rows:", rows.length); rows.forEach(r => console.log("  ", r));
  console.log("filters:", await A.evaluate(() => [...document.querySelectorAll("#tab-cands select, #tab-cands input")].map(e => (e.id || e.name || e.type) + "=" + (e.type === "checkbox" ? e.checked : e.value)).join(" ; ")));
  console.log("demo toggle:", await A.$eval("#show-demo", e => e.checked));
  console.log("overview:", (await A.$eval("#tab-overview", e => e.innerText)).replace(/\s+/g, " ").slice(0, 400));
  console.log("errors:", errs.join(" | ") || "none", "| api errors:", api.join(" | ") || "none");
  await browser.close();
})();
