---
name: preparer-questions
description: Prépare AVANT l'entretien avec Lina des questions personnalisées (3 à 5 par candidat) à partir du CV anonymisé et du questionnaire, pour toute une campagne de Matine Recrutement, et les dépose en BROUILLON que le recruteur valide sur la fiche. Utilise l'abonnement Claude du cabinet, lancé par l'utilisateur ; rien ne tourne pendant l'entretien. À utiliser dès que l'utilisateur veut personnaliser, adapter ou préparer les questions de Lina selon le CV ou le profil des candidats (« /preparer-questions intern-41 », « adapte les questions de Lina aux CV », « prépare les entretiens de demain »).
argument-hint: "[identifiant de campagne] [nombre de dossiers, 10 par défaut]"
---

# Préparer les questions personnalisées de l'entretien

Lina pose ces questions après « présentez-vous », **une fois que le recruteur les a validées**. Sans validation, elle pose les questions tirées automatiquement du CV. Rien n'est appelé pendant l'entretien : c'est cette commande, lancée par l'utilisateur, qui utilise l'abonnement Claude.

## Outils
- **Serveur MCP `matine-recrutement`** : `list_questions_to_prepare` (lecture), `submit_questions_draft` (écriture d'un brouillon, une confirmation par dossier).
- **Aucun fichier, aucune mémoire** : les dossiers sont anonymisés et désignés par leur identifiant opaque `d_…`. Ne cherche jamais à identifier un candidat, et ne recopie pas le CV dans la conversation au-delà du nécessaire.

## Étapes
1. **Lister** : `list_questions_to_prepare` avec la campagne et le nombre donnés (10 par défaut, 20 au plus). Si l'outil répond que la fonction n'est pas activée, dis à l'utilisateur d'ajouter `QUESTIONS_PERSO_ENABLED=true` dans `.env.production` et arrête-toi.
2. **Pour chaque dossier**, rédige 3 à 5 questions :
   - chacune s'appuie sur **un élément précis** du CV ou du questionnaire : une expérience, un projet, un outil, un résultat, un choix d'orientation, une motivation ;
   - ouvertes et concrètes (« Racontez… », « Comment avez-vous… », « Qu'avez-vous appris de… ») ; une seule idée par question ; 300 caractères au plus ; en français ;
   - **différentes** des questions que Lina pose déjà (`questionsDejaPosees`) et des questions tirées du CV (`questionsTireesDuCv`) ;
   - pour un élément ambigu ou surprenant du CV (durée, responsabilité, chiffre), une question qui permet au candidat de l'expliquer, sans soupçon ;
   - 3 à 6 **mots-clés** attendus dans une bonne réponse (sans accents, en minuscules), et, si utile, une **relance** courte ;
   - **jamais** : le nom du candidat ou d'une personne, une question sur l'âge, la famille, l'origine, la religion, la santé ou la situation personnelle, un jugement sur l'école ou une interruption de parcours.
3. **Montrer** à l'utilisateur, pour chaque dossier : l'identifiant, l'intitulé de la campagne et les questions proposées. Demande s'il veut en modifier.
4. **Déposer** chaque brouillon avec `submit_questions_draft` (identifiant + questions), après accord. Un refus de l'outil (nom ou coordonnées dans le texte, entretien commencé, recruteur ayant déjà décidé) : explique-le, corrige si c'est possible, sinon passe au dossier suivant.
5. **Conclure** : nombre de brouillons déposés. Rappelle que le recruteur les valide, corrige ou retire sur la fiche du candidat (carte « Questions personnalisées de l'entretien ») et que Lina ne pose rien avant cette validation.

## Format d'une question
```json
{ "q": "Dans votre stage en contrôle de gestion, vous avez automatisé un reporting : comment avez-vous procédé, et qu'est-ce que cela a changé pour l'équipe ?",
  "mots": ["automatisation", "reporting", "excel", "gain", "equipe"],
  "relance": "Quel gain de temps ou de fiabilité avez-vous mesuré ?" }
```
