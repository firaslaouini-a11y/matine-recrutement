// 10 December 2026: applications filed under a job that ask for an INTERNSHIP. Motivation read from Odoo (read only),
// rules, list, reclassification on the recruiter's click: the job changes in Odoo (the ONLY write, checked by reading it
// back), then the dossier moves to the internship campaign with everything keyed on it. Switch off: nothing written.
// Odoo refusing: nothing moves. Interview started: refused. MCP proposal (skill /reclasser-stages). Invented people only.
const puppeteer = require("puppeteer-core");
const http = require("http"), path = require("path"), fs = require("fs");
const { spawn, spawnSync } = require("child_process");
const { DatabaseSync } = require("node:sqlite");
const APP = path.join(__dirname, ".."), PW = "MotDePasseTest-2026-long";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 400) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const imp = (f) => import(require("url").pathToFileURL(path.join(APP, f)).href);
const CV = "Licence en gestion, Université de Sousse. Compétences : Excel, PowerPoint, analyse financière. Langues : français, anglais. Expérience : stage de 2 mois en banque en 2024, service crédit aux entreprises.";

(async () => {
  const { enc, dec } = await imp("odoo-xmlrpc.js");
  const writes = [];
  const APPS = [
    { id: 1001, partner_name: "Asma Fictive", email_from: "a1001@exemple.tn", job_id: [35, "Analyste A1"], description: "<p>Bonjour,</p><p>Je souhaite effectuer mon stage de fin d'études (PFE) au sein de votre cabinet à partir de février 2027.</p>" },
    { id: 1002, partner_name: "Walid Fictif", email_from: "a1002@exemple.tn", job_id: [35, "Analyste A1"], description: "<p>Fort de trois ans d'expérience en audit, je candidate au poste d'analyste.</p>" },
    { id: 1003, partner_name: "Rania Fictive", email_from: "a1003@exemple.tn", job_id: [41, "Intern"], description: "<p>Candidature de stage.</p>" },
    { id: 1004, partner_name: "Hatem Fictif", email_from: "a1004@exemple.tn", job_id: [35, "Analyste A1"], description: "<p>Je cherche un stage PFE de 6 mois.</p>" },
    { id: 1005, partner_name: "Ines Fictive", email_from: "a1005@exemple.tn", job_id: [35, "Analyste A1"], description: "<p>Je recherche un stage de fin d'études en stratégie.</p>" },
    { id: 1006, partner_name: "Sami Fictif", email_from: "a1006@exemple.tn", job_id: [35, "Analyste A1"], description: "<p>Étudiant en dernière année, je souhaite réaliser mon PFE chez vous.</p>" },
    { id: 1008, partner_name: "Nadia Fictive", email_from: "a1008@exemple.tn", job_id: [35, "Analyste A1"], description: "<p>Je candidate au poste d'analyste.</p>" },
  ].map((r, i) => ({ partner_phone: false, partner_mobile: false, stage_id: [1, "Initial Qualification"], create_date: `2026-12-0${i + 1} 09:00:00`, write_date: `2026-12-0${i + 1} 09:00:00`, active: true, ...r }));
  const FIELDS = ["partner_name", "email_from", "partner_phone", "partner_mobile", "job_id", "stage_id", "create_date", "write_date", "active", "description"];
  const srv = http.createServer((req, res) => {
    let b = ""; req.on("data", d => b += d); req.on("end", () => {
      const method = /<methodName>([^<]+)<\/methodName>/.exec(b)[1], params = b.split("<param>").slice(1).map(c => dec("<param>" + c));
      const reply = (v) => res.end(`<?xml version="1.0"?><methodResponse><params><param>${enc(v)}</param></params></methodResponse>`);
      const fault = (m) => res.end(`<?xml version="1.0"?><methodResponse><fault><value><struct><member><name>faultCode</name><value><int>1</int></value></member><member><name>faultString</name><value><string>${m}</string></value></member></struct></value></fault></methodResponse>`);
      if (req.url.endsWith("/common")) return reply(method === "authenticate" ? 6 : { server_version: "13.0" });
      const [, , , model, m, args, kw] = params;
      if (model === "hr.applicant" && m === "fields_get") return reply(Object.fromEntries(FIELDS.map(f => [f, { type: "char" }])));
      const pick = (r, fl) => Object.fromEntries(Object.entries(r).filter(([k]) => k === "id" || (fl || FIELDS).includes(k)));
      if (model === "hr.applicant" && m === "search_read") return reply(APPS.map(r => pick(r, kw.fields)));
      if (model === "hr.applicant" && m === "read") return reply(APPS.filter(r => args[0].includes(r.id)).map(r => pick(r, kw?.fields)));
      if (model === "hr.applicant" && m === "write") {
        const [ids, vals] = args; writes.push({ ids, vals });
        if (ids.includes(1005)) return fault("AccessError: droits insuffisants");
        APPS.filter(r => ids.includes(r.id)).forEach(r => { r.job_id = [vals.job_id, vals.job_id === 41 ? "Intern" : "?"]; r.write_date = "2026-12-10 08:00:00"; });
        return reply(true);
      }
      reply([]);
    });
  }).listen(0);
  const procs = [], browsers = [], errors = [];
  const start = async (port, on) => {
    const DATA = path.join(__dirname, "lot-ag-data-" + port); fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(DATA);
    const p = spawn(process.execPath, [path.join(APP, "server.js")], { cwd: APP, env: { ...process.env, DATA_DIR: DATA, ADMIN_PASSWORD: PW, ADMIN_USER: "recruteur", ANTHROPIC_API_KEY: "", COOKIE_SECURE: "false", PORT: String(port), PIPELINE_V2_ENABLED: "true", INTERVIEWERS_ENABLED: "false",
      ODOO_ENABLED: "", ODOO_DEPUIS: "", ODOO_URL: `http://localhost:${srv.address().port}`, ODOO_DB: "matine", ODOO_USER: "tech", ODOO_PASSWORD: "x", ODOO_SYNC_SINCE: "2026-11-20", ODOO_SYNC_ENABLED: "false", KANBAN_ENABLED: "false",
      CANDIDAT_LIEN_SEUL_ENABLED: "true", ODOO_RECLASSEMENT_ENABLED: on ? "true" : "" } });
    procs.push(p); const BASE = `http://localhost:${port}`;
    for (let i = 0; i < 60; i++) { await sleep(250); if (await fetch(BASE + "/health").then(r => r.ok).catch(() => false)) break; }
    const x0 = await fetch(BASE + "/api/login", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ user: "recruteur", password: PW }) });
    const H = { cookie: x0.headers.get("set-cookie").split(";")[0], "content-type": "application/json", "x-mc": "1" };
    const api = async (p2, m = "GET", body) => { const r = await fetch(BASE + p2, { method: m, headers: H, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, j: await r.json().catch(() => null) }; };
    await api("/api/admin/odoo/sync", "POST", { limite: 10 });
    const keyOf = (id) => { const d = new DatabaseSync(path.join(DATA, "recrutement.sqlite"), { readOnly: true }); const r = d.prepare("SELECT path FROM docs WHERE path GLOB 'dossiers/*/c/*' AND json_extract(data, '$.odooId') = ?").get(id); d.close(); return r ? r.path.split("/")[1] + "__" + r.path.split("/")[3] : null; };
    const doc = (p2) => { const d = new DatabaseSync(path.join(DATA, "recrutement.sqlite"), { readOnly: true }); const r = d.prepare("SELECT data FROM docs WHERE path = ?").get(p2); d.close(); return r ? JSON.parse(r.data) : null; };
    const q1 = (sql, ...a) => { const d = new DatabaseSync(path.join(DATA, "recrutement.sqlite"), { readOnly: true }); const r = d.prepare(sql).get(...a); d.close(); return r; };
    return { BASE, DATA, H, api, keyOf, doc, q1 };
  };
  try {
    /* ---- switch off: nothing is written in Odoo */
    const A = await start(3171, false);
    const kA = A.keyOf(1001);
    ok("motivation lue dans Odoo (lecture seule) et gardée sur le dossier, en texte", /stage de fin d'études \(PFE\)/.test(A.doc(`dossiers/${kA.split("__")[0]}/c/${kA.split("__")[1]}`)?.odooMotivation || ""), A.doc(`dossiers/${kA.split("__")[0]}/c/${kA.split("__")[1]}`)?.odooMotivation);
    let L = (await A.api("/api/admin/reclassement")).j;
    ok("liste : les 4 candidatures « Analyste » qui demandent un stage, pas l'auditeur expérimenté ni le stagiaire déjà en Intern", L.items.length === 4 && L.items.every(x => x.regles.niveau === "fort") && !L.items.some(x => x.key === A.keyOf(1002) || x.key === A.keyOf(1003)), JSON.stringify(L.items.map(x => x.poste + ":" + x.regles.niveau)));
    ok("cible : la campagne Intern (poste Odoo 41)", /Intern/.test(L.cible?.titre || "") && L.odooEcriture === false, JSON.stringify(L.cible));
    let r = (await A.api("/api/admin/reclassement", "POST", { keys: [kA] })).j;
    ok("interrupteur désactivé : refusé, rien écrit dans Odoo, rien déplacé", /désactivée/.test(r.resultats[0].erreur) && writes.length === 0 && !!A.doc(`dossiers/${kA.split("__")[0]}/c/${kA.split("__")[1]}`), JSON.stringify(r));

    /* ---- switch on */
    const B = await start(3173, true);
    const k1 = B.keyOf(1001), [u1, c1] = k1.split("__"), k4 = B.keyOf(1004), k5 = B.keyOf(1005);
    L = (await B.api("/api/admin/reclassement")).j;
    ok("interrupteur activé : écriture Odoo disponible", L.odooEcriture === true);
    r = (await B.api("/api/admin/reclassement", "POST", { keys: [k1], simulation: true })).j;
    ok("simulation : rien n'est écrit ni déplacé", r.resultats[0].simulation === true && writes.length === 0 && !!B.doc(`dossiers/${u1}/c/${c1}`));
    const avAvant = B.q1("SELECT COUNT(*) AS n FROM avis_cv WHERE key = ?", k1).n, lienAvant = B.q1("SELECT COUNT(*) AS n FROM liens_candidat WHERE key = ?", k1).n;
    await B.api("/api/admin/avis/valider", "POST", { keys: [k1], statut: "eligible" }); // a personal link exists before the move
    r = (await B.api("/api/admin/reclassement", "POST", { keys: [k1] })).j;
    const to = r.resultats[0].nouvelleCle;
    ok("reclassement : Odoo d'abord (poste 41 pour la candidature 1001, seule écriture)", r.reclasses === 1 && writes.length === 1 && writes[0].ids.join() === "1001" && JSON.stringify(writes[0].vals) === '{"job_id":41}', JSON.stringify(writes));
    ok("plateforme : le dossier est dans la campagne Intern, plus dans Analyste", !!to && !B.doc(`dossiers/${u1}/c/${c1}`) && B.doc(`dossiers/${u1}/c/${to.split("__")[1]}`)?.campagneId === to.split("__")[1] && B.doc(`dossiers/${u1}/c/${to.split("__")[1]}`)?.reclasse?.de === c1, to);
    ok("index, lien personnel, avis et liaison Odoo suivent le dossier", B.doc(`dossiers/${u1}`).etats[to.split("__")[1]] && !B.doc(`dossiers/${u1}`).etats[c1] && B.q1("SELECT COUNT(*) AS n FROM liens_candidat WHERE key = ?", to).n >= 1 && B.q1("SELECT COUNT(*) AS n FROM avis_cv WHERE key = ?", to).n === 1 && B.q1("SELECT key FROM odoo_links WHERE odoo_id = 1001").key === to, JSON.stringify(B.doc(`dossiers/${u1}`)));
    ok("journal : reclassement noté", B.q1("SELECT COUNT(*) AS n FROM journal_ecritures WHERE outil = 'reclassement'").n === 1);
    await B.api("/api/admin/odoo/sync", "POST", { limite: 10 });
    ok("synchronisation suivante : aucun doublon (la liaison Odoo suit le dossier)", B.q1("SELECT COUNT(*) AS n FROM docs WHERE path GLOB 'dossiers/*/c/*' AND path NOT GLOB 'dossiers/*/c/*/*' AND json_extract(data, '$.odooId') = 1001").n === 1);
    // Odoo refusing: nothing moves
    r = (await B.api("/api/admin/reclassement", "POST", { keys: [k5] })).j;
    ok("Odoo refuse l'écriture : rien ne bouge sur la plateforme, l'échec est noté", /Odoo/.test(r.resultats[0].erreur) && !!B.doc(`dossiers/${k5.split("__")[0]}/c/${k5.split("__")[1]}`) && B.q1("SELECT COUNT(*) AS n FROM journal_ecritures WHERE outil = 'reclassement_refuse'").n === 1, JSON.stringify(r));
    // interview started: refused, nothing written
    const pth4 = `dossiers/${k4.split("__")[0]}/c/${k4.split("__")[1]}`;
    await fetch(B.BASE + "/api/db", { method: "POST", headers: B.H, body: JSON.stringify({ op: "update", path: pth4, data: { ivServeur: { debut: Date.now() } } }) });
    const w0 = writes.length; r = (await B.api("/api/admin/reclassement", "POST", { keys: [k4] })).j;
    ok("entretien commencé : reclassement refusé, rien écrit dans Odoo", /entretien a déjà commencé/.test(r.resultats[0].erreur) && writes.length === w0, JSON.stringify(r));
    // the MCP proposal (skill /reclasser-stages)
    const { opaqueId } = await imp("evaluation.js");
    const mcp = (args, input) => spawnSync(process.execPath, [path.join(APP, "scripts", "mcp-remote.js"), ...args], { cwd: APP, input, encoding: "utf8", env: { ...process.env, DATA_DIR: B.DATA, ADMIN_PASSWORD: PW } });
    const ls = mcp(["stages-list", "--limit", "20"]); let LJ = null; try { LJ = JSON.parse(ls.stdout); } catch {}
    ok("MCP stages-list : anonymisé (ni nom ni e-mail), motivation et verdict des règles", !!LJ && LJ.dossiers.length >= 1 && !/Fictive|Fictif|exemple\.tn/.test(ls.stdout) && LJ.dossiers.every(d => "motivation" in d && "regles" in d), (ls.stderr || ls.stdout).slice(0, 300));
    const id2 = opaqueId(B.keyOf(1002), PW);
    const bad = mcp(["stage-proposal", id2], JSON.stringify({ vise: true, justification: "Le candidat demande un stage.", citation: "je veux un stage" }));
    ok("MCP stage-proposal : citation introuvable mot pour mot → refusée", bad.status !== 0 && /citation introuvable/.test(bad.stderr), bad.stderr);
    const good = mcp(["stage-proposal", id2], JSON.stringify({ vise: false, justification: "Trois ans d'expérience en audit, vise le poste d'analyste.", citation: "trois ans d'expérience en audit" }));
    ok("MCP stage-proposal : proposition enregistrée (ne déplace rien)", good.status === 0 && B.doc("evaluations/" + B.keyOf(1002))?.propositionStage?.vise === false && !!B.doc(`dossiers/${B.keyOf(1002).split("__")[0]}/c/${B.keyOf(1002).split("__")[1]}`), good.stderr || good.stdout);
    // the page
    const browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox"] }); browsers.push(browser);
    const waitFor = async (page, fn, ms = 12000, arg) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn, arg).catch(() => false)) return true; await sleep(150); } return false; };
    const pg = await browser.newPage(); pg.on("pageerror", e => errors.push(e.message)); pg.on("dialog", d => d.accept()); await pg.setViewport({ width: 1366, height: 900 });
    await pg.evaluateOnNewDocument(() => { window.__MC_TEST = true; });
    await pg.setCookie({ name: B.H.cookie.split("=")[0], value: B.H.cookie.split("=")[1], url: B.BASE + "/" });
    await pg.goto(B.BASE + "/recruteur#admin/cands"); await waitFor(pg, () => window.__mc?.ADM.cands.length >= 5 && window.__mc.ADM.stages);
    ok("liste des candidats : puce « Vise un stage »", await waitFor(pg, () => [...document.querySelectorAll("#tbody .stage-chip")].some(s => /Vise un stage/.test(s.textContent))));
    await pg.evaluate((k) => { const c = __mc.ADM.cands.find(x => x.key === k); __mc.openSheet(c.id); }, k5);
    ok("fiche : carte « vise-t-elle un stage ? », extrait de la motivation, bouton « Reclasser en Intern »", await waitFor(pg, () => { const k = document.getElementById("stage-card"); return k && /Motivation : « Je recherche un stage de fin d'études/.test(k.textContent) && !document.getElementById("stage-reclasser").disabled; }), await pg.evaluate(() => document.getElementById("stage-card")?.innerText.slice(0, 300) || "absente"));
    // a dossier without any signal: manual reclassification on the sheet
    const k8 = B.keyOf(1008);
    await pg.evaluate((k) => { const c = __mc.ADM.cands.find(x => x.key === k); __mc.openSheet(c.id); }, k8);
    ok("dossier sans signal : bouton manuel « Reclasser en Intern » sur la fiche", await waitFor(pg, () => !!document.getElementById("stage-card-manuel") && !document.getElementById("stage-reclasser-manuel").disabled), await pg.evaluate(() => document.getElementById("stage-card-manuel")?.innerText || "absente"));
    const w8 = writes.length;
    await pg.evaluate(() => document.getElementById("stage-reclasser-manuel").click());
    ok("reclassement manuel d'un dossier sans signal : poste changé dans Odoo, dossier en Intern", await waitFor(pg, () => true, 3000) && await (async () => { for (let i = 0; i < 40; i++) { if (writes.length > w8 && B.q1("SELECT key FROM odoo_links WHERE odoo_id = 1008").key.endsWith("__" + to.split("__")[1])) return true; await sleep(250); } return false; })(), JSON.stringify(writes.slice(w8)));
    // « reclasser tout » : the strong signals left (1006 reclassified; 1005 refused by Odoo; 1004 interview started)
    const wA = writes.length;
    r = (await B.api("/api/admin/reclassement/auto", "POST", {})).j;
    ok("reclassement groupé des signaux forts : 1006 reclassé, 1005 refusé par Odoo, 1004 (entretien commencé) laissé", r.reclasses === 1 && r.refuses === 1 && writes.slice(wA).map(w => w.ids.join()).sort().join(",") === "1005,1006" && B.q1("SELECT key FROM odoo_links WHERE odoo_id = 1006").key.endsWith("__" + to.split("__")[1]) && !B.q1("SELECT key FROM odoo_links WHERE odoo_id = 1004").key.endsWith("__" + to.split("__")[1]), JSON.stringify(r));
    ok("journal : reclassements groupés notés comme tels", B.q1("SELECT COUNT(*) AS n FROM journal_ecritures WHERE outil = 'reclassement' AND par LIKE '%reclassement groupé%'").n === 1);
    /* ---- automatic mode: after the synchronisation, without any click */
    const Cx = await (async () => { for (const id of [1006, 1008]) APPS.find(a => a.id === id).job_id = [35, "Analyste A1"]; return null; })();
    const C3 = await (async () => {
      const port = 3175, DATA = path.join(__dirname, "lot-ag-data-" + port); fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(DATA);
      const p = spawn(process.execPath, [path.join(APP, "server.js")], { cwd: APP, env: { ...process.env, DATA_DIR: DATA, ADMIN_PASSWORD: PW, ADMIN_USER: "recruteur", ANTHROPIC_API_KEY: "", COOKIE_SECURE: "false", PORT: String(port), PIPELINE_V2_ENABLED: "true", INTERVIEWERS_ENABLED: "false",
        ODOO_ENABLED: "", ODOO_DEPUIS: "", ODOO_URL: `http://localhost:${srv.address().port}`, ODOO_DB: "matine", ODOO_USER: "tech", ODOO_PASSWORD: "x", ODOO_SYNC_SINCE: "2026-11-20", ODOO_SYNC_ENABLED: "true", KANBAN_ENABLED: "false",
        CANDIDAT_LIEN_SEUL_ENABLED: "true", ODOO_RECLASSEMENT_ENABLED: "true", ODOO_RECLASSEMENT_AUTO: "true" } });
      procs.push(p); return { DATA };
    })();
    const wB = writes.length; let autoOk = false;
    for (let i = 0; i < 80 && !autoOk; i++) { await sleep(500); autoOk = writes.slice(wB).some(w => w.ids.join() === "1006"); }
    ok("mode automatique : après la synchronisation, le signal fort (1006) est reclassé sans clic", autoOk, JSON.stringify(writes.slice(wB)));
    { const d = new DatabaseSync(path.join(C3.DATA, "recrutement.sqlite"), { readOnly: true }); let ok3 = false;
      for (let i = 0; i < 20 && !ok3; i++) { ok3 = !!d.prepare("SELECT 1 FROM odoo_links WHERE odoo_id = 1006 AND key LIKE '%__odoo-41'").get(); if (!ok3) await sleep(300); }
      const sansSignal = d.prepare("SELECT key FROM odoo_links WHERE odoo_id = 1008").get()?.key || "";
      ok("mode automatique : dossier en Intern ; le dossier sans signal (1008) n'est pas touché", ok3 && sansSignal.endsWith("__odoo-35") && !writes.slice(wB).some(w => w.ids.join() === "1008"), sansSignal);
      d.close(); }
    /* ---- ODOO_TOUT_EN_INTERN: every candidate is an intern on the platform, the Odoo job is left as it is */
    for (const a of APPS) a.job_id = [a.id === 1003 ? 41 : 35, a.id === 1003 ? "Intern" : "Analyste A1"];
    const wT = writes.length;
    const DT = path.join(__dirname, "lot-ag-data-3177"); fs.rmSync(DT, { recursive: true, force: true }); fs.mkdirSync(DT);
    procs.push(spawn(process.execPath, [path.join(APP, "server.js")], { cwd: APP, env: { ...process.env, DATA_DIR: DT, ADMIN_PASSWORD: PW, ADMIN_USER: "recruteur", ANTHROPIC_API_KEY: "", COOKIE_SECURE: "false", PORT: "3177", PIPELINE_V2_ENABLED: "true", INTERVIEWERS_ENABLED: "false",
      ODOO_ENABLED: "", ODOO_DEPUIS: "", ODOO_URL: `http://localhost:${srv.address().port}`, ODOO_DB: "matine", ODOO_USER: "tech", ODOO_PASSWORD: "x", ODOO_SYNC_SINCE: "2026-11-20", ODOO_SYNC_ENABLED: "true", KANBAN_ENABLED: "false",
      CANDIDAT_LIEN_SEUL_ENABLED: "true", ODOO_TOUT_EN_INTERN: "true" } }));
    let tous = null;
    for (let i = 0; i < 80; i++) { await sleep(500); try { const d = new DatabaseSync(path.join(DT, "recrutement.sqlite"), { readOnly: true }); tous = d.prepare("SELECT path FROM docs WHERE path GLOB 'dossiers/*/c/*' AND path NOT GLOB 'dossiers/*/c/*/*'").all().map(r => r.path.split("/")[3]); d.close(); if (tous.length >= 7) break; } catch {} }
    ok("tout en Intern : chaque candidature reçue d'Odoo (Analyste comprise) est dans la campagne Intern", !!tous && tous.length === 7 && tous.every(c => c === "odoo-41"), JSON.stringify(tous));
    ok("tout en Intern : aucune écriture dans Odoo (le poste Odoo reste Analyste)", writes.length === wT && APPS.filter(a => a.id !== 1003).every(a => a.job_id[0] === 35));
    { const d = new DatabaseSync(path.join(DT, "recrutement.sqlite"), { readOnly: true }); const r = d.prepare("SELECT data FROM docs WHERE path GLOB 'dossiers/*/c/odoo-41' AND json_extract(data, '$.odooId') = 1002").get(); d.close();
      ok("tout en Intern : le poste Odoo d'origine reste visible sur le dossier", r && JSON.parse(r.data).odooPoste === "Analyste A1", r?.data?.slice(0, 200)); }
    ok("pas d'erreur JavaScript", errors.length === 0, errors.join(" | "));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  for (const b of browsers) await b.close().catch(() => {}); procs.forEach(p => p.kill()); srv.close();
  console.log(results.join("\n")); console.log("\n" + results.filter(x => x.startsWith("PASS")).length + "/" + results.length + " passed");
})();
