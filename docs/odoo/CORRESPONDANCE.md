# Correspondance Odoo → plateforme Matine

Relevé le 7 décembre 2026 sur https://mymatine.com, **en lecture seule** : uniquement `fields_get` (structure) et `search_count` (comptages). Aucune fiche de candidat n'a été lue.
L'appel a été lancé **depuis le serveur de la plateforme**, avec le compte déjà présent dans son `.env`, pour que les identifiants ne passent pas par le PC. Le script a été supprimé juste après.

## 1. Version et protocole

| Élément | Valeur |
|---|---|
| Version | Odoo **13.0** (build `13.0-20210318`), Community, auto-hébergé |
| Protocole retenu | **XML-RPC** (`/xmlrpc/2/common` et `/xmlrpc/2/object`). JSON-2 n'existe qu'à partir de la 19. |
| Méthodes autorisées par le client | `search_read`, `read`, `search_count`, `fields_get`, `read_group`. Toute autre méthode est refusée avant l'envoi (`odoo-xmlrpc.js`, testé). |
| Modules présents | `hr_recruitment`, `hr_recruitment_survey`, `website_hr_recruitment`, `attachment_indexation`, `base_automation` |

## 2. Volumes (comptages)

| Mesure | Valeur |
|---|---|
| Candidatures actives | 2 529 |
| Candidatures archivées (`active = False`) | 6 980 |
| Total | 9 509 |
| Créées de décembre 2025 à novembre 2026 | **1 089**, soit **91 par mois** en moyenne. Pointe : **239** en janvier. Creux : 15 en avril. Août à novembre : 135 par mois. |
| CV en PDF joints aux candidatures | 7 221 |
| PDF reçus depuis le 1er septembre 2026 | 436, de **445 Ko** en moyenne |

## 3. Constat important : Odoo ne fournit pas le texte des CV

Le module `attachment_indexation` est installé, mais **les 436 PDF récents ont tous `index_content = "application"`**. C'est la valeur par défaut d'Odoo quand il n'a pas pu lire le PDF (la bibliothèque `pdfminer` manque probablement sur le serveur Odoo).

Conséquences :
- **le texte du CV doit être extrait par la plateforme** ;
- défaut corrigé dans le lot 1.3 : la version en ligne aurait enregistré le mot « application » comme texte du CV.

## 4. Champs de `hr.applicant` → dossier de la plateforme

| Champ Odoo | Type | Champ de la plateforme | Repris ? |
|---|---|---|---|
| `id` | entier | `odooId`, et la table `odoo_links` (évite les doublons) | oui |
| `partner_name` | texte | `prenom` + `nom` (premier mot = prénom, 80 caractères au plus) | oui |
| `email_from` | texte | `email` | oui |
| `partner_mobile`, sinon `partner_phone` | texte | `tel` | oui |
| `job_id` | → `hr.job` | campagne, par la table de correspondance (`odoo:postes`). Un poste non relié est **mis en attente et signalé**, jamais deviné. | oui |
| `stage_id` | → `hr.recruitment.stage` | historique en lecture seule (`odoo_stages`). Il ne déplace pas le dossier : celui-ci entre à l'étape « Nouveau ». | trace seulement |
| `create_date` | date | `odooRecuLe` ; filtre `ODOO_SYNC_SINCE` | oui |
| `write_date` | date | curseur de synchronisation | technique |
| `active` | booléen | `False` → dossier marqué « retiré dans Odoo », sans suppression | oui |
| `type_id` | → `hr.recruitment.degree` | **`diplome`** (Ingénieur, Master, Licence, BTS…). Renseigné sur 55 % des fiches. | **proposé** |
| `x_profil` | liste | **`profilOdoo`** (Analyst, Associate, Expert, Intern, Office Manager). Renseigné sur 99 % des fiches. | **proposé** |
| `x_year_experience` | entier | **`anneesExperience`**. Renseigné sur 45 %. | **proposé** |
| `x_experience_consulting` | entier | **`anneesConseil`**. Renseigné sur 36 %. Utile au filtre d'éligibilité de l'étape 2 (« stage en conseil »). | **proposé** |
| `source_id` | → `utm.source` | **`sourceOdoo`** (LinkedIn, site web, TBS collaboration…). Renseigné sur 52 %. | **proposé** |
| Pièce jointe PDF (`ir.attachment`) | fichier | **texte** extrait (`cvTexte`), identifiant de la pièce jointe (`cvOdooAtt`), bouton « Ouvrir le CV dans Odoo ». | texte oui, PDF : **à décider** (§ 6) |

### École ou établissement : aucun champ dans Odoo

Aucun champ standard ni personnalisé (`x_…`) ne contient l'école. Les 533 étiquettes (`categ_ids`) décrivent des pays et des secteurs, pas des écoles.
**Proposition :** détecter l'école dans le **texte du CV** (étape 2, référentiel `data/referentiels/ecoles.json` avec alias). Si elle est absente ou ambiguë, le statut est « à vérifier ».
Autre solution, plus fiable mais qui demande un administrateur Odoo : créer un champ `x_ecole` dans Odoo.

### Non repris (restent dans Odoo)

- `salary_expected` : donnée sensible, inutile au tri.
- `description` : texte libre, contenu imprévisible.
- `categ_ids` (pays, secteurs).
- `partner_id`, `user_id` (responsable Odoo), `priority`, `kanban_state`, `availability`, `date_closed`, `emp_id`, `department_id`, `company_id`, `campaign_id`, `medium_id`, `x_ref_cv`.
- Les PDF des candidatures **créées avant `ODOO_SYNC_SINCE`** : aucun import de l'historique.

## 5. Étapes Odoo (pour mémoire)

19 étapes, dont plusieurs propres à des projets (experts, consultants externes, missions). Elles ne sont **pas** reproduites dans la plateforme. Le dossier entre à l'étape « Nouveau ». Les changements d'étape faits dans Odoo restent consultables sur la fiche, en lecture seule. Rien n'est renvoyé vers Odoo.

## 6. Décisions (7 décembre 2026)

1. **PDF : copié dans la plateforme** (décision de l'administrateur : « on voulait effectuer aussi l'ingestion du PDF »). Le texte est extrait par la plateforme (`pdf-text.js`, pdf.js, 3,4 Mo). La place prise reste très faible : voir `docs/CAPACITE.md`, scénario « avec copie du PDF », environ 13 ans avant 80 % du quota.
2. **École : jugée dans l'avis sur le CV.** L'école est lue dans le texte du CV au moment du jugement du CV, qui donne un avis. Cet avis, validé par le recruteur, prépare l'e-mail : refus si le candidat n'est pas retenu selon les critères, sinon lien pour continuer son parcours. Voir `docs/BACKLOG.md`, lot 2.
3. **Champs repris :** diplôme, profil, années d'expérience, années en conseil, source. Livrés dans la version 4.2.0, ils serviront à l'avis.
