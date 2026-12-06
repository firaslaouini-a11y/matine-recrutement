// Part 1, lot 1A: recruitment pipeline v2 on the server. Migration of the v3 stages (the v3 « Entretien RH » listed for a
// decision, never moved), moves refused without a « Passe » decision or without a reason for a skipped stage or a
// rejection, versioned feedback, prepared e-mails never sent by the ATS, interviewer accounts limited to their dossiers.
const { spawn } = require("child_process");
const fs = require("fs"), path = require("path");
const { DatabaseSync } = require("node:sqlite");
const APP_DIR = process.argv[2] || path.join(__dirname, ".."), DATA = path.join(__dirname, "lot-o-data");
const PORT = 3133, BASE = `http://localhost:${PORT}/`, PW = "MotDePasseTest-2026-long";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 500) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const ENV = { ...process.env, DATA_DIR: DATA, ADMIN_PASSWORD: PW, ADMIN_USER: "recruteur", ANTHROPIC_API_KEY: "", COOKIE_SECURE: "false", PORT: String(PORT) };
const url = (f) => require("url").pathToFileURL(path.join(APP_DIR, f)).href;

(async () => {
  /* ---------- migration 008 on a database that already has v3 stages */
  const { MIGRATIONS } = await import(url("migrations.js"));
  const PL = await import(url("pipeline.js"));
  const mdb = new DatabaseSync(":memory:");
  mdb.exec("CREATE TABLE docs (path TEXT PRIMARY KEY, parent TEXT NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL)");
  const ins = mdb.prepare("INSERT INTO docs VALUES(?, ?, ?, 0)"), K = (i) => String(i).repeat(32).slice(0, 32).replace(/\d/g, d => "abcdef0123"[d]);
  [["Dossier en cours d’étude"], ["Entretien manager"], ["Entretien RH"], ["Non retenu"], ["Étape maison"]].forEach(([l], i) => ins.run(`dossiers/${K(i + 1)}/c/campO`, `dossiers/${K(i + 1)}/c`, JSON.stringify({ etape: { index: 0, label: l, at: "2026-12-01T10:00:00Z" } })));
  ins.run(`dossiers/${K(7)}/c/campO`, `dossiers/${K(7)}/c`, JSON.stringify({ statut: "termine" })); // no stage yet
  const m8 = MIGRATIONS.find(m => m.id === "008-pipeline-v2"); m8.up(mdb); m8.up(mdb);
  const st = Object.fromEntries(mdb.prepare("SELECT key, etape, a_decider FROM pipeline_state").all().map(r => [r.key.slice(0, 1), r]));
  ok("migration 008 : « Dossier en cours d’étude » → Évaluation, manager inchangé, non retenu inchangé", st[K(1)[0]].etape === "evaluation" && st[K(2)[0]].etape === "entretien_manager" && st[K(4)[0]].etape === "non_retenu", JSON.stringify(st));
  ok("migration 008 : l’ancien « Entretien RH » et une étape inconnue listés pour décision, jamais déplacés", st[K(3)[0]].etape === null && /à décider/.test(st[K(3)[0]].a_decider) && st[K(5)[0]].etape === null, JSON.stringify([st[K(3)[0]], st[K(5)[0]]]));
  ok("migration 008 : rejouable, dossier sans étape non touché, rien supprimé", mdb.prepare("SELECT COUNT(*) AS n FROM pipeline_state").get().n === 5 && mdb.prepare("SELECT COUNT(*) AS n FROM docs").get().n === 6);
  /* ---------- the move rule (pure) */
  ok("règle : avancer sans « Passe » refusé", /Passe/.test(PL.checkMove({}, "entretien_rh", "entretien_manager", {})));
  ok("règle : sauter une étape sans motif refusé, avec motif accepté", /saute 1 étape/.test(PL.checkMove({}, "entretien_rh", "entretien_partner", { decision: "passe" })) && PL.checkMove({}, "entretien_rh", "entretien_partner", { decision: "passe", motif: "entretien manager non requis" }) === null);
  ok("règle : « Non retenu » sans motif refusé", /motif/.test(PL.checkMove({}, "evaluation", "non_retenu", {})));

  /* ---------- the server */
  fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(DATA, { recursive: true });
  const start = (env) => { const s = spawn(process.execPath, [path.join(APP_DIR, "server.js")], { cwd: APP_DIR, env }); return s; };
  let srv = start(ENV); await sleep(1500);
  const login = async () => { const r = await fetch(BASE + "api/login", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ user: "recruteur", password: PW }) }); return (r.headers.get("set-cookie") || "").split(";")[0]; };
  let A = await login();
  ok("interrupteur désactivé : routes du pipeline fermées (404)", (await fetch(BASE + "api/admin/pipeline", { headers: { cookie: A } })).status === 404);
  srv.kill(); await sleep(400);
  const db = new DatabaseSync(path.join(DATA, "recrutement.sqlite"));
  const put = db.prepare("INSERT OR REPLACE INTO docs(path, parent, data, updated) VALUES(?, ?, ?, ?)"), doc = (p, d) => put.run(p, p.split("/").slice(0, -1).join("/"), JSON.stringify(d), Date.now());
  doc("campagnes/campO", { titre: "Analyste PFE", typeContrat: "stage_pfe", active: true });
  const U1 = "a1".repeat(16), U2 = "b2".repeat(16);
  for (const [u, p] of [[U1, "Alice"], [U2, "Bruno"]]) { doc(`dossiers/${u}/c/campO`, { uid: u, campagneId: "campO", statut: "termine", prenom: p, nom: "Test", email: p.toLowerCase() + "@example.org", cvTexte: "CV de test", integrite: { collages: 3 }, transcript: [{ who: "ai", text: "Présentez-vous." }, { who: "cand", text: "Je suis " + p + "." }] }); doc(`dossiers/${u}`, { etats: { campO: "termine" } }); }
  db.close();
  srv = start({ ...ENV, PIPELINE_V2_ENABLED: "true" }); await sleep(1500);
  A = await login();
  const H = { cookie: A, "content-type": "application/json", "x-mc": "1" };
  const post = (p, b, h = H) => fetch(BASE + p, { method: "POST", headers: h, body: JSON.stringify(b) });
  const k1 = U1 + "__campO", k2 = U2 + "__campO";
  try {
    let pl = await (await fetch(BASE + "api/admin/pipeline", { headers: H })).json();
    ok("pipeline : dossiers terminés à l’étape Évaluation par défaut", pl.items.length === 2 && pl.items.every(i => i.etape === "evaluation"), JSON.stringify(pl.items));
    let r = await post("api/admin/pipeline/move", { key: k1, to: "entretien_rh" });
    ok("déplacement refusé sans décision « Passe » (409, message clair)", r.status === 409 && /Passe/.test((await r.json()).error.message));
    r = await post("api/admin/pipeline/decision", { key: k1, etape: "evaluation", decision: "passe" });
    r = await post("api/admin/pipeline/move", { key: k1, to: "entretien_rh" }); const mv = await r.json();
    ok("décision « Passe » puis déplacement vers Entretien RH", r.status === 200 && mv.etape === "entretien_rh" && mv.emailId > 0, JSON.stringify(mv));
    const dbr = () => new DatabaseSync(path.join(DATA, "recrutement.sqlite"), { readOnly: true });
    let d = dbr(); const dd = JSON.parse(d.prepare("SELECT data FROM docs WHERE path = ?").get(`dossiers/${U1}/c/campO`).data); d.close();
    ok("le candidat voit l’étape dans son espace (reflet dans le dossier)", dd.etape?.label === "Entretien RH" && dd.etape.index === 3 && dd.etape.v2 === "entretien_rh", JSON.stringify(dd.etape));
    // skip without reason, then with a reason
    await post("api/admin/pipeline/decision", { key: k1, etape: "entretien_rh", decision: "passe" });
    r = await post("api/admin/pipeline/move", { key: k1, to: "entretien_partner" });
    ok("étape sautée sans motif : refusée", r.status === 409 && /saute/.test((await r.json()).error.message));
    r = await post("api/admin/pipeline/move", { key: k1, to: "entretien_partner", motif: "entretien manager non requis pour ce poste" });
    const det = await (await fetch(BASE + "api/admin/pipeline/dossier?key=" + k1, { headers: H })).json();
    ok("étape sautée avec motif : acceptée, motif visible dans l’historique", r.status === 200 && det.historique.some(h => h.saut === 1 && /non requis/.test(h.motif)), JSON.stringify(det.historique));
    // feedback: validation, versions
    const fb = { key: k1, etape: "entretien_partner", intervieweur: "Partner A", date: "2026-12-10", mode: "teams", notes: { posture: 4, jugement: 4, potentiel: 5, culture: 4 }, forts: "Clair", vigilance: "", decision: "passe" };
    r = await post("api/admin/pipeline/feedback", { ...fb, notes: { posture: 4 } });
    ok("feedback incomplet refusé (une note par critère de la grille)", r.status === 400 && /note de 1 à 5/.test((await r.json()).error.message));
    r = await post("api/admin/pipeline/feedback", { ...fb, decision: "en_attente" });
    ok("« En attente » sans motif refusé", r.status === 400);
    await post("api/admin/pipeline/feedback", fb); await post("api/admin/pipeline/feedback", { ...fb, notes: { ...fb.notes, posture: 5 }, commentaire: "correction" });
    const det2 = await (await fetch(BASE + "api/admin/pipeline/dossier?key=" + k1, { headers: H })).json();
    const vs = det2.feedback.filter(f => f.intervieweur === "Partner A");
    ok("historique non modifiable : la correction crée une version 2, la version 1 reste visible (remplacée)", vs.length === 2 && vs[0].version === 1 && vs[0].remplace_par === vs[1].id && vs[1].version === 2 && vs[1].data.notes.posture === 5, JSON.stringify(vs.map(v => [v.version, v.remplace_par])));
    // « ne passe pas » → non retenu + e-mail
    r = await post("api/admin/pipeline/decision", { key: k2, etape: "evaluation", decision: "ne_passe_pas" });
    ok("« Ne passe pas » sans motif refusé", r.status === 400);
    r = await post("api/admin/pipeline/decision", { key: k2, etape: "evaluation", decision: "ne_passe_pas", motif: "anglais insuffisant pour le poste" });
    const det3 = await (await fetch(BASE + "api/admin/pipeline/dossier?key=" + k2, { headers: H })).json();
    ok("« Ne passe pas » : dossier en Non retenu avec le motif, e-mail « non retenu » préparé", det3.etape === "non_retenu" && det3.historique.at(-1).motif === "anglais insuffisant pour le poste" && det3.emails.some(e => e.modele === "non_retenu" && e.statut === "brouillon"), JSON.stringify(det3.emails));
    // e-mails: prepared, never sent by the ATS
    let em = await (await fetch(BASE + "api/admin/emails", { headers: H })).json();
    const inv = em.emails.find(e => e.key === k1 && e.modele === "invitation_entretien_rh");
    ok("e-mail préparé avec les variables remplies (prénom, poste, lien vers l’espace)", inv && /Bonjour Alice/.test(inv.corps) && /Analyste PFE/.test(inv.objet) && /#espace/.test(inv.corps) && inv.destinataire === "alice@example.org", JSON.stringify(inv).slice(0, 300));
    r = await post("api/admin/emails/" + inv.id + "/envoyer", {});
    ok("« Envoyer » : refusé tant qu’Odoo n’est pas actif — l’ATS n’envoie jamais d’e-mail", r.status === 409 && (await r.json()).error.code === "odoo_inactif");
    await fetch(BASE + "api/admin/emails/" + inv.id, { method: "PUT", headers: H, body: JSON.stringify({ objet: "Objet modifié", corps: "Texte relu" }) });
    await post("api/admin/emails/" + inv.id + "/envoye-manuel", {});
    em = await (await fetch(BASE + "api/admin/emails", { headers: H })).json();
    const sent = em.emails.find(e => e.id === inv.id);
    ok("« Marquer comme envoyé manuellement » : statut, date, auteur ; le corps n’est plus conservé", sent.statut === "envoye_manuel" && sent.envoye_at && sent.par_envoi === "recruteur" && sent.corps === null && sent.objet === "Objet modifié");
    d = dbr(); const anyMailLog = fs.existsSync(path.join(DATA, "logs", "app.log")) && /"event":"mail_sent"/.test(fs.readFileSync(path.join(DATA, "logs", "app.log"), "utf8")); d.close();
    ok("aucun envoi d’e-mail par l’ATS (journal sans envoi)", !anyMailLog);
    // templates
    r = await fetch(BASE + "api/admin/email-templates", { method: "PUT", headers: H, body: JSON.stringify({ modeles: { non_retenu: { objet: "Votre candidature {poste}", corps: "Bonjour {prenom} {nom}" } } }) });
    ok("modèles d’e-mails : variable inconnue refusée", r.status === 400 && /variable inconnue/.test((await r.json()).error.message));
    /* interviewers */
    r = await post("api/admin/interviewers", { login: "manager@matine.test", nom: "Manager Un", role: "manager" }); const iv = await r.json();
    ok("compte intervieweur créé, mot de passe provisoire affiché une fois", r.status === 200 && iv.motDePasseProvisoire?.length >= 10);
    await post("api/admin/pipeline/assign", { key: k1, etape: "entretien_partner", interviewer: iv.id });
    const li = await fetch(BASE + "api/int/login", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ login: "manager@matine.test", password: iv.motDePasseProvisoire }) });
    const I = { cookie: (li.headers.get("set-cookie") || "").split(";")[0], "content-type": "application/json", "x-mc": "1" };
    const mine = await (await fetch(BASE + "api/int/dossiers", { headers: I })).json();
    ok("intervieweur : voit uniquement le dossier assigné, sans données d’intégrité ni score", mine.dossiers.length === 1 && mine.dossiers[0].key === k1 && !/collages|integrite|score/.test(JSON.stringify(mine)), JSON.stringify(mine).slice(0, 200));
    ok("intervieweur : aucune route recruteur (vue d’ensemble, exports, pipeline)", (await fetch(BASE + "api/admin/pipeline", { headers: I })).status === 401 && (await fetch(BASE + "api/admin/system", { headers: I })).status === 401);
    r = await post("api/int/feedback", { ...fb, key: k2, etape: "entretien_partner" }, I);
    ok("intervieweur : feedback refusé sur un dossier non assigné (403)", r.status === 403);
    r = await post("api/int/feedback", { ...fb, intervieweur: "quelqu’un d’autre" }, I);
    const det4 = await (await fetch(BASE + "api/admin/pipeline/dossier?key=" + k1, { headers: H })).json();
    ok("intervieweur : son feedback est enregistré sous son nom (pas un autre)", r.status === 200 && det4.feedback.some(f => f.intervieweur === "Manager Un" && f.auteur === iv.id));
    ok("candidat : aucune route du pipeline ni des intervieweurs", (await fetch(BASE + "api/admin/pipeline/dossier?key=" + k1, { headers: { cookie: "mc_id=" + U1 } })).status === 401 && (await fetch(BASE + "api/int/dossiers", { headers: { cookie: "mc_id=" + U1 } })).status === 401);
    // the candidate cannot change the mirrored stage
    const cand = { cookie: "mc_id=" + U1, "content-type": "application/json", "x-mc": "1" };
    const cur = (await (await post("api/db", { op: "get", path: `dossiers/${U1}/c/campO` }, cand)).json()).data;
    await post("api/db", { op: "set", path: `dossiers/${U1}/c/campO`, data: { ...cur, etape: { index: 5, label: "Embauché", v2: "embauche" } } }, cand);
    d = dbr(); const after = JSON.parse(d.prepare("SELECT data FROM docs WHERE path = ?").get(`dossiers/${U1}/c/campO`).data).etape; d.close();
    ok("candidat : ne peut pas modifier son étape", after.v2 === "entretien_partner", JSON.stringify(after));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  console.log(results.join("\n")); console.log("\n" + results.filter(r => r.startsWith("PASS")).length + "/" + results.length + " passed");
  srv.kill();
})();
