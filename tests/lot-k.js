// v3 lot B: the new MCP tools (get_dossier, evaluation_agreement, match_vivier, integrity_overview, campaign_config_get/
// preview/update), MCP resources (grids) and prompt (evaluation), the journal of writes and its display in « Système ».
const puppeteer = require("puppeteer-core");
const { spawn } = require("child_process");
const fs = require("fs"), path = require("path"), readline = require("readline");
const { DatabaseSync } = require("node:sqlite");
const APP_DIR = process.argv[2] || path.join(__dirname, ".."), DATA = path.join(__dirname, "lot-k-data");
const PORT = 3129, BASE = `http://localhost:${PORT}/`, PW = "MotDePasseTest-2026-long";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 600) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const ENV = { ...process.env, DATA_DIR: DATA, ADMIN_PASSWORD: PW, ADMIN_USER: "recruteur", ANTHROPIC_API_KEY: "", COOKIE_SECURE: "false" };
const PII = /Leila|Mansour|Omar|Gharbi|Sami|Trabelsi|Rania|Khalil|@example|98 111 222|linkedin/;

(async () => {
  const { opaqueId } = await import(require("url").pathToFileURL(path.join(APP_DIR, "evaluation.js")).href);
  const oid = (k) => opaqueId(k, PW);
  fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(DATA, { recursive: true });
  let srv = spawn(process.execPath, [path.join(APP_DIR, "server.js")], { cwd: APP_DIR, env: { ...ENV, PORT: String(PORT) } });
  await sleep(1500); srv.kill(); await sleep(400);
  const db = new DatabaseSync(path.join(DATA, "recrutement.sqlite"));
  const put = db.prepare("INSERT OR REPLACE INTO docs(path, parent, data, updated) VALUES(?, ?, ?, ?)");
  const doc = (p, d, upd = Date.now() - 5 * 3600e3) => put.run(p, p.split("/").slice(0, -1).join("/"), JSON.stringify(d), upd);
  const grille = [{ id: "analyse", label: "Esprit d’analyse", short: "Analyse", desc: "Structure un problème" }, { id: "anglais", label: "Anglais professionnel", short: "Anglais", desc: "Aisance en anglais" }, { id: "motivation", label: "Motivation", short: "Motivation", desc: "Intérêt pour le conseil" }];
  doc("campagnes/campK", { titre: "Analyste financier PFE", typeContrat: "stage_pfe", active: true, exigences: "Analyse financière, Power BI, modélisation Excel, anglais", description: "Stage en finance d’entreprise",
    modele: { nom: "PFE copie", quest: [{ id: "fr", q: "Niveau de français", type: "choice", o: ["B2", "C1"], pts: [10, 15] }], parts: [{ id: 1, titre: "Présentation", langue: "fr", sec: 120, core: ["Présentez-vous.", "Décrivez un projet d’analyse dont vous êtes fier."] }], grille } });
  doc("campagnes/campOld", { titre: "Stage stratégie 2026", typeContrat: "stage_pfe", active: false });
  const now = new Date().toISOString(), LONG = "J’ai construit un modèle financier complet sous Excel avec des hypothèses de croissance, un tableau de flux de trésorerie actualisés et une analyse de sensibilité sur le taux d’actualisation pour le comité d’investissement de la banque";
  const tr = (txt) => [{ who: "ai", text: "Décrivez un projet d’analyse dont vous êtes fier.", part: 1, kind: "question" }, { who: "cand", text: txt, part: 1, dicte: true, words: txt.split(" ").length }];
  const U = { a: "a1".repeat(16), b: "b2".repeat(16), c: "c3".repeat(16), d: "d4".repeat(16), e: "e5".repeat(16), f: "f6".repeat(16) };
  // a: finished, corrected by the recruiter (Claude 60 → recruiter 80); b: finished, validated as is
  doc(`dossiers/${U.a}/c/campK`, { uid: U.a, campagneId: "campK", statut: "termine", prenom: "Leila", nom: "Mansour", email: "leila@example.com", cvTexte: "Leila Mansour, +216 98 111 222, linkedin.com/in/leila. Stage en audit, Power BI.", transcript: tr(LONG), integrite: { collages: 2, collageCar: 340 }, termineAt: now });
  doc(`evaluations/${U.a}__campK`, { uid: U.a, campagneId: "campK", eval: { entretienScore: 80, criteres: [{ id: "analyse", note: 4 }, { id: "anglais", note: 4 }, { id: "motivation", note: 4 }], statutValidation: "corrigee", valideeAt: now, origine: "Claude Code (SSH)", recommandationIA: "rev",
    ia: { entretienScore: 60, criteres: [{ id: "analyse", note: 3 }, { id: "anglais", note: 3 }, { id: "motivation", note: 3 }], recommandation: "rev" } } });
  doc(`dossiers/${U.b}/c/campK`, { uid: U.b, campagneId: "campK", statut: "termine", prenom: "Omar", nom: "Gharbi", transcript: tr(LONG.replace("complet", "détaillé")), termineAt: now });
  doc(`evaluations/${U.b}__campK`, { uid: U.b, campagneId: "campK", eval: { entretienScore: 70, criteres: [{ id: "analyse", note: 4 }, { id: "anglais", note: 3 }, { id: "motivation", note: 3 }], statutValidation: "validee", valideeAt: now, origine: "claude.ai (manuel)", recommandationIA: "rev" } });
  // c: interview in progress right now
  doc(`dossiers/${U.c}/c/campK`, { uid: U.c, campagneId: "campK", statut: "entretien", prenom: "Sami", nom: "Trabelsi", entretienAt: now }, Date.now());
  // d: talent pool, other campaign, consent given; e: other campaign, no consent; f: pool but consent expired (3 years ago)
  doc(`dossiers/${U.d}/c/campOld`, { uid: U.d, campagneId: "campOld", statut: "termine", prenom: "Rania", nom: "Khalil", consentement: { vivier: true }, cvTexte: "Rania Khalil — analyse financière, Power BI, modélisation Excel, anglais courant, rania@example.com", termineAt: now });
  doc(`dossiers/${U.e}/c/campOld`, { uid: U.e, campagneId: "campOld", statut: "termine", prenom: "X", nom: "Sansvivier", consentement: { vivier: false }, cvTexte: "analyse financière Power BI", termineAt: now });
  doc(`dossiers/${U.f}/c/campOld`, { uid: U.f, campagneId: "campOld", statut: "termine", prenom: "Y", nom: "Expire", consentement: { vivier: true }, cvTexte: "analyse financière Power BI", termineAt: "2023-01-01T00:00:00Z" }, Date.parse("2023-01-01"));
  db.close();

  let log = "";
  srv = spawn(process.execPath, [path.join(APP_DIR, "server.js")], { cwd: APP_DIR, env: { ...ENV, PORT: String(PORT) } });
  srv.stdout.on("data", d => log += d); srv.stderr.on("data", d => log += d);
  await sleep(1500);
  const mcp = spawn(process.execPath, [path.join(APP_DIR, "mcp", "matine-server.mjs")], { cwd: APP_DIR, env: { ...ENV, MATINE_MCP_LOCAL_APP: APP_DIR } });
  const pending = new Map(); let nextId = 1;
  readline.createInterface({ input: mcp.stdout }).on("line", l => { const m = JSON.parse(l); pending.get(m.id)?.(m); pending.delete(m.id); });
  const rpc = (method, params) => new Promise((res, rej) => { const id = nextId++; pending.set(id, res); mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); setTimeout(() => rej(new Error("timeout " + method)), 30000); });
  const call = async (name, args) => (await rpc("tools/call", { name, arguments: args })).result;
  const browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox"] });
  try {
    const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    ok("initialize : outils, ressources et prompts annoncés", init.result.capabilities.resources && init.result.capabilities.prompts && init.result.serverInfo.version === "1.5.0");
    const list = (await rpc("tools/list", {})).result.tools, names = list.map(t => t.name);
    ok("tools/list : 23 outils", list.length === 23 && ["get_dossier", "evaluation_agreement", "match_vivier", "integrity_overview", "campaign_config_get", "campaign_config_preview", "campaign_config_update"].every(n => names.includes(n)), names.join(","));
    ok("écritures : seulement submit_evaluation, move_stage, campaign_config_update, submit_stage_feedback_draft, submit_questions_draft, submit_stage_proposal", list.filter(t => !t.annotations.readOnlyHint).map(t => t.name).sort().join(",") === "campaign_config_update,move_stage,submit_evaluation,submit_questions_draft,submit_stage_feedback_draft,submit_stage_proposal");

    let r = await call("get_dossier", { id: oid(U.a + "__campK") });
    const gd = r.structuredContent;
    ok("get_dossier : dossier complet anonymisé (CV, transcription, grille, évaluation)", !r.isError && /\[NOM\]/.test(gd.cv) && /\[TEL\]/.test(gd.cv) && gd.transcription.length === 2 && gd.grille.length === 3 && gd.evaluation?.statut === "corrigée par le recruteur", r.content[0].text.slice(0, 300));
    ok("get_dossier : aucune donnée personnelle, aucune clé interne", !PII.test(r.content[0].text) && !r.content[0].text.includes(U.a), r.content[0].text.match(PII)?.[0]);
    r = await call("get_dossier", { id: "d_" + "0".repeat(20) });
    ok("get_dossier : identifiant inconnu refusé", r.isError);

    r = await call("language_level", { id: oid(U.a + "__campK") });
    const ll = r.structuredContent;
    ok("language_level : niveau indicatif par langue, réponses anonymisées, aucune donnée personnelle", !r.isError && /^(A2|B1|B2|C1)$/.test(ll.francais.niveau) && ll.anglais.niveau === null && ll.francais.reponses.length === 1 && !PII.test(r.content[0].text), r.content[0].text.slice(0, 300));
    r = await call("evaluation_agreement", {});
    const ag = r.structuredContent;
    ok("evaluation_agreement : écart moyen, absolu, accord de recommandation, par critère", ag.dossiers === 2 && ag.corriges === 1 && ag.ecartMoyen === 10 && ag.ecartAbsoluMoyen === 10 && ag.parCritere.analyse.ecartMoyen === 0.5 && typeof ag.tauxAccordRecommandation === "number", r.content[0].text.slice(0, 400));
    ok("evaluation_agreement : dossier le plus divergent en tête (identifiant opaque)", ag.lesPlusDivergents[0].id === oid(U.a + "__campK") && ag.lesPlusDivergents[0].ecart === 20 && !PII.test(r.content[0].text));

    r = await call("match_vivier", { campaign_id: "campK" });
    const vv = r.structuredContent.profils;
    ok("match_vivier : consentement actif seulement (ni sans vivier, ni expiré, ni la même campagne)", vv.length === 1 && vv[0].id === oid(U.d + "__campOld"), JSON.stringify(vv).slice(0, 300));
    ok("match_vivier : correspondance et termes communs, anonymisé", vv[0].correspondance > 0 && vv[0].termesCommuns.includes("financiere") && !PII.test(r.content[0].text), r.content[0].text.slice(0, 300));

    r = await call("integrity_overview", { campaign_id: "campK" });
    const io = r.structuredContent;
    ok("integrity_overview : signaux regroupés", io.totaux.avecCollages === 1 && io.dossiersAvecSignaux.some(x => x.collages === 2), r.content[0].text.slice(0, 300));
    ok("integrity_overview : réponses quasi identiques repérées (identifiants opaques)", io.reponsesQuasiIdentiques.length === 1 && io.reponsesQuasiIdentiques[0].similarite >= 0.5 && io.reponsesQuasiIdentiques[0].dossiers.includes(oid(U.a + "__campK")) && !PII.test(r.content[0].text), r.content[0].text.slice(0, 400));

    r = await call("campaign_config_get", { campaign_id: "campK" });
    ok("campaign_config_get : configuration modifiable et entretiens en cours", r.structuredContent.config.modele.grille.length === 3 && r.structuredContent.config.poids.entretien === 35 && r.structuredContent.entretiensEnCours === 1, r.content[0].text.slice(0, 300));

    const patch = { seuils: { haut: 75 }, motsCles: { "1": { mots: ["modèle", "Excel"], synonymes: { "modèle": ["model", "modélisation"], "Excel": ["tableur", "excelle"] }, relance: ["Quel était le résultat chiffré ?", "Qu’avez-vous appris de ce projet ?"] } } };
    r = await call("campaign_config_preview", { campaign_id: "campK", patch });
    ok("campaign_config_preview : aperçu lisible, rien d’écrit", !r.isError && r.structuredContent.apercu.some(l => /^seuils\.haut : 80 → 75$/.test(l)) && r.structuredContent.apercu.some(l => /motsCles\.1/.test(l)) && r.structuredContent.applique === false, r.content[0].text.slice(0, 400));
    r = await call("campaign_config_update", { campaign_id: "campK", patch: { poids: { entretien: 50 } } });
    ok("patch refusé : pondérations dont la somme ≠ 100", r.isError && /somme doit faire 100/.test(r.content[0].text), r.content[0].text);
    r = await call("campaign_config_update", { campaign_id: "campK", patch: { prenom: "x", seuils: { haut: 20, moyen: 40 } } });
    ok("patch refusé : champ inconnu et seuils incohérents, messages clairs", r.isError && /champ inconnu/.test(r.content[0].text) && /moyen < haut/.test(r.content[0].text), r.content[0].text);
    r = await call("campaign_config_update", { campaign_id: "campK", patch: { modele: { grille: [{ id: "x" }] } } });
    ok("patch refusé : grille invalide", r.isError && /3 à 15 critères/.test(r.content[0].text), r.content[0].text);
    r = await call("campaign_config_update", { campaign_id: "campK", patch });
    ok("campaign_config_update : refusé pendant un entretien en cours", r.isError && /entretien\(s\) en cours/.test(r.content[0].text), r.content[0].text);
    r = await call("campaign_config_update", { campaign_id: "campK", patch, force: true });
    ok("campaign_config_update : appliqué avec force, modifications listées", !r.isError && r.structuredContent.applique && r.structuredContent.modifications.length >= 2, r.content[0].text.slice(0, 300));
    const db2 = new DatabaseSync(path.join(DATA, "recrutement.sqlite"), { readOnly: true });
    const cK = JSON.parse(db2.prepare("SELECT data FROM docs WHERE path = 'campagnes/campK'").get().data);
    ok("campagne enregistrée : seuils, mots-clés + synonymes, 2 variantes de relance, le reste intact", cK.seuils.haut === 75 && cK.seuils.moyen === 60 && cK.motsCles["1"].synonymes.Excel.length === 2 && cK.motsCles["1"].relance.length === 2 && cK.modele.grille.length === 3 && cK.exigences.startsWith("Analyse"), JSON.stringify(cK).slice(0, 300));
    /* creation of a new campaign (skill creer-campagne): preview, then created INACTIVE */
    const np = { typeContrat: "cdi", titre: "Analyste data CDI", exigences: "SQL, Power BI", seuils: { haut: 78 } };
    r = await call("campaign_config_preview", { campaign_id: "data-cdi-2027", patch: np, create: true });
    ok("création : aperçu sans rien écrire", !r.isError && r.structuredContent.creation && r.structuredContent.applique === false && r.structuredContent.apercu.some(l => /titre/.test(l)), r.content[0].text.slice(0, 300));
    r = await call("campaign_config_update", { campaign_id: "data-cdi-2027", patch: { titre: "Sans type" }, create: true });
    ok("création : type de contrat obligatoire", r.isError && /typeContrat/.test(r.content[0].text), r.content[0].text);
    r = await call("campaign_config_update", { campaign_id: "data-cdi-2027", patch: np, create: true });
    ok("création : campagne créée inactive", !r.isError && r.structuredContent.applique && r.structuredContent.active === false, r.content[0].text);
    r = await call("campaign_config_update", { campaign_id: "data-cdi-2027", patch: np, create: true });
    ok("création : identifiant déjà pris refusé", r.isError && /déjà/.test(r.content[0].text), r.content[0].text);
    r = await call("move_stage", { id: oid(U.a + "__campK"), stage: 1 });
    const J = db2.prepare("SELECT par, outil, cible, resume FROM journal_ecritures ORDER BY id").all();
    const cNew = JSON.parse(db2.prepare("SELECT data FROM docs WHERE path = 'campagnes/data-cdi-2027'").get()?.data || "{}"); db2.close();
    ok("création : valeurs par défaut d’une campagne (spécialités, oral obligatoire), journal", cNew.active === false && cNew.typeContrat === "cdi" && cNew.specialites?.length === 5 && cNew.modeEntretien === "oral_obligatoire" && cNew.seuils.haut === 78 && J.some(e => e.cible === "data-cdi-2027" && /créée/.test(e.resume)));
    ok("journal : modification de campagne et changement d’étape, sans donnée personnelle", J.some(e => e.outil === "campaign_config_update" && e.cible === "campK" && /forcé/.test(e.resume)) && J.some(e => e.outil === "move_stage" && e.cible === oid(U.a + "__campK") && /Entretien manager/.test(e.resume)) && !PII.test(JSON.stringify(J)), JSON.stringify(J));

    const rl = (await rpc("resources/list", {})).result.resources;
    ok("resources/list : une grille par campagne (matine://grilles/<id>)", rl.length === 3 && rl.some(x => x.uri === "matine://grilles/campK"), JSON.stringify(rl));
    const rr = (await rpc("resources/read", { uri: "matine://grilles/campK" })).result.contents[0];
    ok("resources/read : la grille de la campagne", JSON.parse(rr.text).grille.length === 3 && rr.mimeType === "application/json");
    ok("resources/read : URI inconnue refusée", !!(await rpc("resources/read", { uri: "file:///etc/passwd" })).error);
    const pl = (await rpc("prompts/list", {})).result.prompts, pg = (await rpc("prompts/get", { name: "evaluation" })).result;
    ok("prompts : « evaluation » = prompts/evaluation.md", pl[0].name === "evaluation" && /Consignes d'évaluation/.test(pg.messages[0].content.text));

    /* journal in the Système tab */
    const A = await browser.newPage(); await A.evaluateOnNewDocument(() => { window.__MC_TEST = true; });
    const waitFor = async (page, fn, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(fn).catch(() => false)) return true; await sleep(100); } return false; };
    await A.goto(BASE + "recruteur#admin"); await waitFor(A, () => !document.getElementById("adm-login").classList.contains("hidden"));
    await A.type("#adm-user", "recruteur"); await A.type("#adm-pw", PW); await A.click("#adm-login button");
    await waitFor(A, () => !document.getElementById("adm").classList.contains("hidden"));
    await A.click('.side a[data-tab="systeme"]');
    ok("Système : carte « Journal des actions sensibles » avec les entrées et l’export CSV", await waitFor(A, () => { const c = document.getElementById("sys-journal"); return c && c.querySelectorAll("tbody tr").length >= 2 && /Campagne modifiée/.test(c.textContent) && /Changement d’étape/.test(c.textContent) && !!c.querySelector('a[href="/api/admin/journal?format=csv"]'); }, 10000));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  mcp.kill();
  console.log(results.join("\n")); console.log("\n" + results.filter(r => r.startsWith("PASS")).length + "/" + results.length + " passed");
  if (results.some(r => !r.startsWith("PASS"))) console.log("\n--- server log ---\n" + log.slice(-1500));
  await browser.close(); srv.kill();
})();
