---
name: reclasser-stages
description: Repère les candidatures de Matine Recrutement déposées sur un poste (Analyste, Senior…) dans Odoo alors que le candidat demande en réalité un STAGE (PFE, stage de fin d'études), en lisant la motivation saisie sur mymatine.com et le CV anonymisés, et dépose pour chacune une PROPOSITION que le recruteur confirme sur la fiche (le reclassement en Intern change alors le poste dans Odoo et la campagne sur la plateforme). À utiliser dès que l'utilisateur parle de candidatures mal classées, de stagiaires qui ont postulé sur le poste d'analyste ou de senior, de reclasser en stage ou en Intern, ou de problèmes de poste dans Odoo (« /reclasser-stages », « des PFE ont postulé sur Analyste », « vérifie les candidatures qui devraient être en Intern »).
argument-hint: "[identifiant de campagne] [nombre de dossiers, 20 par défaut]"
---

# Reclasser en stage les candidatures mal classées

Des candidats qui cherchent un stage postulent par erreur sur un poste (Analyste, Senior…) sur mymatine.com. La plateforme les repère déjà par règles (puce « Vise un stage » ou « Stage ? »). Cette commande tranche les cas ambigus. **Elle ne déplace rien** : elle dépose une proposition, et le recruteur reclasse lui-même depuis la fiche.

## Outils
- **Serveur MCP `matine-recrutement`** : `list_stage_candidates` (lecture, anonymisé), `submit_stage_proposal` (proposition, une confirmation par dossier).
- **Aucun fichier, aucune mémoire.** Les dossiers sont désignés par leur identifiant opaque `d_…` ; ne cherche jamais à identifier un candidat.

## Étapes
1. **Lister** : `list_stage_candidates` (campagne et nombre donnés, 20 par défaut).
2. **Décider, pour chaque dossier**, si le candidat **demande un stage** plutôt que le poste :
   - **oui** : la motivation parle de stage, PFE, projet de fin d'études, stage de quelques mois, internship ; ou l'objectif du CV est un stage ; ou le candidat est étudiant et doit faire son PFE dans les mois qui viennent ;
   - **non** : un stage déjà effectué dans le CV (c'est le contenu normal d'un CV) ; un diplômé qui vise un premier poste ; une simple mention « disponible immédiatement » ;
   - **en cas de doute : non.** Un faux « oui » ferait changer le poste dans Odoo.
3. **Montrer** à l'utilisateur un tableau : identifiant, poste d'origine, verdict des règles, ta décision, justification, citation. Demande s'il veut en changer.
4. **Déposer** chaque proposition avec `submit_stage_proposal` (identifiant, `vise`, justification d'une phrase, citation **exacte** de la motivation ou du CV, vérifiée mot pour mot). Jamais le nom du candidat dans le texte.
5. **Conclure** : nombre de propositions « vise un stage ». Rappelle que le recruteur les voit sur la fiche (carte « Cette candidature vise-t-elle un stage ? ») et dans « Contacts prioritaires » (filtre « Vise un stage »), et que **seul son clic** reclasse : le poste change dans Odoo, puis le dossier passe dans la campagne Intern.
