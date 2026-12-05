---
name: enrichir-relances
description: Complète les relances de l'entretien guidé d'une campagne Matine Recrutement — mots-clés attendus par question, synonymes français et anglais, abréviations, erreurs de dictée fréquentes, 2 à 3 variantes de chaque relance — montre les différences, puis applique après confirmation. À utiliser quand l'utilisateur trouve les relances répétitives, trop fréquentes, mal ciblées, ou veut améliorer les mots-clés ou la reconnaissance des réponses dictées d'une campagne (« Lina relance trop », « ajoute des synonymes », « enrichis les relances de la campagne CDI »).
argument-hint: "<campagne>"
---

# Enrichir les relances d'une campagne

L'entretien avec Lina est sans IA : les relances viennent de règles. Une relance « mots-clés » part quand au moins la moitié des notions attendues manque dans la réponse. Une notion est présente si le candidat emploie l'un de ses équivalents.

Plus les équivalents sont justes, moins on relance à tort ; et plus les variantes sont nombreuses, moins Lina se répète.

## Outils
Serveur MCP `matine-recrutement` :
- `campaign_config_get` ;
- `campaign_config_preview` ;
- `campaign_config_update`, avec confirmation.

Aucune donnée de candidat n'est nécessaire. N'utilise pas d'autre commande.

## Étapes
1. **Lire la campagne** avec `campaign_config_get` : questions de chaque partie (`modele.parts`), `motsCles` actuels (par numéro de question, dans l'ordre de l'entretien, à partir de 0), relances du modèle (`modele.relances`) et `relanceMinMots`.
   - Si la campagne n'a pas sa propre copie du modèle, ses questions sont celles du modèle standard, qui a déjà une banque de relances (`banques/relances.json`). Propose alors seulement des mots-clés propres au poste.
2. **Pour chaque question importante** (pas la date de disponibilité ni le préavis), propose :
   - **3 à 4 notions** (`mots`), ce qu'une bonne réponse doit contenir ;
   - **pour chaque notion, ses `synonymes`** :
     - équivalents français et anglais (réponses en anglais) ;
     - abréviations (« KPI », « BFR », « CA ») et leurs formes dictées (« k p i », « b f r ») ;
     - erreurs de dictée courantes (« excelle » pour Excel, « pour et bi » pour Power BI) ;
   - **2 à 3 variantes de relance ciblée**, génériques : jamais de prénom, pas d'autre variable que `{mots}`, 300 caractères au plus.
3. **Vérifier l'équilibre** : une relance est utile si elle aide le candidat à compléter, pas si elle le piège. Évite les notions trop pointues pour le niveau du poste.
4. **Montrer les différences** avec `campaign_config_preview`, avec le patch `{ "motsCles": { "<n°>": { "mots": [...], "synonymes": { "mot": [...] }, "relance": [...] } } }`. Explique en une ligne par question ce qui change.
5. **Appliquer** sur un « oui » explicite avec `campaign_config_update`. Si des entretiens sont en cours, l'outil refuse : propose d'attendre, et n'utilise `force` que si l'utilisateur l'accepte.
6. **Rappeler** que les nouvelles variantes de relance devront être filmées pour l'avatar vidéo. Elles apparaissent dans la liste des phrases à enregistrer de l'onglet Système ; en attendant, la voix du navigateur les lit.
