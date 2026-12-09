// Lina's wording (9 December 2026): « assistante d'entretien de l'équipe Ressources humaines », never « virtuelle »;
// human validation by the HR team recalled at each step; « ✉ E-mail » on every line that shows a candidate.
// Invented people only.
const puppeteer = require("puppeteer-core");
const http = require("http"), path = require("path"), fs = require("fs");
const { spawn } = require("child_process");
const { DatabaseSync } = require("node:sqlite");
const APP = path.join(__dirname, ".."), DATA = path.join(__dirname, "lot-ac-data"), PORT = 3159, BASE = `http://localhost:${PORT}`, PW = "MotDePasseTest-2026-long";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 400) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const imp = (f) => import(require("url").pathToFileURL(path.join(APP, f)).href);

(async () => {
  const { enc, dec } = await imp("odoo-xmlrpc.js");
  let browser = null, srv = null, s = null; const errors = [];
  try {
    const HTML = fs.readFileSync(path.join(APP, "Matine Consulting · Recrutement IA.html"), "utf8");
    ok("page : plus aucune mention « virtuel(le) »", !/virtuel/i.test(HTML), (HTML.match(/.{0,60}virtuel.{0,60}/i) || [""])[0]);
    ok("modèles d'e-mails : plus aucune mention « virtuel(le) »", !/virtuel/i.test(fs.readFileSync(path.join(APP, "modeles-email.js"), "utf8")));
    const APPS = [
      { id: 801, partner_name: "Lilia Fictive", email_from: "lilia.f@exemple.tn", partner_phone: false, partner_mobile: false, job_id: [7, "Analyste A1"], stage_id: [1, "Initial Qualification"], create_date: "2026-12-05 09:00:00", write_date: "2026-12-05 09:00:00", active: true },
      { id: 802, partner_name: "Omar Fictif", email_from: "omar.f@exemple.tn", partner_phone: false, partner_mobile: false, job_id: [7, "Analyste A1"], stage_id: [1, "Initial Qualification"], create_date: "2026-12-06 09:00:00", write_date: "2026-12-06 09:00:00", active: true },
    ];
    srv = http.createServer((req, res) => {
      let b = ""; req.on("data", d => b += d); req.on("end", () => {
        const method = /<methodName>([^<]+)<\/methodName>/.exec(b)[1], params = b.split("<param>").slice(1).map(c => dec("<param>" + c));
        const reply = (v) => res.end(`<?xml version="1.0"?><methodResponse><params><param>${enc(v)}</param></params></methodResponse>`);
        if (req.url.endsWith("/common")) return reply(method === "authenticate" ? 6 : { server_version: "13.0" });
        const [, , , model, m, , kw] = params;
        if (model === "hr.applicant" && m === "fields_get") return reply(Object.fromEntries(["partner_name", "email_from", "partner_phone", "partner_mobile", "job_id", "stage_id", "create_date", "write_date", "active"].map(f => [f, { type: "char" }])));
        if (model === "hr.applicant" && m === "search_read") return reply(APPS.map(r => Object.fromEntries(Object.entries(r).filter(([k]) => k === "id" || kw.fields.includes(k)))));
        reply([]);
      });
    }).listen(0);
    fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(DATA);
    s = spawn(process.execPath, [path.join(APP, "server.js")], { cwd: APP, env: { ...process.env, DATA_DIR: DATA, ADMIN_PASSWORD: PW, ADMIN_USER: "recruteur", ANTHROPIC_API_KEY: "", COOKIE_SECURE: "false", PORT: String(PORT), PIPELINE_V2_ENABLED: "true", INTERVIEWERS_ENABLED: "false",
      ODOO_ENABLED: "", ODOO_DEPUIS: "", ODOO_URL: `http://localhost:${srv.address().port}`, ODOO_DB: "matine", ODOO_USER: "tech", ODOO_PASSWORD: "x", ODOO_SYNC_SINCE: "2026-12-01", ODOO_SYNC_ENABLED: "false", KANBAN_ENABLED: "false", CANDIDAT_LIEN_SEUL_ENABLED: "true" } });
    for (let i = 0; i < 60; i++) { await sleep(250); if (await fetch(BASE + "/health").then(r => r.ok).catch(() => false)) break; }
    const x0 = await fetch(BASE + "/api/login", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ user: "recruteur", password: PW }) });
    const H = { cookie: x0.headers.get("set-cookie").split(";")[0], "content-type": "application/json", "x-mc": "1" };
    const api = async (p, m = "GET", b) => (await fetch(BASE + p, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined })).json();
    await api("/api/admin/odoo/sync", "POST", { limite: 2 });
    const d = new DatabaseSync(path.join(DATA, "recrutement.sqlite"), { readOnly: true });
    const kOf = (id) => { const p = d.prepare("SELECT path FROM docs WHERE path GLOB 'dossiers/*/c/*' AND json_extract(data, '$.odooId') = ?").get(id).path; return p.split("/")[1] + "__" + p.split("/")[3]; };
    const k1 = kOf(801), k2 = kOf(802); d.close();
    await api("/api/admin/avis/valider", "POST", { keys: [k1], statut: "eligible" });
    const lien = (await api("/api/admin/avis")).items.find(x => x.key === k1).lien.url.split("/l/")[1];

    browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox"] });
    const waitFor = async (page, fn, ms = 10000, arg) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn, arg).catch(() => false)) return true; await sleep(120); } return false; };
    // candidate
    const pc = await (await browser.createBrowserContext()).newPage(); pc.on("pageerror", e => errors.push(e.message)); pc.on("dialog", e => e.accept());
    await pc.goto(BASE + "/l/" + lien);
    ok("accueil du lien : « l'assistante d'entretien de l'équipe Ressources humaines » + validation par l'équipe RH", await waitFor(pc, () => /assistante d’entretien de l’équipe Ressources humaines/.test(document.getElementById("w-intro").textContent)));
    ok("transparence : entretien guidé et automatisé, personne n'écoute en direct, décision par l'équipe RH", await pc.evaluate(() => /entretien guidé et automatisé/.test(document.getElementById("lina-transparence").textContent) && /Personne ne vous écoute en direct/.test(document.getElementById("lina-transparence").textContent)));
    ok("consentement : « chaque étape est revue et validée par un membre de l'équipe RH »", await pc.evaluate(() => /chaque étape est revue et validée par un membre de l’équipe RH/.test(document.getElementById("v-parcours").textContent)));
    await pc.evaluate(() => { for (const id of ["k-data", "k-keep"]) { const x = document.getElementById(id); if (x && !x.checked) x.click(); } document.getElementById("b-begin").click(); });
    ok("réservation : rappel de la validation par l'équipe RH", await waitFor(pc, () => !document.getElementById("s-book").classList.contains("hidden") && /validée par un membre de l’équipe RH/.test(document.getElementById("s-book").textContent)), await pc.evaluate(() => document.querySelector("section:not(.hidden)")?.id));
    ok("page candidat : aucune mention « virtuel(le) » à l'écran", await pc.evaluate(() => !/virtuel/i.test(document.body.innerText)));
    // recruiter
    const pg = await (await browser.createBrowserContext()).newPage(); pg.on("pageerror", e => errors.push(e.message)); await pg.setViewport({ width: 1366, height: 900 });
    await pg.evaluateOnNewDocument(() => { window.__MC_TEST = true; });
    await pg.setCookie({ name: H.cookie.split("=")[0], value: H.cookie.split("=")[1], url: BASE + "/" });
    await pg.goto(BASE + "/recruteur#admin/cands"); await waitFor(pg, () => window.__mc?.ADM.cands.length >= 2);
    ok("liste des candidats : « ✉ E-mail » sur chaque ligne", await waitFor(pg, () => { const rows = [...document.querySelectorAll("#tab-cands tbody tr")]; return rows.length >= 2 && rows.every(r => r.querySelector("button[data-mail]")); }));
    await pg.goto(BASE + "/recruteur#admin/avis");
    ok("onglet Avis CV : « ✉ E-mail » sur chaque ligne", await waitFor(pg, () => { const rows = [...document.querySelectorAll("tr[data-key]")]; return rows.length >= 1 && rows.every(r => r.querySelector("button[data-mail]")); }), await pg.evaluate(() => document.querySelectorAll("tr[data-key]").length));
    await pg.evaluate((k) => { const c = __mc.ADM.cands.find(x => x.key === k); __mc.openSheet(c.id); }, k2);
    ok("fiche : « ✉ E-mail » dans l'en-tête", await waitFor(pg, () => !!document.getElementById("sheet-mail")));
    ok("le bouton ouvre la messagerie du recruteur (mailto), la plateforme n'envoie rien", await pg.evaluate(() => /^mailto:omar\.f%40exemple\.tn\?subject=/.test(document.getElementById("sheet-mail").dataset.href)));
    ok("pas d'erreur JavaScript", errors.length === 0, errors.join(" | "));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  if (browser) await browser.close(); if (s) s.kill(); if (srv) srv.close();
  console.log(results.join("\n")); console.log("\n" + results.filter(x => x.startsWith("PASS")).length + "/" + results.length + " passed");
})();
