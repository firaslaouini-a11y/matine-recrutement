// Fixes from the code and security reviews (before the deployment of the route split):
// candidate cannot forge an Odoo origin; erasure and anonymisation purge the pipeline tables; feedback versions per
// author; interviewer login limited per account; e-mail actions POST only; decision on the current stage only; « à
// décider » placed with a reason; e-mail address checked and first name without links; XML-RPC: no raw text in
// errors, oversized replies refused; an Odoo applicant deleted while waiting does not break the sync.
const http = require("http"), path = require("path"), fs = require("fs");
const { spawn } = require("child_process");
const { DatabaseSync } = require("node:sqlite");
const APP = path.join(__dirname, ".."), DATA = path.join(__dirname, "lot-s-data");
const PORT = 3138, BASE = `http://localhost:${PORT}`, PW = "MotDePasseTest-2026-long";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 400) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const ENV = { ...process.env, DATA_DIR: DATA, ADMIN_PASSWORD: PW, ADMIN_USER: "recruteur", ANTHROPIC_API_KEY: "", COOKIE_SECURE: "false", PORT: String(PORT), PIPELINE_V2_ENABLED: "true" };

(async () => {
  const { client, enc } = await import(require("url").pathToFileURL(path.join(APP, "odoo-xmlrpc.js")).href);
  fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(DATA);
  let s = spawn(process.execPath, [path.join(APP, "server.js")], { cwd: APP, env: ENV }); await sleep(1500); s.kill(); await sleep(400);
  const db0 = new DatabaseSync(path.join(DATA, "recrutement.sqlite"));
  const put = db0.prepare("INSERT OR REPLACE INTO docs(path, parent, data, updated) VALUES(?, ?, ?, ?)"), doc = (p, d) => put.run(p, p.split("/").slice(0, -1).join("/"), JSON.stringify(d), Date.now());
  doc("campagnes/campS", { titre: "Analyste CDI", typeContrat: "cdi", active: true });
  const U = ["a1", "b2", "c3", "d4"].map(x => x.repeat(16)), K = U.map(u => u + "__campS");
  U.forEach((u, i) => { doc(`dossiers/${u}/c/campS`, { uid: u, campagneId: "campS", statut: "termine", prenom: i === 1 ? "Ali http://piege.example www.x.example" : "Fictif" + i, nom: "Test", email: i === 1 ? "pas-une-adresse" : `f${i}@exemple.test`, termineAt: new Date().toISOString() }); doc(`dossiers/${u}`, { etats: { campS: "termine" } }); });
  db0.close();
  s = spawn(process.execPath, [path.join(APP, "server.js")], { cwd: APP, env: ENV }); await sleep(1500);
  const lg = await fetch(BASE + "/api/login", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ user: "recruteur", password: PW }) });
  const H = { cookie: lg.headers.get("set-cookie").split(";")[0], "content-type": "application/json", "x-mc": "1" };
  const api = async (p, m = "GET", b, h = H) => { const r = await fetch(BASE + p, { method: m, headers: h, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, j: await r.json().catch(() => null) }; };
  const C0 = { cookie: "mc_id=" + U[0], "content-type": "application/json", "x-mc": "1" };
  try {
    // 1. a candidate cannot forge an Odoo origin
    await api("/api/db", "POST", { op: "update", path: `dossiers/${U[0]}/c/campS`, data: { source: "odoo", odooId: 999, odooLien: "https://piege.example/login", cvAsset: "../x", prenom: "Fictif0" } }, C0);
    let db = new DatabaseSync(path.join(DATA, "recrutement.sqlite"), { readOnly: true });
    const d0 = JSON.parse(db.prepare("SELECT data FROM docs WHERE path = ?").get(`dossiers/${U[0]}/c/campS`).data); db.close();
    ok("candidat : origine Odoo, lien Odoo, n° Odoo et PDF non modifiables", d0.source !== "odoo" && !d0.odooLien && !d0.odooId && !d0.cvAsset, JSON.stringify(d0).slice(0, 200));

    // 2. e-mail: invalid address not kept, first name without links
    await api("/api/admin/pipeline/decision", "POST", { key: K[1], etape: "evaluation", decision: "passe" });
    await api("/api/admin/pipeline/move", "POST", { key: K[1], to: "entretien_rh" });
    const E = (await api("/api/admin/emails?statut=brouillon")).j.emails.find(e => e.key === K[1]);
    ok("e-mail préparé : adresse invalide écartée, prénom sans lien", E && E.destinataire === null && !/piege|www\.x/.test(E.corps) && /Bonjour Ali,/.test(E.corps), JSON.stringify(E).slice(0, 300));
    // 3. e-mail actions: POST only
    let r = await fetch(BASE + `/api/admin/emails/${E.id}/annuler`, { headers: { cookie: H.cookie } });
    const still = (await api("/api/admin/emails?statut=brouillon")).j.emails.some(e => e.id === E.id);
    ok("un lien (GET) n’annule pas un e-mail", r.status === 405 && still, r.status);
    // 4. decision on the current stage only
    r = await api("/api/admin/pipeline/decision", "POST", { key: K[1], etape: "evaluation", decision: "ne_passe_pas", motif: "ancienne étape" });
    ok("décision sur une autre étape que l’actuelle : refusée", r.status === 409, JSON.stringify(r.j));
    // 5. feedback versions per author (two interviewers with the same name)
    const mk = async (login) => (await api("/api/admin/interviewers", "POST", { login, nom: "Homonyme", role: "rh" })).j;
    const A = await mk("a@exemple.test"), B = await mk("b@exemple.test");
    const ids = (await api("/api/admin/interviewers")).j.intervieweurs;
    for (const iv of ids) await api("/api/admin/pipeline/assign", "POST", { key: K[1], etape: "entretien_rh", interviewer: iv.id });
    const intLogin = async (login, pw) => { const x = await fetch(BASE + "/api/int/login", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ login, password: pw }) }); return { status: x.status, cookie: (x.headers.get("set-cookie") || "").split(";")[0] }; };
    const fb = { key: K[1], etape: "entretien_rh", date: "2026-12-07", mode: "teams", notes: { motivation: 4, communication: 4, conditions: 3, valeurs: 4 }, decision: "passe" };
    for (const [who, pw] of [["a@exemple.test", A.motDePasseProvisoire], ["b@exemple.test", B.motDePasseProvisoire]]) { const l = await intLogin(who, pw); await api("/api/int/feedback", "POST", fb, { cookie: l.cookie, "content-type": "application/json", "x-mc": "1" }); }
    const D = (await api("/api/admin/pipeline/dossier?key=" + K[1])).j;
    ok("deux intervieweurs du même nom : les deux feedbacks restent valides", D.feedback.filter(f => f.etape === "entretien_rh" && !f.remplace_par && !f.brouillon).length === 2, JSON.stringify(D.feedback.map(f => [f.intervieweur, f.auteur, f.remplace_par])));
    // 6. interviewer login: limited per account
    ok("identifiant inconnu : même réponse qu’un mauvais mot de passe", (await intLogin("inconnu@exemple.test", "x")).status === 401 && (await intLogin("a@exemple.test", "mauvais")).status === 401);
    let last = 0; for (let i = 0; i < 11; i++) last = (await intLogin("a@exemple.test", "mauvais")).status;
    ok("connexion intervieweur : limitée (429 après 10 essais)", last === 429, last);
    // 7. « à décider »: placed with a reason
    db = new DatabaseSync(path.join(DATA, "recrutement.sqlite"));
    db.prepare("INSERT OR REPLACE INTO pipeline_state(key, uid, camp, etape, entered_at, updated_at, a_decider) VALUES(?, ?, 'campS', NULL, ?, ?, 'étape v3 à décider')").run(K[2], U[2], Date.now(), Date.now()); db.close();
    r = await api("/api/admin/pipeline/decision", "POST", { key: K[2], decision: "passe" });
    ok("décision sur un dossier « à décider » : refusée avec un message clair", r.status === 400 && /à décider/.test(r.j?.error?.message || ""), JSON.stringify(r.j));
    r = await api("/api/admin/pipeline/move", "POST", { key: K[2], to: "entretien_manager" });
    ok("dossier « à décider » placé sans motif : refusé", r.status === 409, JSON.stringify(r.j));
    r = await api("/api/admin/pipeline/move", "POST", { key: K[2], to: "entretien_manager", motif: "Entretien RH déjà fait avant le nouveau pipeline" });
    ok("dossier « à décider » placé avec un motif : accepté", r.status === 200, JSON.stringify(r.j));
    // 8. erasure: the pipeline rows of the candidate go
    const C1 = { cookie: "mc_id=" + U[1], "content-type": "application/json", "x-mc": "1" };
    // Matine policy: the candidate cannot delete; the erasure is done by the recruiter (deleting the whole dossier)
    ok("le candidat ne peut pas supprimer sa candidature (politique Matine)", (await api("/api/cand/delete-me", "POST", { confirm: "SUPPRIMER" }, C1)).status === 410 && (await api("/api/db", "POST", { op: "delete", path: `dossiers/${U[1]}` }, C1)).status === 403);
    r = await api("/api/db", "POST", { op: "delete", path: `dossiers/${U[1]}` });
    db = new DatabaseSync(path.join(DATA, "recrutement.sqlite"), { readOnly: true });
    const left = ["email_queue", "stage_feedback", "stage_decision", "pipeline_history", "pipeline_state", "stage_assignment"].map(t => db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE key = ?`).get(K[1]).n);
    ok("suppression par le candidat : plus aucune ligne du pipeline", r.status === 200 && left.every(n => n === 0), left.join(","));
    db.close();
    // 9. anonymisation: e-mails deleted, texts and reasons emptied
    await api("/api/admin/pipeline/decision", "POST", { key: K[3], etape: "evaluation", decision: "ne_passe_pas", motif: "Motif personnel détaillé" });
    s.kill(); await sleep(400);
    const { anonymiseApplication } = await import(require("url").pathToFileURL(path.join(APP, "ops.js")).href);
    db = new DatabaseSync(path.join(DATA, "recrutement.sqlite"));
    anonymiseApplication(db, { uid: U[3], camp: "campS" }, () => {});
    const mot = db.prepare("SELECT motif FROM stage_decision WHERE key = ?").all(K[3]).map(x => x.motif), hm = db.prepare("SELECT motif FROM pipeline_history WHERE key = ?").all(K[3]).map(x => x.motif), em = db.prepare("SELECT COUNT(*) AS n FROM email_queue WHERE key = ?").get(K[3]).n;
    db.close();
    ok("anonymisation : motifs vidés, e-mails supprimés", mot.every(m => m === null) && hm.every(m => m === null) && em === 0, JSON.stringify({ mot, hm, em }));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  s.kill();

  // 10. XML-RPC client: no raw text in errors, oversized replies refused (chunked, no content-length)
  const fake = http.createServer((req, res) => {
    let b = ""; req.on("data", d => b += d); req.on("end", () => {
      if (/authenticate/.test(b)) return res.end(`<?xml version="1.0"?><methodResponse><params><param>${enc(2)}</param></params></methodResponse>`);
      if (/search_count/.test(b)) return res.end(`<?xml version="1.0"?><methodResponse><fault>${enc({ faultCode: 1, faultString: "Traceback...\nValueError: Invalid value 'Fictif Secret' for field partner_name" })}</fault></methodResponse>`);
      res.writeHead(200, { "content-type": "text/xml" }); let n = 0; const t = setInterval(() => { res.write("x".repeat(65536)); if (++n > 40) { clearInterval(t); res.end(); } }, 1);
    });
  }).listen(0);
  const Cx = client({ url: `http://localhost:${fake.address().port}`, db: "d", user: "u", password: "p", maxBytes: 1 << 20 });
  let msg = ""; try { await Cx.call("hr.applicant", "search_count", [[]]); } catch (e) { msg = e.message; }
  ok("erreur Odoo : seulement le type d’erreur, jamais les valeurs", msg === "Odoo : ValueError" && !/Fictif|Secret/.test(msg), msg);
  msg = ""; try { await Cx.call("hr.applicant", "search_read", [[]]); } catch (e) { msg = e.message; }
  ok("réponse d’Odoo trop volumineuse : abandonnée en cours de lecture", /trop volumineuse/.test(msg), msg);
  fake.close();
  console.log(results.join("\n")); console.log("\n" + results.filter(x => x.startsWith("PASS")).length + "/" + results.length + " passed");
  process.exit(0);
})();
