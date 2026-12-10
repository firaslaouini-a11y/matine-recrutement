// 4.12.0: candidate surnames in capitals. Existing documents (migration 016), documents written through /api/db (candidate
// or recruiter) and applications received from Odoo; the first name stays as typed. 4.12.1: on the candidate's personal link,
// « Poste » is the platform campaign (Intern), never the Odoo job the application was filed under. Invented people only.
const puppeteer = require("puppeteer-core");
const http = require("http"), path = require("path"), fs = require("fs");
const { spawn } = require("child_process");
const { DatabaseSync } = require("node:sqlite");
const APP = path.join(__dirname, ".."), DATA = path.join(__dirname, "lot-ah-data");
const PORT = 3179, BASE = `http://localhost:${PORT}`, PW = "MotDePasseTest-2026-long";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 400) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const imp = (f) => import(require("url").pathToFileURL(path.join(APP, f)).href);

(async () => {
  const { enc, dec } = await imp("odoo-xmlrpc.js");
  const N = await imp("noms.js");
  let s = null, srv = null, browser = null;
  const boot = async (env) => {
    const p = spawn(process.execPath, [path.join(APP, "server.js")], { cwd: APP, env });
    for (let i = 0; i < 60; i++) { await sleep(250); if (await fetch(BASE + "/health").then(r => r.ok).catch(() => false)) break; }
    return p;
  };
  const stop = async (p) => { p.kill(); for (let i = 0; i < 40; i++) { await sleep(150); if (!(await fetch(BASE + "/health").then(r => r.ok).catch(() => false))) break; } };
  const db = () => new DatabaseSync(path.join(DATA, "recrutement.sqlite"));
  const doc = (p) => { const d = db(); const r = d.prepare("SELECT data FROM docs WHERE path = ?").get(p); d.close(); return r ? JSON.parse(r.data) : null; };
  try {
    /* ---- the helper */
    ok("helper : majuscules, accents et tirets gardés", N.nomMajuscules("ben salah-hédi") === "BEN SALAH-HÉDI", N.nomMajuscules("ben salah-hédi"));
    ok("helper : seuls les documents candidats sont visés", N.estDocCandidat("candidats/abc") && N.estDocCandidat("dossiers/u1/c/camp") && !N.estDocCandidat("dossiers/u1") && !N.estDocCandidat("campagnes/x") && !N.estDocCandidat("dossiers/u1/c/camp/sub"));
    ok("helper : un document sans nom est rendu tel quel", N.avecNomMajuscules({ prenom: "x" }).nom === undefined);

    const APPS = [{ id: 701, partner_name: "Amel Ben Fictive", email_from: "amel.f@exemple.tn", partner_phone: false, partner_mobile: false, job_id: [41, "Intern"], stage_id: [1, "Initial Qualification"], create_date: "2026-12-08 09:00:00", write_date: "2026-12-08 09:00:00", active: true },
      { id: 702, partner_name: "Walid Fictif", email_from: "walid.f@exemple.tn", partner_phone: false, partner_mobile: false, job_id: [35, "Senior Consultant A3 (copie)"], stage_id: [1, "Initial Qualification"], create_date: "2026-12-08 10:00:00", write_date: "2026-12-08 10:00:00", active: true }];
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
    const ENV = { ...process.env, DATA_DIR: DATA, ADMIN_PASSWORD: PW, ADMIN_USER: "recruteur", ANTHROPIC_API_KEY: "", COOKIE_SECURE: "false", PORT: String(PORT), PIPELINE_V2_ENABLED: "true", INTERVIEWERS_ENABLED: "false",
      ODOO_ENABLED: "", ODOO_DEPUIS: "", ODOO_URL: `http://localhost:${srv.address().port}`, ODOO_DB: "matine", ODOO_USER: "tech", ODOO_PASSWORD: "x", ODOO_SYNC_SINCE: "2026-12-01", ODOO_SYNC_ENABLED: "false", KANBAN_ENABLED: "false",
      CANDIDAT_LIEN_SEUL_ENABLED: "true", ODOO_TOUT_EN_INTERN: "true" };

    /* ---- migration 016 on documents written before 4.12.0 */
    s = await boot(ENV); await stop(s);
    { const d = db(); const put = d.prepare("INSERT OR REPLACE INTO docs(path, parent, data, updated) VALUES(?, ?, ?, ?)");
      put.run("candidats/ancien1", "candidats", JSON.stringify({ prenom: "Sami", nom: "ben fictif", email: "s@exemple.tn" }), Date.now());
      put.run("dossiers/aaaabbbbccccddddeeeeffff00001111/c/camp-x", "dossiers/aaaabbbbccccddddeeeeffff00001111/c", JSON.stringify({ prenom: "rim", nom: "Fictive-Hédi" }), Date.now());
      put.run("campagnes/camp-x", "campagnes", JSON.stringify({ titre: "Camp X", nom: "pas un candidat" }), Date.now());
      d.prepare("DELETE FROM schema_migrations WHERE id = '016-noms-majuscules'").run(); d.close(); }
    s = await boot(ENV);
    ok("migration : nom existant en majuscules (candidats/)", doc("candidats/ancien1")?.nom === "BEN FICTIF", doc("candidats/ancien1")?.nom);
    ok("migration : nom existant en majuscules (parcours en ligne), accents gardés", doc("dossiers/aaaabbbbccccddddeeeeffff00001111/c/camp-x")?.nom === "FICTIVE-HÉDI");
    ok("migration : le prénom ne change pas", doc("candidats/ancien1")?.prenom === "Sami" && doc("dossiers/aaaabbbbccccddddeeeeffff00001111/c/camp-x")?.prenom === "rim");
    ok("migration : les autres documents ne changent pas", doc("campagnes/camp-x")?.nom === "pas un candidat");
    ok("migration : notée appliquée", (() => { const d = db(); const r = d.prepare("SELECT 1 FROM schema_migrations WHERE id = '016-noms-majuscules'").get(); d.close(); return !!r; })());

    /* ---- new documents written through /api/db */
    const x0 = await fetch(BASE + "/api/login", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ user: "recruteur", password: PW }) });
    const H = { cookie: x0.headers.get("set-cookie").split(";")[0], "content-type": "application/json", "x-mc": "1" };
    const w = (op, p, data) => fetch(BASE + "/api/db", { method: "POST", headers: H, body: JSON.stringify({ op, path: p, data }) }).then(r => r.status);
    ok("écriture : enregistrée", (await w("set", "candidats/nouveau1", { prenom: "Nour", nom: "el fictif", email: "n@exemple.tn" })) === 200);
    ok("écriture : nom en majuscules, prénom inchangé", doc("candidats/nouveau1")?.nom === "EL FICTIF" && doc("candidats/nouveau1")?.prenom === "Nour", JSON.stringify(doc("candidats/nouveau1")));
    await w("update", "candidats/nouveau1", { nom: "el fictif bis" });
    ok("mise à jour : nom en majuscules", doc("candidats/nouveau1")?.nom === "EL FICTIF BIS", doc("candidats/nouveau1")?.nom);
    await w("set", "campagnes/camp-y", { titre: "Camp Y", nom: "garde sa casse" });
    ok("écriture hors candidat : inchangée", doc("campagnes/camp-y")?.nom === "garde sa casse");

    /* ---- applications received from Odoo */
    await fetch(BASE + "/api/admin/odoo/sync", { method: "POST", headers: H, body: JSON.stringify({ limite: 10 }) });
    const o = (() => { const d = db(); const r = d.prepare("SELECT data FROM docs WHERE path GLOB 'dossiers/*/c/*' AND json_extract(data, '$.odooId') = 701").get(); d.close(); return r ? JSON.parse(r.data) : null; })();
    ok("Odoo : nom reçu en majuscules, prénom inchangé", o?.nom === "BEN FICTIVE" && o?.prenom === "Amel", JSON.stringify(o && { prenom: o.prenom, nom: o.nom }));

    /* ---- 4.12.1: « Poste » on the candidate's link = the platform campaign, not the Odoo job */
    const w2 = (() => { const d = db(); const r = d.prepare("SELECT path, data FROM docs WHERE path GLOB 'dossiers/*/c/*' AND json_extract(data, '$.odooId') = 702").get(); d.close(); return r && { path: r.path, d: JSON.parse(r.data) }; })();
    ok("tout en Intern : la candidature Senior est dans la campagne Intern, poste Odoo gardé", w2?.path.endsWith("/c/odoo-41") && w2.d.odooPoste === "Senior Consultant A3 (copie)", w2?.path);
    const key = w2.path.split("/")[1] + "__" + w2.path.split("/")[3];
    const it = await fetch(BASE + "/api/admin/lien", { method: "POST", headers: H, body: JSON.stringify({ key }) }).then(r => r.json());
    const token = it?.url?.split("/l/")[1];
    ok("lien personnel disponible", !!token, JSON.stringify(it));
    const titre = doc("campagnes/odoo-41")?.titre || "", attendu = titre.replace(/^Odoo\s*·\s*/, "").trim();
    browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox"] });
    const pg = await (await browser.createBrowserContext()).newPage(); const errors = []; pg.on("pageerror", e => errors.push(e.message)); pg.on("dialog", d => d.accept());
    await pg.goto(BASE + "/l/" + token); let desc = "", piste = "";
    for (let i = 0; i < 40; i++) { await sleep(250); desc = await pg.evaluate(() => document.getElementById("offer-desc")?.textContent || ""); if (/Poste :/.test(desc)) break; }
    ok("lien candidat : « Poste » = la campagne de la plateforme", !!attendu && desc.includes("Poste : " + attendu + "."), JSON.stringify({ desc: desc.slice(0, 120), attendu }));
    ok("lien candidat : le poste Odoo (Senior) n'apparaît pas", !/Senior/.test(desc), desc.slice(0, 120));
    piste = await pg.evaluate(() => document.getElementById("st-track")?.textContent || "");
    ok("suivi du candidat : pas de poste Odoo", !/Senior/.test(piste), piste.slice(0, 160));
    const ck = (await pg.cookies()).map(c => c.name + "=" + c.value).join("; ");
    const rv = await fetch(BASE + "/api/lina/reserver", { method: "POST", headers: { cookie: ck, "x-mc": "1", "content-type": "application/json" }, body: JSON.stringify({ camp: "odoo-41", mode: "rdv", debut: (await fetch(BASE + "/api/lina?camp=odoo-41", { headers: { cookie: ck, "x-mc": "1" } }).then(r => r.json())).jours.flatMap(j => j.creneaux).find(x => x.disponible && x.debut - Date.now() > 3600e3)?.debut }) }).then(r => r.json()).catch(() => null);
    const ics = await fetch(BASE + "/api/lina/ics?camp=odoo-41", { headers: { cookie: ck, "x-mc": "1" } }).then(r => r.text());
    ok("agenda (.ics) : la campagne, pas le poste Odoo", !/Senior/.test(ics) && ics.includes(attendu), JSON.stringify(rv) + " " + ics.slice(0, 300));
    ok("pas d'erreur JavaScript", errors.length === 0, errors.join(" | "));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  if (browser) await browser.close().catch(() => {});
  if (s) s.kill(); if (srv) srv.close();
  console.log(results.join("\n")); console.log("\n" + results.filter(x => x.startsWith("PASS")).length + "/" + results.length + " passed");
})();
