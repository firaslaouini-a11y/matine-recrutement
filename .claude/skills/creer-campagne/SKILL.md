---
name: creer-campagne
description: Prépare une campagne de recrutement complète sur Matine Recrutement à partir d'un brief (poste, contrat PFE ou CDI, niveau, compétences) — fiche de poste, critères obligatoires et souhaitables, pondérations, 6 questions de présélection, questions d'entretien avec mots-clés et relances, sujets du PFE Book pour un stage — puis la crée (inactive) ou met à jour une campagne existante après confirmation. À utiliser dès que l'utilisateur veut ouvrir, rédiger, configurer ou préparer une offre, un poste, un stage PFE ou une campagne (« on recrute un analyste data en CDI », « prépare la campagne PFE finance 2027 »).
argument-hint: "<brief du poste> [identifiant de campagne existante]"
---

# Créer ou préparer une campagne

Tu transformes un brief en une campagne prête à relire. Aucune donnée de candidat n'est utilisée ni nécessaire.

## Outils
Serveur MCP `matine-recrutement` :
- `campaign_config_get` : partir d'une campagne existante ou s'en inspirer ;
- `campaign_config_preview` : montrer l'aperçu, sans rien écrire ;
- `campaign_config_update` : écrire, avec la confirmation de l'utilisateur.
  - Pour une **nouvelle** campagne : `create: true`, avec `typeContrat` (`stage_pfe` ou `cdi`) et `titre` dans le patch. La campagne est créée **inactive**.
  - Ressource utile : `matine://grilles/<campagne>` pour voir une grille existante.

## Étapes
1. **Clarifier le brief**, en une seule question groupée si des éléments manquent : intitulé, contrat (PFE ou CDI), niveau ou années d'expérience, compétences clés, lieu, date de début. N'invente pas d'exigence que le brief ne contient pas.
2. **Rédiger la proposition**, en français, sobre :
   - **Offre** : `titre`, `description` (3 à 5 phrases), `missions`, `profil`, `exigences`, `experienceRequise` (CDI), `lieu`.
   - **Grille** (`modele.grille`, 6 à 10 critères) : `id` en minuscules, `label`, `short`, `desc`, `niveau` (`obligatoire` ou `souhaitable`) et 1 à 3 `indices`. Pas plus de 4 critères obligatoires : ce sont ceux sans lesquels on ne recrute pas.
   - **Pondérations** (`poids` : cv, formation, questionnaire, entretien, logique) : leur somme fait 100.
   - **Seuils** (`seuils` : haut et moyen) : par défaut 80 et 60.
   - **Présélection** (`modele.quest`) : 6 questions de type `choice` (avec `o` et `pts`) ou `date`.
   - **Entretien** (`modele.parts`) :
     - 5 parties (présentation, français, anglais, cas ou mise en situation, motivation), dans les 20 minutes ;
     - pour chaque question importante, des `motsCles` par numéro de question, avec des `synonymes` par mot (français, anglais, abréviations, erreurs de dictée courantes comme « k p i ») et 2 à 3 variantes de `relance` génériques, sans prénom.
   - **Pour un PFE** : 2 à 4 sujets du PFE Book à mettre en avant, cités par leur référence, dans la description.
   - **Mode d'entretien** : `oral_obligatoire`. L'entretien reste oral, avec la transcription sur l'appareil du candidat.
3. **Montrer l'aperçu** : appelle `campaign_config_preview` (avec `create: true` pour une nouvelle campagne) et présente les différences lisiblement. Corrige si le schéma refuse quelque chose.
4. **Écrire**, sur un « oui » explicite : `campaign_config_update` (avec `create: true` si c'est une création ; `force` seulement si l'utilisateur l'accepte malgré des entretiens en cours).
5. **Conclure** :
   - l'identifiant de la campagne ;
   - le rappel de l'**activer** dans l'espace recruteur (onglet Campagnes) après relecture ;
   - le lien de candidature à partager depuis cet onglet.

## Pourquoi
- **Campagne créée inactive** : aucun candidat ne voit une offre avant la relecture humaine.
- **Critères obligatoires peu nombreux et prouvables** : l'évaluation demande une preuve pour chacun, et un obligatoire non prouvé met le dossier « à examiner ».
- **Relances génériques et variées** : elles restent utilisables en vidéo préenregistrée et évitent l'effet répétitif.
