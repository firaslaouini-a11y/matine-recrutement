---
description: Évalue en lot les candidatures terminées de la plateforme en ligne (anonymisées), par SSH, et les enregistre « IA, à valider »
argument-hint: "[nombre de dossiers, 10 par défaut]"
---

Évalue les candidatures terminées de la plateforme Matine Recrutement. Nombre de dossiers : $ARGUMENTS (10 si vide, 20 au maximum pour ménager le quota).

Règles absolues :
- N'utilise **que** `node scripts/eval-local.cjs fetch|send|clean` pour parler au serveur. Aucune autre commande SSH : si une autre te semble nécessaire, arrête-toi et demande-moi.
- N'installe rien sur le serveur et n'y copie aucun identifiant ni jeton.
- Les dossiers sont anonymisés. Ne cherche pas à identifier les candidats.

Étapes :
1. Lance `node scripts/eval-local.cjs fetch --limit <nombre>`. S'il n'y a aucun dossier, dis-le et arrête-toi.
2. Lis `prompts/evaluation.md`, puis `evaluations/a-evaluer.json`.
3. Pour **chaque** dossier, l'un après l'autre :
   - évalue-le en suivant strictement `prompts/evaluation.md`, avec la `grille` de CE dossier ;
   - écris le résultat dans `evaluations/<id>.json` ;
   - lance `node scripts/eval-local.cjs send <id>`. Le script vérifie le schéma avant l'envoi :
     - s'il refuse, corrige le fichier selon le message et relance, deux fois au plus ;
     - si le refus persiste, passe au dossier suivant et note l'erreur ;
   - si le serveur répond qu'une évaluation existe déjà, **ne force pas** : note-le et passe au suivant.
4. Termine **toujours** par `node scripts/eval-local.cjs clean`, même en cas d'erreur : aucune donnée de candidat ne doit rester sur le PC.
5. Donne un récapitulatif court en français :
   - le nombre de dossiers évalués et enregistrés (statut « IA, à valider ») ;
   - les dossiers en erreur et pourquoi ;
   - le nombre de dossiers qu'il reste à évaluer sur la plateforme (`restantsApresCeLot`) ;
   - le rappel : « À valider dans l'espace recruteur, filtre "IA, à valider" ».
