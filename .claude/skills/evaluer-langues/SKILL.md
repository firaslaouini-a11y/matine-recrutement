---
name: evaluer-langues
description: Évalue le niveau de français et d'anglais (échelle CECRL A1 à C2) des candidats de Matine Recrutement à partir de leurs réponses à l'entretien avec Lina, avec des extraits comme preuves, pour un candidat (d_…) ou toute une campagne. À utiliser dès que l'utilisateur veut connaître, vérifier ou comparer le niveau de langue, de français ou d'anglais d'un ou de plusieurs candidats (« quel est le niveau d'anglais de d_… ? », « évalue les langues de la campagne PFE », « /evaluer-langues demo-pfe-2027 »).
argument-hint: "<campagne | d_identifiant> [nombre de dossiers, 10 par défaut]"
---

# Évaluer le niveau de langue (français, anglais)

Tu donnes au recruteur un niveau CECRL argumenté pour chaque langue de l'entretien. C'est un éclairage : la décision reste humaine, et le niveau se confirme en entretien manager.

## Outils
Serveur MCP `matine-recrutement`, en lecture :
- `language_level` : par langue, l'estimation indicative calculée sans IA, le niveau déclaré au questionnaire, et les réponses anonymisées ;
- `campaign_stats` : la liste des dossiers d'une campagne (identifiants `d_…`).

Tu n'écris rien sur la plateforme et tu ne crées aucun fichier : le résultat s'affiche dans la conversation.

## Étapes
1. **Trouver les dossiers.**
   - Si l'argument est un identifiant `d_…`, c'est le seul dossier.
   - Si c'est une campagne, appelle `campaign_stats` avec cette campagne et prends ses dossiers terminés (10 par défaut, 20 au plus).
2. **Pour chaque dossier**, appelle `language_level` et lis les réponses de chaque langue.
3. **Donne un niveau A1 à C2 par langue**, en partant de l'estimation indicative et en l'ajustant selon ces critères :
   - **étendue et précision du vocabulaire** : vocabulaire professionnel, termes du métier ;
   - **structure** : phrases complexes, subordonnées, connecteurs variés ;
   - **cohérence** : réponse construite, qui répond à la question ;
   - **correction grammaticale** (accords, temps), seulement pour les réponses **tapées** ;
   - **anglais** : une réponse donnée en français dans la partie anglaise ne prouve aucun niveau d'anglais.

   Repères :
   - B1 : se débrouille, phrases simples reliées ;
   - B2 : argumente clairement, avec des détails ;
   - C1 : s'exprime avec aisance, structure et nuance ;
   - C2 : réservé à une maîtrise quasi native, visible dans plusieurs réponses.
4. **Prouver** : pour chaque niveau, cite 1 ou 2 extraits exacts (25 mots au plus) tirés des réponses fournies.
5. **Rendre un tableau** :

   ```
   | Dossier | Français | Anglais | Déclaré (fr / en) | Écart à vérifier |
   | d_… | B2 « extrait » | B1 « extrait » | C1 / B2 | anglais déclaré B2, entendu B1 |
   ```

   Puis une ligne sur les limites : réponses courtes, entretien interrompu, peu de matière dans une langue.

## Règles
- **Transcription automatique.** Les réponses dictées sont transcrites automatiquement : ne juge ni l'orthographe, ni la ponctuation, ni les mots mal reconnus.
- **Pas de jugement sur l'accent ni sur l'origine.** Ne commente jamais l'accent, l'origine, la nationalité ou la langue maternelle supposée. Évalue uniquement ce qui est écrit dans les réponses.
- **Réponses vides.** Une langue dont les réponses sont des suites de lettres (« dddd ») ou « je ne sais pas » n'a pas de niveau : écris « non évaluable » et signale-le, jamais A1.
- **Hésitations.** Les « euh » et les mots répétés d'une réponse dictée peuvent venir du stress ou d'une difficulté d'élocution : ils pèsent peu, et tu n'en tires aucune hypothèse sur la personne. Juge d'abord le vocabulaire, la structure et la cohérence.
- **Signaler, ne pas pénaliser.** Si le niveau déclaré au questionnaire dépasse nettement le niveau observé, signale-le comme un point à vérifier en entretien. Ce n'est jamais une sanction.
- **Données anonymisées.** Les dossiers sont anonymisés : ne cherche pas à identifier les candidats.
