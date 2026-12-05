---
name: trier-cv
description: Trie les candidatures terminées d'une campagne Matine Recrutement en trois groupes (Entretien manager recommandé / À examiner / Non prioritaire), avec une preuve par critère, puis propose d'enregistrer chaque évaluation une par une. À utiliser dès que l'utilisateur veut trier, présélectionner, classer ou évaluer des CV ou des candidatures d'une campagne (« /trier-cv demo-pfe-2027 », « fais-moi une short-list », « qui faut-il voir en entretien manager ? »), même s'il ne cite pas le mot « trier ».
argument-hint: "<campagne> [nombre de dossiers, 10 par défaut]"
---

# Trier les CV d'une campagne

Tu aides le recruteur à faire une première lecture des dossiers d'une campagne. Tu proposes, il décide : rien n'est enregistré sans sa confirmation, et chaque évaluation arrive sur la plateforme avec le statut « IA, à valider ».

## Ce que tu utilises, et seulement ça
Les outils du serveur MCP `matine-recrutement` :
- `list_pending_evaluations` : dossiers terminés pas encore évalués ;
- `get_dossier` : un dossier complet, anonymisé ;
- `submit_evaluation` : l'écriture, avec la confirmation de l'utilisateur à chaque appel.

N'utilise aucune autre commande (SSH, scripts…). Si un outil manque, arrête-toi et dis-le.

Les dossiers sont anonymisés (marqueurs [NOM], [EMAIL]…) et désignés par un identifiant opaque `d_…`. Ne cherche jamais à deviner qui se cache derrière, et n'écris aucun fichier contenant des données de candidat : tout reste dans la conversation.

## Étapes
1. **Lis les consignes** : le prompt MCP `evaluation` (ou `prompts/evaluation.md`). Elles fixent le barème, la règle des preuves et le format attendu par `submit_evaluation`.
2. **Liste les dossiers** : `list_pending_evaluations` avec `campaign` = la campagne demandée et `limit` = le nombre demandé (10 par défaut, 20 au plus). S'il n'y en a aucun, dis-le et arrête-toi.
3. **Évalue chaque dossier**, avec la `grille` de ce dossier (si un détail manque dans la liste, appelle `get_dossier`) :
   - une note de 1 à 5 par critère ;
   - une preuve par critère : la **citation exacte**, recopiée mot pour mot du CV ou d'une réponse. La plateforme vérifie chaque citation et refuse celles qu'elle ne retrouve pas ; sans preuve, mets « non trouvé », avec 2/5 au plus ;
   - un critère **obligatoire** sans preuve donne la recommandation `rev` (à examiner), jamais un rejet.

   Garde les évaluations dans la conversation, sans les envoyer.
4. **Rends le tableau**, en trois groupes et dans cet ordre :

   ```
   ## Entretien manager recommandé (n)
   | Dossier | Score | En une ligne | Point à vérifier |
   | d_… | 82 | Stage de 6 mois en conseil, cas structuré (« … ») | Anglais à confirmer |
   ## À examiner (n)
   …
   ## Non prioritaire (n)
   …
   ```

   - La justification tient en une ligne et cite un élément concret.
   - Signale chaque critère obligatoire « non trouvé ».
   - Ajoute une ligne sur les limites : dossiers incomplets, signaux d'intégrité (des indices, pas des preuves).
5. **Propose l'enregistrement**, dossier par dossier : « J'enregistre l'évaluation de d_… (82, recommandé) ? ».
   - Appelle `submit_evaluation` seulement sur un « oui ». L'utilisateur confirme aussi dans Claude Code.
   - Si l'outil refuse (schéma, citation introuvable), corrige selon le message et réessaie deux fois au plus ; sinon, note l'erreur et passe au suivant.
   - Ne remplace jamais une évaluation existante.
6. **Termine par un récapitulatif court** :
   - le nombre de dossiers enregistrés et les erreurs ;
   - ce qui reste à évaluer (`restantsApresCeLot`) ;
   - le rappel : « À valider dans l'espace recruteur, filtre "IA, à valider" ».

## Pourquoi ces règles
- **Preuve mot pour mot** : elle permet au recruteur de vérifier en un clic. La fiche surligne le passage.
- **Pas de rejet automatique** : le cadre légal (loi 2004-63) et la politique de Matine laissent la décision à un humain.
- **Pas de supposition** sur l'origine, le genre, l'âge, ni sur le prestige de l'école : ce sont des sources de biais connues.
