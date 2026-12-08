// Step 1 of the complement (4.7.2): « Mon espace candidat » steps for a dossier received from Odoo, current wording of the
// school condition, and the PFE Book (PFE_BOOK_ENABLED): off → #postuler goes to mymatine.com as before; on → the book is
// shown to everyone with one « Postuler au programme PFE » button and the recruiter assigns the subject internally.
// Invented people only.
const puppeteer = require("puppeteer-core");
const http = require("http"), path = require("path"), fs = require("fs");
const { spawn } = require("child_process");
const { DatabaseSync } = require("node:sqlite");
const APP = path.join(__dirname, ".."), PW = "MotDePasseTest-2026-long", STAGE = "https://mymatine.com/jobs/detail/intern-41";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 400) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const imp = (f) => import(require("url").pathToFileURL(path.join(APP, f)).href);

(async () => {
  const { enc, dec } = await imp("odoo-xmlrpc.js");
  let browser = null, srv = null; const procs = [];
  try {
    const APPS = [
      { id: 701, partner_name: "Nour Fictive", email_from: "nour.f@exemple.tn", partner_phone: false, partner_mobile: false, job_id: [41, "Stage PFE 2027"], stage_id: [1, "Initial Qualification"], create_date: "2026-12-05 09:00:00", write_date: "2026-12-05 09:00:00", active: true },
      { id: 702, partner_name: "Sami Fictif", email_from: "sami.f@exemple.tn", partner_phone: false, partner_mobile: false, job_id: [7, "Analyste A1"], stage_id: [1, "Initial Qualification"], create_date: "2026-12-06 09:00:00", write_date: "2026-12-06 09:00:00", active: true },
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
    const start = async (port, book) => {
      const DATA = path.join(__dirname, "lot-z-data-" + port); fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(DATA);
      const ENV = { ...process.env, DATA_DIR: DATA, ADMIN_PASSWORD: PW, ADMIN_USER: "recruteur", ANTHROPIC_API_KEY: "", COOKIE_SECURE: "false", PORT: String(port), PIPELINE_V2_ENABLED: "true", INTERVIEWERS_ENABLED: "false",
        ODOO_ENABLED: "", ODOO_DEPUIS: "", ODOO_URL: `http://localhost:${srv.address().port}`, ODOO_DB: "matine", ODOO_USER: "tech", ODOO_PASSWORD: "x", ODOO_SYNC_SINCE: "2026-12-01", ODOO_SYNC_ENABLED: "false", KANBAN_ENABLED: "false",
        CANDIDAT_LIEN_SEUL_ENABLED: "true", STAGE_URL: STAGE, PFE_BOOK_ENABLED: book ? "true" : "" };
      const p = spawn(process.execPath, [path.join(APP, "server.js")], { cwd: APP, env: ENV }); procs.push(p);
      const BASE = `http://localhost:${port}`; for (let i = 0; i < 60; i++) { await sleep(250); if (await fetch(BASE + "/health").then(r => r.ok).catch(() => false)) break; }
      const x0 = await fetch(BASE + "/api/login", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ user: "recruteur", password: PW }) });
      const H = { cookie: x0.headers.get("set-cookie").split(";")[0], "content-type": "application/json", "x-mc": "1" };
      const api = async (p2, m = "GET", b, h = H) => { const x = await fetch(BASE + p2, { method: m, headers: h, body: b ? JSON.stringify(b) : undefined, redirect: "manual" }); return { status: x.status, j: await x.json().catch(() => null) }; };
      return { BASE, DATA, H, api };
    };
    browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox"] });
    const errors = [];
    const waitFor = async (page, fn, ms = 10000, arg) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn, arg).catch(() => false)) return true; await sleep(150); } return false; };
    // a page that never leaves for mymatine.com: the navigation is recorded and stopped
    const page = async (ctx) => { const pg = await ctx.newPage(); pg.on("pageerror", e => errors.push(e.message)); pg.on("dialog", d => d.accept()); pg.ext = [];
      await pg.setRequestInterception(true); pg.on("request", r => { if (r.url().startsWith("https://mymatine.com")) { pg.ext.push(r.url()); r.abort(); } else r.continue(); }); return pg; };

    /* ---- switch off (default): as in production today */
    {
      const A = await start(3151, false);
      ok("interrupteur absent : pfeBook désactivé dans la configuration publique", (await A.api("/api/config/public")).j.pfeBook === false);
      const pc = await page(await browser.createBrowserContext());
      await pc.goto(A.BASE + "/#accueil");
      ok("désactivé : le menu « Stages PFE » mène à mymatine.com, libellés inchangés", await waitFor(pc, (u) => { const a = document.querySelector('a[data-stage="nav"]'); return a.href === u && a.textContent === "Stages PFE" && [...document.querySelectorAll('a[data-stage=""]')].every(x => x.textContent === "Postuler à un stage PFE"); }, 8000, STAGE));
      await pc.evaluate(() => { location.hash = "#postuler"; });
      ok("désactivé : #postuler renvoie vers l'offre PFE de mymatine.com", await (async () => { for (let i = 0; i < 40; i++) { if (pc.ext.some(u => u === STAGE)) return true; await sleep(150); } return false; })(), pc.ext.join(" "));
      // the dossier received from Odoo: « Mon espace candidat » steps
      await A.api("/api/admin/odoo/sync", "POST", { limite: 2 });
      const d = new DatabaseSync(path.join(A.DATA, "recrutement.sqlite"), { readOnly: true });
      const p = d.prepare("SELECT path FROM docs WHERE path GLOB 'dossiers/*/c/*' AND json_extract(data, '$.odooId') = 702").get().path; d.close();
      const key = p.split("/")[1] + "__" + p.split("/")[3];
      await A.api("/api/admin/avis/valider", "POST", { keys: [key], statut: "eligible" });
      const avis = (await A.api("/api/admin/avis")).j.items.find(x => x.key === key);
      ok("avis : la condition « école » porte la règle actuelle (cœur de cible, hors INAT)", /cœur de cible : EPT.*hors INAT/.test(avis.propose.criteres.find(c => c.id === "ecole").libelle), avis.propose.criteres[0].libelle);
      const pe = await page(await browser.createBrowserContext());
      await pe.goto(A.BASE + "/l/" + avis.lien.url.split("/l/")[1]); await sleep(1500);
      await pe.goto(A.BASE + "/#espace");
      ok("espace candidat (dossier Odoo) : 4 étapes du parcours Odoo, « Candidature reçue » faite, « Réservation » en cours", await waitFor(pe, () => { const s = [...document.querySelectorAll("#esp-list .stepper > div")]; return s.length === 4 && /Candidature reçue/.test(s[0].textContent) && s[0].className === "done" && /Réservation de l’entretien/.test(s[1].textContent) && s[1].className === "now"; }), await pe.evaluate(() => document.getElementById("esp-list").innerText.slice(0, 300)));
      ok("espace candidat (dossier Odoo) : texte « CV bien reçu, il vous reste à réserver »", await pe.evaluate(() => /CV a bien été reçu.*réserver votre entretien/.test(document.getElementById("esp-list").textContent)));
      // recruiter: current wording of the condition, even for an opinion saved with the old one; no subject card when off
      const db = new DatabaseSync(path.join(A.DATA, "recrutement.sqlite"));
      const row = db.prepare("SELECT propose FROM avis_cv WHERE key = ?").get(key); const pr = JSON.parse(row.propose); pr.criteres[0].libelle = "École reconnue (école d’ingénieurs publique tunisienne, IHEC Carthage, TBS, ENIT)";
      db.prepare("UPDATE avis_cv SET propose = ? WHERE key = ?").run(JSON.stringify(pr), key); db.close();
      const pg = await page(await browser.createBrowserContext()); await pg.setViewport({ width: 1366, height: 900 });
      await pg.evaluateOnNewDocument(() => { window.__MC_TEST = true; });
      await pg.setCookie({ name: A.H.cookie.split("=")[0], value: A.H.cookie.split("=")[1], url: A.BASE + "/" });
      await pg.goto(A.BASE + "/recruteur#admin/overview"); await waitFor(pg, () => !document.getElementById("adm").classList.contains("hidden") && window.__mc?.ADM.cands.length > 0);
      await pg.evaluate((k) => { const c = __mc.ADM.cands.find(x => x.key === k); __mc.openSheet(c.id); }, key);
      ok("fiche : condition affichée avec la règle actuelle, même pour un avis enregistré avec l'ancien libellé", await waitFor(pg, () => /cœur de cible : EPT/.test(document.getElementById("v-admin").textContent) && !/IHEC Carthage, TBS, ENIT\)/.test(document.getElementById("v-admin").textContent)));
      ok("désactivé : pas de carte « Sujet PFE attribué »", !(await pg.evaluate(() => !!document.getElementById("sujet-card"))));
    }

    /* ---- switch on */
    {
      const B = await start(3153, true);
      ok("PFE_BOOK_ENABLED=true : pfeBook activé", (await B.api("/api/config/public")).j.pfeBook === true);
      const pc = await page(await browser.createBrowserContext()); await pc.setViewport({ width: 1280, height: 900 });
      await pc.goto(B.BASE + "/#accueil");
      ok("activé : menu « PFE Book 2027 » vers #postuler ; boutons « Postuler au programme PFE » vers mymatine.com", await waitFor(pc, (u) => { const a = document.querySelector('a[data-stage="nav"]'); return a.getAttribute("href") === "#postuler" && a.textContent === "PFE Book 2027" && [...document.querySelectorAll('a[data-stage=""]')].every(x => x.textContent === "Postuler au programme PFE" && x.href === u); }, 8000, STAGE));
      await pc.evaluate(() => document.querySelector('a[data-stage="nav"]').click());
      ok("activé : le PFE Book s'affiche à tous (8 sujets, filtres), sans quitter le site", await waitFor(pc, () => document.getElementById("v-postuler").classList.contains("on") && document.querySelectorAll("#pfe-grid > *").length === 8 && document.querySelectorAll("#pfe-filters button").length >= 5) && pc.ext.length === 0);
      ok("activé : plus de « Postuler à ce sujet » ; chaque carte a « Voir le sujet »", await pc.evaluate(() => !/Postuler à ce sujet/.test(document.getElementById("v-postuler").textContent) && [...document.querySelectorAll("#pfe-grid .pfe-card")].every(c => c.querySelectorAll(".pfe-actions button").length === 1)));
      ok("activé : un seul bouton « Postuler au programme PFE » sur la page, vers l'offre mymatine.com", await pc.evaluate((u) => { const b = [...document.querySelectorAll("#v-postuler [data-pfe-apply]")]; return b.length === 1 && b[0].href === u && /Postuler au programme PFE/.test(b[0].textContent) && b[0].target === "_blank"; }, STAGE));
      ok("activé : « le sujet est attribué par l'équipe » expliqué, pas de choix de sujets", await pc.evaluate(() => /attribue le sujet/.test(document.getElementById("v-postuler").textContent) && !/Sélectionnez jusqu’à 3 sujets/.test(document.getElementById("v-postuler").textContent)));
      await pc.evaluate(() => document.querySelector("#pfe-grid .pfe-card .pfe-actions button").click());
      ok("fiche d'un sujet : bouton « Postuler au programme PFE » (pas de sujet choisi)", await waitFor(pc, (u) => { const b = document.querySelector("#pfe-dlg [data-pfe-apply]"); return document.getElementById("pfe-dlg").open && b && b.href === u; }, 5000, STAGE));
      await pc.evaluate(() => document.getElementById("pfe-dlg").close());
      const pm = await page(await browser.createBrowserContext()); await pm.setViewport({ width: 390, height: 844, isMobile: true });
      await pm.goto(B.BASE + "/#postuler");
      ok("téléphone : PFE Book lisible, pas de défilement horizontal", await waitFor(pm, () => document.querySelectorAll("#pfe-grid > *").length === 8) && await pm.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
      // recruiter assigns the subject
      await B.api("/api/admin/odoo/sync", "POST", { limite: 2 });
      const d = new DatabaseSync(path.join(B.DATA, "recrutement.sqlite"), { readOnly: true });
      const kOf = (id) => { const p = d.prepare("SELECT path FROM docs WHERE path GLOB 'dossiers/*/c/*' AND json_extract(data, '$.odooId') = ?").get(id).path; return p.split("/")[1] + "__" + p.split("/")[3]; };
      const kPfe = kOf(701), kCdi = kOf(702); d.close();
      const pg = await page(await browser.createBrowserContext()); await pg.setViewport({ width: 1366, height: 900 });
      await pg.evaluateOnNewDocument(() => { window.__MC_TEST = true; });
      await pg.setCookie({ name: B.H.cookie.split("=")[0], value: B.H.cookie.split("=")[1], url: B.BASE + "/" });
      await pg.goto(B.BASE + "/recruteur#admin/overview"); await waitFor(pg, () => !document.getElementById("adm").classList.contains("hidden") && window.__mc?.ADM.cands.length >= 2);
      await pg.evaluate((k) => { const c = __mc.ADM.cands.find(x => x.key === k); __mc.openSheet(c.id); }, kCdi);
      await sleep(800);
      ok("fiche d'un poste hors PFE : pas de carte « Sujet PFE attribué »", !(await pg.evaluate(() => !!document.getElementById("sujet-card"))));
      await pg.evaluate((k) => { const c = __mc.ADM.cands.find(x => x.key === k); __mc.openSheet(c.id); }, kPfe);
      ok("fiche PFE : carte « Sujet PFE attribué » (interne, non visible par le candidat), 8 sujets + « Non attribué »", await waitFor(pg, () => { const k = document.getElementById("sujet-card"); return k && /non visible par le candidat/.test(k.textContent) && k.querySelectorAll("#sujet-sel option").length === 9; }));
      await pg.select("#sujet-sel", "DIGIT02"); await pg.click("#sujet-save");
      ok("attribution enregistrée : message de confirmation", await waitFor(pg, () => /Enregistré : #DIGIT 02/.test(document.getElementById("sujet-card").textContent)));
      const d2 = new DatabaseSync(path.join(B.DATA, "recrutement.sqlite"), { readOnly: true });
      const ev = JSON.parse(d2.prepare("SELECT data FROM docs WHERE path = ?").get("evaluations/" + kPfe)?.data || "{}");
      const [u, c] = kPfe.split("__"), dos = JSON.parse(d2.prepare("SELECT data FROM docs WHERE path = ?").get(`dossiers/${u}/c/${c}`).data); d2.close();
      ok("base : sujet attribué dans l'évaluation (recruteurs seulement), pas dans le dossier du candidat", ev.sujetAttribue?.id === "DIGIT02" && !("sujetAttribue" in dos), JSON.stringify(ev).slice(0, 200));
      await pg.reload(); await waitFor(pg, () => window.__mc?.ADM.cands.length >= 2);
      await pg.evaluate((k) => { const c = __mc.ADM.cands.find(x => x.key === k); __mc.openSheet(c.id); }, kPfe);
      ok("après rechargement : le sujet attribué est présélectionné, avec sa date", await waitFor(pg, () => document.getElementById("sujet-sel")?.value === "DIGIT02" && /Attribué le/.test(document.getElementById("sujet-card").textContent)));
      await pg.select("#sujet-sel", ""); await pg.click("#sujet-save");
      ok("« Non attribué » : sujet retiré", await waitFor(pg, () => /Sujet retiré/.test(document.getElementById("sujet-card").textContent)));
    }
    ok("pas d'erreur JavaScript", errors.length === 0, errors.join(" | "));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  if (browser) await browser.close(); procs.forEach(p => p.kill()); if (srv) srv.close();
  console.log(results.join("\n")); console.log("\n" + results.filter(x => x.startsWith("PASS")).length + "/" + results.length + " passed");
})();
