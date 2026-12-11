# Non-régression et retour arrière

## Points de retour

| Point | Valeur |
|---|---|
| Commit en production avant le pipeline | `263fdb9300930a234b85c71441951d0b6012c0cf` (6 décembre 2026, 16 h 31, déployé à 16 h 40, identique à `/health`) |
| Tag Git | `v3-avant-pipeline` (annoté, pointant sur ce commit) |
| Archive Git complète | `C:\Users\Firas AOUINI\Downloads\matine-v3-avant-pipeline.bundle`, vérifiée par `git bundle verify` : historique complet, 9 références. **À copier dans le dossier synchronisé avec SharePoint ou OneDrive.** |
| Dépôt distant | aucun pour l'instant : le tag n'a pas pu être poussé (voir le dépôt GitHub privé, encore à créer) |
| Sauvegarde des données de production | sur le serveur : `/home/matine-recrutement/backups/v3-avant-pipeline-2026-12-06-1742/` (base compressée, 56 documents, et 18 fichiers joints). Prise sur le serveur, sans copie sur le PC (données de candidats). |
| Test de restauration | `scripts/restore.cjs` lancé sur le serveur vers un dossier temporaire, jamais vers `recrutement/data` : 56 documents, 18 fichiers joints, intégrité OK, puis dossier temporaire supprimé (6 décembre 2026). |

Le tag `v3-avant-pipeline` est mentionné dans ce document mais n'en fait pas partie. Les tags suivants (`v4-pipeline`, `v5-odoo`) seront notés ici, avec leur archive et leur sauvegarde, avant chaque mise en production.

## Branches

- `main` : la production. Pas de commit direct avant validation.
- `feature/pipeline` : partie 1, créée à partir de `v3-avant-pipeline`.
- `feature/odoo` : partie 2, créée plus tard à partir du tag de la partie 1.

## Interrupteurs (désactivés par défaut)

| Réglage (`.env` du serveur) | Effet quand il est désactivé |
|---|---|
| `PIPELINE_V2_ENABLED` | Aucun onglet Pipeline, aucun formulaire de feedback, aucune file d'e-mails, aucun rôle Intervieweur : l'application se comporte exactement comme la version `v3-avant-pipeline`. |
| `ODOO_SYNC_ENABLED` (depuis la 4.2.0) | `false` : aucune lecture automatique. L'onglet Odoo reste disponible pour la « Lecture à blanc » et pour « Recevoir ce lot » (1 à 10 candidatures, seulement sur clic du recruteur, pour tester pas à pas). Absent : l'ancien `ODOO_ENABLED` décide. |
| `ODOO_ENABLED` (ancien nom) | Sans `ODOO_SYNC_ENABLED` : les routes `/api/odoo/*` répondent 404, aucun échange avec Odoo. |
| `PFE_BOOK_ENABLED` (depuis la 4.7.2) | Le PFE Book reste masqué : `#postuler` et le menu « Stages PFE » mènent directement à l'offre PFE de mymatine.com, et la fiche n'a pas de carte « Sujet PFE attribué ». |

Leur état s'affiche dans l'onglet Système (mode administrateur).

## Inventaire à ne pas casser

Tout ce qui est décrit dans `ETAT-ET-PROMPTS.txt` (partie 1) doit fonctionner à l'identique. Chaque point est couvert par les tests automatiques (`node tests/run-all.js`, 632 vérifications au 6 décembre).

- **Parcours candidat** :
  - accueil, PFE Book, offres d'emploi ;
  - consentements (loi 2004-63, INPDP) ;
  - candidature avec le CV en PDF lu sur le poste, présélection ;
  - entretien **oral obligatoire** avec Lina (dictée sur l'appareil, 20 minutes imposées par le serveur, relances) ;
  - test de 6 questions tirées par le serveur ;
  - Mon espace candidat (compte, suivi, étape, suppression) ;
  - reprise après coupure.
  - Tests : `run`, `e2e`, `written`, `nokey`, `candspace`, `account`, `lot-a`, `lot-c`, `lot-g`, `lot-l`, `lot-n`.
- **Espace recruteur** :
  - vue d'ensemble, candidats (10 par page), fiche ;
  - recommandations, pré-évaluation sans IA, preuves ;
  - photo masquée jusqu'à la validation ;
  - étapes, campagnes, modèles ;
  - évaluation via claude.ai et Claude Code ;
  - audit de biais et contrôles qualité ;
  - onglet Système et journal ;
  - exports Excel, CSV et PDF ;
  - vue RH et mode administrateur.
  - Tests : `e2e`, `phase2`, `lot-b`, `lot-e`, `lot-f`, `lot-h`, `lot-j`, `lot-m`.
- **Claude Code** :
  - serveur MCP `matine-recrutement` (16 outils, ressources, prompt ; 18 outils à partir du lot 1C) ;
  - `/evaluer-candidatures` ;
  - skills `trier-cv`, `calibrer-evaluation`, `creer-campagne`, `enrichir-relances`, `preparer-entretien-manager`, `rapprocher-vivier`, `evaluer-langues`.
  - Tests : `lot-i`, `lot-k`.
- **Exploitation** :
  - sauvegardes quotidiennes et avant chaque déploiement ;
  - anonymisation à 12 et 24 mois ;
  - sécurité (CSP, contrôle de l'origine, droits côté serveur) ;
  - déploiement avec tests et migrations essayées sur une copie.
  - Tests : `lot-e`, `lot-f`, `lot-n`, `phase2`.

## Retour arrière (du plus léger au plus lourd)

1. **Désactiver l'interrupteur** : dans le `.env` du serveur, `PIPELINE_V2_ENABLED=false` ou `ODOO_ENABLED=false`, puis redémarrer le site. Pas de redéploiement.
2. **Redéployer l'ancien code** :
   ```
   git switch -c retour-v3 v3-avant-pipeline
   .\deploy\push-alwaysdata.ps1
   ```
   Les migrations n'ajoutent que des éléments, l'ancien code ignore les nouveaux champs, et les candidatures reçues entre-temps sont conservées.
   **Testé le 6 décembre 2026 sur une copie locale** (`node tests/retour-arriere.js`, 9/9) : données écrites par la v4 (étapes, décisions, feedback, e-mails, intervieweurs), puis servies par le code `v3-avant-pipeline`, puis de nouveau par la v4. La v3 démarre, garde toutes les candidatures, et chaque candidat voit la bonne étape ; au retour en v4, rien n'est perdu.
   Pour cela, l'étape recopiée dans le dossier (`etape.index`) garde le sens de la v3 (position dans la liste d'étapes de la v3) ; la v4 lit l'identifiant d'étape (`etape.v2`). Un dossier déplacé à l'ancienne pendant que l'interrupteur est désactivé est repris au bon endroit à l'activation (même règle que la migration 008).
3. **Restaurer les données** avec `scripts/restore.cjs` : en dernier recours seulement, et **uniquement sur demande explicite de l'administrateur**. Tout ce qui a été reçu depuis la sauvegarde serait perdu. Sur le serveur :
   1. arrêter le site dans l'administration alwaysdata ;
   2. lancer `node recrutement/scripts/restore.cjs <dossier de sauvegarde> recrutement/data --force` ;
   3. redémarrer le site.

**Règle** : aucune migration ne supprime ni ne renomme une colonne ou un champ existant.

## Mise en production 4.18.0 (11 décembre 2026)

- Commit `5dfe42b` sur `feature/odoo`, déployé avec `deploy/push-alwaysdata.ps1`. Le filtre min/max du score dans « Contacts prioritaires » a été vérifié en production.
- Tests locaux : 1 230/1 230. Sauvegarde effectuée et essai de migration réussi ; aucune migration à appliquer. `/health` confirme la version 4.18.0 et une base disponible.
- `tests/live-e2e.js` n'a pas terminé : ses vérifications des offres PFE et du mode écrit ont échoué, puis le script n'a pas pu cliquer sur « Envoyer ». Le nettoyage a supprimé le candidat de test ; aucune erreur JavaScript ni requête HTTP en erreur n'a été relevée. Le parcours en direct reste à revalider.

## Mise en production 4.17.0 (10 décembre 2026), avec 4.15.0 et 4.16.0

- Tag `v5.17.0-mail-fin-parcours`. Envoi sans la non-régression complète, à la demande de l’administrateur ; suites ciblées passées : `lot-ab`, `lot-c` (4.16.0), `lot-aj`, `lot-v` (4.17.0). Aucune migration ; 604/604 documents.
- 4.15.0 : tout en Intern (les 2 dossiers Analyste regroupés). 4.16.0 : relais de la dictée vers le service vocal du navigateur. 4.17.0 : e-mail automatique de fin de parcours, plus de bouton de compte.
- À vérifier : arrivée de l’e-mail de fin de parcours (courriers indésirables possibles, expéditeur @alwaysdata.net).
- Retour arrière : redéployer le tag `v5.14.0-suivi-entretiens`.

## Mise en production 4.14.0 (10 décembre 2026), avec 4.13.0

- Tag `v5.14.0-suivi-entretiens`. Non-régression complète lancée sur ce code : 1 206/1 211 ; les trois suites en échec (`candspace`, `account` : nom attendu en majuscules depuis 4.12.0 ; `nokey` : point « Équité » gardé tel quel par l’administrateur, relance tirée parmi trois variantes) ont été corrigées dans les tests seulement, puis passent (9/9, 34/34, 32/32 trois fois). Envoi sans relancer la suite (`-SkipTests`). Aucune migration ; 609/609 documents.
- 4.13.0 : onglet « Suivi des entretiens » (lecture seule). 4.14.0 : lecture groupée des dossiers, délais de l’IA raccourcis, plus de téléchargement automatique de la dictée.
- À surveiller : la part d’entretiens passés aux questions préparées (diagnostic de l’oral) avec les délais de 10 s puis 8 s ; les blocages « dictée indisponible » (bouton « Activer la dictée »).
- Retour arrière : redéployer le tag `v5.12.1-noms-poste`.

## Mise en production 4.12.1 (10 décembre 2026), avec 4.12.0

- Tag `v5.12.1-noms-poste`. Envoi sans la non-régression complète, à la demande de l’administrateur ; `lot-ah` (20/20), `lot-r` et `phase2` avaient passé. Migration 016 (`016-noms-majuscules`) essayée sur une copie puis appliquée ; 597/597 documents.
- Non-régression précédente (sur 4.11.1) : 1 166/1 167, seul échec `nokey` (« consent screen mentions the counters ») : le point « Équité » ne cite plus les copies des questions. Question posée à l’administrateur, non tranchée.
- Retour arrière : redéployer le tag `v5.11.1-tout-intern`. Les noms déjà mis en majuscules le restent.

## Mise en production 4.11.1 (10 décembre 2026), avec 4.10.x

- Tag `v5.11.1-tout-intern`. Envoi sans la non-régression complète, à la demande de l'administrateur ; les suites liées avaient passé. 595/595 documents, aucune migration. Test et production alignés.
- Interrupteurs : `ODOO_RECLASSEMENT_ENABLED`, `ODOO_RECLASSEMENT_AUTO`, `ODOO_TOUT_EN_INTERN`. Après la première synchronisation, 42 dossiers ont été regroupés en Intern sur la plateforme seulement, sans aucune écriture dans Odoo. Il reste 287 dossiers en Intern, et 2 en Analyste dont l'entretien a commencé.
- Retour arrière : retirer `ODOO_TOUT_EN_INTERN` puis redéployer. Les dossiers regroupés restent en Intern ; les nouveaux ne le seront plus.

## Mise en production 4.9.0 (10 décembre 2026)

- Commit `1840ec3`. Tests avant envoi : 1 136/1 136. Migration 015 (`score_cv`, `archives`) essayée sur une copie puis appliquée ; 572/572 documents. Test et production alignés.
- Contenu :
  - accueil (offres vers mymatine.com) ;
  - « Toutes les offres » et PFE Book retirés ;
  - score préliminaire du CV et « Contacts prioritaires » ;
  - archivage ;
  - pondérations fixes ;
  - faille caméra corrigée ;
  - nouvelle présentation de Lina et voix féminine unique.
- Retour arrière : redéployer `v5.8.0-questions-perso`. Les deux tables de la migration 015 restent, sans effet.

## Mise en production 4.8.0 (9 décembre 2026), avec 4.7.3 et 4.7.4

- Tag `v5.8.0-questions-perso` (commit `b0f3917`). Tests avant envoi : 1 094/1 094. Aucune migration ; 417/417 documents. Test et production alignés.
- Interrupteurs activés : `PFE_BOOK_ENABLED`, `DICTEE_CLOUD_ENABLED`, `QUESTIONS_PERSO_ENABLED` (en plus de `CANDIDAT_LIEN_SEUL_ENABLED` et Odoo).
- Retour arrière : mettre l'interrupteur concerné à `false` et redéployer ; ou redéployer `v5.7.2-pfe-book`.

## Mise en production 4.7.2 (8 décembre 2026)

- Tag `v5.7.2-pfe-book` (commit `f9133a9`). Tests avant envoi : 1 042/1 042. Aucune migration ; 317/317 documents. Test et production alignés.
- `PFE_BOOK_ENABLED` absent de `.env.production` : PFE Book masqué, comme avant.
- Retour arrière : redéployer `v5.7.1-revue-secu`.

## Mise en production des parties 1 et 2 (8 décembre 2026)

- Étiquettes : `v4-pipeline` (partie 1, pipeline) et `v5-odoo` (partie 2, recueil des CV d'Odoo), posée sur le commit déployé.
- Archive complète : `C:\Users\Firas AOUINI\Downloads\matine-v5-odoo.bundle` (vérifiée), à copier dans le dossier synchronisé avec SharePoint ou OneDrive.
- Sauvegarde des données : faite par `deploy\push-alwaysdata.ps1` juste avant le déploiement (dossier `backups/` du serveur).
- Déployé avec `PIPELINE_V2_ENABLED=false` et `ODOO_ENABLED=false` : comportement identique à la v3 jusqu'à l'activation.
- Retour arrière : niveau 1 (interrupteurs), niveau 2 (`git switch -c retour-v3 v3-avant-pipeline`, testé par `tests/retour-arriere.js`), niveau 3 (restauration, sur demande explicite seulement).

## Mise en production 5.1 (7 décembre 2026)
- Serveur organisé par acteur (`routes/`) et corrections des revues de code et de sécurité. Étiquette `v5.1-odoo`, archive `C:\Users\Firas AOUINI\Downloads\matine-v5.1-odoo.bundle`.
- 775 vérifications au vert avant l'envoi ; sauvegarde des données faite par le script de déploiement.
- Retour arrière : redéployer l'étiquette `v5-odoo` (même schéma de base, aucune migration nouvelle).

## Point de retour avant la synchronisation Odoo en production (7 décembre 2026, 13 h 40)

| Point | Valeur |
|---|---|
| Commit | `fa163e66aba11db26511e67d9423cc17d87ba3a5` (7 décembre 2026, 11 h 59, « Note de mise en production 5.1 »). C'est le commit de l'étiquette `v5.1-odoo`, celle qu'affiche `/health` (`4.0.0 · v5.1-odoo`). `git status` était propre. |
| Étiquette | `v3b-avant-sync-odoo` (annotée), posée sur ce commit, car `v3-avant-pipeline` existait déjà |
| Archive Git complète | `C:\Users\Firas AOUINI\Downloads\matine-v3b-avant-sync-odoo.bundle`, vérifiée par `git bundle verify` : historique complet, 16 références. Empreinte SHA-256 : `9825B252…C062C74C`. **À copier sur SharePoint ou OneDrive.** |
| Sauvegarde des données de production | sur le serveur : `backups/avant-sync-odoo-2026-12-07-1340.sqlite.gz` (56 documents). Rien n'est copié sur le PC. |
| Sauvegarde des données locales (PC, données de test) | `backups\data-avant-sync-odoo-2026-12-07-1339\` (6,5 Mo) |

**Retour arrière de la synchronisation :**
1. Mettre `ODOO_SYNC_ENABLED=false` dans le `.env` du serveur (ou `ODOO_ENABLED=false`, l'ancien nom, toujours reconnu), puis redémarrer. La synchronisation s'arrête. Les dossiers déjà reçus restent.
2. Si besoin, redéployer l'étiquette : `git switch -c retour-sync v3b-avant-sync-odoo`, puis `.\deploy\push-alwaysdata.ps1`.
3. Restaurer les données : **uniquement sur demande explicite de l'administrateur** (voir plus haut, niveau 3).

## Mises en production du 7 décembre 2026 (après-midi)
- 4.2.0 (`v5.2-sync-odoo`) : synchronisation Odoo en lecture seule, `ODOO_SYNC_ENABLED=false`, réception par lot sur clic. 821 vérifications.
- 4.3.0 (`v5.3-avis-cv`) : avis sur le CV (migration 010, additive), `INTERVIEWERS_ENABLED=false`. 859 vérifications, 56/56 documents.
- Aucune écriture dans Odoo (décision de l'administrateur : envoi des e-mails par Odoo reporté).
- Retour arrière : redéployer `v5.2-sync-odoo` (les tables de l'avis sont ignorées par l'ancien code) ou `v3b-avant-sync-odoo`.
- 4.5.0 (`v5.5-parcours-candidat`, 7 décembre 2026, 19 h 03) : parcours du candidat Odoo (lien personnel, réservation, suivi), site public repris de l'application proposée, espace recruteur séparé sur `/recruteur`. Migration 011 (additive). 917 vérifications, 81/81 documents. Retour arrière : redéployer `v5.3.1-odoo-complet` (les tables `liens_candidat` et `rdv_lina` sont ignorées par l'ancien code ; l'espace recruteur revient alors sur `/#admin`).
- 4.5.1 (`v5.5.1-stage-mymatine`, 7 décembre 2026) : stages PFE vers l'offre mymatine.com (intern-41), plus de catalogue de sujets. Aucune migration. Retour arrière : redéployer `v5.5-parcours-candidat`.
- 4.5.2 (`v5.5.2-sur-le-champ`, 7 décembre 2026, 21 h 24) : entretien sur le champ ou sur rendez-vous, signature « L'équipe recrutement de Matine », **synchronisation Odoo activée** (`ODOO_SYNC_ENABLED=true`). Premier envoi coupé (`scp`), relancé avec succès. Première lecture : 73 candidatures reçues, 0 erreur, 0 CV sans texte. Pour couper : `ODOO_SYNC_ENABLED=false` puis redéployer.
- 4.6.0 (`v5.6-modeles-ecoles`, 8 décembre 2026, 08 h 09) : écoles cœur de cible / complémentaire (INAT retirée), modèles d'e-mails modifiables, confirmation du créneau en un clic, bouton Retour pendant l'entretien, kanban désactivé (`KANBAN_ENABLED=false`). Migration 012 (additive). 927 vérifications, 198/198 documents. Une première tentative a été interrompue pendant les tests (mémoire du PC) sans rien envoyer. Retour arrière : redéployer `v5.5.2-sur-le-champ`.
- 4.6.1 (`v5.6.1-deuxieme-etape`, 8 décembre 2026, 08 h 55) : e-mail d'invitation simple, carte « Deuxième étape ? », questionnaire sans objet pour les candidatures Odoo. Aucune migration. 931 vérifications, 198/198 documents ; contrôle d'alignement test ↔ production : aligné. Retour arrière : redéployer `v5.6-modeles-ecoles`.
- 4.6.2 (`v5.6.2-un-entretien`, 8 décembre 2026) : un seul entretien avec Lina par personne (doublons par e-mail ou téléphone, autorisation par le recruteur), pagination, adresses de l'espace recruteur, corrections des revues de code et de sécurité. Migration 013 (colonne `revoque_at` des liens personnels, additive), essayée sur une copie puis appliquée en production. 976 vérifications, 198/198 documents ; contrôle d'alignement test ↔ production : aligné. Retour arrière : redéployer `v5.6.1-deuxieme-etape`.
- 4.7.0 (`v5.7.0-lien-seul`, 8 décembre 2026) : complément, lots 1 à 3 (plus de mention « IA » à propos de Lina, modèles d'e-mails repris d'Odoo, lien personnel seulement avec `CANDIDAT_LIEN_SEUL_ENABLED=true`, demande de suppression traitée par le recruteur). Migration 014 (`demandes_suppression`) essayée sur une copie puis appliquée. 1 015 vérifications, 221/221 documents ; alignement test ↔ production : aligné. Retour arrière : redéployer `v5.6.2-un-entretien` (la table 014 reste, inutilisée), ou mettre `CANDIDAT_LIEN_SEUL_ENABLED=false` et redéployer.
- 4.7.1 (`v5.7.1-revue-secu`, 8 décembre 2026) : corrections de la revue de sécurité 4.7.0 (la suppression couvre les autres dossiers de la même personne ; identifiant opaque dans une demande traitée). Aucune migration. 1 019 vérifications, 251/251 documents ; aligné. Retour arrière : redéployer `v5.7.0-lien-seul`.
