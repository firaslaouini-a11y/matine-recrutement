---
name: rapprocher-vivier
description: Cherche dans le vivier de Matine Recrutement (candidats ayant accepté d'être recontactés pendant 24 mois) les profils qui correspondent à une nouvelle campagne, les classe avec une justification, et propose les changements d'étape à valider un par un. À utiliser quand l'utilisateur veut réutiliser d'anciens candidats, chercher dans le vivier ou la base de talents, ou trouver vite des profils pour un poste qui s'ouvre (« /rapprocher-vivier campagne-data-2027 », « a-t-on déjà des profils pour ce poste ? »).
argument-hint: "<campagne>"
---

# Rapprocher le vivier d'une campagne

Seuls les candidats qui ont coché « conserver ma candidature pour d'autres offres » sont concernés, et seulement tant que leur consentement de 24 mois est actif. L'outil applique déjà ce filtre : n'essaie jamais de le contourner.

## Outils
Serveur MCP `matine-recrutement` :
- `campaign_config_get` : exigences et grille de la campagne cible ;
- `match_vivier` : profils anonymisés, classés par correspondance ;
- `get_dossier` : lire un profil en détail ;
- `move_stage` : écrire, avec la confirmation de l'utilisateur à chaque appel.

## Étapes
1. **Comprendre la cible** : `campaign_config_get`, pour les exigences, les critères obligatoires et souhaitables, et le type de contrat.
2. **Chercher** : `match_vivier` avec `campaign_id` (et `limit`, 10 par défaut). La « correspondance » est un indicateur grossier (termes communs) : lis les 5 meilleurs profils avec `get_dossier` avant de conclure.
3. **Classer** dans un tableau :

   ```
   | Dossier (campagne d'origine) | Correspondance | Pourquoi (1 ligne, élément concret) | Critère obligatoire à vérifier |
   ```

   - Écarte un profil qui ne couvre pas un critère obligatoire évident, en le disant.
   - Ne juge ni l'école, ni l'âge, ni l'origine.
4. **Proposer les suites**, profil par profil, sans rien faire seul :
   - le recontacter : c'est au recruteur de l'inviter, aucune invitation n'est envoyée par toi ;
   - ou changer l'étape de son dossier d'origine avec `move_stage`, si le recruteur le souhaite.

   Appelle `move_stage` seulement après un « oui » explicite pour **ce** dossier.
5. **Rappeler les limites** :
   - le candidat a postulé pour une autre offre : il faut lui proposer la nouvelle et obtenir son accord ;
   - le dossier d'origine sera anonymisé à la fin de son consentement.
