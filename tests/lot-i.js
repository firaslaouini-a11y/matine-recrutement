// MCP server "matine-recrutement" (mcp/matine-server.mjs), driven over stdio like Claude Code does, with the platform
// scripts run locally (MATINE_MCP_LOCAL_APP) on a seeded database: protocol, tools, anonymity, schema, writes, safety.
const { spawn, spawnSync } = require("child_process");
const fs = require("fs"), path = require("path"), readline = require("readline");
const { DatabaseSync } = require("node:sqlite");
const APP_DIR = process.argv[2] || path.join(__dirname, ".."), DATA = path.join(__dirname, "lot-i-data"), PW = "MotDePasseTest-2026-long";
const results = []; const ok = (n, c, x) => results.push((c ? "PASS " : "FAIL ") + n + (!c && x !== undefined ? "  → " + String(x).slice(0, 500) : ""));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
(async () => {
  fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(DATA, { recursive: true });
  // schema through one server start, then seed
  const s0 = spawn(process.execPath, [path.join(APP_DIR, "server.js")], { cwd: APP_DIR, env: { ...process.env, PORT: "3127", DATA_DIR: DATA, ADMIN_PASSWORD: PW, ANTHROPIC_API_KEY: "" } });
  await sleep(1500); s0.kill(); await sleep(400);
  const db = new DatabaseSync(path.join(DATA, "recrutement.sqlite"));
  const put = db.prepare("INSERT OR REPLACE INTO docs(path, parent, data, updated) VALUES(?, ?, ?, ?)");
  const doc = (p, d) => put.run(p, p.split("/").slice(0, -1).join("/"), JSON.stringify(d), Date.now());
  doc("campagnes/campI", { titre: "Stage PFE MCP", typeContrat: "stage_pfe", modeEntretien: "oral_obligatoire" });
  const U1 = "e1".repeat(16), U2 = "f2".repeat(16);
  const base = { campagneId: "campI", campagne: "Stage PFE MCP", statut: "termine", email: "x@example.com", tel: "+216 11 222 333", termineAt: new Date().toISOString(),
    integrite: { modeEntretien: "oral", silences: 1 }, entretienMode: { effectif: "oral", at: new Date().toISOString(), diag: { probe: "available", navigateur: "Chrome 157" } } };
  doc(`dossiers/${U1}/c/campI`, { ...base, uid: U1, prenom: "Leila", nom: "Mansour", cvTexte: "Leila Mansour, x@example.com", transcript: [{ who: "ai", text: "Présentez-vous.", part: 1 }, { who: "cand", text: "Je m'appelle Leila Mansour et j'ai fait un stage de conseil en stratégie avec un modèle financier.", part: 1, dicte: true, words: 18, stt: { sessions: 2, restarts: 1 } }] });
  doc(`dossiers/${U1}`, { etats: { campI: "termine" } });
  doc(`dossiers/${U2}/c/campI`, { ...base, uid: U2, prenom: "Omar", nom: "Gharbi", transcript: [{ who: "cand", text: "ok", part: 1, typed: true, words: 1 }], entretienMode: { effectif: "ecrit", raison: "dictee_indisponible", at: new Date().toISOString(), diag: { probe: "downloadable", install: { fr: false } } } });
  doc(`dossiers/${U2}`, { etats: { campI: "termine" } });
  db.close();

  // the MCP server, as Claude Code starts it
  const mcp = spawn(process.execPath, [path.join(APP_DIR, "mcp", "matine-server.mjs")], { cwd: APP_DIR, env: { ...process.env, MATINE_MCP_LOCAL_APP: APP_DIR, DATA_DIR: DATA, ADMIN_PASSWORD: PW } });
  const pending = new Map(); let nextId = 1, stderr = "";
  mcp.stderr.on("data", d => stderr += d);
  readline.createInterface({ input: mcp.stdout }).on("line", l => { const m = JSON.parse(l); pending.get(m.id)?.(m); pending.delete(m.id); });
  const rpc = (method, params) => new Promise((res, rej) => { const id = nextId++; pending.set(id, res); mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); setTimeout(() => rej(new Error("timeout " + method)), 30000); });
  const call = async (name, args) => (await rpc("tools/call", { name, arguments: args })).result;
  try {
    const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    ok("initialize: server info, tools capability, instructions", init.result?.serverInfo?.name === "matine-recrutement" && init.result.capabilities.tools && /identifiants opaques/.test(init.result.instructions), JSON.stringify(init));
    mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
    const list = (await rpc("tools/list", {})).result.tools;
    ok("tools/list: the 23 tools (7 of v1 + 9 of v3 + 2 of the pipeline v2 + odoo_sync_status + 2 of lot 8 + 2 of the reclassification) with input schemas", list.length === 23 && list.every(t => t.inputSchema?.type === "object" && t.description), list.map(t => t.name).join(","));
    ok("read tools marked readOnlyHint, write tools not", list.filter(t => !t.annotations.readOnlyHint).map(t => t.name).sort().join(",") === "campaign_config_update,move_stage,submit_evaluation,submit_questions_draft,submit_stage_feedback_draft,submit_stage_proposal" && ["campaign_stats", "list_pending_evaluations", "oral_diagnostics", "retention_preview", "system_status"].every(n => list.find(t => t.name === n).annotations.readOnlyHint));
    // pending evaluations, anonymised
    let r = await call("list_pending_evaluations", { limit: 5 });
    const txt = r.content[0].text, d1 = r.structuredContent.dossiers.find(d => /stage de conseil/.test(JSON.stringify(d.transcription)));
    ok("list_pending_evaluations: 2 dossiers, anonymised", !r.isError && r.structuredContent.dossiers.length === 2 && !/Leila|Mansour|Omar|Gharbi|@example|222 333/.test(txt), txt.match(/Leila|Mansour|@example|222 333/)?.[0]);
    // submit: schema refused, then accepted
    r = await call("submit_evaluation", { id: d1.id, result: { score: 300 } });
    ok("submit_evaluation: invalid result refused, nothing sent", r.isError && /non conforme/.test(r.content[0].text), r.content[0].text);
    const valid = { score: 71, criteres: d1.grille.map(g => ({ id: g.id, note: 3, justification: "Éléments concrets." })), preuves: d1.grille.map(g => ({ critere: g.id, citation: "stage de conseil en stratégie … modèle financier", source: "reponse" })), forts: ["Stage en conseil"], vigilance: [], recommandation: "rev", analyse: "Profil intéressant." };
    r = await call("submit_evaluation", { id: d1.id, result: { ...valid, preuves: valid.preuves.map((p, i) => i ? p : { ...p, citation: "phrase inventée par le modèle" }) } });
    ok("submit_evaluation: invented quote refused before sending", r.isError && /introuvable mot pour mot/.test(r.content[0].text), r.content[0].text);
    r = await call("submit_evaluation", { id: d1.id, result: valid });
    ok("submit_evaluation: stored « IA, à valider »", !r.isError && r.structuredContent.statut === "IA, à valider", r.content[0].text);
    r = await call("submit_evaluation", { id: d1.id, result: valid });
    ok("submit_evaluation: never overwrites", r.isError, r.content[0].text);
    // stats
    r = await call("campaign_stats", {});
    const st = r.structuredContent?.campagnes?.campI;
    ok("campaign_stats: funnel, evaluation counts, oral/written, opaque ids only", st && st.statuts.termine === 2 && st.evaluation.ia_a_valider === 1 && st.evaluation.a_evaluer === 1 && st.dossiers.length === 2 && st.dossiers.every(x => /^d_/.test(x.id)) && !/Leila|Omar|@example/.test(r.content[0].text), r.content[0].text.slice(0, 400));
    // status
    r = await call("system_status", {});
    ok("system_status: quota, storage, backups, errors, retention", !r.isError && r.structuredContent.entretiensOraux.max === 20 && r.structuredContent.stockage.utiliseMo > 0 && "erreurs24h" in r.structuredContent && "retention" in r.structuredContent, r.content[0].text.slice(0, 300));
    // oral diagnostics
    r = await call("oral_diagnostics", { days: 7 });
    const diag = r.structuredContent?.entretiens || [];
    ok("oral_diagnostics: written fallback and its reason, engine restarts, no text", diag.length === 2 && diag.some(x => x.raisonEcrit === "dictee_indisponible" && x.diagnosticDemarrage?.probe === "downloadable") && diag.some(x => x.redemarragesMoteur === 1) && !/stage de conseil|Leila/.test(r.content[0].text), r.content[0].text.slice(0, 400));
    r = await call("retention_preview", {});
    ok("retention_preview: answers (nothing due today)", !r.isError && Array.isArray(r.structuredContent.maintenant));
    // move stage
    r = await call("move_stage", { id: d1.id, stage: 1 });
    ok("move_stage: candidate moved to « Entretien manager »", !r.isError && r.structuredContent.etape === "Entretien manager", r.content[0].text);
    const db2 = new DatabaseSync(path.join(DATA, "recrutement.sqlite"), { readOnly: true });
    const dd = JSON.parse(db2.prepare("SELECT data FROM docs WHERE path = ?").get(`dossiers/${U1}/c/campI`).data), ev = JSON.parse(db2.prepare("SELECT data FROM docs WHERE path = ?").get(`evaluations/${U1}__campI`).data);
    db2.close();
    ok("move_stage: stage stored, decision follows, evaluation kept", dd.etape?.label === "Entretien manager" && ev.decision?.statut === "Entretien manager planifié" && ev.eval?.statutValidation === "a_valider");
    r = await call("move_stage", { id: d1.id, stage: 42 });
    ok("move_stage: unknown stage refused", r.isError && /étape attendue/.test(r.content[0].text), r.content[0].text);
    // safety
    r = await call("campaign_stats", { campaign: "x; rm -rf ~" });
    ok("arguments with shell characters refused", r.isError && /argument refusé/.test(r.content[0].text), r.content[0].text);
    const unk = await rpc("tools/call", { name: "run_shell", arguments: { cmd: "ls" } });
    ok("unknown tool refused", unk.error?.code === -32602);
    const lg = fs.readFileSync(path.join(DATA, "logs", "app.log"), "utf8");
    ok("journal: MCP actions logged without content", /"event":"mcp_move_stage"/.test(lg) && /"event":"eval_import"/.test(lg) && !/Leila|Mansour/.test(lg));
    ok("no SSH used in local mode, no stderr noise", !/ssh/i.test(stderr), stderr.slice(0, 200));
  } catch (e) { results.push("CRASH " + (e.stack || e)); }
  mcp.kill();
  console.log(results.join("\n")); console.log("\n" + results.filter(r => r.startsWith("PASS")).length + "/" + results.length + " passed");
})();
