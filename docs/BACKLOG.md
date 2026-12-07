# Backlog (mis à jour le 7 décembre 2026)

**Circuit retenu :**
1. Le CV arrive dans Odoo, puis la synchronisation le copie dans la plateforme (étape « Nouveau », PDF et texte du CV). *Lot 1, livré en 4.2.0.*
2. **Avis sur le CV**, qui inclut l'avis sur l'école. La plateforme propose, le recruteur valide.
3. **E-mail généré à partir de l'avis validé :**
   - non retenu selon les critères : e-mail de refus ;
   - retenu : lien pour **continuer son parcours** (Mon espace candidat : présélection, entretien avec Lina, test, puis réservation de l'entretien).
   Rien ne part sans un clic du recruteur.
4. Visibilité sur la décision (recruteur et candidat).

Règle constante : **chaque décision qui touche un candidat passe par une action humaine**.

## Ordre d'urgence décidé le 7 décembre 2026 (après-midi)

**Parcours visé :**
1. Le CV arrive par Odoo.
2. La plateforme juge le CV et donne son avis, que le recruteur valide.
3. Un e-mail adéquat est préparé et envoyé **par Odoo** sur clic du recruteur.
4. Le candidat retenu **choisit un créneau** pour son premier entretien avec Lina.
5. La transcription est mise à disposition du recruteur, qui le fait passer à la deuxième étape.

**Lots :**
- **Lot 2 : archivage et avis sur le CV.**
  - Interrupteur qui masque, sans rien supprimer, les comptes intervieweur, les feedbacks RH, manager et partner, et le dépôt du CV sur le site.
  - Avis d'éligibilité (règle ci-dessous).
- **Lot 3 : e-mails selon l'avis, envoyés par Odoo.** Modèles :
  - refus ;
  - invitation avec le lien de prise de créneau ;
  - relance.
  Les e-mails sont préparés, puis envoyés sur clic, un seul par type et par dossier. La plateforme crée l'e-mail dans Odoo, rattaché à la candidature et visible dans son historique, puis demande à Odoo de l'envoyer.
  **Seule écriture autorisée dans Odoo :** la création et l'envoi d'un `mail.mail`. Le droit a été vérifié le 7 décembre (`check_access_rights`, sans rien modifier) : création possible, un serveur sortant configuré, file d'envoi d'Odoo toutes les heures.
- **Lot 4 : créneaux pour l'entretien avec Lina.**
  - Le recruteur ouvre des créneaux par campagne, dans la limite de 20 entretiens par jour.
  - Le candidat réserve son créneau, et l'entretien s'ouvre pendant ce créneau.
  - La transcription est sur la fiche, avec le bouton « Passer à la deuxième étape ».

Les priorités 5 à 7 du tableau ci-dessous (visibilité, évaluateurs, validation à plusieurs niveaux) passent après les lots 2 à 4.

| Priorité | Tâche | Objectif | Effort | Dépend de |
|---|---|---|---|---|
| 1 | **Mise en service de la synchronisation** | Déploiement avec `ODOO_SYNC_ENABLED=false`, lecture à blanc, relier les postes, activation, contrôle des 10 premiers dossiers ensemble | 0,5 jour | validation du lot 1 |
| 2 | **Avis sur le CV (éligibilité)** | Statut proposé (Éligible / À vérifier / Non éligible) avec sa raison, confirmé ou corrigé d'un clic, aussi par lot. File « À vérifier ». Journal (qui, quand, ancienne et nouvelle valeur). | 2 à 3 jours | priorité 1, questions B et C |
| 3 | **E-mail selon l'avis** | Brouillon créé à la validation de l'avis : refus, ou invitation avec le lien du parcours (valable 14 jours, rappel des consentements). File « E-mails à envoyer », envoi unitaire ou par lot relu, un seul e-mail par type et par dossier. Page « Tester l'envoi », journal des envois sans le corps du message. | 2 à 3 jours | priorité 2, questions D et E |
| 4 | **Relance des candidats qui n'ont pas réservé** | Après N jours, relance préparée, envoyée sur clic | 0,5 jour | priorité 3, question E |
| 5 | **Visibilité sur la décision** | Chronologie sur chaque dossier (avis proposé puis validé, e-mails, réservation, étapes, décisions). Tableau de bord par statut avec délais moyens. Statut lisible dans Mon espace candidat, sans détail interne. | 2 jours | priorités 2 et 3 |
| 6 | **Évaluateurs** (choix après la mise en production) | Option A : comptes « Intervieweur » limités à leurs dossiers, feedback et décision à chaque entretien (RH, puis manager, puis partner). Déjà présents dans le pipeline v2, à ouvrir. Option B : évaluation par le recruteur seul, qui saisit l'avis de l'intervieweur. | A : 0,5 jour (activation) · B : 1 jour | votre choix |
| 7 | **Validation à plusieurs niveaux** | À cadrer : qui valide quoi (avis sur le CV, passage d'étape, offre) et dans quel ordre | à estimer | priorité 6 |
| 8 | **Purge** | Voir la liste ci-dessous, à valider ligne par ligne | 0,5 jour | votre validation |
| 9 | Déclaration INPDP du flux Odoo → plateforme | Démarche administrative de Matine | hors code | — |
| 10 | Sauvegarde vers SharePoint | Copie chiffrée des sauvegardes (script prêt, il manque le chemin) | 0,5 jour | chemin SharePoint |
| 11 | Dépôt GitHub privé | Historique hors du PC (`! gh auth login`) | 0,5 heure | votre connexion |
| 12 | Mise à jour du référentiel des écoles | Revue semestrielle de `data/referentiels/ecoles.json` (liste versionnée) | 1 heure par revue | priorité 2 |
| 13 | Vidéos de Lina | Tournage avec une personne ayant signé son accord | hors code | accord écrit |
| 14 | Module Odoo et retour vers Odoo | Seulement si un jour nécessaire (le flux actuel va dans un seul sens) | 3 à 5 jours | administrateur Odoo |

## Avis sur le CV (priorité 2) : règle décidée le 7 décembre 2026

Le candidat est **éligible (proposé)** dès que l'une de ces conditions est remplie, dans cet ordre :
1. il vient d'une **école d'ingénieurs publique tunisienne**, d'**IHEC** (Carthage, dite « IHEC Tunis »), de **TBS** (Tunis Business School) ou de l'**ENIT** ;
2. sinon, il a une **expérience dans le conseil** (« consulting ») **ou dans un fonds d'investissement**, stage compris ;
3. sinon, il vient d'une **école étrangère**.

Sinon, il est **non éligible (proposé)**. **À vérifier** quand l'école ou l'expérience est ambiguë ou introuvable dans le CV (CV scanné, sigle inconnu, cabinet incertain).

Comment chaque condition est repérée :
- **École :** cherchée dans le texte du CV et normalisée (accents, sigles, « École Nationale d'Ingénieurs de Tunis » = ENIT), puis comparée au référentiel `data/referentiels/ecoles.json`.
- **Expérience en conseil ou en fonds d'investissement :** mots-clés (conseil, consulting, consultant, cabinet, advisory, private equity, capital-investissement, fonds…) et liste de cabinets et de fonds (`data/referentiels/structures.json`). Le champ Odoo « Expérience en consulting » (années) sert d'indice supplémentaire.
- **École étrangère :** un établissement d'enseignement supérieur situé hors de Tunisie (pays ou ville étrangers, liste d'établissements connus). En cas de doute : à vérifier.

Chaque proposition affiche sa raison (« école reconnue : ENIT », « expérience en conseil détectée : … », « école étrangère : … »). **Le recruteur confirme ou corrige d'un clic.** L'e-mail ne se prépare qu'après sa validation.

**Référentiel de départ (`data/referentiels/ecoles.json`) :**
- IHEC Carthage (alias IHEC Tunis), TBS, ENIT.
- Écoles d'ingénieurs publiques tunisiennes. **Liste proposée, à vérifier**, avec les alias à compléter : ENIT, ENIS (Sfax), ENIM (Monastir), ENISo (Sousse), ENIG (Gabès), ENIB (Bizerte), ENICarthage, ENSIT, INSAT, SUP'COM, ENSI, École Polytechnique de Tunisie (EPT), ENIGa (Gafsa), ENIKr (Kairouan), INAT, ESSAI, ENSTAB (Borj Cédria), ESIM.

## Questions ouvertes

- ~~A~~ Décidé : toute école étrangère rend le candidat éligible (troisième condition).
- ~~B~~ Décidé : mots-clés **et** liste de cabinets de conseil ; l'expérience dans un **fonds d'investissement** compte aussi. Liste de départ à proposer avec le lot 2, puis versionnée dans `data/referentiels/structures.json`.
- ~~C~~ Décidé : liste des écoles d'ingénieurs publiques ci-dessus validée (à compléter au fil des CV, priorité 12).
- **D (e-mails).** La mission du 7 décembre prévoit l'envoi **par la plateforme** (SMTP du domaine), alors que la règle précédente faisait envoyer les e-mails par Odoo. Confirmez-vous l'envoi par la plateforme ? Il faut aussi :
  - l'adresse d'expédition ;
  - le Reply-To ;
  - l'accès au DNS de mymatine.com (SPF, DKIM).
- **E (relance).** Combien de jours avant de relancer un candidat qui n'a pas réservé ?

## Purge proposée (rien n'est supprimé avant votre validation, ligne par ligne)

| Élément | Où | Place gagnée |
|---|---|---|
| Cache npm (`~/.npm`) : aucune dépendance n'est installée sur le serveur | serveur | 9,4 Mo |
| `backups/avant-v2.sqlite` et `backups/apres-v2.sqlite` (anciennes copies manuelles, non compressées) | serveur | moins de 1 Mo |
| Sauvegardes manuelles `v3-avant-pipeline-…` (à garder tant que le retour arrière vers la v3 est possible) | serveur | moins de 1 Mo |
| Fichiers « (original) » du dossier de travail | PC | à mesurer |

Les données de test et les cartes PFE sont gardées.
