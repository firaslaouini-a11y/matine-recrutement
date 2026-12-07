# Serveur MCP « matine-recrutement »

Un petit serveur MCP local (`mcp/matine-server.mjs`) donne à Claude Code, **sur votre PC**, des outils typés pour piloter la plateforme. Il ne fait qu'exécuter les scripts de la plateforme sur le serveur, par l'alias SSH `matine-prod` :
- `eval-export.js` ;
- `eval-import.js` ;
- `mcp-remote.js`.

Rien n'est installé sur alwaysdata en dehors de ces scripts. Aucune clé API et aucun abonnement Claude ne s'y trouvent. Les candidats ne sont désignés que par des identifiants opaques (`d_…`).

## Outils

| Outil | Type | Ce qu'il fait |
|---|---|---|
| `list_pending_evaluations` | lecture | Dossiers terminés à évaluer, **anonymisés** (grille, réponses, test, signaux) |
| `submit_evaluation` | **écriture** | Enregistre une évaluation « IA, à valider », après vérification du schéma ; n'écrase jamais une évaluation existante |
| `campaign_stats` | lecture | Entonnoir par campagne, étapes, évaluations à faire ou à valider, part de l'oral et de l'écrit, score moyen, dossiers classés (identifiants opaques) |
| `system_status` | lecture | Version, stockage, sauvegardes, entretiens oraux du jour, erreurs, anonymisations à venir |
| `oral_diagnostics` | lecture | Par entretien : mode oral ou écrit et raison d'un passage à l'écrit, navigateur, installation de la dictée, redémarrages du moteur (compteurs seulement) |
| `retention_preview` | lecture | Candidatures à anonymiser maintenant et dans les 30 jours |
| `move_stage` | **écriture** | Fait passer un candidat à une étape ou le marque « non retenu » ; le candidat le voit dans son espace. **Pipeline v2** : identifiant d'étape (`entretien_rh`, `entretien_manager`…), **refusé tant que vous n'avez pas pris la décision « Passe »** sur l'étape actuelle ; motif obligatoire pour sauter une étape, revenir en arrière ou « non retenu » ; l'e-mail au candidat est seulement préparé (onglet « E-mails à envoyer ») |
| `get_dossier` | lecture | Un dossier complet **anonymisé** : CV avec marqueurs ([NOM], [EMAIL]…), réponses, transcription, test, signaux, grille, évaluation existante. Jamais de photo |
| `evaluation_agreement` | lecture | Écart entre le score de Claude et celui que vous avez validé ou corrigé : écart moyen et absolu, taux d'accord sur la recommandation, écart par critère, dossiers les plus divergents |
| `match_vivier` | lecture | Profils du vivier (consentement de 24 mois **actif** seulement), anonymisés, classés par correspondance avec une campagne |
| `integrity_overview` | lecture | Signaux d'intégrité d'une campagne regroupés, et réponses quasi identiques entre dossiers (possible fuite des questions). Des indices, pas des preuves |
| `language_level` | lecture | Niveau de français et d'anglais d'un candidat pendant l'entretien. Estimation indicative A2 à C1 calculée sans IA, niveau déclaré au questionnaire, réponses anonymisées par langue. La skill `/evaluer-langues` s'en sert pour donner un niveau CECRL A1 à C2 avec des extraits |
| `logic_test_stats` | lecture | Taux de réussite par question de la banque du test (44 questions, 6 tirées par candidat) : trop facile, trop difficile, hausse brutale sur 30 jours (fuite possible). Une question signalée se retire d'une campagne avec `testExclues` |
| `campaign_config_get` | lecture | Configuration modifiable d'une campagne (textes, questions, grille, mots-clés et synonymes, relances, pondérations, seuils, étapes) et entretiens en cours |
| `campaign_config_preview` | lecture | Vérifie un patch partiel et montre l'**aperçu des différences**, sans rien modifier |
| `campaign_config_update` | **écriture** | Applique le patch (schéma strict). Refusé si des entretiens sont en cours sur la campagne, sauf `force` |
| `pipeline_overview` | lecture | **Pipeline v2** : candidats par étape, jours dans l'étape, votre décision, intervieweurs assignés, feedbacks reçus et attendus, brouillons à valider, e-mails à envoyer. Identifiants opaques seulement |
| `submit_stage_feedback_draft` | **écriture** | **Pipeline v2** : dépose un **brouillon** de feedback d'entretien (notes de la grille, points forts, vigilance, avis proposé) sur la fiche du candidat. Il ne compte pour rien tant que vous ne l'avez pas validé ou corrigé (bouton « Valider ou corriger »). Refusé s'il contient le nom ou les coordonnées du candidat |

Les deux outils du pipeline répondent « pas activé » tant que `PIPELINE_V2_ENABLED` est désactivé ; `move_stage` garde alors son ancien fonctionnement (numéro d'étape).

**Fonctions MCP natives :**
- chaque grille de campagne est une **ressource** `matine://grilles/<campagne>` ;
- `prompts/evaluation.md` est le **prompt** MCP `evaluation`.

**Journal des écritures :** chaque `submit_evaluation`, `move_stage`, `campaign_config_update` et `submit_stage_feedback_draft` est inscrit sur le serveur avec la date, l'outil, la cible (identifiant opaque ou campagne) et un résumé, sans contenu. Les ouvertures d'une photo d'identité avant la validation du score y figurent aussi. Consultation : onglet **Système**, carte « Journal des actions sensibles » (les 100 dernières entrées), avec un export CSV complet.

**Permissions** (`.claude/settings.json`) :
- les 5 **outils de lecture** de la version 1 sont autorisés (`list_pending_evaluations`, `campaign_stats`, `system_status`, `oral_diagnostics`, `retention_preview`) ;
- les 9 autres outils de lecture (`get_dossier`, `evaluation_agreement`, `match_vivier`, `integrity_overview`, `language_level`, `logic_test_stats`, `campaign_config_get`, `campaign_config_preview`, `pipeline_overview`) demandent une confirmation tant que vous ne les avez pas ajoutés vous-même à la liste `allow` (préfixe `mcp__matine-recrutement__`) ;
- les **outils d'écriture** (`submit_evaluation`, `move_stage`, `campaign_config_update`, `submit_stage_feedback_draft`) vous demandent confirmation à chaque appel.
- Pour modifier une campagne, Claude appelle d'abord `campaign_config_preview` et vous montre l'aperçu ; la confirmation porte ensuite sur `campaign_config_update`.
- Pour ne plus confirmer chaque évaluation, ajoutez vous-même `"mcp__matine-recrutement__submit_evaluation"` à la liste `allow`.

## Mise en route
1. L'alias SSH `matine-prod` doit fonctionner (voir `docs/EVALUATION-SSH.md`) : `ssh matine-prod "echo ok"`.
2. Ouvrez Claude Code dans le dossier du projet : le fichier `.mcp.json` déclare le serveur. Au premier lancement, Claude Code vous demande d'approuver le serveur `matine-recrutement`.
3. Pour vérifier, lancez `/mcp` : le serveur doit apparaître « connected » avec ses 18 outils, la ressource des grilles et le prompt `evaluation`. Un serveur MCP se charge au démarrage de Claude Code : après une mise à jour du dépôt, relancez Claude Code pour voir les nouveaux outils.

## Exemples de demandes
- « Où en est la campagne PFE ? Combien de dossiers à évaluer ? » → `campaign_stats`
- « Pourquoi des entretiens d'hier sont-ils passés à l'écrit ? » → `oral_diagnostics`
- « Tout va bien en production ? » → `system_status`
- `/evaluer-candidatures 5` → `list_pending_evaluations`, puis `submit_evaluation` pour chaque dossier
- « Passe le dossier d_… en entretien partner » → `move_stage`, avec votre confirmation (pipeline v2 : après votre décision « Passe »)
- « Où en est le pipeline ? Quels feedbacks manquent ? » → `pipeline_overview`
- `/synthese-entretien d_…` → lit la réunion dans Claude Meetings, vous montre un brouillon de feedback, puis `submit_stage_feedback_draft` après votre accord. Rien n'est conservé : ni fichier, ni mémoire

## Tests
`node tests/lot-i.js` pilote le serveur MCP comme Claude Code le fait, en exécutant les scripts en local sur une base de test (sans SSH). Il couvre le protocole, l'anonymat, le schéma, les écritures, le refus des arguments dangereux et le journal. `node tests/lot-q.js` couvre les outils du pipeline v2 (interrupteur désactivé puis activé).
