// Part 2, lot 2.1: applications collected from Odoo, against a FAKE Odoo 13 (local XML-RPC server, invented people).
// Switch off: nothing. Switch on: a job not linked to a campaign waits (nothing copied); once linked, each applicant
// becomes a dossier « Nouveau » (source Odoo) with its PDF; text from Odoo's index, or read by the recruiter's page;
// a CV attached later is added; a stage change in Odoo is traced; no duplicate; applicants created before the start
// date are ignored; only read methods ever reach Odoo; the technical log holds no personal data.
const puppeteer = require("puppeteer-core");
const http = require("http"), path = require("path"), fs = require("fs");
const { spawn } = require("child_process");
const { DatabaseSync } = require("node:sqlite");
const APP = path.join(__dirname, ".."), DATA = path.join(__dirname, "lot-r-data");
const PORT = 3137, BASE = `http://localhost:${PORT}`, PW = "MotDePasseTest-2026-long";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 400) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const PII = /Amira|Ben Salah|Karim|Trabelsi|Nour|Gharbi|Ancien|@exemple\.tn|98 765/;

// a small real PDF with a text layer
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
  const { enc, dec, READ_METHODS } = await import(require("url").pathToFileURL(path.join(APP, "odoo-xmlrpc.js")).href);
  // ---- fake Odoo 13
  const calls = [];
  const A = { id: 101, partner_name: "Amira Ben Salah", email_from: "amira@exemple.tn", partner_phone: "+216 98 765 432", partner_mobile: false, job_id: [7, "Consultant junior"], stage_id: [1, "Qualification initiale"], create_date: "2026-12-05 09:00:00", write_date: "2026-12-05 09:00:00" };
  const B = { id: 102, partner_name: "Karim Trabelsi", email_from: "karim@exemple.tn", partner_phone: false, partner_mobile: false, job_id: [7, "Consultant junior"], stage_id: [1, "Qualification initiale"], create_date: "2026-12-05 10:00:00", write_date: "2026-12-05 10:00:00" };
  const Cc = { id: 103, partner_name: "Nour Gharbi", email_from: "nour@exemple.tn", partner_phone: false, partner_mobile: false, job_id: [8, "Stage PFE data"], stage_id: [1, "Qualification initiale"], create_date: "2026-12-05 11:00:00", write_date: "2026-12-05 11:00:00" };
  const OLD = { id: 50, partner_name: "Ancien Candidat", email_from: "ancien@exemple.tn", partner_phone: false, partner_mobile: false, job_id: [7, "Consultant junior"], stage_id: [2, "Entretien RH"], create_date: "2026-11-01 08:00:00", write_date: "2026-12-05 12:00:00" };
  const APPS = [A, B, Cc, OLD];
  const PDF_A = pdfWith(["Amira Ben Salah", "Master en finance, stage en audit chez un cabinet.", "Power BI, modelisation financiere sous Excel, anglais courant."]);
  const PDF_B = pdfWith(["Karim Trabelsi", "Ingenieur en informatique de gestion, projets de tableaux de bord.", "Analyse de donnees, SQL, Python, conduite de projets clients."]);
  const ATT = [{ id: 9001, res_id: 101, name: "CV_Amira.pdf", mimetype: "application/pdf", data: PDF_A, index_content: "Master en finance, stage en audit. Power BI, modélisation financière, anglais courant." },
               { id: 9002, res_id: 102, name: "CV_Karim.pdf", mimetype: "application/pdf", data: PDF_B, index_content: false }];
  let PASSWORD = "bon";
  const cmp = (a, op, b) => op === ">=" ? a >= b : op === ">" ? a > b : op === "=" ? a === b : op === "<" ? a < b : false;
  // evaluates the domains the ATS sends: [cond, "|", cond, "&", cond, cond] (prefix notation, implicit AND at top level)
  function match(rec, dom) {
    let i = 0;
    const one = () => { const t = dom[i++]; if (t === "|") { const a = one(), b = one(); return a || b; } if (t === "&") { const a = one(), b = one(); return a && b; } const [f, op, v] = t; return op === "in" ? v.includes(rec[f]) : cmp(rec[f], op, v); };
    let r = true; while (i < dom.length) r = one() && r; return r;
  }
  const srv = http.createServer((req, res) => {
    let b = ""; req.on("data", d => b += d); req.on("end", () => {
      const method = /<methodName>([^<]+)<\/methodName>/.exec(b)[1], params = b.split("<param>").slice(1).map(c => dec("<param>" + c));
      const reply = (v) => res.end(`<?xml version="1.0"?><methodResponse><params><param>${enc(v)}</param></params></methodResponse>`);
      if (req.url.endsWith("/common")) return reply(method === "authenticate" ? (params[2] === PASSWORD ? 6 : false) : { server_version: "13.0" });
      const [, , pw, model, m, args, kw] = params; calls.push({ model, m });
      if (pw !== PASSWORD) return res.end(`<?xml version="1.0"?><methodResponse><fault>${enc({ faultCode: 3, faultString: "AccessDenied" })}</fault></methodResponse>`);
      if (model === "hr.applicant" && m === "fields_get") return reply(Object.fromEntries(["partner_name", "email_from", "partner_phone", "partner_mobile", "job_id", "stage_id", "create_date", "write_date"].map(f => [f, { type: "char" }])));
      if (model === "hr.applicant" && m === "search_read") {
        const L = APPS.filter(r => match(r, args[0])).sort((x, y) => x.write_date.localeCompare(y.write_date) || x.id - y.id).slice(0, kw.limit || 80);
        return reply(L.map(r => Object.fromEntries(Object.entries(r).filter(([k]) => k === "id" || kw.fields.includes(k)))));
      }
      if (model === "hr.applicant" && m === "read") return reply(APPS.filter(r => args[0].includes(r.id)));
      if (model === "ir.attachment" && m === "search_read") { const rid = args[0].find(d => d[0] === "res_id")[2]; return reply(ATT.filter(a => a.res_id === rid).sort((x, y) => y.id - x.id).slice(0, 1).map(a => ({ id: a.id, name: a.name, file_size: a.data.length }))); }
      if (model === "ir.attachment" && m === "read") { const a = ATT.find(x => x.id === args[0][0]); return reply([{ id: a.id, datas: a.data.toString("base64"), index_content: a.index_content }]); }
      reply([]);
    });
  }).listen(0);
  const FAKE = `http://localhost:${srv.address().port}`;
  const ENV = { ...process.env, DATA_DIR: DATA, ADMIN_PASSWORD: PW, ADMIN_USER: "recruteur", ANTHROPIC_API_KEY: "", COOKIE_SECURE: "false", PORT: String(PORT) };
  const ENV_ON = { ...ENV, PIPELINE_V2_ENABLED: "true", ODOO_ENABLED: "true", ODOO_URL: FAKE, ODOO_DB: "matine", ODOO_USER: "recruteur@matine", ODOO_PASSWORD: "bon", ODOO_DEPUIS: "2026-12-01", ODOO_TOUTES_LES_MINUTES: "60", ODOO_AUTO_CAMPAGNE: "false" };
  fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(DATA);
  let s = spawn(process.execPath, [path.join(APP, "server.js")], { cwd: APP, env: ENV }); await sleep(1500);
  const login = async () => { const r = await fetch(BASE + "/api/login", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ user: "recruteur", password: PW }) }); return { cookie: r.headers.get("set-cookie").split(";")[0], "content-type": "application/json", "x-mc": "1" }; };
  let H = await login();
  const api = async (p, m = "GET", b) => { const r = await fetch(BASE + p, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, j: await r.json().catch(() => null) }; };
  const browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox"] });
  const errors = [];
  const waitFor = async (page, fn, ms = 10000, arg) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn, arg).catch(() => false)) return true; await sleep(150); } return false; };
  try {
    ok("interrupteur désactivé : routes Odoo fermées", (await api("/api/admin/odoo/status")).status === 404);
    s.kill(); await sleep(500);
    const db0 = new DatabaseSync(path.join(DATA, "recrutement.sqlite"));
    db0.prepare("INSERT OR REPLACE INTO docs(path, parent, data, updated) VALUES(?, 'campagnes', ?, ?)").run("campagnes/campR", JSON.stringify({ titre: "Consultant junior CDI", typeContrat: "cdi", active: true }), Date.now());
    db0.close();
    s = spawn(process.execPath, [path.join(APP, "server.js")], { cwd: APP, env: ENV_ON }); await sleep(1500); H = await login();

    let r = await api("/api/admin/odoo/sync", "POST", {});
    ok("1re lecture : 3 candidatures lues, aucune importée (postes pas encore reliés), l’ancienne ignorée", r.j.ok && r.j.lus === 3 && r.j.importes === 0 && r.j.attentePoste === 3, JSON.stringify(r.j));
    let st = (await api("/api/admin/odoo/status")).j;
    ok("postes Odoo en attente listés (Consultant junior : 2, Stage PFE data : 1)", st.postesEnAttente.length === 2 && st.postesEnAttente.find(p => p.job_id === 7).n === 2, JSON.stringify(st.postesEnAttente));
    let db = new DatabaseSync(path.join(DATA, "recrutement.sqlite"), { readOnly: true });
    ok("en attente : aucun dossier créé, rien de personnel copié", db.prepare("SELECT COUNT(*) AS n FROM docs WHERE data LIKE '%exemple.tn%'").get().n === 0);
    db.close();
    ok("relier un poste à une campagne inconnue : refusé", (await api("/api/admin/odoo/postes", "PUT", { job_id: 7, campagne: "nexistepas" })).status === 400);
    ok("poste 7 relié à la campagne", (await api("/api/admin/odoo/postes", "PUT", { job_id: 7, campagne: "campR" })).j.correspondances["7"] === "campR");
    r = await api("/api/admin/odoo/sync", "POST", {});
    ok("2e lecture : les 2 candidatures du poste relié sont reçues", r.j.ok && r.j.importes === 2, JSON.stringify(r.j));
    r = await api("/api/admin/odoo/sync", "POST", {});
    ok("3e lecture : aucun doublon", r.j.ok && r.j.importes === 0, JSON.stringify(r.j));
    db = new DatabaseSync(path.join(DATA, "recrutement.sqlite"), { readOnly: true });
    const ds = db.prepare("SELECT path, data FROM docs WHERE path LIKE 'dossiers/%/c/campR'").all().map(x => ({ path: x.path, ...JSON.parse(x.data) }));
    const dA = ds.find(d => d.odooId === 101), dB = ds.find(d => d.odooId === 102);
    ok("dossiers créés : Nouveau (invité), origine Odoo, identité, lien vers Odoo", ds.length === 2 && dA.statut === "invite" && dA.source === "odoo" && dA.prenom === "Amira" && dA.nom === "BEN SALAH" && dA.email === "amira@exemple.tn" && dA.odooLien.includes("id=101"), JSON.stringify(dA).slice(0, 300));
    ok("CV de A : PDF copié, index d’Odoo trop court ignoré, texte extrait par la plateforme", !!dA.cvAsset && /Power BI/.test(dA.cvTexte) && /modelisation financiere/.test(dA.cvTexte) && dA.cvTexteSource === "plateforme" && dA.cvFichier === "CV_Amira.pdf", dA.cvTexteSource);
    ok("CV de B : PDF copié, texte extrait par la plateforme (Odoo ne l’a pas indexé)", !!dB.cvAsset && /tableaux de bord/.test(dB.cvTexte || "") && dB.cvTexteSource === "plateforme", dB.cvTexte);
    const ev = db.prepare("SELECT type, odoo_id, statut, detail FROM odoo_events").all();
    ok("journal technique sans donnée personnelle", ev.length >= 4 && !PII.test(JSON.stringify(ev)), JSON.stringify(ev).match(PII)?.[0]);
    db.close();
    const blob = await fetch(BASE + "/_blob/" + dA.cvAsset, { headers: { cookie: H.cookie } });
    ok("le recruteur ouvre le PDF", blob.status === 200 && (await blob.arrayBuffer()).byteLength === PDF_A.length);
    ok("sans session : PDF inaccessible", (await fetch(BASE + "/_blob/" + dA.cvAsset)).status === 404);
    const P = (await api("/api/admin/pipeline")).j;
    const keyA = dA.path.split("/")[1] + "__campR", keyB = dB.path.split("/")[1] + "__campR";
    ok("pipeline : les 2 dossiers Odoo à l’étape Nouveau", P.items.filter(i => [keyA, keyB].includes(i.key)).every(i => i.etape === "nouveau"), JSON.stringify(P.items));

    // CV attached later for C, after its job is linked; stage change in Odoo for A
    ok("poste 8 relié", (await api("/api/admin/odoo/postes", "PUT", { job_id: 8, campagne: "campR" })).status === 200);
    r = await api("/api/admin/odoo/sync", "POST", {});
    ok("C reçue sans CV (pas encore déposé)", r.j.importes === 1 && (await api("/api/admin/odoo/status")).j.compteurs.attenteCv === 1, JSON.stringify(r.j));
    ATT.push({ id: 9003, res_id: 103, name: "CV_Nour.pdf", mimetype: "application/pdf", data: PDF_A, index_content: "Licence en statistiques, Python." });
    Object.assign(A, { stage_id: [2, "Entretien RH"], write_date: "2026-12-06 08:00:00" });
    r = await api("/api/admin/odoo/sync", "POST", {});
    ok("CV de C ajouté automatiquement, changement d’étape de A tracé", r.j.cvAjoutes === 1 && r.j.etapes === 1, JSON.stringify(r.j));
    const E = (await api("/api/admin/odoo/etapes?key=" + keyA)).j;
    ok("étapes Odoo de A : Qualification initiale → Entretien RH", E.etapes.length === 2 && E.etapes[1].de === "Qualification initiale" && E.etapes[1].vers === "Entretien RH", JSON.stringify(E));
    ok("seules des méthodes de lecture ont atteint Odoo", calls.every(c => READ_METHODS.has(c.m)), [...new Set(calls.map(c => c.m))].join());

    // recruiter page: Odoo tab, sheet with the PDF, text of B read by pdf.js
    const pg = await browser.newPage(); pg.on("pageerror", e => errors.push(e.message)); await pg.setViewport({ width: 1366, height: 900 });
    await pg.evaluateOnNewDocument(() => { window.__MC_TEST = true; });
    await pg.setCookie({ name: H.cookie.split("=")[0], value: H.cookie.split("=")[1], url: BASE + "/" });
    await pg.goto(BASE + "/recruteur#admin"); await waitFor(pg, () => !document.getElementById("adm").classList.contains("hidden"));
    ok("onglet Odoo visible", await waitFor(pg, () => getComputedStyle(document.querySelector('.side a[data-tab="odoo"]')).display !== "none"));
    await pg.click('.side a[data-tab="odoo"]');
    ok("onglet Odoo : état, compteurs, postes reliés, journal", await waitFor(pg, () => { const t = document.getElementById("odoo-box").textContent; return /Dernière lecture réussie/.test(t) && /Consultant junior/.test(t) && /Stage PFE data/.test(t) && document.querySelectorAll("#odoo-box tr[data-job] select").length === 2; }), await pg.evaluate(() => document.getElementById("odoo-box").textContent.slice(0, 400)));
    await pg.click('.side a[data-tab="pipeline"]');
    ok("kanban : cartes Odoo dans Nouveau, pastille Odoo, filtre d’origine", await waitFor(pg, () => { const col = document.querySelector('#kanban .kb-col[data-stage="nouveau"]'); return col && col.querySelectorAll(".kb-card").length === 3 && [...col.querySelectorAll(".kb-card")].every(c => /Odoo/.test(c.textContent)); }));
    await pg.select("#pf-orig", "ats");
    ok("filtre « ATS » : les dossiers Odoo disparaissent", await waitFor(pg, () => document.querySelector('#kanban .kb-col[data-stage="nouveau"]').querySelectorAll(".kb-card").length === 0));
    await pg.select("#pf-orig", "");
    // a dossier received by the former version, whose text is Odoo's placeholder « application »: the page reads the PDF
    { const w = new DatabaseSync(path.join(DATA, "recrutement.sqlite")); const row = JSON.parse(w.prepare("SELECT data FROM docs WHERE path = ?").get(dB.path).data);
      w.prepare("UPDATE docs SET data = ? WHERE path = ?").run(JSON.stringify({ ...row, cvTexte: "application", cvTexteSource: undefined }), dB.path); w.close(); }
    await pg.reload(); await waitFor(pg, () => window.__mc && __mc.ADM && __mc.ADM.cands && __mc.ADM.cands.length > 0);
    await pg.evaluate((k) => { const c = __mc.ADM.cands.find(x => x.key === k); __mc.openSheet(c.id); }, keyB);
    ok("fiche : ouvre le CV et masque le lien Odoo en HTTP", await waitFor(pg, () => { const k = document.getElementById("odoo-card"); if (!k) return false; const links = [...k.querySelectorAll("a")]; return links.some(a => a.textContent.trim() === "Ouvrir le CV (PDF)") && !links.some(a => a.textContent.trim() === "Ouvrir le CV dans Odoo"); }));
    ok("texte du CV de B lu dans la page et enregistré", await waitFor(pg, () => /Texte du CV lu et enregistré/.test(document.getElementById("odoo-card")?.textContent || ""), 25000), await pg.evaluate(() => document.getElementById("odoo-card")?.textContent));
    db = new DatabaseSync(path.join(DATA, "recrutement.sqlite"), { readOnly: true });
    const dB2 = JSON.parse(db.prepare("SELECT data FROM docs WHERE path = ?").get(dB.path).data); db.close();
    ok("texte du CV de B dans le dossier", /tableaux de bord/.test(dB2.cvTexte || ""), dB2.cvTexte);
    await pg.evaluate((k) => { const c = __mc.ADM.cands.find(x => x.key === k); __mc.openSheet(c.id); }, keyA);
    ok("fiche de A : étapes dans Odoo affichées", await waitFor(pg, () => /Qualification initiale → Entretien RH/.test(document.getElementById("odoo-card")?.textContent || "")));

    // wrong password: clear message, nothing broken
    s.kill(); await sleep(500); PASSWORD = "change";
    s = spawn(process.execPath, [path.join(APP, "server.js")], { cwd: APP, env: ENV_ON }); await sleep(1500); H = await login();
    r = await api("/api/admin/odoo/sync", "POST", {});
    st = (await api("/api/admin/odoo/status")).j;
    ok("mot de passe Odoo changé : message clair, rien d’importé", !r.j.ok && /connexion refusée/.test(r.j.erreur) && /connexion refusée/.test(st.derniereErreur), JSON.stringify(r.j));
    ok("pas d’erreur JavaScript", errors.length === 0, errors.join(" | "));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  await browser.close(); s.kill(); srv.close();
  console.log(results.join("\n")); console.log("\n" + results.filter(x => x.startsWith("PASS")).length + "/" + results.length + " passed");
})();
