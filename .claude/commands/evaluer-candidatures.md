---
description: Évalue en lot les candidatures terminées de la plateforme en ligne (anonymisées) et les enregistre « IA, à valider »
argument-hint: "[nombre de dossiers, 10 par défaut]"
---

Évalue les candidatures terminées de la plateforme Matine Recrutement. Nombre de dossiers : $ARGUMENTS (10 si vide, 20 au maximum pour ménager le quota).

**Règles absolues :**
- Utilise les outils du serveur MCP `matine-recrutement` : `list_pending_evaluations`, puis `submit_evaluation`.
- S'il n'est pas disponible, utilise à la place `node scripts/eval-local.cjs fetch|send|clean`.
- N'utilise aucune autre commande SSH. Si une autre commande te semble nécessaire, arrête-toi et demande-moi.
- N'installe rien sur le serveur et n'y copie aucun identifiant ni jeton.
- Les dossiers sont anonymisés : ne cherche pas à identifier les candidats.

**Étapes :**
1. Appelle `list_pending_evaluations` avec `limit` = le nombre de dossiers demandé. S'il n'y a aucun dossier, dis-le et arrête-toi.
2. Lis `prompts/evaluation.md`.
3. Pour **chaque** dossier, l'un après l'autre :
   - évalue-le en suivant strictement `prompts/evaluation.md`, avec la `grille` de CE dossier ;
   - appelle `submit_evaluation` avec `id` et `result`, le JSON du format décrit dans `prompts/evaluation.md`, sans le champ `id` ;
   - si l'outil refuse pour non-conformité, corrige le résultat selon le message et réessaie, deux fois au plus ; si le refus persiste, note l'erreur et passe au dossier suivant ;
   - si une évaluation existe déjà, ne force pas : note-le et passe au suivant.
4. N'écris aucun fichier contenant des données de candidat.
   - En mode secours (scripts `eval-local.cjs`), termine toujours par `node scripts/eval-local.cjs clean`.
5. Donne un récapitulatif court en français :
   - le nombre de dossiers évalués et enregistrés, avec le statut « IA, à valider » ;
   - les dossiers en erreur, et pourquoi ;
   - le nombre de dossiers qu'il reste à évaluer (`restantsApresCeLot`) ;
   - le rappel : « À valider dans l'espace recruteur, filtre "IA, à valider" ».
