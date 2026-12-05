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
| `move_stage` | **écriture** | Fait passer un candidat à une étape (manager, partner, RH…) ou le marque « non retenu » ; le candidat le voit dans son espace |

**Permissions** (`.claude/settings.json`) :
- les **outils de lecture** sont autorisés ;
- les **outils d'écriture** (`submit_evaluation`, `move_stage`) vous demandent confirmation à chaque appel.
- Pour ne plus confirmer chaque évaluation, ajoutez vous-même `"mcp__matine-recrutement__submit_evaluation"` à la liste `allow`.

## Mise en route
1. L'alias SSH `matine-prod` doit fonctionner (voir `docs/EVALUATION-SSH.md`) : `ssh matine-prod "echo ok"`.
2. Ouvrez Claude Code dans le dossier du projet : le fichier `.mcp.json` déclare le serveur. Au premier lancement, Claude Code vous demande d'approuver le serveur `matine-recrutement`.
3. Pour vérifier, lancez `/mcp` : le serveur doit apparaître « connected » avec ses 7 outils.

## Exemples de demandes
- « Où en est la campagne PFE ? Combien de dossiers à évaluer ? » → `campaign_stats`
- « Pourquoi des entretiens d'hier sont-ils passés à l'écrit ? » → `oral_diagnostics`
- « Tout va bien en production ? » → `system_status`
- `/evaluer-candidatures 5` → `list_pending_evaluations`, puis `submit_evaluation` pour chaque dossier
- « Passe le dossier d_… en entretien partner » → `move_stage`, avec votre confirmation

## Tests
`node tests/lot-i.js` pilote le serveur MCP comme Claude Code le fait, en exécutant les scripts en local sur une base de test (sans SSH). Il couvre le protocole, l'anonymat, le schéma, les écritures, le refus des arguments dangereux et le journal.
