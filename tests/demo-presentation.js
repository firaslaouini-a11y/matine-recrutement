// Local DEMO for a presentation (never deployed: tests/ is excluded). FICTITIOUS people only.
//   node tests/demo-presentation.js        → platform on http://localhost:3300 (pipeline + Odoo on), a fake Odoo on :3301,
//                                            then prints the logins, the interviewer accounts and the opaque ids.
// Data in tests/demo-data (recreated at each start). Stop: close the window, or Ctrl+C.
const http = require("http"), path = require("path"), fs = require("fs"), crypto = require("crypto");
const { spawn } = require("child_process");
const { DatabaseSync } = require("node:sqlite");
const APP = path.join(__dirname, ".."), DATA = path.join(__dirname, "demo-data");
const PORT = 3300, FAKE_PORT = 3301, BASE = `http://localhost:${PORT}`, PW = "Demo-Matine-2026", USER = "recruteur";
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function pdfWith(lines) {
  const content = "BT /F1 11 Tf 50 800 Td 15 TL " + lines.map(l => `(${l.replace(/[()\\]/g, "")}) Tj T*`).join(" ") + " ET";
  const objs = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
    `<</Length ${content.length}>>\nstream\n${content}\nendstream`, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"];
  let out = "%PDF-1.4\n"; const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length; out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, "0") + " 00000 n \n").join("") + `trailer\n<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

(async () => {
  const { enc, dec } = await import(require("url").pathToFileURL(path.join(APP, "odoo-xmlrpc.js")).href);
  const { opaqueId } = await import(require("url").pathToFileURL(path.join(APP, "evaluation.js")).href);
  // ---- fake Odoo 13 with fictitious applicants
  const today = new Date().toISOString().slice(0, 10);
  const APPS = [
    { id: 501, partner_name: "Yasmine Fictive", email_from: "yasmine@exemple.test", partner_phone: "+216 00 000 001", job_id: [7, "Consultant junior"], stage_id: [1, "Qualification initiale"], create_date: today + " 08:10:00", write_date: today + " 08:10:00" },
    { id: 502, partner_name: "Hatem Exemple", email_from: "hatem@exemple.test", partner_phone: "+216 00 000 002", job_id: [7, "Consultant junior"], stage_id: [1, "Qualification initiale"], create_date: today + " 09:20:00", write_date: today + " 09:20:00" },
    { id: 503, partner_name: "Salma Démo", email_from: "salma@exemple.test", partner_phone: false, job_id: [8, "Stage PFE Data"], stage_id: [1, "Qualification initiale"], create_date: today + " 10:30:00", write_date: today + " 10:30:00" },
  ];
  const ATT = [
    { id: 9501, res_id: 501, name: "CV_Yasmine.pdf", data: pdfWith(["Yasmine Fictive - CV fictif", "Master en finance d'entreprise, stage de 6 mois en audit financier.", "Modelisation financiere sous Excel, Power BI, anglais professionnel.", "Projet : tableau de bord de rentabilite pour un groupe industriel."]), index: "Master en finance d'entreprise, stage de 6 mois en audit financier. Modélisation financière sous Excel, Power BI, anglais professionnel. Projet : tableau de bord de rentabilité." },
    { id: 9502, res_id: 502, name: "CV_Hatem.pdf", data: pdfWith(["Hatem Exemple - CV fictif", "Ingenieur en informatique de gestion, deux ans en conseil en organisation.", "Conduite de projets clients, analyse de processus, SQL et Python.", "Anglais courant, animation d'ateliers."]), index: false },
    { id: 9503, res_id: 503, name: "CV_Salma.pdf", data: pdfWith(["Salma Demo - CV fictif", "Etudiante en master data science, projets de machine learning.", "Python, pandas, visualisation, statistiques appliquees.", "Recherche un stage de fin d'etudes en data."]), index: "Étudiante en master data science : Python, pandas, statistiques appliquées." },
  ];
  const cmp = (a, op, b) => op === ">=" ? a >= b : op === ">" ? a > b : op === "=" ? a === b : false;
  const match = (rec, dom) => { let i = 0; const one = () => { const t = dom[i++]; if (t === "|") { const a = one(), b = one(); return a || b; } if (t === "&") { const a = one(), b = one(); return a && b; } return cmp(rec[t[0]], t[1], t[2]); }; let r = true; while (i < dom.length) r = one() && r; return r; };
  http.createServer((req, res) => {
    let b = ""; req.on("data", d => b += d); req.on("end", () => {
      const method = /<methodName>([^<]+)<\/methodName>/.exec(b)[1], P = b.split("<param>").slice(1).map(c => dec("<param>" + c));
      const reply = (v) => res.end(`<?xml version="1.0"?><methodResponse><params><param>${enc(v)}</param></params></methodResponse>`);
      if (req.url.endsWith("/common")) return reply(method === "authenticate" ? 2 : { server_version: "13.0" });
      const [, , , model, m, args, kw] = P;
      if (model === "hr.applicant" && m === "fields_get") return reply(Object.fromEntries(["partner_name", "email_from", "partner_phone", "job_id", "stage_id", "create_date", "write_date"].map(f => [f, { type: "char" }])));
      if (model === "hr.applicant" && m === "search_read") return reply(APPS.filter(r => match(r, args[0])).sort((x, y) => x.write_date.localeCompare(y.write_date) || x.id - y.id).slice(0, kw.limit || 80));
      if (model === "hr.applicant" && m === "read") return reply(APPS.filter(r => args[0].includes(r.id)));
      if (model === "ir.attachment" && m === "search_read") { const rid = args[0].find(d => d[0] === "res_id")[2]; return reply(ATT.filter(a => a.res_id === rid).map(a => ({ id: a.id, name: a.name, file_size: a.data.length }))); }
      if (model === "ir.attachment" && m === "read") { const a = ATT.find(x => x.id === args[0][0]); return reply([{ id: a.id, datas: a.data.toString("base64"), index_content: a.index }]); }
      reply([]);
    });
  }).listen(FAKE_PORT);

  // ---- fresh platform data with fictitious candidates
  fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(DATA, { recursive: true });
  const ENV = { ...process.env, DATA_DIR: DATA, ADMIN_PASSWORD: PW, ADMIN_USER: USER, ANTHROPIC_API_KEY: "", COOKIE_SECURE: "false", PORT: String(PORT),
    PIPELINE_V2_ENABLED: "true", ODOO_ENABLED: "true", ODOO_URL: `http://localhost:${FAKE_PORT}`, ODOO_DB: "Demo", ODOO_USER: "demo", ODOO_PASSWORD: "demo", ODOO_DEPUIS: today, ODOO_TOUTES_LES_MINUTES: "60" };
  let srv = spawn(process.execPath, [path.join(APP, "server.js")], { cwd: APP, env: ENV, stdio: "ignore" }); await sleep(2000); srv.kill(); await sleep(500);
  const db = new DatabaseSync(path.join(DATA, "recrutement.sqlite"));
  const put = db.prepare("INSERT OR REPLACE INTO docs(path, parent, data, updated) VALUES(?, ?, ?, ?)"), doc = (p, d) => put.run(p, p.split("/").slice(0, -1).join("/"), JSON.stringify(d), Date.now());
  doc("campagnes/demo-cdi", { titre: "Consultant junior CDI", typeContrat: "cdi", active: true, description: "Conseil en finance et organisation", exigences: "Analyse financière, Excel, Power BI, anglais" });
  doc("campagnes/demo-pfe", { titre: "Stage PFE Data 2027", typeContrat: "stage_pfe", active: true, description: "Stage de fin d'études en data", exigences: "Python, statistiques, visualisation" });
  const people = [
    ["Amine", "Fictif", "demo-cdi", "termine"], ["Nadia", "Exemple", "demo-cdi", "termine"], ["Omar", "Démo", "demo-cdi", "termine"], ["Rim", "Fictive", "demo-cdi", "termine"],
    ["Walid", "Test", "demo-cdi", "termine"], ["Ines", "Exemple", "demo-pfe", "termine"], ["Sami", "Fictif", "demo-pfe", "termine"], ["Leila", "Démo", "demo-pfe", "ouvert"],
  ];
  const T = (txt) => [{ who: "ai", text: "Présentez-vous et décrivez un projet dont vous êtes fier.", part: 1, kind: "question" }, { who: "cand", text: txt, part: 1, dicte: true, words: txt.split(" ").length },
    { who: "ai", text: "Why do you want to join a consulting firm?", part: 3, kind: "question" }, { who: "cand", text: "I enjoy solving business problems with data and working with clients on concrete projects.", part: 3, dicte: true, words: 16 }];
  const keys = people.map(([prenom, nom, camp, statut], i) => {
    const uid = crypto.createHash("md5").update("demo" + i).digest("hex"), at = new Date(Date.now() - (i + 1) * 864e5).toISOString();
    doc(`dossiers/${uid}/c/${camp}`, { uid, campagneId: camp, campagne: camp === "demo-cdi" ? "Consultant junior CDI" : "Stage PFE Data 2027", statut, prenom, nom, email: `${prenom.toLowerCase()}@exemple.test`, demo: false,
      cvTexte: camp === "demo-cdi" ? "Master en finance (CV fictif). Stage en audit, modélisation sous Excel, Power BI, anglais courant." : "Master data science (CV fictif). Python, pandas, statistiques, visualisation.",
      transcript: statut === "termine" ? T("J'ai mené un projet d'analyse de la rentabilité d'une entreprise avec un tableau de bord Power BI, en travaillant avec l'équipe financière pendant trois mois.") : [],
      termineAt: statut === "termine" ? at : undefined, createdAt: at });
    doc(`dossiers/${uid}`, { createdAt: at, maj: at, etats: { [camp]: statut } });
    return { prenom, nom, camp, key: uid + "__" + camp };
  });
  db.close();

  // ---- start the platform and move the dossiers through the pipeline (as a recruiter would)
  srv = spawn(process.execPath, [path.join(APP, "server.js")], { cwd: APP, env: ENV, stdio: "ignore" }); await sleep(2000);
  const lg = await fetch(BASE + "/api/login", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ user: USER, password: PW }) });
  const H = { cookie: lg.headers.get("set-cookie").split(";")[0], "content-type": "application/json", "x-mc": "1" };
  const api = async (p, m = "GET", b) => (await fetch(BASE + p, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined })).json();
  const pass = async (k, from, to) => { await api("/api/admin/pipeline/decision", "POST", { key: k, etape: from, decision: "passe" }); await api("/api/admin/pipeline/move", "POST", { key: k, to }); };
  const K = keys.map(x => x.key);
  const ivs = [];
  for (const [login, nom, role] of [["rh@exemple.test", "RH Démo", "rh"], ["manager@exemple.test", "Manager Démo", "manager"], ["partner@exemple.test", "Partner Démo", "partner"]]) {
    const r = await api("/api/admin/interviewers", "POST", { login, nom, role }); ivs.push({ login, nom, role, pw: r.motDePasseProvisoire });
  }
  const ivId = async (nom) => (await api("/api/admin/interviewers")).intervieweurs.find(i => i.nom === nom).id;
  const fbRH = { date: today, mode: "teams", notes: { motivation: 4, communication: 4, conditions: 3, valeurs: 5 }, forts: "Réponses structurées, bonne compréhension du métier.", vigilance: "Disponibilité à confirmer.", decision: "passe" };
  // Amine: RH → manager → partner (feedback at each step)
  await pass(K[0], "evaluation", "entretien_rh"); await api("/api/admin/pipeline/feedback", "POST", { key: K[0], etape: "entretien_rh", intervieweur: "RH Démo", ...fbRH });
  await pass(K[0], "entretien_rh", "entretien_manager"); await api("/api/admin/pipeline/feedback", "POST", { key: K[0], etape: "entretien_manager", intervieweur: "Manager Démo", date: today, mode: "presentiel", notes: { analyse: 4, expertise: 4, structuration: 5, anglais: 4, autonomie: 4 }, forts: "Très bon cas d'analyse.", decision: "passe" });
  await pass(K[0], "entretien_manager", "entretien_partner");
  await api("/api/admin/pipeline/assign", "POST", { key: K[0], etape: "entretien_partner", interviewer: await ivId("Partner Démo") });
  // Nadia: RH done, now at manager, assigned to the manager (feedback awaited)
  await pass(K[1], "evaluation", "entretien_rh"); await api("/api/admin/pipeline/feedback", "POST", { key: K[1], etape: "entretien_rh", intervieweur: "RH Démo", ...fbRH });
  await pass(K[1], "entretien_rh", "entretien_manager"); await api("/api/admin/pipeline/assign", "POST", { key: K[1], etape: "entretien_manager", interviewer: await ivId("Manager Démo") });
  // Omar: at RH, assigned to the RH interviewer
  await pass(K[2], "evaluation", "entretien_rh"); await api("/api/admin/pipeline/assign", "POST", { key: K[2], etape: "entretien_rh", interviewer: await ivId("RH Démo") });
  // Rim: offer stage
  await pass(K[3], "evaluation", "entretien_rh"); await api("/api/admin/pipeline/feedback", "POST", { key: K[3], etape: "entretien_rh", intervieweur: "RH Démo", ...fbRH });
  await pass(K[3], "entretien_rh", "entretien_manager"); await pass(K[3], "entretien_manager", "entretien_partner"); await pass(K[3], "entretien_partner", "proposition");
  // Walid: not retained, with a reason
  await api("/api/admin/pipeline/decision", "POST", { key: K[4], etape: "evaluation", decision: "ne_passe_pas", motif: "Expérience trop éloignée du poste" });
  // Ines (PFE): at RH
  await pass(K[5], "evaluation", "entretien_rh");
  // Odoo: job 7 linked to the CDI campaign, job 8 left to link live during the presentation
  await api("/api/admin/odoo/sync", "POST", {}); await api("/api/admin/odoo/postes", "PUT", { job_id: 7, campagne: "demo-cdi" }); await api("/api/admin/odoo/sync", "POST", {});

  const line = "─".repeat(78);
  console.log(`\n${line}\n  DÉMONSTRATION LOCALE — personnes et CV FICTIFS\n${line}`);
  console.log(`  Espace recruteur   : ${BASE}/recruteur#admin`);
  console.log(`      identifiant    : ${USER}`);
  console.log(`      mot de passe   : ${PW}`);
  console.log(`  Espace intervieweur: ${BASE}/recruteur#intervieweur   (fenêtre de navigation privée)`);
  ivs.forEach(i => console.log(`      ${i.role.padEnd(8)} ${i.login.padEnd(24)} mot de passe : ${i.pw}`));
  console.log(`\n  Candidats (identifiant opaque, utilisé par Claude Code et les outils MCP) :`);
  const stage = { 0: "Entretien partner (assigné au Partner Démo)", 1: "Entretien manager (assigné au Manager Démo, feedback attendu)", 2: "Entretien RH (assigné à RH Démo)", 3: "Proposition d'embauche",
    4: "Non retenu (motif saisi)", 5: "Entretien RH", 6: "Évaluation", 7: "Nouveau (parcours en ligne pas terminé)" };
  keys.forEach((k, i) => console.log(`      ${opaqueId(k.key, PW)}  ${(k.prenom + " " + k.nom).padEnd(16)} ${k.camp === "demo-cdi" ? "CDI" : "PFE"}  ${stage[i]}`));
  console.log(`\n  Odoo (faux Odoo local, ${`http://localhost:${FAKE_PORT}`}) :`);
  console.log(`      2 candidatures « Consultant junior » déjà reçues (CV PDF), colonne Nouveau, pastille Odoo`);
  console.log(`      1 candidature « Stage PFE Data » en attente : à relier en direct dans l'onglet Odoo, puis « Synchroniser maintenant »`);
  console.log(`\n  Scénario conseillé :`);
  console.log(`   1. Pipeline : les colonnes, glisser Ines (Entretien RH → manager) : la décision « Passe » est demandée`);
  console.log(`   2. Fiche d'Amine : feedbacks RH et manager côte à côte, chronologie, rapport PDF`);
  console.log(`   3. E-mails à envoyer : relire, « Copier le texte », « Marquer comme envoyé » (l'ATS n'envoie rien)`);
  console.log(`   4. Navigation privée → /recruteur#intervieweur avec manager@exemple.test : seul le dossier de Nadia, saisir le feedback`);
  console.log(`   5. Onglet Odoo : relier « Stage PFE Data » à « Stage PFE Data 2027 », Synchroniser : Salma arrive avec son CV`);
  console.log(`   6. Fiche de Yasmine (Odoo) : « Ouvrir le CV (PDF) », étapes dans Odoo`);
  console.log(`${line}\n  Laissez cette fenêtre ouverte pendant la présentation (Ctrl+C pour arrêter).\n`);
  process.on("SIGINT", () => { srv.kill(); process.exit(0); });
})().catch(e => { console.error("Démonstration impossible : " + (e.stack || e)); process.exit(1); });
