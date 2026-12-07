# Audit Odoo (partie 2, phase 0)

Ce document ne contient **aucune donnée de candidat** : uniquement la structure d'Odoo (étapes, champs, modèles, tâches) et des comptages.

## 1. Version et hébergement (relevés le 7 décembre 2026)

| Élément | Valeur | Source |
|---|---|---|
| Version | **13.0** (build `13.0-20210318`) | `POST https://mymatine.com/web/webclient/version_info` (route publique, lecture seule) |
| Édition | **Community** (`server_version_info[5]` vide) | idem |
| Hébergement | **auto-hébergé** (serveur interne ou VPS), confirmé par l'administrateur | l'édition Community exclut Odoo Online et Odoo.sh |
| Branche retenue | **A** : module `matine_ats_connector`, **reporté**. Le 7 décembre 2026, l'administrateur a choisi de commencer par le **seul recueil des CV**, sans droits d'administration dans Odoo : la plateforme lit Odoo par l'accès XML-RPC standard, avec son compte recrutement (voir `docs/odoo/RECUEIL.md`). | mission, 2.4 ; décision de l'administrateur |

**Syntaxe imposée par Odoo 13 pour le module :** pas de `@api.multi`, `name` au lieu de `datas_fname` sur `ir.attachment`, `attrs` et `<tree>` autorisés (`<list>` n'existe qu'à partir de la 18).

**Point d'attention :** la version 13 n'est plus maintenue par Odoo S.A. depuis octobre 2022 (plus de correctifs de sécurité). Le module sera écrit pour la 13, sans rien qui empêche une montée de version plus tard.

## 2. Méthode d'audit

- **Uniquement sur la copie de test**, jamais sur la production.
- Outil : `node scripts/odoo-audit.mjs` (choisi par l'administrateur à la place de `mcp-server-odoo`, pour ne rien installer).
  - Il refuse l'adresse de la production.
  - Il n'appelle que des méthodes de lecture (`search_read`, `read`, `search_count`, `fields_get`, `read_group`).
  - Pour les candidats, il ne fait que des comptages : aucune fiche n'est lue.
  - Testé contre un faux Odoo 13 : `node tests/odoo-audit.js`, 17/17.
- Connexion : `.env.odoo-test`, à remplir par l'administrateur à partir de `.env.odoo-test.example`. Ce fichier n'est jamais dans Git et n'est jamais déployé.

## 3. Résultats

*À compléter après l'exécution de l'audit sur la copie de test.* On y trouvera :
- les modules installés (recrutement, `attachment_indexation`, `base_automation`, modules spécifiques) ;
- les étapes de recrutement avec leur ordre et leur nombre de candidatures ;
- les champs personnalisés de `hr.applicant` et `hr.job` (`x_`, Studio, manuels) ;
- les modèles d'e-mails, les actions automatisées et les tâches planifiées ;
- les CV : nombre de PDF et part dont le texte est indexé (`index_content`) ;
- les volumes : candidatures, postes, sources.

## 4. Correspondance des étapes Odoo ↔ ATS

*À compléter après l'audit.* Une étape sans équivalent sera marquée « à décider ».

## 5. Correspondance des champs

*À compléter après l'audit* : les champs recueillis dans l'ATS, et ceux qui restent dans Odoo.
