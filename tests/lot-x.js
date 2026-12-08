// One interview with Lina per person: the same person applied twice from Odoo (same e-mail, two offers). Once an interview
// started in one dossier, the other one cannot book nor start a second one, unless the recruiter allows it on the sheet.
// The recruiter sees « Déjà candidat » in the lists and a warning card on the sheet. Invented people only.
const puppeteer = require("puppeteer-core");
const http = require("http"), path = require("path"), fs = require("fs");
const { spawn } = require("child_process");
const { DatabaseSync } = require("node:sqlite");
const APP = path.join(__dirname, ".."), DATA = path.join(__dirname, "lot-x-data");
const PORT = 3147, BASE = `http://localhost:${PORT}`, PW = "MotDePasseTest-2026-long";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 400) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const imp = (f) => import(require("url").pathToFileURL(path.join(APP, f)).href);

function pdfWith(lines) {
  const content = "BT /F1 11 Tf 50 800 Td 14 TL " + lines.map(l => `(${l.replace(/[()\\]/g, "")}) Tj T*`).join(" ") + " ET";
  const objs = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
    `<</Length ${content.length}>>\nstream\n${content}\nendstream`, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"];
  let out = "%PDF-1.4\n"; const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length; out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, "0") + " 00000 n \n").join("") + `trailer\n<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

(async () => {
  const { enc, dec } = await imp("odoo-xmlrpc.js");
  let browser = null, s = null, srv = null;
  try {
    // the same invented person applied to two offers; a third person, unrelated
    const APPS = [
      { id: 501, partner_name: "Sami Fictif", email_from: "Sami.F@exemple.tn", partner_phone: "+216 20 111 222", partner_mobile: false, job_id: [7, "Analyste A1"], stage_id: [1, "Initial Qualification"], create_date: "2026-12-05 09:00:00", write_date: "2026-12-05 09:00:00", active: true },
      { id: 502, partner_name: "Sami Fictif", email_from: "sami.f@exemple.tn ", partner_phone: false, partner_mobile: false, job_id: [8, "Consultant junior"], stage_id: [1, "Initial Qualification"], create_date: "2026-12-06 09:00:00", write_date: "2026-12-06 09:00:00", active: true },
      { id: 503, partner_name: "Ines Fictive", email_from: "ines.f@exemple.tn", partner_phone: "+216 50 999 888", partner_mobile: false, job_id: [7, "Analyste A1"], stage_id: [1, "Initial Qualification"], create_date: "2026-12-07 09:00:00", write_date: "2026-12-07 09:00:00", active: true },
    ];
    const PDF = pdfWith(["Cycle ingenieur, Ecole Nationale d Ingenieurs de Tunis ENIT, 2021-2024.", "Stage en analyse de donnees, Power BI, SQL, Python, anglais courant."]);
    srv = http.createServer((req, res) => {
      let b = ""; req.on("data", d => b += d); req.on("end", () => {
        const method = /<methodName>([^<]+)<\/methodName>/.exec(b)[1], params = b.split("<param>").slice(1).map(c => dec("<param>" + c));
        const reply = (v) => res.end(`<?xml version="1.0"?><methodResponse><params><param>${enc(v)}</param></params></methodResponse>`);
        if (req.url.endsWith("/common")) return reply(method === "authenticate" ? 6 : { server_version: "13.0" });
        const [, , , model, m, , kw] = params;
        if (model === "hr.applicant" && m === "fields_get") return reply(Object.fromEntries(["partner_name", "email_from", "partner_phone", "partner_mobile", "job_id", "stage_id", "create_date", "write_date", "active"].map(f => [f, { type: "char" }])));
        if (model === "hr.applicant" && m === "search_read") return reply(APPS.map(r => Object.fromEntries(Object.entries(r).filter(([k]) => k === "id" || kw.fields.includes(k)))));
        if (model === "ir.attachment" && m === "search_read") return reply([{ id: 9501, name: "CV.pdf", file_size: PDF.length }]);
        if (model === "ir.attachment" && m === "read") return reply([{ id: 9501, datas: PDF.toString("base64"), index_content: "application" }]);
        reply([]);
      });
    }).listen(0);
    fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(DATA);
    const ENV = { ...process.env, DATA_DIR: DATA, ADMIN_PASSWORD: PW, ADMIN_USER: "recruteur", ANTHROPIC_API_KEY: "", COOKIE_SECURE: "false", PORT: String(PORT), PIPELINE_V2_ENABLED: "true", INTERVIEWERS_ENABLED: "false",
      ODOO_ENABLED: "", ODOO_DEPUIS: "", ODOO_URL: `http://localhost:${srv.address().port}`, ODOO_DB: "matine", ODOO_USER: "tech", ODOO_PASSWORD: "x", ODOO_SYNC_SINCE: "2026-12-01", ODOO_SYNC_ENABLED: "false", KANBAN_ENABLED: "false" };
    s = spawn(process.execPath, [path.join(APP, "server.js")], { cwd: APP, env: ENV }); for (let i = 0; i < 60; i++) { await sleep(250); if (await fetch(BASE + "/health").then(r => r.ok).catch(() => false)) break; }
    const x0 = await fetch(BASE + "/api/login", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ user: "recruteur", password: PW }) });
    const H = { cookie: x0.headers.get("set-cookie").split(";")[0], "content-type": "application/json", "x-mc": "1" };
    const api = async (p, m = "GET", b, h = H) => { const x = await fetch(BASE + p, { method: m, headers: h, body: b ? JSON.stringify(b) : undefined, redirect: "manual" }); return { status: x.status, j: await x.json().catch(() => null) }; };
    const lot = (await api("/api/admin/odoo/sync", "POST", { limite: 3 })).j;
    ok("trois candidatures reçues d'Odoo", lot.ok && lot.importes === 3, JSON.stringify(lot).slice(0, 300));
    const keys = (lot.recues || []).map(r => r.key);
    const items = (await api("/api/admin/avis")).j.items;
    const byOdoo = (id) => { const d = new DatabaseSync(path.join(DATA, "recrutement.sqlite"), { readOnly: true }); const p = d.prepare("SELECT path FROM docs WHERE path GLOB 'dossiers/*/c/*' AND json_extract(data, '$.odooId') = ?").get(id)?.path; d.close(); return p ? p.split("/")[1] + "__" + p.split("/")[3] : keys[APPS.findIndex(a => a.id === id)]; };
    void items;
    const [k1, k2, k3] = [byOdoo(501), byOdoo(502), byOdoo(503)];
    ok("chaque candidature a son dossier", new Set([k1, k2, k3]).size === 3 && [k1, k2, k3].every(Boolean), JSON.stringify(keys));
    await api("/api/admin/avis/valider", "POST", { keys: [k1, k2, k3], statut: "eligible" });
    const linkOf = async (k) => (await api("/api/admin/avis")).j.items.find(x => x.key === k).lien.url.split("/l/")[1];
    const open = async (k) => { const r = await fetch(BASE + "/l/" + await linkOf(k), { redirect: "manual" }); return { cookie: r.headers.getSetCookie().map(x => x.split(";")[0]).join("; "), "content-type": "application/json", "x-mc": "1" }; };
    const camp = (k) => k.split("__")[1];
    const H1 = await open(k1), H2 = await open(k2), H3 = await open(k3);
    let L2 = (await api("/api/lina?camp=" + camp(k2), "GET", null, H2)).j;
    ok("avant tout entretien : rien de bloqué (dejaPasse faux)", L2 && L2.dejaPasse === false, JSON.stringify(L2).slice(0, 200));
    // the person starts the interview from the first dossier (as /api/oral/reserve does: ivServeur on the dossier)
    { const [u, c] = k1.split("__"), w = new DatabaseSync(path.join(DATA, "recrutement.sqlite"));
      w.prepare("UPDATE docs SET data = json_set(data, '$.ivServeur', json(?)) WHERE path = ?").run(JSON.stringify({ debut: new Date().toISOString() }), `dossiers/${u}/c/${c}`); w.close(); }
    L2 = (await api("/api/lina?camp=" + camp(k2), "GET", null, H2)).j;
    ok("second dossier de la même personne (même e-mail, casse et espaces ignorés) : « déjà passé »", L2.dejaPasse === true, JSON.stringify(L2).slice(0, 200));
    const L1 = (await api("/api/lina?camp=" + camp(k1), "GET", null, H1)).j;
    ok("le dossier où l'entretien a commencé n'est pas bloqué", L1.dejaPasse === false);
    const L3 = (await api("/api/lina?camp=" + camp(k3), "GET", null, H3)).j;
    ok("une autre personne n'est pas concernée", L3.dejaPasse === false);
    let r = await api("/api/lina/reserver", "POST", { camp: camp(k2), mode: "libre" }, H2);
    ok("second dossier : réservation refusée (409 deja_passe)", r.status === 409 && r.j.error.code === "deja_passe", JSON.stringify(r));
    r = await api("/api/oral/reserve", "POST", { camp: camp(k2) }, H2);
    ok("second dossier : entretien oral refusé côté serveur (409 deja_passe)", r.status === 409 && r.j.error.code === "deja_passe", JSON.stringify(r));
    // same phone, other e-mail: the same person too
    { const [u, c] = k3.split("__"), w = new DatabaseSync(path.join(DATA, "recrutement.sqlite"));
      w.prepare("UPDATE docs SET data = json_set(data, '$.tel', ?) WHERE path = ?").run("0020111222", `dossiers/${u}/c/${c}`); w.close(); }
    ok("même téléphone (8 derniers chiffres), autre e-mail : aussi « déjà passé »", (await api("/api/lina?camp=" + camp(k3), "GET", null, H3)).j.dejaPasse === true);
    // the recruiter allows a second interview
    ok("autoriser : réservé au recruteur", (await api("/api/admin/avis/autoriser-second", "POST", { key: k2 }, H2)).status === 401);
    ok("autoriser : dossier invalide refusé", (await api("/api/admin/avis/autoriser-second", "POST", { key: "../x" })).status === 400);
    r = await api("/api/admin/avis/autoriser-second", "POST", { key: k2 });
    ok("« Autoriser un second entretien » : enregistré", r.status === 200 && !!r.j.doublonAutorise, JSON.stringify(r));
    ok("après autorisation : le second dossier peut réserver", (await api("/api/lina?camp=" + camp(k2), "GET", null, H2)).j.dejaPasse === false && (await api("/api/lina/reserver", "POST", { camp: camp(k2), mode: "libre" }, H2)).status === 200);
    ok("le candidat ne peut pas s'autoriser lui-même (champ réservé au serveur)", (await api("/api/db", "POST", { op: "update", path: `dossiers/${k3.split("__")[0]}/c/${camp(k3)}`, data: { doublonAutorise: "2026-12-08T00:00:00Z" } }, H3)).status >= 400 || (await api("/api/lina?camp=" + camp(k3), "GET", null, H3)).j.dejaPasse === true);
    r = await api("/api/admin/avis/autoriser-second", "POST", { key: k2, autoriser: false });
    ok("« Bloquer de nouveau » : retiré", r.status === 200 && r.j.doublonAutorise === null && (await api("/api/lina?camp=" + camp(k2), "GET", null, H2)).j.dejaPasse === true);
    { const d = new DatabaseSync(path.join(DATA, "recrutement.sqlite"), { readOnly: true });
      const j = d.prepare("SELECT COUNT(*) AS n FROM journal_ecritures WHERE outil = 'doublon_autorise'").get().n; d.close();
      ok("autorisation et retrait notés au journal", j >= 2, j); }
    await api("/api/admin/avis/autoriser-second", "POST", { key: k2 });

    // the recruiter's screens
    browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox"] });
    const errors = [];
    const waitFor = async (page, fn, ms = 10000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn).catch(() => false)) return true; await sleep(150); } return false; };
    const pg = await browser.newPage(); pg.on("pageerror", e => errors.push(e.message)); await pg.setViewport({ width: 1366, height: 900 });
    await pg.evaluateOnNewDocument(() => { window.__MC_TEST = true; });
    await pg.setCookie({ name: H.cookie.split("=")[0], value: H.cookie.split("=")[1], url: BASE + "/" });
    await pg.goto(BASE + "/recruteur#admin/cands"); await waitFor(pg, () => !document.getElementById("adm").classList.contains("hidden"));
    ok("liste des candidats : « Déjà candidat » sur les 3 dossiers de la même personne (e-mail ou téléphone)", await waitFor(pg, () => document.querySelectorAll("#tbody .doublon-chip").length === 3), await pg.evaluate(() => document.querySelectorAll("#tbody .doublon-chip").length));
    await pg.evaluate((k) => { const c = __mc.ADM.cands.find(x => x.key === k); __mc.openSheet(c.id); }, k2);
    ok("fiche : carte « Déjà candidat » avec l'autre dossier et l'autorisation en cours", await waitFor(pg, () => { const x = document.getElementById("doublon-card"); return x && /Consultant junior|Analyste A1/.test(x.textContent) && /entretien avec Lina déjà commencé/.test(x.textContent) && /Second entretien autorisé/.test(x.textContent) && /Bloquer de nouveau/.test(document.getElementById("doublon-autoriser").textContent); }), await pg.evaluate(() => document.getElementById("doublon-card")?.textContent || "absente"));
    await pg.evaluate(() => document.getElementById("doublon-autoriser").click());
    ok("« Bloquer de nouveau » depuis la fiche : le bouton redevient « Autoriser un second entretien »", await waitFor(pg, () => /Autoriser un second entretien/.test(document.getElementById("doublon-autoriser")?.textContent || "") && /bloqué pour ce dossier/.test(document.getElementById("doublon-card").textContent)));
    ok("côté serveur : de nouveau bloqué", (await api("/api/lina?camp=" + camp(k2), "GET", null, H2)).j.dejaPasse === true);
    await pg.evaluate((k) => { const c = __mc.ADM.cands.find(x => x.key === k); __mc.openSheet(c.id); }, k1);
    ok("fiche du dossier où l'entretien a commencé : avertissement, sans bouton d'autorisation", await waitFor(pg, () => !!document.getElementById("doublon-card") && !document.getElementById("doublon-autoriser")));
    await pg.goto(BASE + "/recruteur#admin/avis"); await waitFor(pg, () => !!document.getElementById("av-table"), 15000);
    await pg.evaluate(() => [...document.querySelectorAll("#av-top button[data-f]")].find(b => b.dataset.f === "tous")?.click());
    ok("onglet Avis : « Déjà candidat » dans le tableau", await waitFor(pg, () => document.querySelectorAll("#av-table .doublon-chip").length === 3), await pg.evaluate(() => document.querySelectorAll("#av-table .doublon-chip").length));
    // the candidate's page: the blocked dossier shows « Vous avez déjà passé votre entretien »
    const ctx = await browser.createBrowserContext(); const pc = await ctx.newPage(); pc.on("pageerror", e => errors.push(e.message));
    await pc.goto(BASE + "/l/" + await linkOf(k2));
    await waitFor(pc, () => !!document.getElementById("k-data") && !document.getElementById("s-welcome").classList.contains("hidden"));
    await pc.evaluate(() => { document.getElementById("k-data").click(); document.getElementById("k-keep").click(); document.getElementById("b-begin").click(); });
    ok("candidat (second dossier) : « Vous avez déjà passé votre entretien », pas de réservation proposée", await waitFor(pc, () => /déjà passé votre entretien/.test(document.body.innerText) && document.getElementById("s-book").classList.contains("hidden")), await pc.evaluate(() => document.body.innerText.slice(0, 400)));
    ok("pas d'erreur JavaScript", errors.length === 0, errors.join(" | "));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  if (browser) await browser.close(); if (s) s.kill(); if (srv) srv.close();
  console.log(results.join("\n")); console.log("\n" + results.filter(x => x.startsWith("PASS")).length + "/" + results.length + " passed");
})();
