// v3 lot D: reasoning-test bank (≥ 40 questions, 6 drawn per candidate, balanced, keys server-side, per-question
// statistics) and richer follow-ups (notions with equivalents, 2-3 variants drawn at random, bank per question).
const puppeteer = require("puppeteer-core");
const { spawn, spawnSync } = require("child_process");
const fs = require("fs"), path = require("path");
const { DatabaseSync } = require("node:sqlite");
const APP_DIR = process.argv[2] || path.join(__dirname, ".."), DATA = path.join(__dirname, "lot-l-data");
const PORT = 3130, BASE = `http://localhost:${PORT}/`, PW = "MotDePasseTest-2026-long";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 600) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const ENV = { ...process.env, DATA_DIR: DATA, ADMIN_PASSWORD: PW, ADMIN_USER: "recruteur", ANTHROPIC_API_KEY: "", COOKIE_SECURE: "false" };
const url = (f) => require("url").pathToFileURL(path.join(APP_DIR, f)).href;

(async () => {
  /* ---------- the bank file */
  const bank = JSON.parse(fs.readFileSync(path.join(APP_DIR, "banques", "logique.json"), "utf8")).items;
  const byCat = (c) => bank.filter(x => x.cat === c);
  ok("banque : au moins 40 questions", bank.length >= 40, bank.length);
  ok("banque : 4 types, chacun ≥ 10 questions aux 2 niveaux", ["S", "N", "P", "V"].every(c => byCat(c).length >= 10 && byCat(c).some(x => x.lvl === 1) && byCat(c).some(x => x.lvl === 2)), ["S", "N", "P", "V"].map(c => c + byCat(c).length).join(" "));
  ok("banque : identifiants et énoncés uniques, 4 réponses distinctes, clé valide", new Set(bank.map(x => x.id)).size === bank.length && new Set(bank.map(x => x.q + x.o.join())).size === bank.length && bank.every(x => x.o.length === 4 && new Set(x.o).size === 4 && Number.isInteger(x.r) && x.r >= 0 && x.r < 4 && /^[SNPV]\d+$/.test(x.id)));

  /* ---------- follow-ups */
  await import(url("relances.js"));
  const R = globalThis.Relances || require(path.join(APP_DIR, "relances.js"));
  const rb = JSON.parse(fs.readFileSync(path.join(APP_DIR, "banques", "relances.json"), "utf8"));
  const html = fs.readFileSync(path.join(APP_DIR, "Matine Consulting · Recrutement IA.html"), "utf8");
  ok("relances : 2 à 3 variantes par règle", Object.entries(rb.textes).every(([, v]) => Array.isArray(v) && v.length >= 2 && v.length <= 3), Object.entries(rb.textes).filter(([, v]) => !Array.isArray(v) || v.length < 2).map(([k]) => k).join(","));
  const missingQ = Object.keys(rb.questions).filter(q => !html.includes(q.replace(/’/g, "’")));
  ok("relances : chaque entrée de la banque correspond à une question des modèles (texte exact)", !missingQ.length, missingQ.join(" | "));
  ok("relances : textes génériques (jamais de prénom)", [...Object.values(rb.textes), ...Object.values(rb.questions).map(e => e.relance)].flat().every(t => typeof t === "string" && !/prénom|prenom|\{(?!mots\})/i.test(t)));
  const LONG = "J’ai mené une étude complète pendant mon stage au sein de l’équipe de conseil avec plusieurs entretiens et une analyse détaillée des données disponibles pour le client";
  const seen = new Set(); for (let i = 0; i < 12; i++) seen.add(R.decide({ question: "Présentez un projet.", reponse: "Trop court.", langue: "fr", config: { textes: rb.textes }, rand: () => (i % 3) / 3 }).texte);
  ok("relances : variantes tirées au hasard (3 textes différents)", seen.size === 3, [...seen].join(" | "));
  const Q = "Un client vous demande de réduire ses coûts de quinze pour cent en un an. Comment structurez-vous votre approche, et par quoi commencez-vous ?";
  const N = R.notionsOf(null, rb.questions[Q]);
  const withSyn = R.decide({ question: Q, reponse: LONG + " je commencerais par un état des lieux des postes de coûts, puis les leviers achats, une feuille de route et le suivi des k p i chaque mois", langue: "fr", motsCles: N.mots, relanceCiblee: N.relance, config: { textes: rb.textes } });
  ok("relances : synonymes et erreur de dictée reconnus (« état des lieux », « k p i ») → pas de relance", withSyn === null, JSON.stringify(withSyn));
  const without = R.decide({ question: Q, reponse: LONG + " il faut surtout bien communiquer avec le client et rester motivé tout au long de la mission", langue: "fr", motsCles: N.mots, relanceCiblee: N.relance, config: { textes: rb.textes }, rand: () => 0.99 });
  ok("relances : notions absentes → relance ciblée de la banque (variante)", without?.regle === "motsCles" && rb.questions[Q].relance.includes(without.texte), JSON.stringify(without));
  const camp = R.notionsOf({ mots: ["Excel"], synonymes: { Excel: ["tableur"] }, relance: ["Variante A ?", "Variante B ?"] }, rb.questions[Q]);
  ok("relances : les mots-clés de la campagne priment sur la banque (avec leurs équivalents)", camp.mots.length === 1 && camp.mots[0].join() === "Excel,tableur" && camp.relance.length === 2);
  const enAns = R.decide({ question: "Describe a project you led: the objective, your role, and the result.", reponse: "The objective was to reduce delays for the client. I led a team of three analysts and we delivered a dashboard that reduced processing time by twenty percent over the year", langue: "en", motsCles: R.notionsOf(null, rb.questions["Describe a project you led: the objective, your role, and the result."]).mots, config: { textes: rb.textes } });
  ok("relances : réponse anglaise complète → pas de relance", enAns === null, JSON.stringify(enAns));

  /* ---------- campaign setting: excluded questions */
  const { applyPatch } = await import(url("campaign-config.js"));
  ok("campagne : testExclues validé (identifiants de questions)", applyPatch({}, { testExclues: ["S1", "N10"] }).next?.testExclues.length === 2 && applyPatch({}, { testExclues: ["x; drop"] }).errors.length === 1);

  /* ---------- migration 006: keys added, existing ones never changed */
  const { MIGRATIONS } = await import(url("migrations.js"));
  const mdb = new DatabaseSync(":memory:");
  mdb.exec("CREATE TABLE docs (path TEXT PRIMARY KEY, parent TEXT NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL)");
  mdb.prepare("INSERT INTO docs VALUES('config/logique', 'config', ?, 0)").run(JSON.stringify({ cles: { S1: 3 } }));
  MIGRATIONS.find(m => m.id === "006-banque-logique").up(mdb); MIGRATIONS.find(m => m.id === "006-banque-logique").up(mdb);
  const cl = JSON.parse(mdb.prepare("SELECT data FROM docs WHERE path = 'config/logique'").get().data).cles;
  ok("migration 006 : toutes les clés présentes, une clé existante jamais modifiée, rejouable", Object.keys(cl).length === bank.length && cl.S1 === 3 && typeof cl.S7 === "number" && typeof cl.V11 === "number");
  /* version 3: the right answer spread over the 4 positions; migration 007 converts keys, answers and draws */
  ok("banque v3 : bonne réponse répartie (11 fois à chaque position)", [0, 1, 2, 3].every(p => bank.filter(x => x.r === p).length === 11), [0, 1, 2, 3].map(p => bank.filter(x => x.r === p).length).join("/"));
  {
    const { scoreLogic } = await import(url("scoring.js"));
    const m7 = MIGRATIONS.find(m => m.id === "007-banque-logique-ordre");
    const OLD = { S1: 1, N1: 1, P1: 2, V2: 3, S6: 0, V11: 3 }; // keys in the order of version 2
    const d7 = new DatabaseSync(":memory:");
    d7.exec("CREATE TABLE docs (path TEXT PRIMARY KEY, parent TEXT NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL)");
    const ins = d7.prepare("INSERT INTO docs VALUES(?, ?, ?, 0)");
    ins.run("config/logique", "config", JSON.stringify({ cles: OLD }));
    const ancien = { logique: { reponses: [{ id: "S1", choix: 1 }, { id: "N1", choix: 0 }, { id: "P1", choix: 2 }, { id: "V2", choix: 3 }] } };
    const tire = { ltServeur: { items: [{ id: "S6", perm: [3, 0, 1, 2] }, { id: "V11", perm: [2, 3, 0, 1] }] }, logique: { reponses: [{ id: "S6", choix: 1 }, { id: "V11", choix: 0 }] } };
    ins.run("dossiers/a/c/x", "dossiers/a/c", JSON.stringify(ancien)); ins.run("dossiers/b/c/x", "dossiers/b/c", JSON.stringify(tire));
    const sc = () => { const k = JSON.parse(d7.prepare("SELECT data FROM docs WHERE path = 'config/logique'").get().data).cles; return ["a", "b"].map(u => { const d = JSON.parse(d7.prepare("SELECT data FROM docs WHERE path = ?").get(`dossiers/${u}/c/x`).data); return scoreLogic(d.logique, k, d.ltServeur).bonnes; }); };
    const before = sc(); m7.up(d7); const after = sc(); m7.up(d7); const again = sc();
    const k3 = JSON.parse(d7.prepare("SELECT data FROM docs WHERE path = 'config/logique'").get().data);
    ok("migration 007 : mêmes scores avant et après (anciens dossiers et tirages serveur), rejouable", JSON.stringify(before) === "[3,1]" && JSON.stringify(after) === JSON.stringify(before) && JSON.stringify(again) === JSON.stringify(before) && k3.banqueVersion === 3 && k3.cles.S1 === bank.find(x => x.id === "S1").r && k3.cles.V2 === bank.find(x => x.id === "V2").r, JSON.stringify({ before, after, again, k3 }));
  }

  /* ---------- server: public bank without keys; statistics per question */
  fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(DATA, { recursive: true });
  let srv = spawn(process.execPath, [path.join(APP_DIR, "server.js")], { cwd: APP_DIR, env: { ...ENV, PORT: String(PORT) } });
  await sleep(1500); srv.kill(); await sleep(400);
  const db = new DatabaseSync(path.join(DATA, "recrutement.sqlite"));
  const put = db.prepare("INSERT OR REPLACE INTO docs(path, parent, data, updated) VALUES(?, ?, ?, ?)");
  const doc = (p, d) => put.run(p, p.split("/").slice(0, -1).join("/"), JSON.stringify(d), Date.now());
  const keysInDb = JSON.parse(db.prepare("SELECT data FROM docs WHERE path = 'config/logique'").get()?.data || "{}").cles || {};
  ok("démarrage : les clés de la banque sont en base (config/logique)", Object.keys(keysInDb).length === bank.length);
  doc("campagnes/campL", { titre: "PFE L", typeContrat: "stage_pfe", active: true, testExclues: ["S1", "S2", "S3", "S7"] });
  const key = Object.fromEntries(bank.map(x => [x.id, x.r]));
  // 60 Bac+5 candidates who will start the test (draw by the server)
  const DRAW = Array.from({ length: 60 }, (_, i) => (i + 16).toString(16).padStart(2, "0").repeat(16));
  DRAW.forEach(u => { doc(`dossiers/${u}/c/campL`, { uid: u, campagneId: "campL", statut: "entretien", niveau: "bac5" }); doc(`dossiers/${u}`, { etats: { campL: "entretien" } }); });
  for (let i = 0; i < 6; i++) {
    const uid = String(i).repeat(32).slice(0, 32).replace(/\d/g, d => "abcdef"[d % 6]);
    doc(`dossiers/${uid}/c/campL`, { uid, campagneId: "campL", statut: "termine", prenom: "Zorglub" + i, termineAt: new Date().toISOString(),
      logique: { at: new Date().toISOString(), reponses: [{ id: "S8", choix: key.S8, sec: 20 }, { id: "N11", choix: (key.N11 + 1) % 4, sec: 70 }, { id: "P9", choix: i % 2 ? key.P9 : null, sec: 75 }] } });
  }
  db.close();
  srv = spawn(process.execPath, [path.join(APP_DIR, "server.js")], { cwd: APP_DIR, env: { ...ENV, PORT: String(PORT) } });
  await sleep(1500);
  const browser = await puppeteer.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: "new", args: ["--no-sandbox"] });
  try {
    const pub = await (await fetch(BASE + "api/banques/logique")).json();
    ok("API : banque publique complète, SANS les clés de correction", pub.items.length === bank.length && pub.items.every(x => !("r" in x)) && !/"r":/.test(JSON.stringify(pub)));
    const st = spawnSync(process.execPath, [path.join(APP_DIR, "scripts", "mcp-remote.js"), "logic-stats", "--campaign", "campL"], { cwd: APP_DIR, env: ENV, encoding: "utf8" });
    const S = Object.fromEntries((JSON.parse(st.stdout || "{}").parQuestion || []).map(r => [r.id, r]));
    ok("statistiques : taux de réussite, sans réponse, temps moyen par question", S.S8?.posee === 6 && S.S8.tauxReussite === 100 && S.P9?.sansReponse === 3 && S.N11?.tempsMoyenSec === 70, st.stdout.slice(0, 300) || st.stderr);
    ok("statistiques : « trop facile » et « trop difficile » signalés", S.S8.alertes.includes("trop facile") && S.N11.alertes.includes("trop difficile") && !S.P9.alertes.length, JSON.stringify([S.S8, S.N11, S.P9]));
    ok("statistiques : aucune donnée personnelle", !/Zorglub|"prenom"/.test(st.stdout));

    /* the server draws: 6 balanced questions from the full bank, the campaign's exclusions never drawn */
    const draws = [];
    for (const u of DRAW) {
      const r = await fetch(BASE + "api/lt/start", { method: "POST", headers: { cookie: "mc_id=" + u, "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ camp: "campL" }) });
      draws.push(((await r.json()).items || []).map(x => ({ id: x.id, cat: x.cat, lvl: x.lvl, r: x.r })));
    }
    ok("tirage : toujours 6 questions", draws.every(d => d.length === 6));
    ok("tirage : équilibré (chaque type 1 à 2 fois)", draws.every(d => ["S", "N", "P", "V"].every(c => { const n = d.filter(x => x.cat === c).length; return n >= 1 && n <= 2; })));
    ok("tirage : questions exclues par la campagne jamais tirées", draws.every(d => !d.some(x => ["S1", "S2", "S3", "S7"].includes(x.id))));
    const used = new Set(draws.flat().map(x => x.id));
    ok("tirage : toute la banque est utilisée (nouvelles questions comprises)", used.size >= 30 && [...used].some(id => /^[SNPV](7|8|9|10|11)$/.test(id)), used.size);
    ok("tirage : niveau avancé pour un Bac+5 (2/3 de niveau 2)", draws.every(d => d.filter(x => x.lvl === 2).length === 4));
    ok("questions servies : aucune clé de correction", draws.flat().every(x => x.r === undefined));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  console.log(results.join("\n")); console.log("\n" + results.filter(r => r.startsWith("PASS")).length + "/" + results.length + " passed");
  await browser.close(); srv.kill();
})();
