#!/usr/bin/env node
/* MCP server "matine-recrutement" — runs on the recruiter's PC, started by Claude Code (stdio, see .mcp.json).
   It only ever runs the platform's own scripts on the server, over the SSH alias "matine-prod":
     scripts/eval-export.js, scripts/eval-import.js (batch evaluation) and scripts/mcp-remote.js (stats, status…).
   No API key, no Claude subscription and no candidate data are stored anywhere by this server; applications are
   designated by opaque ids (d_…) and every export is anonymised on the server side.
   Read tools carry readOnlyHint; write tools (submit_evaluation, move_stage) are left to the user's confirmation
   in Claude Code (see .claude/settings.json).
   Tests: MATINE_MCP_LOCAL_APP=<app folder> runs the scripts locally with node instead of SSH. */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import readline from "node:readline";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const HOST = process.env.MATINE_SSH_HOST || "matine-prod", APP = process.env.MATINE_APP_DIR || "recrutement";
const LOCAL = process.env.MATINE_MCP_LOCAL_APP || "";
const { validateEvaluation } = await import(pathToFileURL(path.join(ROOT, "evaluation.js")).href);
const VERSION = "1.0.0", PROTOCOL = "2025-06-18";

// runs one platform script on the server (or locally in tests); arguments are validated before, never free text
function remote(script, args = [], input) {
  const safe = args.every(a => /^[A-Za-z0-9_.:-]{1,64}$/.test(String(a)));
  if (!safe) return { ok: false, error: "argument refusé" };
  const r = LOCAL
    ? spawnSync(process.execPath, [path.join(LOCAL, "scripts", script), ...args.map(String)], { cwd: LOCAL, input, encoding: "utf8", maxBuffer: 64 << 20, env: process.env })
    : spawnSync("ssh", ["-o", "BatchMode=yes", HOST, `cd ${APP} && node scripts/${script} ${args.join(" ")}`], { input, encoding: "utf8", maxBuffer: 64 << 20 });
  if (r.error) return { ok: false, error: r.error.message };
  return r.status === 0 ? { ok: true, stdout: r.stdout } : { ok: false, error: (r.stderr || r.stdout || "échec").trim(), code: r.status };
}
const asJson = (r) => { if (!r.ok) return r; try { return { ok: true, data: JSON.parse(r.stdout) }; } catch { return { ok: false, error: "réponse illisible du serveur" }; } };

const TOOLS = [
  { name: "list_pending_evaluations", title: "Dossiers à évaluer",
    description: "Liste les candidatures terminées et pas encore évaluées, ANONYMISÉES (ni nom, ni e-mail, ni téléphone, ni photo ; désignées par un identifiant opaque d_…), avec leur grille d’évaluation, leurs réponses, le test et les signaux d’intégrité. À évaluer selon prompts/evaluation.md.",
    inputSchema: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 20, default: 10 }, campaign: { type: "string", description: "identifiant de campagne (facultatif)" } }, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: ({ limit = 10, campaign }) => asJson(remote("eval-export.js", ["--limit", Math.min(20, Math.max(1, limit | 0)), ...(campaign ? ["--campaign", campaign] : [])])) },
  { name: "submit_evaluation", title: "Enregistrer une évaluation",
    description: "Enregistre l’évaluation d’UN dossier sur la plateforme, avec le statut « IA, à valider ». Le résultat est vérifié contre le schéma strict (score 0-100, une note 1-5 par critère de la grille, forts, vigilance, recommandation rec|rev|np, analyse) avant l’envoi. Ne remplace jamais une évaluation existante.",
    inputSchema: { type: "object", required: ["id", "result"], properties: { id: { type: "string", pattern: "^d_[a-f0-9]{20}$" }, result: { type: "object", description: "le résultat au format de prompts/evaluation.md" } }, additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: ({ id, result }) => {
      if (!/^d_[a-f0-9]{20}$/.test(id || "")) return { ok: false, error: "identifiant invalide" };
      const exp = asJson(remote("eval-export.js", ["--limit", 50]));
      const grille = exp.ok ? exp.data.dossiers.find(d => d.id === id)?.grille : null;
      if (!grille) return { ok: false, error: exp.ok ? "dossier introuvable parmi ceux à évaluer (déjà évalué ?)" : exp.error };
      const errs = validateEvaluation({ ...result, id }, grille);
      if (errs.length) return { ok: false, error: "non conforme au schéma (rien n’a été envoyé) :\n- " + errs.join("\n- ") };
      const r = remote("eval-import.js", [id], JSON.stringify({ ...result, id }));
      return r.ok ? { ok: true, data: { enregistre: id, statut: "IA, à valider" } } : r;
    } },
  { name: "campaign_stats", title: "Statistiques des campagnes",
    description: "Entonnoir par campagne (statuts, étapes du recrutement), évaluations (à évaluer, IA à valider, validées), oral/écrit, score moyen, et la liste des dossiers terminés (identifiant opaque, score, recommandation, étape). Aucune donnée personnelle.",
    inputSchema: { type: "object", properties: { campaign: { type: "string" } }, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: ({ campaign }) => asJson(remote("mcp-remote.js", ["stats", ...(campaign ? ["--campaign", campaign] : [])])) },
  { name: "system_status", title: "État du système",
    description: "Version en ligne, stockage, dernière sauvegarde, entretiens oraux du jour / plafond, erreurs et e-mails en erreur des 24 h, candidatures à anonymiser.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: () => asJson(remote("mcp-remote.js", ["status"])) },
  { name: "oral_diagnostics", title: "Diagnostic de l’oral",
    description: "Pour chaque entretien récent : mode effectif (oral/écrit) et raison d’un passage à l’écrit, navigateur, résultat de l’installation de la reconnaissance vocale locale, réponses dictées/tapées, réponses très courtes, redémarrages et erreurs du moteur. Compteurs seulement, aucun texte.",
    inputSchema: { type: "object", properties: { days: { type: "integer", minimum: 1, maximum: 60, default: 7 } }, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: ({ days = 7 }) => asJson(remote("mcp-remote.js", ["oral-diag", "--days", Math.min(60, Math.max(1, days | 0))])) },
  { name: "retention_preview", title: "Anonymisations à venir",
    description: "Candidatures non retenues à anonymiser maintenant et dans les 30 jours (identifiant opaque, campagne, date, vivier).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: () => asJson(remote("mcp-remote.js", ["retention"])) },
  { name: "move_stage", title: "Changer l’étape du recrutement",
    description: "Fait passer un candidat (identifiant opaque) à une étape du recrutement de sa campagne : numéro à partir de 0 (0 = Dossier en cours d’étude, 1 = Entretien manager, 2 = Entretien partner, 3 = Entretien RH… selon la campagne) ou « non_retenu ». Le candidat le voit dans son espace. La décision du recruteur suit (entretien manager planifié, embauché, non retenu).",
    inputSchema: { type: "object", required: ["id", "stage"], properties: { id: { type: "string", pattern: "^d_[a-f0-9]{20}$" }, stage: { oneOf: [{ type: "integer", minimum: 0, maximum: 11 }, { type: "string", enum: ["non_retenu"] }] } }, additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: ({ id, stage }) => asJson(remote("mcp-remote.js", ["move-stage", id, stage])) },
];

/* ---- JSON-RPC 2.0 over stdio, one message per line (MCP stdio transport) */
const send = (m) => process.stdout.write(JSON.stringify(m) + "\n");
const reply = (id, result) => send({ jsonrpc: "2.0", id, result });
const error = (id, code, message) => send({ jsonrpc: "2.0", id, error: { code, message } });
function handle(msg) {
  const { id, method, params } = msg;
  if (method === "initialize") return reply(id, { protocolVersion: params?.protocolVersion || PROTOCOL, capabilities: { tools: { listChanged: false } },
    serverInfo: { name: "matine-recrutement", title: "Matine Recrutement", version: VERSION },
    instructions: "Plateforme de recrutement Matine. Les candidats sont désignés par des identifiants opaques (d_…) ; ne cherche jamais à les identifier. Pour évaluer : list_pending_evaluations, consignes de prompts/evaluation.md, puis submit_evaluation pour chaque dossier. Les évaluations arrivent « IA, à valider » : le recruteur décide." });
  if (method === "ping") return reply(id, {});
  if (method === "tools/list") return reply(id, { tools: TOOLS.map(({ run, ...t }) => t) });
  if (method === "tools/call") {
    const tool = TOOLS.find(t => t.name === params?.name);
    if (!tool) return error(id, -32602, "outil inconnu : " + params?.name);
    let r; try { r = tool.run(params.arguments || {}); } catch (e) { r = { ok: false, error: e.message }; }
    return reply(id, r.ok ? { content: [{ type: "text", text: JSON.stringify(r.data, null, 1) }], structuredContent: r.data, isError: false }
                          : { content: [{ type: "text", text: "Erreur : " + r.error }], isError: true });
  }
  if (id === undefined) return; // notifications (initialized, cancelled…)
  error(id, -32601, "méthode inconnue : " + method);
}
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  let msg; try { msg = JSON.parse(line); } catch { return error(null, -32700, "JSON invalide"); }
  try { handle(msg); } catch (e) { if (msg.id !== undefined) error(msg.id, -32603, e.message); }
});
