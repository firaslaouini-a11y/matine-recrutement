---
name: calibrer-evaluation
description: Mesure l'accord entre les évaluations proposées par Claude et celles que le recruteur a validées ou corrigées sur Matine Recrutement, repère les critères qui divergent, propose une amélioration de prompts/evaluation.md avec des exemples reformulés, la teste sur les dossiers déjà validés (taux d'accord avant et après), puis l'applique après accord avec un commit. À utiliser quand l'utilisateur veut calibrer, ajuster, améliorer ou vérifier la fiabilité de l'évaluation automatique (« Claude note trop sévèrement l'anglais », « est-ce que l'IA est d'accord avec moi ? », « calibre l'évaluation »).
---

# Calibrer l'évaluation

Le but : que les propositions de Claude se rapprochent du jugement du recruteur, critère par critère, sans jamais copier de données de candidat dans le dépôt.

## Outils
- **Serveur MCP `matine-recrutement`, en lecture seule** : `evaluation_agreement`, `get_dossier` et `campaign_config_get`.
- **Fichier modifié** : `prompts/evaluation.md`, seulement, et seulement après l'accord de l'utilisateur.
- **Ce que tu ne fais pas** : aucun appel à `submit_evaluation` (le test de calibration n'enregistre rien) et aucune autre commande SSH.

## Étapes
1. **Mesurer** : appelle `evaluation_agreement` (avec `campaign_id` et `days` si l'utilisateur les précise). Présente :
   - le nombre de dossiers validés et corrigés ;
   - l'écart moyen et l'écart absolu moyen ;
   - le taux d'accord sur la recommandation ;
   - les critères dont l'écart absolu moyen est ≥ 0,5, avec leur sens (Claude sous-note ou sur-note).

   S'il y a moins de 5 dossiers validés, dis que l'échantillon est trop petit pour conclure, et arrête-toi sauf si l'utilisateur insiste.
2. **Comprendre** : pour les 3 à 5 dossiers les plus divergents (`lesPlusDivergents`), lis le dossier avec `get_dossier` et compare la note de Claude à celle du recruteur. Formule l'écart en une phrase par critère, par exemple : « Claude met 2 en anglais dès que la réponse est courte, le recruteur met 3 si le vocabulaire est juste. »
3. **Proposer** une modification courte de `prompts/evaluation.md` : une précision du barème du critère, et 2 à 4 exemples.
   - **Les exemples sont reformulés et synthétiques.** N'y mets jamais une phrase réelle d'un candidat, ni un identifiant `d_…`, ni un détail qui permettrait de le reconnaître (le dépôt Git ne doit contenir aucune donnée de candidat).
   - Écris un exemple dans le style : « Réponse anglaise de 40 mots, phrases simples mais justes → 3, pas 2. »
   - Montre le diff à l'utilisateur.
4. **Tester avant d'appliquer** : sur un échantillon de dossiers déjà validés (10 au plus, en commençant par les divergents) :
   - réévalue chaque dossier avec les consignes **actuelles** puis avec les consignes **proposées**, dans cette conversation et sans rien enregistrer ;
   - calcule, pour chaque version, l'écart absolu moyen avec le score validé et le taux d'accord sur la recommandation ;
   - présente un tableau avant / après.

   N'applique la modification que si l'accord progresse (ou si l'utilisateur le demande en connaissance de cause).
5. **Appliquer**, sur un « oui » explicite :
   - modifie `prompts/evaluation.md` et incrémente la version dans son titre ;
   - fais un commit avec un message du type « Évaluation : calibration de <critères> (accord X % → Y %) ».
   - Le changement s'applique aux prochaines évaluations (Claude Code, MCP et « Évaluer via claude.ai ») après le prochain déploiement, car le fichier est aussi servi par la plateforme.

## Pourquoi
- **Pourquoi tester avant d'appliquer** : une consigne qui « semble » meilleure peut dégrader d'autres critères.
- **Pourquoi des exemples synthétiques** : ils gardent l'enseignement sans exposer de données de candidat.
