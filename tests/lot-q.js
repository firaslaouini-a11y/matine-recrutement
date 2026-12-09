// Part 1, lot 1C: the MCP tools of the pipeline v2 — pipeline_overview (read, no personal data), move_stage on the v2
// stages (refused without the recruiter's « Passe », reason for a skip, e-mail only prepared), submit_stage_feedback_draft
// (a draft that counts for nothing until the recruiter validates it; refused with the candidate's name), and with the
// switch off: pipeline tools refused, move_stage as before.
const { spawn } = require("child_process");
const fs = require("fs"), path = require("path"), readline = require("readline");
const { DatabaseSync } = require("node:sqlite");
const APP_DIR = process.argv[2] || path.join(__dirname, ".."), DATA = path.join(__dirname, "lot-q-data");
const PORT = 3135, BASE = `http://localhost:${PORT}`, PW = "MotDePasseTest-2026-long";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 500) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const ENV = { ...process.env, DATA_DIR: DATA, ADMIN_PASSWORD: PW, ADMIN_USER: "recruteur", ANTHROPIC_API_KEY: "", COOKIE_SECURE: "false", PORT: String(PORT), PUBLIC_URL: "https://exemple.test" };
const PII = /Alice|Martin|alice@|Bruno|Durand/;

function startMcp(env) {
  const mcp = spawn(process.execPath, [path.join(APP_DIR, "mcp", "matine-server.mjs")], { cwd: APP_DIR, env: { ...env, MATINE_MCP_LOCAL_APP: APP_DIR } });
  const pending = new Map(); let nextId = 1;
  readline.createInterface({ input: mcp.stdout }).on("line", l => { const m = JSON.parse(l); pending.get(m.id)?.(m); pending.delete(m.id); });
  const rpc = (method, params) => new Promise((res, rej) => { const id = nextId++; pending.set(id, res); mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); setTimeout(() => rej(new Error("timeout " + method)), 30000); });
  const call = async (name, args) => { const r = (await rpc("tools/call", { name, arguments: args })).result; return { err: r.isError, text: r.content[0].text, data: r.structuredContent }; };
  return { mcp, rpc, call };
}

(async () => {
  const { opaqueId } = await import(require("url").pathToFileURL(path.join(APP_DIR, "evaluation.js")).href);
  fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(DATA, { recursive: true });
  let srv = spawn(process.execPath, [path.join(APP_DIR, "server.js")], { cwd: APP_DIR, env: ENV }); await sleep(1500); srv.kill(); await sleep(400);
  const db = new DatabaseSync(path.join(DATA, "recrutement.sqlite"));
  const put = db.prepare("INSERT OR REPLACE INTO docs(path, parent, data, updated) VALUES(?, ?, ?, ?)"), doc = (p, d) => put.run(p, p.split("/").slice(0, -1).join("/"), JSON.stringify(d), Date.now());
  doc("campagnes/campQ", { titre: "Consultant CDI", typeContrat: "cdi", active: true });
  const U1 = "a1".repeat(16), U2 = "b2".repeat(16), K1 = U1 + "__campQ", K2 = U2 + "__campQ";
  doc(`dossiers/${U1}/c/campQ`, { uid: U1, campagneId: "campQ", statut: "termine", prenom: "Alice", nom: "Martin", email: "alice@example.org", termineAt: new Date().toISOString() });
  doc(`dossiers/${U2}/c/campQ`, { uid: U2, campagneId: "campQ", statut: "termine", prenom: "Bruno", nom: "Durand", email: "bruno@example.org", termineAt: new Date().toISOString() });
  db.close();
  const I1 = opaqueId(K1, PW), I2 = opaqueId(K2, PW);

  // ---- switch OFF: the pipeline tools refuse, move_stage works as before (stage number)
  let M = startMcp(ENV);
  try {
    await M.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
    const tools = (await M.rpc("tools/list", {})).result.tools;
    ok("21 outils, dont pipeline_overview (lecture) et submit_stage_feedback_draft (écriture)", tools.length === 21 && tools.find(t => t.name === "pipeline_overview").annotations.readOnlyHint === true && tools.find(t => t.name === "submit_stage_feedback_draft").annotations.readOnlyHint === false);
    const r = await M.call("pipeline_overview", {});
    ok("interrupteur désactivé : pipeline_overview refusé en clair", r.err && /pas activé/.test(r.text), r.text);
    const m = await M.call("move_stage", { id: I2, stage: 1 });
    ok("interrupteur désactivé : move_stage par numéro, comme avant", !m.err && m.data.etape === "Entretien manager", m.text);
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  M.mcp.kill();

  // ---- switch ON
  const ENV2 = { ...ENV, PIPELINE_V2_ENABLED: "true" };
  srv = spawn(process.execPath, [path.join(APP_DIR, "server.js")], { cwd: APP_DIR, env: ENV2 }); await sleep(1500);
  M = startMcp(ENV2);
  try {
    const lg = await fetch(BASE + "/api/login", { method: "POST", headers: { "content-type": "application/json", "x-mc": "1" }, body: JSON.stringify({ user: "recruteur", password: PW }) });
    const H = { cookie: lg.headers.get("set-cookie").split(";")[0], "content-type": "application/json", "x-mc": "1" };
    const api = async (p, m = "GET", b) => (await fetch(BASE + p, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined })).json();
    await M.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });

    let o = await M.call("pipeline_overview", {});
    ok("pipeline_overview : dossiers par étape avec identifiants opaques (le dossier déplacé interrupteur désactivé est repris en Entretien manager)", !o.err && o.data.dossiers.length === 2 && o.data.dossiers.every(d => /^d_[a-f0-9]{20}$/.test(d.id)) && o.data.parEtape["Évaluation"] === 1 && o.data.parEtape["Entretien manager"] === 1, o.text);
    ok("pipeline_overview : aucune donnée personnelle", !PII.test(o.text), o.text.match(PII)?.[0]);

    let m = await M.call("move_stage", { id: I1, stage: "entretien_rh" });
    ok("move_stage refusé sans la décision « Passe » du recruteur", m.err && /Passe/.test(m.text), m.text);
    m = await M.call("move_stage", { id: I1, stage: "inexistante" });
    ok("move_stage : étape inconnue refusée avec la liste des étapes", m.err && /entretien_rh/.test(m.text), m.text);
    await api("/api/admin/pipeline/decision", "POST", { key: K1, etape: "evaluation", decision: "passe" });
    m = await M.call("move_stage", { id: I1, stage: "entretien_rh" });
    ok("après « Passe » du recruteur : move_stage fait avancer en Entretien RH", !m.err && m.data.etape === "Entretien RH" && /jamais envoyé/.test(m.data.emailPrepare), m.text);
    let E = await api("/api/admin/emails?statut=brouillon");
    ok("l’e-mail au candidat est seulement préparé (file « E-mails à envoyer »)", E.emails.length === 1 && E.emails[0].statut === "brouillon", JSON.stringify(E).slice(0, 300));
    m = await M.call("move_stage", { id: I2, stage: "non_retenu", motif: "Profil trop junior pour le poste" });
    ok("non_retenu par Claude : toujours refusé (décision du recruteur dans l’ATS)", m.err && /recruteur/.test(m.text), m.text);
    m = await M.call("move_stage", { id: I1, stage: "entretien_partner", motif: "manager non requis" });
    ok("saut d’étape par Claude : refusé, même avec un motif", m.err && /une étape/.test(m.text), m.text);
    m = await M.call("move_stage", { id: I1, stage: "evaluation", motif: "à revoir" });
    ok("retour en arrière par Claude : refusé", m.err && /une étape/.test(m.text), m.text);
    m = await M.call("move_stage", { id: I1, stage: "entretien_manager" });
    ok("étape suivante sans nouveau « Passe » (l’ancien ne compte plus) : refusé", m.err && /Passe/.test(m.text), m.text);
    await api("/api/admin/pipeline/decision", "POST", { key: K2, etape: "entretien_manager", decision: "ne_passe_pas", motif: "Profil trop junior pour le poste" });
    const D2 = await api("/api/admin/pipeline/dossier?key=" + K2);
    ok("non retenu par le recruteur : motif dans l’historique, au nom du recruteur", D2.historique.some(h => h.to_etape === "non_retenu" && /junior/.test(h.motif) && h.par === "recruteur"), JSON.stringify(D2.historique));

    // feedback drafts
    const base = { id: I1, etape: "entretien_rh", intervieweur: "RH Une", date: "2026-12-05", mode: "teams", notes: { motivation: 4, communication: 4, conditions: 3, valeurs: 4 }, forts: "Le candidat structure bien ses réponses.", decision: "passe" };
    let f = await M.call("submit_stage_feedback_draft", { ...base, forts: "Alice structure bien ses réponses." });
    ok("brouillon refusé s’il contient le nom du candidat", f.err && /nom ou les coordonnées/.test(f.text), f.text);
    f = await M.call("submit_stage_feedback_draft", { ...base, notes: { motivation: 4 } });
    ok("brouillon refusé si une note de la grille manque", f.err && /note de 1 à 5/.test(f.text), f.text);
    f = await M.call("submit_stage_feedback_draft", base);
    ok("brouillon enregistré « à valider »", !f.err && f.data.statut === "brouillon à valider", f.text);
    let D1 = await api("/api/admin/pipeline/dossier?key=" + K1);
    const dr = D1.feedback.find(x => x.brouillon);
    ok("le brouillon est sur la fiche, marqué brouillon, source « brouillon Claude »", dr && dr.source === "brouillon Claude" && dr.auteur === "Claude Code (MCP)", JSON.stringify(D1.feedback));
    o = await M.call("pipeline_overview", {});
    const row = o.data.dossiers.find(d => d.id === I1);
    ok("le brouillon ne compte pas comme feedback reçu (brouillonsAValider = 1, feedbacksRecus = 0)", row.brouillonsAValider === 1 && row.entretien.feedbacksRecus.length === 0, JSON.stringify(row));
    // a validated feedback already there must NOT be replaced by a later draft
    await api("/api/admin/pipeline/feedback", "POST", { key: K1, etape: "entretien_rh", intervieweur: "RH Deux", date: "2026-12-05", mode: "presentiel", notes: base.notes, decision: "passe" });
    await M.call("submit_stage_feedback_draft", { ...base, intervieweur: "RH Deux", decision: "en_attente", motif: "À revoir avec le manager" });
    D1 = await api("/api/admin/pipeline/dossier?key=" + K1);
    const rh2 = D1.feedback.filter(x => x.intervieweur === "RH Deux");
    ok("un brouillon ne remplace jamais un feedback déjà validé", rh2.length === 2 && rh2.some(x => !x.brouillon && !x.remplace_par) && rh2.some(x => x.brouillon), JSON.stringify(rh2.map(x => [x.version, x.brouillon, x.remplace_par])));
    // the recruiter validates the first draft: the draft is replaced by the validated version
    await api("/api/admin/pipeline/feedback", "POST", { key: K1, etape: "entretien_rh", intervieweur: "RH Une", date: "2026-12-05", mode: "teams", notes: base.notes, forts: "Structure bien ses réponses.", decision: "passe", brouillonId: dr.id });
    D1 = await api("/api/admin/pipeline/dossier?key=" + K1);
    const rh1 = D1.feedback.filter(x => x.intervieweur === "RH Une");
    ok("validation par le recruteur : le brouillon est remplacé par la version validée", rh1.length === 2 && rh1.find(x => x.brouillon).remplace_par === rh1.find(x => !x.brouillon).id, JSON.stringify(rh1.map(x => [x.id, x.brouillon, x.remplace_par])));
    const J = await api("/api/admin/journal");
    const jt = JSON.stringify(J);
    ok("journal : déplacements et brouillons au nom de « Claude Code (MCP) », sans nom de candidat", /submit_stage_feedback_draft/.test(jt) && /pipeline_etape/.test(jt) && !PII.test(jt), jt.slice(0, 400));
    o = await M.call("pipeline_overview", {});
    ok("pipeline_overview final sans donnée personnelle", !PII.test(o.text));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  M.mcp.kill(); srv.kill();
  console.log(results.join("\n")); console.log("\n" + results.filter(r => r.startsWith("PASS")).length + "/" + results.length + " passed");
})();
