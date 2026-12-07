// Synchronisation Odoo → plateforme en production (mission du 7 décembre 2026), against a FAKE Odoo 13 (invented people).
// Part 1, in process: cursor with a 2-minute overlap, no duplicate, batches of 100, job not linked, archived and deleted
// applicants, CV without readable text (Odoo's index « application »), extra fields, network errors retried, alert after
// 30 minutes, refused login, dry run that writes nothing, no write method ever reaches Odoo.
// Part 2, the server: ODOO_SYNC_ENABLED=false keeps the Odoo tab for the dry run but creates nothing; new variable names;
// supervision in the Système tab; the page's « Lecture à blanc »; the MCP tool odoo_sync_status.
const puppeteer = require("puppeteer-core");
const http = require("http"), path = require("path"), fs = require("fs"), os = require("os");
const { spawn, spawnSync } = require("child_process");
const { DatabaseSync } = require("node:sqlite");
const APP = path.join(__dirname, ".."), DATA = path.join(__dirname, "lot-t-data");
const PORT = 3139, BASE = `http://localhost:${PORT}`, PW = "MotDePasseTest-2026-long";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 400) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const PII = /Salma|Haddad|Yassine|Mejri|Ines|Feki|Rami|Jaziri|@exemple\.tn/;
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

// ---- fake Odoo 13 (shared by the in-process client and the XML-RPC server)
const SINCE = "2026-12-01 00:00:00";
const app = (id, nom, job, w, extra = {}) => ({ id, partner_name: nom, email_from: nom.split(" ")[0].toLowerCase() + "@exemple.tn", partner_phone: "+216 20 000 " + String(id).slice(-3), partner_mobile: false,
  job_id: job, stage_id: [1, "Initial Qualification"], create_date: "2026-12-05 09:00:00", write_date: w, active: true, type_id: false, x_profil: false, x_year_experience: 0, x_experience_consulting: 0, source_id: false, ...extra });
const J7 = [7, "Analyste A1"], J9 = [9, "Community Manager"];
let APPS = [
  app(201, "Salma Haddad", J7, "2026-12-05 09:00:00", { type_id: [3, "Ingénieur"], x_profil: "intern", x_year_experience: 2, x_experience_consulting: 1, source_id: [5, "Linkedin"] }),
  app(202, "Yassine Mejri", J7, "2026-12-05 09:10:00"),
  app(203, "Ines Feki", J9, "2026-12-05 09:20:00"),
  app(204, "Rami Jaziri", J7, "2026-12-05 09:30:00", { active: false }),
  app(150, "Ancien Candidat", J7, "2026-12-05 09:40:00", { create_date: "2026-11-10 08:00:00" }),
];
const PDF_TXT = pdfWith(["Salma Haddad", "Ecole Nationale d Ingenieurs de Tunis ENIT, diplome d ingenieur en genie industriel.", "Stage de six mois dans un cabinet de conseil en strategie, modelisation financiere.", "Power BI, SQL, anglais courant, francais courant, gestion de projet."]);
const PDF_SCAN = pdfWith([]); // no text layer: a scanned CV
let ATT = [{ id: 9101, res_id: 201, name: "CV_201.pdf", data: PDF_TXT, index_content: "application" }, { id: 9102, res_id: 202, name: "CV_202.pdf", data: PDF_SCAN, index_content: "application" }];
const calls = []; let failNext = 0, failAll = null;
const cmp = (a, op, b) => op === ">=" ? a >= b : op === ">" ? a > b : op === "=" ? a === b : op === "<" ? a < b : op === "!=" ? a !== b : op === "in" ? b.includes(a) : false;
function match(rec, dom) {
  let i = 0;
  const one = () => { const t = dom[i++]; if (t === "|") { const a = one(), b = one(); return a || b; } if (t === "&") { const a = one(), b = one(); return a && b; } const [f, op, v] = t; return cmp(rec[f], op, v); };
  let r = true; while (i < dom.length) r = one() && r; return r;
}
const FIELDS_GET = Object.fromEntries(["partner_name", "email_from", "partner_phone", "partner_mobile", "job_id", "stage_id", "create_date", "write_date", "active", "type_id", "x_year_experience", "x_experience_consulting", "source_id"].map(f => [f, { type: "char" }]));
FIELDS_GET.x_profil = { type: "selection", selection: [["analyst", "Analyst"], ["intern", "Intern"]] };
function fakeCall(model, m, args = [], kw = {}) {
  calls.push({ model, m, limit: kw.limit });
  if (failAll) throw failAll();
  if (failNext > 0) { failNext--; throw new TypeError("fetch failed"); }
  const all = kw.context?.active_test === false;
  if (model === "hr.applicant" && m === "fields_get") return FIELDS_GET;
  if (model === "hr.applicant" && m === "search_read") {
    const byId = String(kw.order || "").startsWith("id");
    const L = APPS.filter(r => (all || r.active !== false) && match(r, args[0])).sort((x, y) => byId ? x.id - y.id : (x.write_date.localeCompare(y.write_date) || x.id - y.id)).slice(0, kw.limit || 1e9);
    return L.map(r => Object.fromEntries(Object.entries(r).filter(([k]) => k === "id" || kw.fields.includes(k))));
  }
  if (model === "ir.attachment" && m === "search_read") { const rid = args[0].find(d => d[0] === "res_id")[2]; return ATT.filter(a => a.res_id === rid).sort((x, y) => y.id - x.id).slice(0, 1).map(a => ({ id: a.id, name: a.name, file_size: a.data.length })); }
  if (model === "ir.attachment" && m === "read") { const a = ATT.find(x => x.id === args[0][0]); return [{ id: a.id, datas: a.data.toString("base64"), index_content: a.index_content }]; }
  if (model === "ir.attachment" && m === "search_count") { const ids = args[0].find(d => d[0] === "res_id")[2]; return ATT.filter(a => ids.includes(a.res_id)).length; }
  return [];
}

(async () => {
  const { migrate } = await imp("migrations.js");
  const { makeOdooSync } = await imp("odoo-sync.js");
  const { client, READ_METHODS, enc, dec } = await imp("odoo-xmlrpc.js");
  const { pdfText } = await imp("pdf-text.js");
  let browser = null, s = null, srv = null;
  try {
    // ================= part 1: the synchronisation, in process
    const db = new DatabaseSync(":memory:"); migrate(db);
    const up = fs.mkdtempSync(path.join(os.tmpdir(), "lot-t-up-"));
    const docData = (p) => { const r = db.prepare("SELECT data FROM docs WHERE path = ?").get(p); return r ? JSON.parse(r.data) : null; };
    const putDoc = (p, d) => db.prepare("INSERT INTO docs(path, parent, data, updated) VALUES(?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET data = excluded.data, updated = excluded.updated").run(p, p.split("/").slice(0, -1).join("/"), d, Date.now());
    putDoc("campagnes/campT", JSON.stringify({ titre: "Analyste A1 (test)", typeContrat: "cdi", active: true }));
    let T = Date.parse("2026-12-07T10:00:00Z"); const J = [], LOGS = [];
    const mk = (enabled = true) => makeOdooSync({ db, docData, putDoc, uploadsDir: up, now: () => T, journal: (...a) => J.push(a), log: (e) => LOGS.push(e), retryDelays: [1, 1], sleep: async () => {},
      makeClient: () => ({ call: async (...a) => fakeCall(...a) }), cfg: { url: "https://odoo.exemple.test", db: "matine", user: "tech", password: "x", since: SINCE, pollMin: 5, enabled } });
    const count = (sql) => db.prepare(sql).get().n;
    const snapshot = () => [count("SELECT COUNT(*) AS n FROM docs"), count("SELECT COUNT(*) AS n FROM odoo_links"), count("SELECT COUNT(*) AS n FROM odoo_events"), count("SELECT COUNT(*) AS n FROM settings"), count("SELECT COUNT(*) AS n FROM assets")].join();
    let O = mk();
    O.setPoste(7, "campT");
    const before = snapshot();
    const dry = await O.aBlanc();
    ok("à blanc : 4 candidatures depuis la mise en service (l’ancienne ignorée), 2 à créer avec 2 CV, 1 en attente de poste, 1 archivée", dry.ok && dry.lues === 4 && dry.aCreer === 2 && dry.avecCv === 2 && dry.enAttentePoste === 1 && dry.archivees === 1 && dry.dejaRecues === 0, JSON.stringify(dry));
    ok("à blanc : détail par poste (Analyste A1 → campagne, Community Manager à relier)", dry.parPoste.find(p => p.job_id === 7)?.campagne === "campT" && dry.parPoste.find(p => p.job_id === 9)?.campagne === null, JSON.stringify(dry.parPoste));
    ok("à blanc : rien n’est écrit (dossiers, liens, journal, réglages, fichiers)", snapshot() === before, snapshot() + " / " + before);
    let r = await mk(false).run();
    ok("interrupteur désactivé : synchronisation refusée, rien créé", !r.ok && /désactivée/.test(r.erreur) && snapshot() === before, JSON.stringify(r));

    r = await O.run();
    ok("1re synchronisation : 2 dossiers créés, 1 en attente de poste, l’archivée ignorée", r.ok && r.importes === 2 && r.attentePoste === 1 && r.lus === 4, JSON.stringify(r));
    const dos = () => db.prepare("SELECT path, data FROM docs WHERE path GLOB 'dossiers/*/c/campT'").all().map(x => ({ path: x.path, ...JSON.parse(x.data) }));
    let D = dos(); const dA = D.find(d => d.odooId === 201), dB = D.find(d => d.odooId === 202);
    ok("CV de 201 : PDF copié, index « application » ignoré, texte extrait par la plateforme", !!dA?.cvAsset && fs.existsSync(path.join(up, dA.cvAsset)) && /cabinet de conseil/.test(dA.cvTexte) && /ENIT/.test(dA.cvTexte) && dA.cvTexteSource === "plateforme", JSON.stringify(dA && { t: dA.cvTexte, s: dA.cvTexteSource }));
    ok("champs Odoo repris : diplôme, profil (libellé), années d’expérience et de conseil, source", dA.odooDiplome === "Ingénieur" && dA.odooProfil === "Intern" && dA.odooAnneesExp === 2 && dA.odooAnneesConseil === 1 && dA.odooSource === "Linkedin", JSON.stringify(dA));
    ok("CV scanné de 202 : PDF copié, texte vide (jamais « application »)", !!dB?.cvAsset && !dB.cvTexte && !/application/.test(dB.cvTexte || ""), JSON.stringify(dB && dB.cvTexte));
    let st = O.status();
    ok("supervision : reçues aujourd’hui 2, sur 7 jours 2, CV sans texte 1, en attente de poste 1, archivée comptée", st.compteurs.recusAujourdhui === 2 && st.compteurs.recus7j === 2 && st.compteurs.cvSansTexte === 1 && st.compteurs.attentePoste === 1 && st.compteurs.retirees === 1 && st.actif === true && st.alerte === null, JSON.stringify(st.compteurs));
    ok("archivée avant réception : aucun dossier, aucune donnée personnelle gardée", !D.some(d => d.odooId === 204) && db.prepare("SELECT statut, key FROM odoo_links WHERE odoo_id = 204").get()?.statut === "retire_odoo");

    // late commit: write_date one minute BEFORE the cursor → caught by the 2-minute overlap; no duplicate on re-read
    const cur = db.prepare("SELECT v FROM settings WHERE k = 'odoo:curseur'").get().v;
    APPS.push(app(205, "Rami Jaziri", J7, "2026-12-05 09:29:00"));
    r = await O.run();
    ok("chevauchement de 2 minutes : une modification enregistrée en retard (1 min avant le curseur) est reçue", r.ok && r.importes === 1 && dos().some(d => d.odooId === 205), JSON.stringify(r) + " curseur " + cur);
    const nDocs = count("SELECT COUNT(*) AS n FROM docs"), nLinks = count("SELECT COUNT(*) AS n FROM odoo_links");
    r = await O.run();
    ok("aucun doublon : relecture du chevauchement sans nouveau dossier ni nouveau lien", r.ok && r.importes === 0 && count("SELECT COUNT(*) AS n FROM docs") === nDocs && count("SELECT COUNT(*) AS n FROM odoo_links") === nLinks, JSON.stringify(r));

    // 230 applicants changed at once: read 100 at a time, all handled in one synchronisation
    for (let i = 0; i < 230; i++) APPS.push(app(1000 + i, "Ines Feki", J9, `2026-12-06 08:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}`));
    calls.length = 0;
    r = await O.run();
    const lim = calls.filter(c => c.model === "hr.applicant" && c.m === "search_read" && c.limit).map(c => c.limit);
    ok("lots de 100 : 230 candidatures lues en 3 pages, toutes traitées (poste non relié : en attente)", r.ok && r.attentePoste === 230 && lim.length >= 3 && lim.every(l => l <= 100), JSON.stringify({ r, lim }));
    ok("poste non relié : rien de personnel copié pour les candidatures en attente", count("SELECT COUNT(*) AS n FROM docs WHERE data LIKE '%Feki%'") === 0);

    // archived after reception, then active again
    Object.assign(APPS.find(a => a.id === 201), { active: false, write_date: "2026-12-06 09:00:00" });
    r = await O.run();
    let a1 = dos().find(d => d.odooId === 201);
    ok("candidature archivée dans Odoo : dossier marqué « retirée dans Odoo », conservé, signalé au journal", r.retirees === 1 && !!a1.odooRetire && db.prepare("SELECT statut FROM odoo_links WHERE odoo_id = 201").get().statut === "retire_odoo" && J.some(j => j[1] === "odoo_retrait"), JSON.stringify(r));
    Object.assign(APPS.find(a => a.id === 201), { active: true, write_date: "2026-12-06 09:05:00" });
    r = await O.run(); a1 = dos().find(d => d.odooId === 201);
    ok("de nouveau active dans Odoo : marque retirée, statut rétabli", !a1.odooRetire && db.prepare("SELECT statut FROM odoo_links WHERE odoo_id = 201").get().statut === "importe");

    // deleted in Odoo: found by the daily check
    APPS = APPS.filter(a => a.id !== 202); T += 25 * 3600e3;
    r = await O.run();
    const b1 = dos().find(d => d.odooId === 202);
    ok("candidature supprimée dans Odoo : vue au contrôle quotidien, dossier conservé et marqué", r.supprimees === 1 && !!b1?.odooSupprime && db.prepare("SELECT statut FROM odoo_links WHERE odoo_id = 202").get().statut === "supprime_odoo", JSON.stringify(r));

    // network: a passing failure is retried; a lasting one gives a clear message, then an alert after 30 minutes
    failNext = 2; r = await O.run();
    ok("erreur réseau passagère : 2 nouvelles tentatives, synchronisation réussie", r.ok && failNext === 0, JSON.stringify(r));
    failAll = () => new TypeError("fetch failed");
    r = await O.run(); st = O.status();
    ok("Odoo injoignable : message clair, pas encore d’alerte", !r.ok && /injoignable/.test(r.erreur) && /injoignable/.test(st.derniereErreur) && st.alerte === null, JSON.stringify(r));
    T += 31 * 60e3; r = await O.run(); st = O.status();
    ok("plus de 30 minutes d’échecs : alerte affichée, inscrite une seule fois au journal", /30|3\d minutes/.test(st.alerte || "") && J.filter(j => j[1] === "odoo_alerte").length === 1 && LOGS.includes("odoo_sync_alert"), JSON.stringify(st.alerte));
    T += 5 * 60e3; await O.run();
    ok("alerte non répétée tant que la panne dure", J.filter(j => j[1] === "odoo_alerte").length === 1);
    failAll = () => Object.assign(new Error("connexion refusée"), { auth: true });
    r = await O.run();
    ok("mot de passe refusé : message clair, sans nouvelle tentative inutile", !r.ok && /connexion refusée par Odoo/.test(r.erreur), JSON.stringify(r));
    failAll = null; r = await O.run(); st = O.status();
    ok("retour d’Odoo : alerte levée, dernière lecture réussie", r.ok && st.alerte === null && !st.derniereErreur, JSON.stringify(st.alerte));

    ok("seules des méthodes de lecture ont été demandées à Odoo", calls.every(c => READ_METHODS.has(c.m)), [...new Set(calls.map(c => c.m))].join());
    const ev = db.prepare("SELECT detail FROM odoo_events").all();
    ok("journal technique sans nom, e-mail ni téléphone", !PII.test(JSON.stringify(ev)) && !/\+216/.test(JSON.stringify(ev)), JSON.stringify(ev).match(PII)?.[0]);
    // the real client: a write method is refused BEFORE anything is sent
    let sent = 0; const cl = client({ url: "https://odoo.exemple.test", db: "d", user: "u", password: "p", fetchImpl: async () => { sent++; throw new Error("ne doit pas être appelé"); } });
    const refused = [];
    for (const m of ["write", "create", "unlink", "message_post", "action_archive", "copy"]) { try { await cl.call("hr.applicant", m, [[1], {}]); } catch (e) { if (/refusée \(lecture seule\)/.test(e.message)) refused.push(m); } }
    ok("client Odoo : write, create, unlink, message_post, action_archive, copy refusées avant tout envoi", refused.length === 6 && sent === 0, refused.join() + " envois=" + sent);
    // text extraction: a broken PDF never blocks
    const bad = await pdfText(Buffer.from("%PDF-1.4 cassé"));
    ok("PDF illisible : réponse propre, sans planter", bad.ok === false && /illisible/.test(bad.erreur));
    // automatic campaign per Odoo job (the default on the server): nothing waits, every application arrives with its dossier
    {
      const db2 = new DatabaseSync(":memory:"); migrate(db2);
      const dd = (p) => { const r = db2.prepare("SELECT data FROM docs WHERE path = ?").get(p); return r ? JSON.parse(r.data) : null; };
      const pd = (p, d) => db2.prepare("INSERT INTO docs(path, parent, data, updated) VALUES(?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET data = excluded.data").run(p, p.split("/").slice(0, -1).join("/"), d, Date.now());
      const O2 = makeOdooSync({ db: db2, docData: dd, putDoc: pd, uploadsDir: up, now: () => T, retryDelays: [1, 1], sleep: async () => {}, makeClient: () => ({ call: async (...a) => fakeCall(...a) }),
        cfg: { url: "https://odoo.exemple.test", db: "matine", user: "tech", password: "x", since: SINCE, pollMin: 5, enabled: false, autoCampagne: true } });
      const b2 = await O2.aBlanc();
      ok("campagne automatique : la lecture à blanc compte tout « à créer », sans poste à relier", b2.ok && b2.enAttentePoste === 0 && b2.aCreer === b2.lues - b2.archivees && b2.parPoste.every(p => p.campagne || p.campagneAuto), JSON.stringify({ a: b2.aCreer, l: b2.lues, w: b2.enAttentePoste }));
      const r2 = await O2.run({ limite: 3 });
      const c7 = dd("campagnes/odoo-7");
      ok("campagne automatique : « Odoo · Analyste A1 » créée INACTIVE, poste relié, dossiers créés avec nom et e-mail", r2.ok && r2.importes === 3 && r2.attentePoste === 0 && c7 && c7.active === false && c7.titre === "Odoo · Analyste A1" && c7.source === "odoo" && db2.prepare("SELECT COUNT(*) AS n FROM docs WHERE path GLOB 'dossiers/*/c/odoo-*' AND data LIKE '%@exemple.tn%'").get().n === 3, JSON.stringify({ r2, c7 }));
      const st2 = O2.status();
      ok("campagne automatique : tableau des candidatures vues avec le nom du candidat", st2.dernieres.filter(x => x.key).every(x => x.candidat && x.email), JSON.stringify(st2.dernieres.slice(0, 2)));
      db2.close();
    }
    fs.rmSync(up, { recursive: true, force: true });

    // ================= part 2: the server
    srv = http.createServer((req, res) => {
      let b = ""; req.on("data", d => b += d); req.on("end", () => {
        const method = /<methodName>([^<]+)<\/methodName>/.exec(b)[1], params = b.split("<param>").slice(1).map(c => dec("<param>" + c));
        const reply = (v) => res.end(`<?xml version="1.0"?><methodResponse><params><param>${enc(v)}</param></params></methodResponse>`);
        if (req.url.endsWith("/common")) return reply(method === "authenticate" ? 6 : { server_version: "13.0" });
        const [, , , model, m, args, kw] = params;
        try { reply(fakeCall(model, m, args, kw)); } catch (e) { res.statusCode = 500; res.end("err"); }
      });
    }).listen(0);
    const FAKE = `http://localhost:${srv.address().port}`;
    fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(DATA);
    const ENV = { ...process.env, DATA_DIR: DATA, ADMIN_PASSWORD: PW, ADMIN_USER: "recruteur", ANTHROPIC_API_KEY: "", COOKIE_SECURE: "false", PORT: String(PORT), PIPELINE_V2_ENABLED: "true",
      ODOO_ENABLED: "", ODOO_DEPUIS: "", ODOO_TOUTES_LES_MINUTES: "", ODOO_URL: FAKE, ODOO_DB: "matine", ODOO_USER: "tech", ODOO_PASSWORD: "x", ODOO_SYNC_SINCE: "2026-12-01", ODOO_SYNC_MINUTES: "60", ODOO_SYNC_ENABLED: "false", ODOO_AUTO_CAMPAGNE: "false" };
    s = spawn(process.execPath, [path.join(APP, "server.js")], { cwd: APP, env: ENV }); for (let i = 0; i < 60; i++) { await sleep(250); if (await fetch(BASE + "/health").then(r => r.ok).catch(() => false)) break; }
    const login = async () => { const x = await fetch(BASE + "/api/login", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ user: "recruteur", password: PW }) }); return { cookie: x.headers.get("set-cookie").split(";")[0], "content-type": "application/json", "x-mc": "1" }; };
    let H = await login();
    const api = async (p, m = "GET", b) => { const x = await fetch(BASE + p, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined }); return { status: x.status, j: await x.json().catch(() => null) }; };
    s.kill(); await sleep(500);
    { const w = new DatabaseSync(path.join(DATA, "recrutement.sqlite")); w.prepare("INSERT OR REPLACE INTO docs(path, parent, data, updated) VALUES(?, 'campagnes', ?, ?)").run("campagnes/campT", JSON.stringify({ titre: "Analyste A1 (test)", typeContrat: "cdi", active: true }), Date.now()); w.close(); }
    s = spawn(process.execPath, [path.join(APP, "server.js")], { cwd: APP, env: ENV }); for (let i = 0; i < 60; i++) { await sleep(250); if (await fetch(BASE + "/health").then(r => r.ok).catch(() => false)) break; } H = await login();
    st = (await api("/api/admin/odoo/status")).j;
    ok("ODOO_SYNC_ENABLED=false : onglet Odoo disponible, synchronisation inactive, nouveaux noms de variables lus", st && st.configure === true && st.actif === false && st.depuis === "2026-12-01 00:00:00" && st.toutesLesMinutes === 60, JSON.stringify(st && { c: st.configure, a: st.actif, d: st.depuis }));
    ok("relier Analyste A1 à la campagne", (await api("/api/admin/odoo/postes", "PUT", { job_id: 7, campagne: "campT" })).status === 200);
    r = await api("/api/admin/odoo/sync", "POST", {});
    ok("« Synchroniser maintenant » refusé tant que l’interrupteur est désactivé", r.j && !r.j.ok && /désactivée/.test(r.j.erreur), JSON.stringify(r.j));
    r = await api("/api/admin/odoo/a-blanc", "POST", {});
    ok("lecture à blanc par l’API : comptes et détail par poste", r.j?.ok && r.j.aBlanc && r.j.lues > 0 && r.j.aCreer > 0 && Array.isArray(r.j.parPoste), JSON.stringify(r.j).slice(0, 300));
    let dbs = new DatabaseSync(path.join(DATA, "recrutement.sqlite"), { readOnly: true });
    ok("après la lecture à blanc : aucun dossier, aucune donnée personnelle copiée", dbs.prepare("SELECT COUNT(*) AS n FROM docs WHERE data LIKE '%exemple.tn%'").get().n === 0 && dbs.prepare("SELECT COUNT(*) AS n FROM odoo_links").get().n === 0);
    ok("interrupteur désactivé : aucune lecture automatique au démarrage", dbs.prepare("SELECT COUNT(*) AS n FROM odoo_events WHERE type <> 'correspondance'").get().n === 0);
    dbs.close();
    // step by step: batches of 1, also while the automatic synchronisation is off
    const aCreer = r.j.aCreer;
    ok("lot invalide (0 ou plus de 50) : refusé", (await api("/api/admin/odoo/sync", "POST", { limite: 51 })).status === 400);
    let l1 = (await api("/api/admin/odoo/sync", "POST", { limite: 1 })).j;
    ok("lot de 1 : exactement 1 dossier créé, il en reste", l1.ok && l1.importes === 1 && l1.limite === 1 && (aCreer > 1 ? l1.reste === true : true) && l1.recues.length === 1, JSON.stringify(l1));
    let l2 = (await api("/api/admin/odoo/sync", "POST", { limite: 1 })).j;
    ok("lot suivant : la candidature d’après, jamais la même", l2.ok && l2.importes === 1 && l2.recues[0].odooId !== l1.recues[0].odooId, JSON.stringify(l2));
    const l3 = (await api("/api/admin/odoo/sync", "POST", { limite: 5 })).j;
    ok("dernier lot : le reste, puis plus rien à recevoir", l3.ok && 2 + l3.importes === aCreer && l3.reste === false, JSON.stringify(l3) + " aCreer=" + aCreer);
    st = (await api("/api/admin/odoo/status")).j;
    const recuesV = st.dernieres.filter(x => x.statut === "importe" || x.statut === "attente_cv");
    ok("tableau des candidatures vues : reçues avec leur état de CV, les autres avec leur raison", recuesV.length === aCreer && recuesV.every(x => x.key && /texte|déposé/.test(x.cv || "")) && st.dernieres.some(x => x.statut === "attente_poste" && !x.key), JSON.stringify(st.dernieres.slice(0, 4)));
    const sys = (await api("/api/admin/system")).j;
    ok("onglet Système : interrupteurs et supervision Odoo (sans donnée personnelle)", sys.interrupteurs.ODOO_SYNC_ENABLED === false && sys.interrupteurs.ODOO_ENABLED === true && sys.odoo && sys.odoo.actif === false && typeof sys.odoo.compteurs.recus7j === "number" && !PII.test(JSON.stringify(sys.odoo)), JSON.stringify(sys.odoo));
    ok("quota de stockage par défaut : 10 Go", sys.storage.quotaBytes === 10240 * 1048576, sys.storage.quotaBytes);

    // the page: Odoo tab with « Lecture à blanc », supervision in the Système tab
    browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox"] });
    const errors = [];
    const waitFor = async (page, fn, ms = 10000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn).catch(() => false)) return true; await sleep(150); } return false; };
    const pg = await browser.newPage(); pg.on("pageerror", e => errors.push(e.message)); await pg.setViewport({ width: 1366, height: 900 });
    await pg.evaluateOnNewDocument(() => { window.__MC_TEST = true; });
    await pg.setCookie({ name: H.cookie.split("=")[0], value: H.cookie.split("=")[1], url: BASE + "/" });
    await pg.goto(BASE + "/recruteur#admin"); await waitFor(pg, () => !document.getElementById("adm").classList.contains("hidden"));
    await pg.click('.side a[data-tab="odoo"]');
    ok("onglet Odoo : synchronisation désactivée annoncée, bouton Synchroniser grisé, Lecture à blanc disponible", await waitFor(pg, () => /Synchronisation désactivée/.test(document.getElementById("odoo-box").textContent) && document.getElementById("od-sync")?.disabled === true && document.getElementById("od-blanc")?.disabled === false));
    await pg.click("#od-blanc");
    ok("Lecture à blanc dans la page : résumé et tableau par poste", await waitFor(pg, () => /rien n’a été créé/.test(document.getElementById("odoo-box").textContent) && document.querySelectorAll("#od-blanc-out tr").length >= 2), await pg.evaluate(() => document.getElementById("odoo-box").textContent.slice(0, 500)));
    ok("onglet Odoo : réception d’un lot (1, 2, 5, 10) et tableau des candidatures vues, avec « Ouvrir la fiche »", await waitFor(pg, () => document.getElementById("od-lot") && document.querySelectorAll("#od-lot-n option").length === 4 && document.querySelectorAll("#od-vues tr[data-odoo]").length >= 2 && /Reçue/.test(document.getElementById("od-vues").textContent) && /Ouvrir la fiche/.test(document.getElementById("od-vues").textContent)), await pg.evaluate(() => document.getElementById("od-vues")?.textContent.slice(0, 300)));
    await pg.click('.side a[data-tab="systeme"]').catch(() => {});
    ok("onglet Système : bloc de supervision Odoo", await waitFor(pg, () => /Synchronisation Odoo : désactivée/.test(document.getElementById("sys-odoo")?.textContent || "")), await pg.evaluate(() => document.getElementById("sys-odoo")?.textContent || "absent"));
    ok("pas d’erreur JavaScript", errors.length === 0, errors.join(" | "));

    // MCP tool odoo_sync_status (run on the data, as on the server): counts only
    const mr = spawnSync(process.execPath, [path.join(APP, "scripts", "mcp-remote.js"), "odoo-status"], { cwd: APP, env: ENV, encoding: "utf8" });
    let mj = null; try { mj = JSON.parse(mr.stdout); } catch {}
    const md = mj?.data || mj;
    ok("outil MCP odoo_sync_status : interrupteur, compteurs, aucune donnée personnelle", md && md.activeSurLeServeur === false && md.compteurs && typeof md.compteurs.recues7j === "number" && !PII.test(mr.stdout), (mr.stdout || mr.stderr).slice(0, 300));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  if (browser) await browser.close(); if (s) s.kill(); if (srv) srv.close();
  console.log(results.join("\n")); console.log("\n" + results.filter(x => x.startsWith("PASS")).length + "/" + results.length + " passed");
})();
