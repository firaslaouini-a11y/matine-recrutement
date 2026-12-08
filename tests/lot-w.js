// Routing of the recruiter space (each tab and sheet has its address: Back / Forward / reload work) and pagination of the
// long lists (opinions on the CV, applications seen in Odoo). 25 FICTITIOUS dossiers.
const puppeteer = require("puppeteer-core");
const path = require("path"), fs = require("fs");
const { spawn } = require("child_process");
const { DatabaseSync } = require("node:sqlite");
const APP = path.join(__dirname, ".."), DATA = path.join(__dirname, "lot-w-data");
const PORT = 3145, BASE = `http://localhost:${PORT}`, PW = "MotDePasseTest-2026-long";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 300) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

(async () => {
  let browser = null, s = null;
  try {
    fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(DATA);
    const ENV = { ...process.env, DATA_DIR: DATA, ADMIN_PASSWORD: PW, ADMIN_USER: "recruteur", ANTHROPIC_API_KEY: "", COOKIE_SECURE: "false", PORT: String(PORT), PIPELINE_V2_ENABLED: "true", INTERVIEWERS_ENABLED: "false", KANBAN_ENABLED: "false", ODOO_ENABLED: "", ODOO_SYNC_ENABLED: "false" };
    const up = async () => { s = spawn(process.execPath, [path.join(APP, "server.js")], { cwd: APP, env: ENV }); for (let i = 0; i < 60; i++) { await sleep(250); if (await fetch(BASE + "/health").then(r => r.ok).catch(() => false)) return; } };
    await up(); s.kill(); await sleep(500);
    { const db = new DatabaseSync(path.join(DATA, "recrutement.sqlite")), put = db.prepare("INSERT OR REPLACE INTO docs(path, parent, data, updated) VALUES(?, ?, ?, ?)"), at = new Date().toISOString();
      put.run("campagnes/campW", "campagnes", JSON.stringify({ titre: "Analyste (test)", typeContrat: "cdi", active: false }), Date.now());
      for (let i = 0; i < 25; i++) { const uid = String(i).padStart(2, "0").repeat(16);
        put.run(`dossiers/${uid}/c/campW`, `dossiers/${uid}/c`, JSON.stringify({ uid, campagneId: "campW", campagne: "Analyste (test)", statut: "invite", source: "odoo", odooId: 5000 + i, prenom: "Fictif" + i, nom: "Test", email: `f${i}@exemple.test`, createdAt: at,
          cvTexte: `Candidat fictif ${i}.\n${i % 2 ? "Cycle ingenieur, ENIT, 2021-2024." : "Licence en gestion, ISG Tunis."}\nCompetences : Excel, Power BI, SQL, gestion de projet, travail en equipe, communication.\nLangues : arabe, francais et anglais courants.\nCentres d interet : lecture, sport, benevolat.` }), Date.now());
        put.run(`dossiers/${uid}`, "dossiers", JSON.stringify({ createdAt: at, maj: at, etats: { campW: "invite" } }), Date.now()); }
      for (let i = 0; i < 20; i++) db.prepare("INSERT INTO odoo_links(odoo_id, key, statut, job_id, job_nom, created_at, updated_at) VALUES(?, NULL, 'attente_poste', 99, 'Poste fictif', ?, ?)").run(6000 + i, Date.now() - i, Date.now() - i);
      db.close(); }
    await up();
    const lg = await fetch(BASE + "/api/login", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ user: "recruteur", password: PW }) });
    const ck = lg.headers.get("set-cookie").split(";")[0];
    browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox"], protocolTimeout: 30000 });
    const errors = [];
    const waitFor = async (page, fn, ms = 10000, arg) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn, arg).catch(() => false)) return true; await sleep(150); } return false; };
    const pg = await browser.newPage(); pg.on("pageerror", e => errors.push(e.message)); pg.on("dialog", d => { errors.push("fenêtre inattendue : " + d.message()); d.dismiss().catch(() => {}); }); await pg.setViewport({ width: 1366, height: 900 });
    await pg.evaluateOnNewDocument(() => { window.__MC_TEST = true; });
    await pg.setCookie({ name: ck.split("=")[0], value: ck.split("=")[1], url: BASE + "/" });
    const here = () => pg.evaluate(() => ({ hash: location.hash, tab: __mc.ADM.tab, path: location.pathname }));
    await pg.goto(BASE + "/recruteur"); await waitFor(pg, () => !document.getElementById("adm").classList.contains("hidden") && __mc.ADM.cands.length >= 25);
    // ---- routing
    await pg.click('.side a[data-tab="cands"]'); await sleep(300);
    ok("onglet Candidats : adresse /recruteur#admin/cands", (await here()).hash === "#admin/cands", JSON.stringify(await here()));
    await pg.click('.side a[data-tab="avis"]'); await waitFor(pg, () => !!document.getElementById("av-table"));
    ok("onglet Avis CV : adresse #admin/avis", (await here()).hash === "#admin/avis");
    await pg.goBack(); await sleep(600);
    let h = await here(); ok("Retour : revient à l'onglet Candidats, sans quitter l'espace recruteur", h.path === "/recruteur" && h.hash === "#admin/cands" && h.tab === "cands", JSON.stringify(h));
    await pg.goForward(); await sleep(600);
    h = await here(); ok("Avancer : de nouveau l'onglet Avis CV", h.hash === "#admin/avis" && h.tab === "avis", JSON.stringify(h));
    await pg.evaluate(() => { const c = __mc.ADM.cands.find(x => x.key); __mc.openSheet(c.id); }); await sleep(500);
    h = await here(); ok("fiche ouverte : adresse #admin/fiche/<identifiant>", /^#admin\/fiche\/.+/.test(h.hash) && h.tab === "sheet", JSON.stringify(h));
    const ficheHash = h.hash;
    await pg.goBack(); await sleep(600);
    h = await here(); ok("Retour depuis la fiche : la liste d'où l'on venait", h.hash === "#admin/avis" && h.tab === "avis", JSON.stringify(h));
    await pg.goto(BASE + "/recruteur" + ficheHash); await waitFor(pg, () => __mc.ADM.tab === "sheet" && /Fictif/.test(document.getElementById("tab-sheet")?.textContent || ""), 15000);
    h = await here(); ok("adresse d'une fiche ouverte directement (ou rechargée) : la fiche s'affiche", h.tab === "sheet", JSON.stringify(h));
    await pg.goto(BASE + "/recruteur#admin/avis"); await waitFor(pg, () => __mc.ADM.tab === "avis");
    await pg.reload(); await waitFor(pg, () => __mc.ADM.tab === "avis", 15000);
    ok("rechargement : l'onglet ouvert est gardé", (await here()).tab === "avis");
    await pg.goto(BASE + "/recruteur#admin/nimporte"); await sleep(1500);
    ok("adresse inconnue dans l'espace recruteur : vue d'ensemble", (await here()).tab === "overview");
    // the candidate site never shows the recruiter space, even with #admin/<tab>
    const c = await browser.newPage(); c.on("pageerror", e => errors.push(e.message));
    await c.goto(BASE + "/#admin/avis"); await sleep(1500);
    ok("site candidat : « /#admin/avis » mène à l'accueil", await c.evaluate(() => location.hash === "#accueil" && getComputedStyle(document.getElementById("v-admin")).display === "none"));
    // ---- pagination
    await pg.goto("about:blank"); await pg.goto(BASE + "/recruteur#admin/avis");
    ok("Avis CV ouvert directement (rechargement, lien) : la liste se remplit, pas de liste vide", await waitFor(pg, () => document.querySelectorAll("#av-table tr[data-key]").length > 0, 15000));
    await pg.evaluate(() => document.querySelector('#av-top button[data-f="tous"]').click()); await waitFor(pg, () => /sur 25 dossiers/.test(document.getElementById("av-top").textContent));
    ok("Avis CV paginé : 20 dossiers par page, « 1–20 sur 25 dossiers »", await pg.evaluate(() => document.querySelectorAll("#av-table tr[data-key]").length === 20 && /1–20 sur 25 dossiers/.test(document.getElementById("av-top").textContent)), await pg.evaluate(() => document.querySelectorAll("#av-table tr[data-key]").length));
    await pg.evaluate(() => [...document.querySelectorAll('[data-pager="avis"] button')].find(b => /Suivant/.test(b.textContent)).click());
    ok("page 2 : les 5 derniers", await waitFor(pg, () => document.querySelectorAll("#av-table tr[data-key]").length === 5 && /21–25 sur 25/.test(document.getElementById("av-top").textContent)));
    await pg.evaluate(() => document.querySelector('#av-top button[data-f="a_valider"]').click());
    ok("changer de filtre : retour à la page 1", await waitFor(pg, () => /1–20 sur 25/.test(document.getElementById("av-top").textContent)));
    await pg.evaluate(() => document.querySelector('.side a[data-tab="odoo"]').click());
    ok("Odoo : candidatures vues paginées (15 par page, « 1–15 sur 20 »)", await waitFor(pg, () => document.querySelectorAll("#od-vues tr[data-odoo]").length === 15 && /1–15 sur 20 candidatures/.test(document.getElementById("od-vues").textContent), 15000), await pg.evaluate(() => document.querySelectorAll("#od-vues tr[data-odoo]").length));
    ok("pas d'erreur JavaScript", errors.length === 0, errors.join(" | "));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  if (browser) await browser.close(); if (s) s.kill();
  console.log(results.join("\n")); console.log("\n" + results.filter(x => x.startsWith("PASS")).length + "/" + results.length + " passed");
})();
