---
name: preparer-entretien-manager
description: Rédige le guide d'un entretien humain (manager, partner ou RH) pour un candidat de Matine Recrutement à partir de son dossier anonymisé — points à creuser (critères « non trouvé », expérience à vérifier), 8 questions ciblées, points de vigilance — affiché dans la session, sans fichier conservé. À utiliser dès que l'utilisateur prépare un entretien avec un candidat désigné par son identifiant d_… (« /preparer-entretien-manager d_3f2a… », « que dois-je demander à ce candidat demain ? »).
argument-hint: "d_<identifiant opaque>"
---

# Préparer un entretien manager

Un guide d'une page pour que le manager vérifie ce que l'entretien automatique n'a pas pu établir.

## Outils
- **Serveur MCP `matine-recrutement`, en lecture seule** : `get_dossier`.
- **Rien d'autre** : aucune écriture et aucun fichier. Le guide s'affiche dans la conversation ; s'il faut le partager, l'utilisateur le copie lui-même.

## Étapes
1. **Lire le dossier** : `get_dossier` avec l'identifiant donné. Sans identifiant, demande-le : c'est l'identifiant opaque `d_…` affiché par les autres outils, comme `campaign_stats` ou `trier-cv`.
2. **Repérer**, à partir de la grille et de l'évaluation existante :
   - les critères **obligatoires** sans preuve, ou notés 2 ou moins ;
   - les affirmations du CV à vérifier (durées, responsabilités, résultats chiffrés) ;
   - les réponses courtes ou évasives de l'entretien ;
   - les signaux d'intégrité, à vérifier avec tact. Ce sont des indices, pas des accusations.
3. **Rédiger le guide** dans ce format :

   ```
   # Entretien manager · d_… · <intitulé de la campagne>
   **Profil en 3 lignes** : …
   ## À creuser en priorité
   - <critère> : ce qui manque, et pourquoi c'est important pour le poste
   ## 8 questions
   1. … (vise : <critère>)
   ## Points de vigilance
   - …
   ## Pour conclure l'entretien
   - disponibilité, attentes, prochaines étapes
   ```

   - Les questions sont ouvertes, comportementales quand c'est possible (« Racontez une situation où… »), et liées à un critère.
   - Aucune question sur l'âge, la situation familiale, l'origine, la religion ou la santé : elles sont interdites et sans rapport avec le poste.
   - Pas de jugement sur l'école ni sur une interruption de parcours.
4. **Proposer une suite** : rappelle que l'étape du candidat se change dans l'espace recruteur, ou avec `move_stage` après confirmation.
