#!/usr/bin/env node
/* MCP server "matine-recrutement" — runs on the recruiter's PC, started by Claude Code (stdio, see .mcp.json).
   It only ever runs the platform's own scripts on the server, over the SSH alias "matine-prod":
     scripts/eval-export.js, scripts/eval-import.js (batch evaluation) and scripts/mcp-remote.js (stats, status…).
   No API key, no Claude subscription and no candidate data are stored anywhere by this server; applications are
   designated by opaque ids (d_…) and every export is anonymised on the server side.
   Read tools carry readOnlyHint; write tools (submit_evaluation, move_stage, campaign_config_update) are left to the
   user's confirmation in Claude Code at each call (see .claude/settings.json); each write is journaled on the server.
   v1.1 (v3 lot B): get_dossier, evaluation_agreement, match_vivier, integrity_overview, campaign_config_get/preview/
   update; resources matine://grilles/<campaign>; prompt "evaluation".
   v1.3 (synchronisation Odoo): odoo_sync_status (read only, no personal data). v1.2 (pipeline v2, part 1 lot 1C): pipeline_overview, submit_stage_feedback_draft (a draft the recruiter validates),
   move_stage on the v2 stages (refused without the recruiter's « Passe »).
   Tests: MATINE_MCP_LOCAL_APP=<app folder> runs the scripts locally with node instead of SSH. */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import readline from "node:readline";
import fs from "node:fs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const HOST = process.env.MATINE_SSH_HOST || "matine-prod", APP = process.env.MATINE_APP_DIR || "recrutement";
const LOCAL = process.env.MATINE_MCP_LOCAL_APP || "";
const { validateEvaluation, verifyQuotes } = await import(pathToFileURL(path.join(ROOT, "evaluation.js")).href);
const VERSION = "1.5.0", PROTOCOL = "2025-06-18";

// runs one platform script on the server (or locally in tests); arguments are validated before, never free text
// a value coming from Claude (campaign id, opaque id…) must start with a letter or a digit: never read as an option
const VALUE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;
function remote(script, args = [], input) {
  // options are added by this server itself and come from a fixed list; the token after an option that takes a value
  // must be a VALUE (« --apply » given as a campaign id must never be read as an option)
  const OPTS = new Set(["--limit", "--campaign", "--days", "--create", "--apply", "--force"]), WITH_VALUE = new Set(["--limit", "--campaign", "--days"]);
  const safe = args.every((a, i) => OPTS.has(String(a)) ? !WITH_VALUE.has(String(a)) || VALUE.test(String(args[i + 1] ?? "")) : VALUE.test(String(a)));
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
    description: "Enregistre l’évaluation d’UN dossier sur la plateforme, avec le statut « IA, à valider ». Le résultat est vérifié contre le schéma strict avant l’envoi : score 0-100, une note 1-5 par critère de la grille, une PREUVE par critère (citation exacte du CV ou d’une réponse, retrouvée mot pour mot, ou « non trouvé »), forts, vigilance, recommandation rec|rev|np (« rev » obligatoire si un critère obligatoire est sans preuve), analyse. Ne remplace jamais une évaluation existante.",
    inputSchema: { type: "object", required: ["id", "result"], properties: { id: { type: "string", pattern: "^d_[a-f0-9]{20}$" }, result: { type: "object", description: "le résultat au format de prompts/evaluation.md" } }, additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: ({ id, result }) => {
      if (!/^d_[a-f0-9]{20}$/.test(id || "")) return { ok: false, error: "identifiant invalide" };
      const exp = asJson(remote("eval-export.js", ["--limit", 50]));
      const dossier = exp.ok ? exp.data.dossiers.find(d => d.id === id) : null, grille = dossier?.grille;
      if (!grille) return { ok: false, error: exp.ok ? "dossier introuvable parmi ceux à évaluer (déjà évalué ?)" : exp.error };
      const errs = validateEvaluation({ ...result, id }, grille);
      if (!errs.length) errs.push(...verifyQuotes(result, dossier)); // each quote must be found word for word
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
    description: "Fait passer un candidat (identifiant opaque) à une autre étape du recrutement. PIPELINE v2 (si activé, voir pipeline_overview) : « stage » = l’identifiant de l’étape SUIVANTE seulement (entretien_rh, entretien_manager, entretien_partner, proposition, embauche) ; REFUSÉ tant que le recruteur n’a pas pris la décision « Passe » sur l’étape actuelle dans l’ATS (Claude ne prend jamais cette décision). « Non retenu », sauter une étape, revenir en arrière ou placer un dossier « à décider » se font uniquement par le recruteur dans l’ATS. L’e-mail au candidat est seulement PRÉPARÉ (file « E-mails à envoyer »), jamais envoyé. Sans pipeline v2 : numéro d’étape à partir de 0 ou « non_retenu ». Le candidat voit l’étape dans son espace.",
    inputSchema: { type: "object", required: ["id", "stage"], properties: { id: { type: "string", pattern: "^d_[a-f0-9]{20}$" }, stage: { oneOf: [{ type: "integer", minimum: 0, maximum: 11 }, { type: "string", pattern: "^[a-z_]{2,30}$" }] }, motif: { type: "string", maxLength: 500, description: "raison (étape sautée, retour en arrière, non retenu)" } }, additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: ({ id, stage, motif }) => asJson(remote("mcp-remote.js", ["move-stage", id, stage], JSON.stringify({ motif: motif ? String(motif).slice(0, 500) : undefined }))) },
  /* ---- pipeline v2 (part 1, lot 1C) */
  { name: "pipeline_overview", title: "Vue du pipeline de recrutement",
    description: "Pipeline v2 : nombre de candidats par étape (Nouveau → Embauché, Non retenu), et pour chaque dossier (identifiant opaque) : étape, jours dans l’étape, décision du recruteur, intervieweurs assignés, feedbacks reçus et attendus, brouillons à valider ; nombre d’e-mails à envoyer. Aucune donnée personnelle. Erreur si le pipeline v2 n’est pas activé.",
    inputSchema: { type: "object", properties: { campaign_id: { type: "string" } }, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: ({ campaign_id }) => asJson(remote("mcp-remote.js", ["pipeline", ...(campaign_id ? ["--campaign", campaign_id] : [])])) },
  { name: "odoo_sync_status", title: "État de la synchronisation Odoo",
    description: "Synchronisation Odoo → plateforme (lecture seule) : interrupteur, date de mise en service, dernière lecture réussie, dernier problème et alerte (échecs depuis plus de 30 minutes), candidatures reçues (24 h, 7 jours), en attente d’une campagne, CV sans texte lisible, retirées ou supprimées dans Odoo, postes Odoo non reliés (intitulé et nombre). Aucune donnée personnelle ni identifiant de candidat ; Odoo n’est pas interrogé.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: () => asJson(remote("mcp-remote.js", ["odoo-status"])) },
  { name: "submit_stage_feedback_draft", title: "Proposer un brouillon de feedback d’entretien",
    description: "Enregistre un BROUILLON du feedback d’un intervieweur (entretien RH, manager ou partner) pour un candidat (identifiant opaque), par exemple à partir du compte rendu d’une réunion Claude Meetings (skill /synthese-entretien). Le brouillon apparaît sur la fiche du candidat, « brouillon à valider » : il ne compte pour rien (ni décision, ni changement d’étape, ni e-mail) tant que le recruteur ne l’a pas validé ou corrigé. Notes 1 à 5 sur chaque critère de la grille de l’étape (voir get_dossier / campaign_config_get : grillesEntretien, sinon grille par défaut), décision PROPOSÉE (passe, ne_passe_pas, en_attente ; motif si pas « passe »). Jamais le nom ni les coordonnées du candidat dans les textes (refusé) : écrire « le candidat ».",
    inputSchema: { type: "object", required: ["id", "etape", "intervieweur", "date", "mode", "notes", "decision"], additionalProperties: false, properties: {
      id: { type: "string", pattern: "^d_[a-f0-9]{20}$" }, etape: { type: "string", pattern: "^[a-z_]{2,30}$", description: "entretien_rh, entretien_manager, entretien_partner (ou une étape d’entretien propre à la campagne)" },
      intervieweur: { type: "string", minLength: 2, maxLength: 80, description: "la personne qui a mené l’entretien (membre de Matine)" }, date: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
      mode: { type: "string", enum: ["presentiel", "teams", "telephone"] }, notes: { type: "object", additionalProperties: { type: "integer", minimum: 1, maximum: 5 }, description: "{ <id du critère>: 1..5 }" },
      forts: { type: "string", maxLength: 3000 }, vigilance: { type: "string", maxLength: 3000 }, commentaire: { type: "string", maxLength: 3000 },
      decision: { type: "string", enum: ["passe", "ne_passe_pas", "en_attente"] }, motif: { type: "string", maxLength: 500 } } },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: ({ id, ...f }) => asJson(remote("mcp-remote.js", ["feedback-draft", id], JSON.stringify(f))) },
  /* ---- v1.4 (lot 8): personalised interview questions prepared BEFORE the interview, validated by the recruiter */
  { name: "list_questions_to_prepare", title: "Dossiers dont l’entretien est à préparer",
    description: "Candidatures dont l’entretien avec Lina n’a pas commencé (reçues d’Odoo : avis « éligible » validé), ANONYMISÉES (identifiant opaque d_…) : CV anonymisé, questionnaire, profil, questions que Lina pose déjà, questions tirées du CV prévues par défaut. Pour la commande /preparer-questions. Exige QUESTIONS_PERSO_ENABLED.",
    inputSchema: { type: "object", properties: { campaign: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 20, default: 10 }, inclure_brouillons: { type: "boolean", default: false, description: "inclure les dossiers qui ont déjà un brouillon à valider (pour le remplacer)" } }, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: ({ campaign, limit = 10, inclure_brouillons }) => asJson(remote("mcp-remote.js", ["questions-list", "--limit", Math.min(20, Math.max(1, limit | 0)), ...(campaign ? ["--campaign", campaign] : []), ...(inclure_brouillons ? ["--force"] : [])])) },
  { name: "submit_questions_draft", title: "Proposer des questions personnalisées",
    description: "Enregistre un BROUILLON de 3 à 5 questions personnalisées pour l’entretien d’UN candidat (identifiant opaque). Rien n’est posé au candidat tant que le recruteur ne l’a pas validé sur la fiche (carte « Questions personnalisées de l’entretien »). Chaque question : q (15 à 300 caractères, en français, ouverte, liée à un élément précis du CV ou du questionnaire), mots (3 à 6 mots-clés attendus dans une bonne réponse), relance (facultative). Refusé si le texte contient le nom ou les coordonnées du candidat, si l’entretien a commencé ou si le recruteur a déjà validé ou retiré les questions.",
    inputSchema: { type: "object", required: ["id", "items"], additionalProperties: false, properties: {
      id: { type: "string", pattern: "^d_[a-f0-9]{20}$" },
      items: { type: "array", minItems: 3, maxItems: 5, items: { type: "object", required: ["q"], additionalProperties: false, properties: { q: { type: "string", minLength: 15, maxLength: 300 }, mots: { type: "array", maxItems: 12, items: { type: "string", maxLength: 40 } }, relance: { type: "string", maxLength: 250 } } } } } },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: ({ id, items }) => { if (!/^d_[a-f0-9]{20}$/.test(id || "")) return { ok: false, error: "identifiant invalide" }; return asJson(remote("mcp-remote.js", ["questions-draft", id], JSON.stringify({ items }))); } },
  /* ---- v1.5 (10 December 2026): applications filed under a job that actually ask for an internship */
  { name: "list_stage_candidates", title: "Candidatures à vérifier : stage ou poste ?",
    description: "Candidatures reçues d’Odoo sur un poste (Analyste, Senior…), entretien non commencé, ANONYMISÉES (identifiant opaque d_…) : poste, motivation saisie sur mymatine.com, CV, et le verdict des règles (« vise un stage », extraits). Pour la commande /reclasser-stages.",
    inputSchema: { type: "object", properties: { campaign: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 30, default: 20 }, inclure_proposes: { type: "boolean", default: false } }, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: ({ campaign, limit = 20, inclure_proposes }) => asJson(remote("mcp-remote.js", ["stages-list", "--limit", Math.min(30, Math.max(1, limit | 0)), ...(campaign ? ["--campaign", campaign] : []), ...(inclure_proposes ? ["--force"] : [])])) },
  { name: "submit_stage_proposal", title: "Proposer : la candidature vise un stage",
    description: "Enregistre une PROPOSITION pour UN dossier (identifiant opaque) : vise (true/false), justification courte, citation exacte de la motivation ou du CV (vérifiée mot pour mot). Rien ne bouge : le recruteur voit la proposition sur la fiche et reclasse lui-même en Intern (le poste change alors dans Odoo, puis le dossier change de campagne). Refusé si le texte contient le nom du candidat.",
    inputSchema: { type: "object", required: ["id", "vise", "justification"], additionalProperties: false, properties: {
      id: { type: "string", pattern: "^d_[a-f0-9]{20}$" }, vise: { type: "boolean" }, justification: { type: "string", minLength: 10, maxLength: 400 }, citation: { type: "string", maxLength: 300 } } },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: ({ id, ...f }) => { if (!/^d_[a-f0-9]{20}$/.test(id || "")) return { ok: false, error: "identifiant invalide" }; return asJson(remote("mcp-remote.js", ["stage-proposal", id], JSON.stringify(f))); } },
  /* ---- v3, lot B */
  { name: "get_dossier", title: "Dossier anonymisé",
    description: "Un dossier complet, ANONYMISÉ, désigné par son identifiant opaque : CV anonymisé (marqueurs [NOM], [EMAIL]…), réponses et transcription, test de raisonnement, signaux d’intégrité, grille de la campagne, statut, étape et évaluation existante. Aucune photo.",
    inputSchema: { type: "object", required: ["id"], properties: { id: { type: "string", pattern: "^d_[a-f0-9]{20}$" } }, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: ({ id }) => asJson(remote("mcp-remote.js", ["dossier", id])) },
  { name: "evaluation_agreement", title: "Accord Claude / recruteur",
    description: "Écart entre le score proposé par Claude et le score validé ou corrigé par le recruteur : écart moyen et absolu, taux d’accord sur la recommandation, écart par critère, dossiers les plus divergents (identifiants opaques).",
    inputSchema: { type: "object", properties: { campaign_id: { type: "string" }, days: { type: "integer", minimum: 1, maximum: 730 } }, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: ({ campaign_id, days }) => asJson(remote("mcp-remote.js", ["agreement", ...(campaign_id ? ["--campaign", campaign_id] : []), ...(days ? ["--days", days | 0] : [])])) },
  { name: "match_vivier", title: "Rapprocher le vivier",
    description: "Profils du vivier (consentement de 24 mois actif uniquement), anonymisés, classés par correspondance avec les critères d’une campagne : termes communs, score d’origine, extrait de CV anonymisé.",
    inputSchema: { type: "object", required: ["campaign_id"], properties: { campaign_id: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 50, default: 10 } }, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: ({ campaign_id, limit = 10 }) => asJson(remote("mcp-remote.js", ["vivier", "--campaign", campaign_id, "--limit", Math.min(50, Math.max(1, limit | 0))])) },
  { name: "integrity_overview", title: "Vue d’ensemble de l’intégrité",
    description: "Signaux d’intégrité d’une campagne regroupés (textes collés, insertions, sorties d’onglet, caméra) et réponses quasi identiques entre dossiers (similarité de texte), pour repérer une fuite des questions. Des indices, jamais des preuves.",
    inputSchema: { type: "object", required: ["campaign_id"], properties: { campaign_id: { type: "string" } }, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: ({ campaign_id }) => asJson(remote("mcp-remote.js", ["integrity", "--campaign", campaign_id])) },
  { name: "language_level", title: "Niveau de langue d’un candidat",
    description: "Niveau de français et d’anglais d’UN candidat (identifiant opaque) pendant l’entretien avec Lina : estimation indicative A2 à C1 calculée sans IA (quantité, diversité du vocabulaire, longueur des phrases, connecteurs, part de la bonne langue), niveau déclaré au questionnaire, et ses réponses ANONYMISÉES dans chaque langue, pour affiner le niveau (A1 à C2) avec des extraits.",
    inputSchema: { type: "object", required: ["id"], properties: { id: { type: "string", pattern: "^d_[a-f0-9]{20}$" } }, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: ({ id }) => asJson(remote("mcp-remote.js", ["langues", id])) },
  { name: "logic_test_stats", title: "Statistiques du test de raisonnement",
    description: "Taux de réussite par question de la banque du test (44 questions, 6 tirées par candidat) : questions trop faciles, trop difficiles, ou dont la réussite monte brutalement sur 30 jours (fuite possible). Aucune donnée personnelle.",
    inputSchema: { type: "object", properties: { campaign_id: { type: "string" } }, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: ({ campaign_id }) => asJson(remote("mcp-remote.js", ["logic-stats", ...(campaign_id ? ["--campaign", campaign_id] : [])])) },
  { name: "campaign_config_get", title: "Configuration d’une campagne",
    description: "Configuration modifiable d’une campagne : textes de l’offre, mode d’entretien, questions (modele.quest, modele.parts), grille et critères, mots-clés et synonymes, relances, pondérations, seuils, étapes du recrutement ; et le nombre d’entretiens en cours.",
    inputSchema: { type: "object", required: ["campaign_id"], properties: { campaign_id: { type: "string" } }, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: ({ campaign_id }) => asJson(remote("mcp-remote.js", ["config-get", "--campaign", campaign_id])) },
  { name: "campaign_config_preview", title: "Aperçu d’une modification de campagne",
    description: "Vérifie un patch PARTIEL de configuration (mêmes règles que campaign_config_update) et rend l’aperçu lisible des différences, SANS rien modifier. À montrer à l’utilisateur avant campaign_config_update.",
    inputSchema: { type: "object", required: ["campaign_id", "patch"], properties: { campaign_id: { type: "string" }, patch: { type: "object" }, create: { type: "boolean", default: false, description: "nouvelle campagne (le patch contient alors typeContrat et titre)" } }, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: ({ campaign_id, patch, create }) => asJson(remote("mcp-remote.js", ["config-update", "--campaign", campaign_id, ...(create ? ["--create"] : [])], JSON.stringify(patch ?? null))) },
  { name: "campaign_config_update", title: "Modifier une campagne",
    description: "Applique un patch PARTIEL de configuration (seules les clés données changent), validé par un schéma strict ; rend la liste des modifications et l’inscrit au journal. Refusé si des entretiens sont en cours sur la campagne, sauf force: true. Avec create: true, crée une NOUVELLE campagne (patch avec typeContrat stage_pfe|cdi et titre), INACTIVE : le recruteur l’active lui-même. Montrez d’abord l’aperçu (campaign_config_preview).",
    inputSchema: { type: "object", required: ["campaign_id", "patch"], properties: { campaign_id: { type: "string" }, patch: { type: "object" }, force: { type: "boolean", default: false }, create: { type: "boolean", default: false } }, additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: ({ campaign_id, patch, force, create }) => asJson(remote("mcp-remote.js", ["config-update", "--campaign", campaign_id, "--apply", ...(force ? ["--force"] : []), ...(create ? ["--create"] : [])], JSON.stringify(patch ?? null))) },
];

/* ---- MCP resources (grids of the campaigns) and prompts (evaluation instructions) */
const GRID_URI = /^matine:\/\/grilles\/([A-Za-z0-9_-]{1,64})$/;
function resourcesList() {
  const r = asJson(remote("mcp-remote.js", ["grids"]));
  if (!r.ok) throw new Error(r.error);
  return r.data.campagnes.map(c => ({ uri: "matine://grilles/" + c.id, name: "grille-" + c.id, title: "Grille d’évaluation · " + (c.titre || c.id), description: `${c.grille.length} critères (${c.typeContrat}${c.active ? "" : ", campagne fermée"})`, mimeType: "application/json" }));
}
function resourceRead(uri) {
  const m = GRID_URI.exec(uri || ""); if (!m) throw new Error("ressource inconnue : " + uri);
  const r = asJson(remote("mcp-remote.js", ["grids"])); if (!r.ok) throw new Error(r.error);
  const c = r.data.campagnes.find(x => x.id === m[1]); if (!c) throw new Error("campagne inconnue : " + m[1]);
  return [{ uri, mimeType: "application/json", text: JSON.stringify({ campagne: c.titre, typeContrat: c.typeContrat, grille: c.grille }, null, 1) }];
}
const PROMPTS = [{ name: "evaluation", title: "Consignes d’évaluation d’un dossier", description: "Les consignes de prompts/evaluation.md : règles, barème et format attendu par submit_evaluation." }];
const promptGet = (name) => {
  if (name !== "evaluation") throw new Error("prompt inconnu : " + name);
  return { description: PROMPTS[0].description, messages: [{ role: "user", content: { type: "text", text: fs.readFileSync(path.join(ROOT, "prompts", "evaluation.md"), "utf8") } }] };
};

/* ---- JSON-RPC 2.0 over stdio, one message per line (MCP stdio transport) */
const send = (m) => process.stdout.write(JSON.stringify(m) + "\n");
const reply = (id, result) => send({ jsonrpc: "2.0", id, result });
const error = (id, code, message) => send({ jsonrpc: "2.0", id, error: { code, message } });
function handle(msg) {
  const { id, method, params } = msg;
  if (method === "initialize") return reply(id, { protocolVersion: params?.protocolVersion || PROTOCOL, capabilities: { tools: { listChanged: false }, resources: { listChanged: false }, prompts: { listChanged: false } },
    serverInfo: { name: "matine-recrutement", title: "Matine Recrutement", version: VERSION },
    instructions: "Plateforme de recrutement Matine. Les candidats sont désignés par des identifiants opaques (d_…) ; ne cherche jamais à les identifier. Pour évaluer : list_pending_evaluations, consignes de prompts/evaluation.md, puis submit_evaluation pour chaque dossier. Les évaluations arrivent « IA, à valider » : le recruteur décide. Pour modifier une campagne : campaign_config_get, puis campaign_config_preview (montrer l’aperçu à l’utilisateur), puis campaign_config_update. Grilles : ressources matine://grilles/<campagne> ; consignes : prompt « evaluation ». Pipeline v2 : pipeline_overview pour l’état ; les décisions « Passe / Ne passe pas » sont prises par le recruteur, jamais par Claude ; submit_stage_feedback_draft dépose un brouillon que le recruteur valide ; aucun e-mail n’est envoyé par l’ATS." });
  if (method === "ping") return reply(id, {});
  if (method === "resources/list") { try { return reply(id, { resources: resourcesList() }); } catch (e) { return error(id, -32603, e.message); } }
  if (method === "resources/templates/list") return reply(id, { resourceTemplates: [{ uriTemplate: "matine://grilles/{campaign_id}", name: "grille", title: "Grille d’évaluation d’une campagne", mimeType: "application/json" }] });
  if (method === "resources/read") { try { return reply(id, { contents: resourceRead(params?.uri) }); } catch (e) { return error(id, -32602, e.message); } }
  if (method === "prompts/list") return reply(id, { prompts: PROMPTS });
  if (method === "prompts/get") { try { return reply(id, promptGet(params?.name)); } catch (e) { return error(id, -32602, e.message); } }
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
