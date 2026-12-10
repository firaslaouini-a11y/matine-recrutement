# Journal des modifications

## 4.18.0 (10 décembre 2026) : information sur les données retirée de l’écran d’autorisations

- À la demande de l’administrateur, informé du risque (information du candidat sur ses données selon la loi organique n° 2004-63) : le bloc « Lire l’information sur vos données » (responsable, finalité, données, destinataire, conservation, droits, INPDP) et la case « J’ai lu l’information sur mes données » sont supprimés.
- Il reste une seule case obligatoire : « J’accepte ces conditions ». Le point « Texte seulement » nomme toujours le service vocal du navigateur (Google, Microsoft) quand il peut être utilisé.
- Tests : `lot-y`, `lot-e`, `lot-ab`, `live-candidat` adaptés ; la case retirée des autres parcours de test.

## 4.17.1 (10 décembre 2026) : écran de fin de parcours simplifié

- « Parcours terminé » : « Merci …, vous avez terminé votre parcours. Vous serez informé(e) de la suite par l’équipe Matine Consulting. Un e-mail de confirmation vous est envoyé à … ». L’e-mail automatique de fin de parcours (4.17.0) est gardé.

## 4.17.0 (10 décembre 2026) : e-mail de confirmation en fin de parcours, plus d’offre de compte

- **Écran final :** le bouton « Créer mon compte pour suivre ma candidature » est retiré ; le texte annonce l’e-mail de confirmation (« Un e-mail de confirmation vous est envoyé à … »).
- **E-mail automatique de fin de parcours** (décision de l’administrateur) : quand le candidat termine son parcours (entretien avec Lina et test de raisonnement), la plateforme lui envoie elle-même une confirmation :
  - nouveau modèle « Fin du parcours », modifiable par le recruteur avec les autres (onglet Avis CV, « Modèles d’e-mails ») ;
  - une seule fois par dossier (champ `mailFinParcours`, tenu par le serveur : envoyé ou échec), jamais pour un dossier de démonstration ;
  - envoi par le relais du serveur (alwaysdata) ; chaque envoi est noté au journal, sans l’adresse.
- Seule exception à la règle « la plateforme n’envoie rien aux candidats » : les autres e-mails restent préparés pour le recruteur.
- Tests : `lot-aj` (9), `lot-v`.

## 4.16.0 (10 décembre 2026) : relais de la dictée quand la dictée de l’ordinateur n’entend rien

- **Défaut corrigé :** dans Chrome, la dictée sur l’ordinateur se disait disponible mais ne renvoyait aucun texte, micro autorisé : « Rien entendu » au test du micro, rien de transcrit pendant l’entretien, sans issue.
- **Relais :** avec `DICTEE_CLOUD_ENABLED` (actif en production), dès qu’une session locale ne renvoie aucun texte (test du micro ou première réponse vide), la dictée passe au service vocal du navigateur (Google pour Chrome) pour la suite. Le candidat en est informé (fournisseur nommé, aucun son enregistré par la plateforme) ; le relais est noté sur le dossier (`dicteeRelais`, transcription « service_vocal_navigateur » dans le diagnostic).
- Test du micro sans dictée : le contexte audio suspendu est relancé avant la mesure (il mesurait du silence).
- Tests : `lot-ab`, `lot-c`.

## 4.15.0 (10 décembre 2026) : tous les candidats en stagiaire, entretien passé compris

- **Regroupement complet en Stagiaire (Intern)** (`ODOO_TOUT_EN_INTERN`) : les candidatures dont l’entretien a commencé ou est passé sont aussi regroupées (avant : laissées sur leur poste). Le dossier garde son entretien, son évaluation et son étape du recrutement. Toujours sur la plateforme seulement : rien n’est écrit dans Odoo.
- **Espace recruteur :** l’offre affichée est partout la campagne de la plateforme (« Stagiaire (Intern) »), plus le poste Odoo (Analyste, Senior…) : listes, contacts prioritaires, fiche (« Candidature de stage reçue d’Odoo le … »).
- Envoyé sans tests, à la demande de l’administrateur.

## 4.14.0 (10 décembre 2026) : démarrage de l’entretien et chargement des dossiers plus rapides

- **Espace recruteur :** les dossiers sont lus par lots (`getMany`, au plus 100 par appel, recruteur seulement, chemins vérifiés), au lieu d’une lecture par dossier ; repli dossier par dossier si la lecture groupée échoue.
- **Entretien, délais de l’IA :** 10 s puis 8 s (8 s en mode dégradé) au lieu de 30, 20 puis 20 s ; 0,5 s entre deux tentatives ; connexion perdue : 5 s d’attente au plus. Au-delà, Lina passe aux questions préparées.
- **Dictée :** plus de téléchargement automatique du module de reconnaissance vocale au démarrage. Si l’oral est obligatoire, le démarrage est bloqué avec le message « Cliquez sur « Activer la dictée » ci-dessus » ; sinon l’entretien démarre à l’écrit.
- Tests : `run`, `e2e`, `lot-c`, `fakespeech`, `lot-ad` (données de test dans un dossier temporaire pour `e2e` et `lot-ad`).

## 4.13.0 (10 décembre 2026) : onglet « Suivi des entretiens »

- **Nouvel onglet de l’espace recruteur, sous « Vue d’ensemble » :** pour chaque candidature, l’étape atteinte avec l’entretien avec Lina :
  - à inviter ;
  - lien envoyé, pas ouvert ;
  - lien ouvert, pas de réservation ;
  - entretien réservé ;
  - rendez-vous manqué ;
  - entretien commencé, pas terminé ;
  - entretien passé (avec « test de raisonnement à faire » s’il reste) ;
  - non retenu sur CV (avis validé « non éligible »).
- **Synthèse :** « N entretiens passés sur M candidats invités (x %) », entretiens prévus aujourd’hui, barre de progression par étape.
- **Indicateurs par étape :** un clic filtre la liste. Filtre par offre, recherche par nom, « Actualiser ».
- **Liste :** dates d’ouverture du lien, du rendez-vous, de l’entretien et sa durée, « Ouvrir la fiche ». Les cas à relancer (rendez-vous manqués, entretiens commencés non terminés) sont en tête.
- **Lecture seule :** calcul à partir des données déjà présentes (dossier, lien personnel, réservation, avis validé, archivage) ; rien n’est envoyé ni modifié. Les dossiers archivés et de démonstration ne sont pas comptés.
- API : `GET /api/admin/suivi-entretiens` (recruteur seulement). Module `suivi-entretiens.js`.
- Tests : `lot-ai` (21).

## 4.12.1 (10 décembre 2026) : sur le lien du candidat, le poste affiché est la campagne de la plateforme

- **Défaut corrigé :** l’accueil du lien personnel affichait le poste Odoo (« Poste : Senior Consultant A3 (copie) ») alors que la candidature est traitée comme un stage. Le candidat voit maintenant la campagne de la plateforme (« Stagiaire (Intern) »), comme dans les e-mails depuis 4.11.0 :
  - dans l’accueil, sous l’avatar ;
  - dans le suivi (« Candidature reçue ») ;
  - dans le titre du fichier d’agenda (.ics).
- Le poste Odoo d’origine reste visible du recruteur seulement, sur la fiche.
- Tests : `lot-ah` (20).

## 4.12.0 (10 décembre 2026) : noms de famille des candidats en majuscules

- **Tous les noms de famille des candidats sont en majuscules** (« Ben Salah » devient « BEN SALAH »). Les prénoms restent tels qu’ils ont été saisis, et les accents sont gardés.
- **Noms déjà enregistrés :** la migration 016 (`016-noms-majuscules`) met en majuscules le champ `nom` des dossiers candidats (`candidats/…` et `dossiers/…/c/…`). Aucun autre champ ni aucun autre document ne change, et rien n’est écrit dans Odoo.
- **Nouveaux noms :** ils sont mis en majuscules :
  - dans le formulaire de candidature ;
  - sur le serveur, à chaque enregistrement d’un dossier candidat, par le candidat comme par le recruteur ;
  - à la réception d’une candidature Odoo (la partie « nom » de `partner_name`).
- Inchangé : noms des intervieweurs, campagnes, écoles.
- Tests : `lot-ah` (13) ; `lot-r` et `phase2` attendent maintenant le nom en majuscules.

## 4.11.1 (10 décembre 2026) : point « Vos données » retiré de l'écran d'autorisations

- Le cadre gris ne garde que trois points : Texte seulement, Décision humaine, Équité. Les informations sur les données (conservation, droits, INPDP) restent dans « Lire l'information sur vos données », sous la case « J'ai lu ».

## 4.11.0 (10 décembre 2026) : tous les candidats en Intern sur la plateforme, e-mails de stage

- **Interrupteur `ODOO_TOUT_EN_INTERN`** (désactivé par défaut) :
  - chaque candidature reçue d'Odoo va dans la campagne Intern, quel que soit son poste dans Odoo (Analyste, Senior…) ;
  - après chaque synchronisation, les dossiers déjà reçus dont l'entretien n'a pas commencé y sont regroupés ;
  - **la plateforme seule change : rien n'est écrit dans Odoo**, qui garde le poste d'origine. Ce poste reste visible sur le dossier ;
  - chaque regroupement est noté au journal (« regroupement_intern »).
- **E-mails :**
  - objet « Ta candidature de stage chez Matine Consulting » (invitation et refus) ;
  - confirmation : « pour ta candidature de stage « {poste} » » ;
  - refus : « pour une autre opportunité » ;
  - `{poste}` vaut la campagne de la plateforme (« Stagiaire (Intern) ») et plus le poste Odoo, dans les e-mails de la plateforme comme dans ceux du pipeline ;
  - un modèle déjà personnalisé par le recruteur garde sa version.
- Tests : `lot-ag` (28).

## 4.10.6 (10 décembre 2026) : deux cases seulement, dans le cadre gris

- Les deux autorisations obligatoires (« J'accepte ces conditions », « J'ai lu l'information sur mes données ») et le lien vers le détail sont dans le cadre gris, sous les quatre points.
- **Partie facultative retirée de l'écran** (vivier, photo d'identité). Les nouveaux candidats ne sont plus proposés au vivier, et aucune photo n'est prise : l'identité est vérifiée avec une pièce d'identité à l'entretien manager. Le code reste en sommeil (cases masquées, jamais cochées) : retirer `hidden` sur `#k-options` les propose de nouveau.
- Tests : `phase2`, `lot-e` cochent ces options dans le code pour garder la vérification de ces fonctions.

## 4.10.5 (10 décembre 2026) : écran d'autorisations encore resserré

- Quatre points d'une à deux lignes (Texte seulement, Décision humaine, Équité, Vos données). La présentation de Lina tient en une ligne ; la transparence est intégrée au point « Décision humaine ».
- Deux cases obligatoires très courtes (« J'accepte ces conditions », « J'ai lu l'information sur mes données »), le détail juridique replié, puis deux options d'une ligne.
- Les mentions juridiques restent complètes : responsable, finalité, données, destinataire, conservation, droits selon la loi 2004-63, recours à l'INPDP.

## 4.10.4 (10 décembre 2026) : écran d'autorisations refondu, lisible en 15 secondes

- **« Avant de commencer » : quatre points courts dans un encadré** (Transcription, Décision humaine, Équité, Vos données), puis :
  - **deux cases obligatoires d'une ligne :** « J'accepte la transcription de mes réponses et leur évaluation indicative, dans ces conditions » et « J'ai lu l'information sur mes données personnelles » ;
  - l'information juridique complète, repliée ;
  - **deux options facultatives d'une ligne :** vivier et photo d'identité.
- Présentation de Lina et accueil du parcours Odoo resserrés, sans répéter ce que disent les quatre points.
- Variantes (lien personnel seul, transcription par le navigateur) au même ton, en vouvoiement.
- Tests : `lot-ab`, `lot-ac` mis à jour ; rendu vérifié sur ordinateur et téléphone.

## 4.10.3 (10 décembre 2026) : autorisations avant l'entretien réécrites, suppression par le recruteur complète

- **Autorisations, sous le titre « Avant de commencer : vos autorisations » :**
  - deux autorisations nécessaires (« Entretien et évaluation », « Données personnelles ») puis deux facultatives (« Vivier », « Vérification d'identité »), chacune avec un titre ;
  - texte plus court ; l'équité dans une ligne à part ; le contrôle de l'image de la caméra est mentionné ;
  - plus de contradiction : « aucune vidéo ni aucun son » (la photo d'identité n'est prise que si elle est acceptée) ; les droits s'exercent sur demande ;
  - information détaillée structurée (responsable, finalité, données, destinataire, durée, droits, INPDP) ;
  - le bouton devient « J'accepte et je commence ».
- **Défaut corrigé :** quand le recruteur supprimait un dossier depuis la fiche, la photo d'identité et les fichiers restaient sur le serveur. « Supprimer le dossier » efface maintenant tout côté serveur : dossier, évaluation, CV, photos, avis, lien, réservation, score, pipeline, et toute la personne s'il s'agissait de sa seule candidature. L'action est notée au journal.
- Tests : `lot-e` (la suppression se fait par le recruteur, politique Matine).

## 4.10.2 (10 décembre 2026) : reclassement en Intern automatique pour les signaux forts, manuel pour les autres

- **Mode automatique** (`ODOO_RECLASSEMENT_AUTO`, avec `ODOO_RECLASSEMENT_ENABLED`) : après chaque synchronisation, la plateforme lit les motivations pas encore lues, puis reclasse en Intern toute candidature au signal **fort** (la motivation ou l'objectif du CV demande un stage, ou une proposition « vise un stage » préparée avec Claude Code). Chaque reclassement est noté au journal (« automatique (règles) »).
- **« Reclasser tous les signaux forts »** dans « Contacts prioritaires » (filtre « Vise un stage ») : le même reclassement, tout de suite, sur votre clic.
- **Validation manuelle** pour les simples indices (« Stage ? ») et pour **tout dossier Odoo sans signal** : un bouton « Reclasser en Intern » sur la fiche.
- Inchangé : Odoo d'abord, vérifié en relisant ; rien ne bouge si Odoo refuse ; refusé une fois l'entretien commencé.
- Tests : `lot-ag` (25).

## 4.10.1 (10 décembre 2026) : politique Matine, aucun candidat ne supprime sa candidature

- `/api/cand/delete-me` est refusé dans tous les cas, quel que soit le réglage `CANDIDAT_LIEN_SEUL_ENABLED`. La suppression passe par une demande traitée par l'équipe recrutement.
- **Faille fermée :** un candidat pouvait encore supprimer l'index de son dossier, ou le réécrire vide, et faire disparaître sa candidature des listes du recruteur. Un candidat ne peut plus rien supprimer, et une réécriture de l'index ne retire jamais une candidature.
- « Mon espace candidat » n'affiche plus de bouton de suppression ; il explique comment demander l'accès, la rectification ou la suppression.
- Tests : `lot-y` (+3), `lot-s` (la suppression se fait par le recruteur).

## 4.10.0 (10 décembre 2026) : candidatures de stage déposées sur un poste, reclassement en Intern

- **Motivation lue dans Odoo** (lecture seule) : le texte saisi par le candidat sur mymatine.com, gardé sur le dossier.
- **Repérage par règles, sans IA :**
  - une candidature déposée sur un poste (Analyste, Senior…) qui demande un stage reçoit la puce « Vise un stage », avec l'extrait de la motivation ou de l'objectif du CV ;
  - un stage passé dans le CV n'est pas un signal ;
  - une simple mention d'un PFE daté est un « Stage ? » à vérifier.
- **Commande `/reclasser-stages`** (Claude Code, lancée par le recruteur, dossiers anonymisés) : pour les cas ambigus, elle dépose une proposition avec justification et citation vérifiée mot pour mot. Elle ne déplace rien.
- **Reclassement en Intern, sur clic du recruteur,** depuis la fiche ou en lot dans « Contacts prioritaires » (filtre « Vise un stage ») :
  1. le poste est changé dans Odoo, puis vérifié en le relisant. C'est la **seule écriture** de la plateforme dans Odoo, autorisée par l'administrateur, derrière l'interrupteur `ODOO_RECLASSEMENT_ENABLED` (désactivé par défaut) ;
  2. le dossier passe ensuite dans la campagne Intern, avec son avis, son lien personnel, sa réservation, son évaluation et sa liaison Odoo, en une seule transaction. L'avis et le score sont recalculés.

  Si Odoo refuse, rien ne bouge. Le reclassement est refusé une fois l'entretien commencé. Tout est noté au journal.
- Serveur MCP 1.5.0 : `list_stage_candidates`, `submit_stage_proposal`.
- Tests : `lot-ag` (19) ; nombre d'outils MCP mis à jour.

## 4.9.0 (9 décembre 2026) : accueil, toutes les offres, score préliminaire du CV, contacts prioritaires, archivage

- **Accueil :**
  - titre « Plateforme de recrutement Matine Consulting » et nouveau sous-titre ;
  - plus de sous-titres sous les titres de section, plus rien sous « Offres d'emploi » (pondération, seuils) ;
  - un seul bouton, « Découvrir les offres », qui descend à la section « Offres d'emploi » de l'accueil ;
  - chaque offre (Analyst, stage…) mène directement à sa page sur mymatine.com.
- **Page « Toutes les offres » désactivée** (ni page ni menu) : les offres sont sur l'accueil. Les anciennes adresses `#offres`, `#postuler` et `#stages-pfe` mènent à la section « Offres d'emploi ».
- **PFE Book supprimé :** page, menu, liens, fiche des sujets et interrupteur `PFE_BOOK_ENABLED`. `#postuler` et `#stages-pfe` mènent à « Toutes les offres ». Les données restent en base ; la carte interne « Sujet PFE attribué » reste sur la fiche des stages PFE.
- **Score préliminaire du CV sur 100,** calculé par règles et sans IA à l'arrivée de chaque dossier :
  - barème : école éligible (30), stage ou expérience en conseil ou en fonds d'investissement (25), diplôme (15), mots-clés de l'offre (20), langues (10) ;
  - critère « école » par paliers : IHEC Carthage, TBS et ENIT 30 ; autres écoles « cœur de cible » 24 ; autres écoles d'ingénieurs publiques 18 ; école étrangère 15 ; école à confirmer 8 ;
  - détail affiché : points, motif et extrait du CV pour chaque critère ;
  - correction possible par le recruteur, avec un motif obligatoire, notée au journal ;
  - distinct de la note finale, il ne rejette jamais un dossier.
- **Onglet « Contacts prioritaires » :** classement par score préliminaire ; filtres offre, statut, origine (Odoo ou plateforme), dossiers actifs ou archivés ; archivage en lot.
- **Archivage :** « Archiver » ou « Désarchiver » sur la fiche et en lot. Un dossier archivé disparaît des listes par défaut (filtre « Archivés »), n'est jamais supprimé, et l'action est notée au journal. Rien n'est reporté dans Odoo : l'écriture vers Odoo n'est pas active (lot 9).
- **Pondérations retirées de l'interface des campagnes :** les poids sont fixes ; chaque campagne garde ceux avec lesquels elle a été enregistrée, et aucun score existant ne change.
- **Faille caméra corrigée :**
  - une caméra masquée ou une image noire passait pour « OK ». L'image est maintenant contrôlée chaque seconde, dans le navigateur, sur une vignette de 32 × 24 pixels jamais enregistrée ni envoyée ;
  - « image noire ou masquée » : sombre et uniforme, ou parfaitement uniforme ;
  - « image figée » : identique pendant 15 secondes ou plus, ce qui évoque une photo ou une caméra virtuelle ;
  - le test « caméra » refuse une image noire ;
  - le candidat est prévenu pendant l'entretien ;
  - sur la fiche, une alerte « Caméra masquée ou image anormale » apparaît en tête du paragraphe des signaux, avec la durée, le pourcentage et le nombre d'épisodes. Elle ne dit plus « présence vérifiée » dans ce cas.
- **Présentation de Lina :** nouveau texte, en français puis en anglais.
- **Une seule voix féminine du début à la fin :**
  - une voix féminine multilingue, quand le navigateur en a une, sert pour le français et l'anglais (la même voix) ;
  - sinon, une voix féminine par langue ;
  - jamais une voix connue comme masculine.
- Migration 015 : deux nouvelles tables, `score_cv` et `archives`. Rien d'existant n'est modifié.
- Tests : `lot-ae` (37), `lot-z` mis à jour (absence du PFE Book).

## 4.8.0 (9 décembre 2026) : lot 8, questions personnalisées de l'entretien

Interrupteur `QUESTIONS_PERSO_ENABLED`, désactivé par défaut. Aucune IA pendant l'entretien.
- **Questions tirées du CV, pour chaque candidat :** une ou deux questions rédigées à partir de ce que le CV nomme (cabinet de conseil ou fonds d'investissement, école reconnue, école étrangère), repéré avec les listes de l'avis CV. Lina les pose après « présentez-vous ».
- **Questions préparées avec l'abonnement Claude du cabinet :** la commande `/preparer-questions` (Claude Code, lancée par le recruteur, sur une campagne entière) lit les dossiers anonymisés et dépose 3 à 5 questions par candidat en **brouillon**. Le recruteur les corrige, les valide ou les retire sur la fiche (carte « Questions personnalisées de l'entretien »). Une fois validées, elles remplacent les questions tirées du CV. Rien n'est posé avant la validation. Une question qui contient le nom ou les coordonnées du candidat est refusée. Le brouillon est refusé une fois l'entretien commencé.
- **Arbre par mots-clés :** après une réponse en français (parties 1 et 2) qui aborde un thème (données, client, équipe, stratégie), Lina ajoute la question correspondante, deux au plus par entretien. Une campagne peut définir son propre arbre (`arbreQuestions`).
- Chaque question personnalisée garde ses mots-clés pour les relances. Elle est marquée dans la transcription (tirée du CV, préparée, selon une réponse) et listée sur la fiche après l'entretien. Le reste de l'entretien et sa reprise après coupure sont inchangés.
- Serveur MCP 1.4.0 : `list_questions_to_prepare` (lecture, anonymisé) et `submit_questions_draft` (brouillon, journalisé).
- Tests : `lot-ad` (21).

## 4.7.4 (9 décembre 2026) : script de Lina, validation humaine rappelée, e-mail sur chaque ligne

- **Script de Lina :** « Je suis Lina, l'assistante d'entretien de l'équipe Ressources humaines de Matine Consulting ». Le mot « virtuelle » disparaît du site, des textes lus et des e-mails. La transparence reste exacte : l'entretien est guidé et automatisé, personne n'écoute en direct, un membre de l'équipe RH décide.
- **Validation humaine rappelée à chaque étape :** accueil, consentement, réservation, suivi, écran de l'entretien et écrans de fin : « Chaque étape est revue et validée par un membre de l'équipe RH de Matine Consulting : aucune décision n'est prise automatiquement. »
- **« ✉ E-mail » sur chaque ligne qui montre un candidat :** liste des candidats (déjà présent), Avis CV, Odoo, classement de la Vue d'ensemble, Pipeline, Vivier et en-tête de la fiche. Le bouton ouvre la messagerie du recruteur ; la plateforme n'envoie rien.
- Tests : `lot-ac` (12) ; `lot-d` mis à jour.

## 4.7.3 (9 décembre 2026) : Microsoft Edge accepté pour l'entretien oral

- **Test du micro dans tous les navigateurs.** Le bouton « tester » demande l'autorisation du micro (`getUserMedia`) et mesure le son pendant 4 secondes, même sans moteur de dictée ; en cas de refus, aide pas à pas (Edge, Windows). Rien n'est enregistré. Avant, sur Edge, le clic ne faisait rien.
- **Interrupteur `DICTEE_CLOUD_ENABLED`** (désactivé par défaut ; décision de l'administrateur du 9 décembre 2026) :
  - l'entretien oral est possible dans tout navigateur doté de la reconnaissance vocale, dont Microsoft Edge ;
  - la reconnaissance sur l'ordinateur reste utilisée quand elle existe (Chrome) ; sinon, le service vocal de l'éditeur du navigateur transcrit (Microsoft pour Edge), et le son lui est envoyé le temps de chaque réponse ; la plateforme n'enregistre toujours aucun son ;
  - le candidat en est informé : consentement, information sur les données, notice non bloquante, écran de l'entretien ;
  - le mode de transcription est noté au dossier (`entretienMode.diag.transcription`).
- Phrase de présentation de Lina : « Vos réponses sont transcrites en texte ; la plateforme n'enregistre aucune image ni aucun son. »
- Tests : `lot-ab` (19).

## 4.7.2 (8 décembre 2026) : étape 1 du complément (corrections d'affichage, lot 4 PFE Book)

- **« Mon espace candidat », dossier reçu d'Odoo :** les étapes du parcours s'affichent (Candidature reçue › Réservation de l'entretien › Entretien › Test de raisonnement), avec le texte qui correspond.
- **Condition d'éligibilité « école » :** libellé à la règle actuelle (cœur de cible EPT, SUP'COM, ENIT, ESSAI, INSAT, ENSI, TBS, IHEC Carthage, ENSIT, ENIS, ENIM ; sinon une autre école d'ingénieurs publique, hors INAT). Les avis déjà enregistrés s'affichent aussi avec ce libellé.
- **Lot 4. PFE Book** (interrupteur `PFE_BOOK_ENABLED`, désactivé par défaut ; désactivé, rien ne change) :
  - le PFE Book (8 sujets, filtres, fiche de chaque sujet) est visible par tous, depuis le menu « PFE Book 2027 » ;
  - un seul bouton « Postuler au programme PFE », vers l'offre PFE de mymatine.com ; plus de « Postuler à ce sujet » ni de choix de sujets ;
  - le recruteur attribue le sujet dans la fiche (carte « Sujet PFE attribué »), enregistré dans l'évaluation : jamais visible par le candidat.
  - Tests : `lot-z` (23).

## 4.7.0 (8 décembre 2026) : complément, lots 1 à 3

- **Lot 1. Plus de mention « IA » à propos de Lina côté candidat.**
  - Le titre et le logo deviennent « Recrutement ».
  - L'avatar s'appelle « intervieweuse virtuelle ».
  - Écran de vérification : « Entretien guidé ».
  - Invitations, rapport PDF et fichier calendrier sont mis à jour.
  - Une phrase cassée de l'accueil est corrigée.
- **Lot 2. Modèles d'e-mails repris d'Odoo**, au tutoiement et sans mention d'IA :
  - « Applicant: Interest » devient l'invitation, avec le lien personnel ;
  - « Applicant: Refuse » devient le refus.
  
  Aucune étape Odoo n'envoie d'e-mail automatiquement (audit en lecture seule).
- **Lot 3. Lien personnel seulement** (interrupteur `CANDIDAT_LIEN_SEUL_ENABLED`, désactivé par défaut) :
  - plus de compte candidat : création, connexion et mot de passe oublié sont refusés ; les comptes existants ne servent plus, et les dossiers sont gardés ;
  - plus de suppression en libre-service : le candidat envoie une « demande de suppression » depuis « Mon espace candidat » ;
  - le recruteur la traite depuis la Vue d'ensemble ou la fiche : « Supprimer ses données », ou « Clore sans supprimer » avec un motif ; c'est noté au journal ;
  - consentement et information mis à jour : droits sur demande, CV PDF reçu de mymatine.com.
  - Migration 014 : table `demandes_suppression`.
  - Tests : `lot-y` (37).

## 4.6.2 (8 décembre 2026) : un seul entretien par personne, pagination, adresses de l'espace recruteur, corrections de revue

- **Un seul entretien avec Lina par personne.** On reconnaît la même personne dans deux dossiers à un e-mail identique, sans tenir compte des majuscules ni des espaces, ou aux 8 derniers chiffres du téléphone.
  - Côté serveur : dès qu'un entretien a commencé dans un dossier, l'autre dossier ne peut plus réserver de créneau ni ouvrir l'entretien (refus `deja_passe`). Le candidat voit « Vous avez déjà passé votre entretien ».
  - Côté recruteur :
    - badge « Déjà candidat » dans la liste des candidats et dans l'onglet Avis CV ;
    - carte « Déjà candidat » sur la fiche, avec un lien vers l'autre dossier ;
    - bouton « Autoriser un second entretien » (ou « Bloquer de nouveau »), noté au journal ;
    - confirmation demandée avant de préparer une invitation pour un doublon.
- **Pagination** : Avis CV (20 par page), Odoo (15), e-mails (10). La page reste valable après un filtre.
- **Adresses de l'espace recruteur** :
  - chaque onglet a sa propre adresse, par exemple `/recruteur#admin/avis` ou `/recruteur#admin/fiche/<id>` ;
  - Retour et Suivant du navigateur passent d'un onglet à l'autre ;
  - un lien direct ou un rechargement de page attend que les dossiers soient chargés avant d'afficher l'onglet.
- **Corrections issues de la revue de code** :
  - note du serveur alignée sur celle de la page ;
  - date d'un entretien « sur le champ » juste dans l'e-mail de confirmation ;
  - lien expiré ou variable vide signalés dans les e-mails ;
  - modèles par défaut utilisés si le serveur ne répond pas ;
  - éditeur de modèles conservé pendant un rafraîchissement ;
  - plus de listes affichées en double ;
  - quitter l'entretien coupe réellement le micro et la voix.
- **Corrections issues de la revue de sécurité** :
  - « Nouveau lien » désactive aussi le navigateur qui avait ouvert l'ancien lien ;
  - le suivi Odoo tient en une seule requête, bornée ;
  - le candidat ne voit plus le suivi interne de la confirmation ;
  - le fichier calendrier ne contient que le lien personnel en cours ;
  - les adresses mal formées sont refusées sans erreur ;
  - le serveur de test n'écoute que sur la machine locale.
- Tests :
  - `lot-w` (16) : adresses et pagination ;
  - `lot-x` (24) : un seul entretien par personne.

## 4.6.1 (8 décembre 2026) : e-mail d'invitation simple, carte « Deuxième étape ? » pour le RH

- **E-mail d'invitation par défaut, simplifié** : « Bonjour, merci d'avoir postulé chez Matine Consulting. Pour passer à la deuxième étape, il te suffit de cliquer sur ce lien pour passer ton premier entretien, tout de suite ou au moment qui te convient : [lien] ». Il reste modifiable dans « Modèles d'e-mails ».
- **Carte « Deuxième étape ? »** en haut de la fiche d'un candidat venu d'Odoo qui a passé l'entretien avec Lina. Elle réunit :
  - la note sur 100 et la recommandation indicative, avec les seuils du poste ;
  - les indicateurs : CV, formation, entretien, test, nombre de réponses et de mots ;
  - les points forts et ce qu'il faut vérifier en entretien ;
  - les boutons « Lire la transcription », « Passer à la deuxième étape : entretien RH » (la décision « Passe » du recruteur est enregistrée) et « Non retenu ».
- **Correction** : le questionnaire de présélection est « sans objet » pour une candidature reçue d'Odoo. La note de ces candidats n'était jamais complète, et la recommandation n'apparaissait donc pas.
- **Environnement de test aligné sur la production** : `node scripts/test-comme-prod.mjs` (voir `docs/EXPLOITATION.md`).
- Tests : `lot-v` (63, dont la partie RH : transcription, indicateurs, passage à l'entretien RH). Non-régression : 931 vérifications.

## 4.6.0 (7 décembre 2026) : écoles cœur de cible, modèles d'e-mails modifiables, confirmation du créneau, bouton Retour

- **Écoles en deux niveaux** :
  - **cœur de cible**, classé en premier : EPT, SUP'COM, ENIT, ESSAI, INSAT, ENSI, TBS, IHEC Carthage, ENSIT, ENIS, ENIM ;
  - **liste complémentaire** : ENISo, ENIG, ENIB, ENICarthage, ENIGa, ENIKr, ENSTAB, ESIM ;
  - **INAT** est retirée des écoles reconnues.
  
  L'onglet Avis CV classe les dossiers par priorité : cœur de cible, complémentaire, conseil ou fonds, école étrangère, à vérifier, non éligible. La raison de l'avis indique le niveau. Les avis sont recalculés et les validations conservées.
- **Modèles d'e-mails modifiables** (onglet Avis CV, « Modèles d'e-mails ») :
  - invitation, envoyée après la validation « éligible » ;
  - refus ;
  - **confirmation du créneau**.
  
  Variables : {prenom}, {poste}, {lien}, {date_fin_lien}, {pourquoi}, {date_entretien}, {signature}. La signature par défaut est « L'équipe recrutement de Matine ». On peut revenir aux modèles par défaut. Une variable inconnue est refusée.
- **Confirmation du créneau** : dès qu'un candidat réserve, un bouton « ✉ Confirmer le créneau » apparaît sur sa ligne, dans l'onglet Avis CV (filtre « Créneaux à confirmer ») et sur sa fiche. Il prépare l'e-mail avec la date, l'heure et le lien personnel, que le recruteur envoie d'un clic. Si le candidat change de créneau, la confirmation est à refaire. La plateforme n'envoie toujours rien elle-même.
- **Bouton « Retour » du navigateur** : pendant l'entretien ou le test, il demande confirmation et garde le candidat sur son entretien par défaut. En revenant, l'entretien en cours se réaffiche, au lieu de l'écran vide qui bloquait. Fermer la page pendant l'entretien demande aussi confirmation.
- **Tableau Pipeline (kanban) désactivable** : avec `KANBAN_ENABLED=false` (le réglage de la production), l'onglet est masqué et n'est pas chargé. Les étapes restent visibles sur la fiche du candidat.
- Migration 012 (colonne `confirmation_at`, additive). Tests : `lot-u` (47), `lot-v` (59).
- **Données de production, le 7 décembre** :
  - dans Odoo, 44 candidatures « Analyste A1 » dont le CV ou la motivation vise un stage ou un PFE sont passées au poste 41 (Intern), et leur **profil** (`x_profil`) est passé à « Intern » (41 étaient en « Analyst »). Seuls ces deux champs ont été modifiés, et une sauvegarde des anciennes valeurs permet d'annuler ;
  - dans la plateforme, les dossiers de test (« firas aouini », dossier fictif) et 5 candidatures vides ont été supprimés, après une sauvegarde.

## 4.5.2 (7 décembre 2026) : entretien sur le champ ou sur rendez-vous, signature, synchronisation activée

- **Réservation, Option 1 · Sur le champ** : « Passer mon entretien maintenant », sans jour à choisir, avec Lina tout de suite (dans la limite des 20 entretiens par jour). Option 2 · Sur rendez-vous : inchangée (créneau). La transcription est ensuite sur la fiche du recruteur, comme avant.
- **E-mails préparés** : signature « L'équipe recrutement de Matine ». L'invitation propose de « passer ton entretien tout de suite avec Lina, ou choisir un créneau ».
- Textes de l'accueil, de la présentation de Lina et de l'accueil du parcours alignés sur ce fonctionnement.
- **Production** : `ODOO_SYNC_ENABLED=true`. Les nouvelles candidatures d'Odoo arrivent toutes les 5 minutes, avec l'avis proposé. Aucun e-mail n'est envoyé.

## 4.5.1 (7 décembre 2026) : stages PFE sur mymatine.com, plus de choix de sujet

- « Stages PFE » dans le menu, « Postuler à un stage PFE » sur l'accueil et le lien de la page des offres mènent **directement à l'offre de stage sur mymatine.com** (`STAGE_URL`, par défaut https://mymatine.com/jobs/detail/intern-41). Le candidat ne choisit plus de sujet.
- Le catalogue des sujets (PFE Book) n'est plus affiché sur le site. Les anciennes adresses `#postuler` et `#stages-pfe` redirigent vers l'offre. Les données des cartes PFE restent dans le code, sans être affichées.
- `/candidat` mène à l'accueil.

## 4.5.0 (7 décembre 2026) : site public et parcours candidat repris de l'application proposée, espace recruteur séparé

- **Site public refait à l'identique de l'application proposée** (matine-recrutement.pages.dev) :
  - menu « Accueil · Stages PFE · Toutes les offres » ;
  - accueil :
    - « Une seule plateforme pour recruter *tous vos talents* » ;
    - offres ouvertes vers mymatine.com ;
    - « Rencontrez Lina » (Écouter, Pause, Recommencer, progression, sous-titres ; voix du navigateur) ;
    - 3 étapes ;
    - cartes « Voir l'offre sur mymatine.com ↗ » ;
    - note sur 100 et trois issues.
  - « Mon espace candidat » reste accessible en pied de page, pour les candidatures avec compte.
- **Réservation de l'entretien, à l'identique :**
  - Option 1 · Entretien libre : on choisit un jour (Aujourd'hui, Demain…), puis on passe l'entretien à n'importe quelle heure ce jour-là.
  - Option 2 · Sur rendez-vous : calendrier des jours (Disponible / Complet ou fermé / Votre rendez-vous), créneaux, « Confirmer ce créneau ».
- **« Suivi de votre candidature » sur le lien personnel :**
  - les 4 étapes (candidature reçue, entretien, test, étude du dossier) ;
  - le rendez-vous, avec « Commencer mon entretien », « Ajouter à mon agenda » et « Changer de créneau ».
- **Écarté de l'application proposée**, conformément aux règles :
  - l'enregistrement vidéo ;
  - la voix de Lina produite par un serveur externe ;
  - le score calculé par une IA pendant le parcours ;
  - le formulaire de dépôt de CV (le CV arrive par mymatine.com et Odoo).
- **Espace recruteur sur sa propre adresse : `/recruteur`**, non indexée par les moteurs de recherche, sans le menu du site candidat. Sur le site candidat, `/#admin` et `/#intervieweur` mènent à l'accueil.
- Tests : `lot-v` (50), tous les tests ouvrent l'espace recruteur par `/recruteur`. Un délai fragile au démarrage de `lot-t`, `lot-u` et `lot-v` a été remplacé par une attente de la réponse du serveur.

## 4.4.0 (7 décembre 2026) : parcours du candidat reçu d'Odoo (lien personnel, réservation de l'entretien avec Lina)

Inspiré de l'application proposée (matine-recrutement.pages.dev).
- **Postuler sur mymatine.com.** Les boutons « Postuler » des offres renvoient vers le site de Matine Consulting : le CV y est déposé, donc dans Odoo, puis la synchronisation l'importe.
  - Une campagne créée depuis Odoo pointe vers la page de son offre (adresse `website_url` lue dans Odoo, en lecture seule).
  - Les autres campagnes pointent vers `POSTULER_URL`.
- **Lien personnel, sans compte.**
  - Il est créé quand le recruteur valide l'avis « éligible », et valable 14 jours.
  - Il est inclus dans l'e-mail d'invitation (bouton ✉), avec sa date de fin.
  - `/l/<jeton>` ouvre le dossier du candidat dans son navigateur. Un « Nouveau lien » désactive l'ancien.
- **Réservation de l'entretien**, comme dans l'application proposée. Après les consentements, le candidat choisit :
  - « Passer mon entretien aujourd'hui » (dans la limite des 20 entretiens par jour) ;
  - ou « Choisir une date et une heure » (jour, créneaux « Disponible » / « Complet ou fermé », puis « Confirmer ce créneau »).
  
  Il retrouve « Votre rendez-vous » sur son lien, avec « Ajouter à mon agenda » (fichier .ics, rappel 30 minutes avant) et « Changer de créneau ».
  - Créneaux par défaut : jours ouvrés de 9 h à 17 h, heure de Tunis, une heure, 3 candidats par créneau, sur 14 jours, au moins 2 h à l'avance. Ils sont réglables par campagne (`creneauxLina`).
- **Entretien ouvert seulement pendant le créneau**, et dès 10 minutes avant. Sans réservation, ou après le créneau, le serveur refuse et ramène le candidat à la réservation.
- **Recruteur :** dans l'onglet Avis CV et sur la fiche, il voit où en est le candidat (lien ouvert ou non, entretien réservé à telle date ou pas encore). Il dispose de « Copier le lien » et de « Nouveau lien ».
- Rien n'est envoyé par la plateforme, et rien n'est écrit dans Odoo. Le lien et la réservation sont effacés avec le dossier.
- Migration 011 (tables `liens_candidat` et `rdv_lina`, additive). Tests : `lot-v` (39 vérifications).

## 4.3.2 (7 décembre 2026) : conditions d'éligibilité expliquées, bouton e-mail, PDF dans la liste

- **Les 3 conditions d'éligibilité sont toujours examinées** et affichées, chacune avec ✓ (remplie), ? (à confirmer), ✗ (non remplie) ou … (CV illisible), ce qui a été trouvé et l'extrait du CV :
  - école reconnue ;
  - expérience en conseil ou en fonds d'investissement ;
  - école étrangère.
  Elles apparaissent sur la fiche (carte « Avis sur le CV ») et, en version courte, dans l'onglet Avis CV. Les avis déjà calculés sont recalculés automatiquement ; les validations sont conservées.
- **Bouton « ✉ E-mail »** sur la ligne du candidat. C'est un vrai bouton, qui ouvre votre messagerie.
  - Le corps est rempli aussi quand l'avis n'est que proposé, après une confirmation.
  - L'e-mail d'invitation explique pourquoi le profil répond aux critères (« ta formation (ENIT) », « ton expérience en conseil ou en fonds d'investissement », « ta formation à l'étranger ») et annonce la prochaine étape (le lien pour réserver le premier entretien).
- **Bouton « PDF »** sur la ligne du candidat, dans la liste complète, en plus de la fiche.

## 4.3.1 (7 décembre 2026) : candidatures Odoo reçues en entier, bouton e-mail

- **Une campagne par poste Odoo, créée automatiquement.** Elle s'appelle « Odoo · <poste> » et reste inactive, donc invisible des candidats. Plus aucune candidature n'attend qu'on relie son poste : chacune arrive avec son dossier complet (nom, e-mail, téléphone, PDF et texte du CV, diplôme, profil, avis proposé) et apparaît dans le tableau des candidats.
  - Le poste peut toujours être rattaché à une autre campagne dans l'onglet Odoo.
  - `ODOO_AUTO_CAMPAGNE=false` revient au fonctionnement précédent, avec un poste à relier à la main.
  - Correction : la liste de rattachement n'offrait que les campagnes hors démonstration, et la production n'en avait aucune.
- **Tableau « Candidatures vues dans Odoo » :** nom, e-mail, avis et campagne de chaque candidature, et plus seulement son numéro Odoo.
- **Bouton ✉ sur la ligne du candidat**, avec la pastille de l'avis. Il ouvre votre messagerie avec l'e-mail adapté à l'avis validé : invitation si éligible, refus sinon. La plateforme n'envoie rien elle-même et n'écrit rien dans Odoo.
- Tests : `lot-t` (49), `lot-u` (39).

## 4.3.0 (7 décembre 2026) : avis sur le CV et archivage des entretiens humains

- **Avis sur le CV, proposé par la plateforme et validé par le recruteur.** Il est calculé sans IA, à partir du texte du CV, et suit la règle décidée le 7 décembre (`avis-cv.js`) :
  1. école d'ingénieurs publique tunisienne, IHEC Carthage (dite IHEC Tunis), TBS ou ENIT ;
  2. sinon, expérience en conseil ou en fonds d'investissement (liste de cabinets et de fonds, expressions, champ Odoo « expérience en consulting ») ;
  3. sinon, école étrangère.
  Le candidat est **non éligible** si aucune condition n'est remplie, **à vérifier** en cas d'ambiguïté (CV illisible, IHEC sans ville, simple mention « consultant »).
  - L'avis est proposé **dès la réception** d'une candidature Odoo. Il est recalculé quand le texte du CV change.
  - Chaque avis indique sa raison et l'extrait du CV qui la justifie.
  - Onglet **Avis CV** :
    - filtres (à valider, proposés éligibles, à vérifier, non éligibles, validés) ;
    - **validation par lot** des dossiers cochés : « Confirmer l'avis proposé », « Valider : éligible », « Valider : non éligible », avec un motif facultatif.
  - Carte « Avis sur le CV » sur la fiche, avec son historique.
  - Un avis « à vérifier » ne peut pas être confirmé à l'aveugle : il faut choisir.
  - Chaque validation est historisée (qui, quand, ancien et nouveau avis, motif) et inscrite au journal, sans nom.
- **Confidentialité :** l'avis est rangé **hors du dossier** (migration 010, tables `avis_cv` et `avis_historique`). Le candidat ne peut jamais le lire. Il est effacé avec le dossier, et réduit au seul statut lors de l'anonymisation.
- **Référentiels versionnés :** `referentiels/ecoles.json` (écoles reconnues, autres écoles tunisiennes, écoles étrangères, villes et pays étrangers) et `referentiels/structures.json` (cabinets, fonds, expressions). Ils peuvent être remplacés par une version personnalisée dans `data/referentiels/`.
- **Archivage :** `INTERVIEWERS_ENABLED=false` masque et ferme les comptes intervieweur, l'assignation et la saisie des feedbacks RH, manager et partner. Les données sont gardées ; la valeur `true` les rétablit.
- Tests : `lot-u` (38 vérifications).

## 4.2.0 (7 décembre 2026, branche feature/odoo) : synchronisation Odoo → plateforme prête pour la production

Le flux va dans un seul sens, d'Odoo vers la plateforme. Rien n'est écrit dans Odoo, et aucun module Odoo n'est nécessaire.
- **Texte des CV :** Odoo ne fournit que le mot « application » à la place du texte (son indexation ne fonctionne pas). Le texte est désormais **extrait par la plateforme** (`pdf-text.js`, pdf.js dans un fil séparé, 3,4 Mo dans `vendor/pdfjs`). La copie du PDF est conservée. Corrige un défaut de la 4.1 : « application » aurait été enregistré comme texte du CV.
- **Champs repris d'Odoo :** diplôme, profil, années d'expérience, années en conseil, source (`docs/odoo/CORRESPONDANCE.md`). Ils sont affichés sur la carte Odoo de la fiche.
- **Robustesse :**
  - curseur avec 2 minutes de chevauchement ;
  - lots de 100 ;
  - 2 nouvelles tentatives en cas d'erreur réseau ;
  - **alerte** après 30 minutes d'échecs (journal, onglet Odoo, onglet Système) ;
  - correction : le curseur n'avançait pas à la toute première lecture.
- **Candidatures archivées dans Odoo :** le dossier est marqué « retirée dans Odoo ». **Candidatures supprimées dans Odoo :** contrôle quotidien, dossier marqué « supprimée dans Odoo ». Dans les deux cas, le dossier est conservé et le recruteur est prévenu.
- **Réception par lot (1, 2, 5 ou 10 candidatures, sur clic)**, même synchronisation automatique désactivée, pour tester pas à pas. Un **tableau des candidatures vues dans Odoo** montre pour chacune si elle est reçue, l'état du CV et du texte, avec les liens vers la fiche et vers Odoo.
- **Lecture à blanc :** elle compte ce que ferait une synchronisation (à créer, déjà reçues, en attente d'un poste, archivées, CV) sans rien écrire.
- **Interrupteurs :**
  - `ODOO_SYNC_ENABLED` (false : onglet et lecture à blanc seulement) ;
  - `ODOO_SYNC_SINCE` et `ODOO_SYNC_MINUTES`.
  Les anciens noms restent reconnus.
- **Supervision dans l'onglet Système :** dernière lecture, reçues aujourd'hui et sur 7 jours, erreurs, postes non reliés, CV sans texte lisible, retirées. Le quota de stockage par défaut passe à 10 Go, avec une alerte critique à 95 %.
- **MCP 1.3.0 :** outil `odoo_sync_status` (19 outils), en lecture, sans donnée personnelle.
- Tests : `lot-t` (46 vérifications), `lot-r` mis à jour.

## 4.1.0 (décembre 2026, branche feature/odoo, pas encore en ligne)

Derrière l'interrupteur `ODOO_ENABLED` (désactivé par défaut).

### Recueil des candidatures depuis Odoo (partie 2, lot 2.1)
- La plateforme **lit** Odoo 13 toutes les 5 minutes (XML-RPC, méthodes de lecture uniquement, avec le compte recrutement de l'administrateur) : nouvelles candidatures depuis la date de mise en service.
- Chaque candidature dont le poste est relié à une campagne devient un dossier « Nouveau » (pastille Odoo), avec une copie du CV PDF et son texte (indexé par Odoo, ou lu dans la page du recruteur). Un CV joint plus tard est ajouté.
- Les changements d'étape faits dans Odoo sont tracés sur la fiche. Aucun doublon, rien n'est écrit dans Odoo.
- Onglet **Odoo** : état de la liaison, *Synchroniser maintenant*, correspondance postes Odoo → campagnes, journal sans donnée personnelle.
- Migration 009 (tables `odoo_links`, `odoo_stages`, `odoo_events`, additive). Documentation : `docs/odoo/RECUEIL.md`.
- Audit d'Odoo en lecture seule (`scripts/odoo-audit.mjs`, copie de test uniquement).
- Tests : 759 vérifications.

## 4.0.0 (décembre 2026, branche feature/pipeline, pas encore en ligne)

Derrière l'interrupteur `PIPELINE_V2_ENABLED` (désactivé par défaut : sans lui, la plateforme est identique à la 3.0).

### Pipeline de recrutement
- Étapes Nouveau → Évaluation → Entretien RH → Entretien manager → Entretien partner → Proposition → Embauché, ou Non retenu, dans des tables à part (migration 008, additive). Les étapes v3 sont reprises ; « Entretien RH » de la v3 (après partner) est mis « à décider ».
- Avancer demande la décision **« Passe »** du recruteur ; un motif pour sauter une étape, revenir en arrière ou « Non retenu ».
- **Feedback d'entretien** versionné, sur une grille par étape (réglable par campagne).
- **E-mails préparés, jamais envoyés par la plateforme** : file « E-mails à envoyer », copier puis marquer comme envoyé ; modèles modifiables. L'envoi par Odoo viendra en partie 2.
- **Comptes intervieweurs** (manager, partner, RH) : ils ne voient que les dossiers assignés, sans score ni signaux, et saisissent leur feedback.
- Écrans : tableau en colonnes (glisser-déposer), liste sur téléphone, fiche avec chronologie, section dans le rapport PDF ; le candidat voit son étape.

### Claude Code
- Outils MCP `pipeline_overview` et `submit_stage_feedback_draft` (brouillon à valider) ; `move_stage` suit les règles du pipeline (jamais sans « Passe »). Serveur MCP 1.2.0, 18 outils.
- Skill `/synthese-entretien` : compte rendu d'un entretien (Claude Meetings, ou notes collées) → brouillon de feedback, rien n'est conservé.

### Sûreté
- Règles du pipeline dans un module unique (`pipeline-store.js`) partagé par le serveur et les outils MCP.
- Retour arrière vers la v3 testé (`tests/retour-arriere.js`) ; l'étape du dossier reste lisible par la v3.
- Lien des e-mails : l'adresse du site (`PUBLIC_URL`, sinon celle utilisée par le recruteur).
- Tests : 702 vérifications (lots O, P, Q) + 9 pour le retour arrière.

## 3.1.0 (décembre 2026) : qualité de l'évaluation

### Niveau de langue (sans IA)
- Les suites de lettres (« dddd ») et les « je ne sais pas » ne comptent plus comme du français ou de l'anglais : *Niveau non estimé : réponses inexploitables* au lieu de A2 ou B1.
- Réponses dictées : la longueur de phrase n'est plus mesurée (une dictée n'a pas de ponctuation, elle gonflait le niveau). Les hésitations (« euh », mots répétés) pèsent, dans une limite fixe.
- Les notes *Niveau de français* et *Niveau d'anglais* suivent le niveau estimé : la fiche n'affiche plus « C1 » à côté de 2/5.
- Le niveau déclaré au questionnaire n'est plus un bonus. Un écart de deux niveaux ou plus, ou des réponses inexploitables, sont signalés dans les points de vigilance.

### Entretien
- Lina relance une réponse faite de suites de lettres : « Je n'ai pas compris votre réponse. Pouvez-vous répondre à la question avec vos propres mots ? »

### Claude Code
- Consignes d'évaluation v3 : réponses vides ou inexploitables, niveau déclaré jamais pris comme preuve.
- `campaign_stats` et `get_dossier` distinguent la *pré-évaluation automatique, à valider* de l'analyse *IA, à valider*. Le score moyen ne porte que sur les dossiers terminés. L'étape d'un dossier terminé est la même dans les deux outils.
- `oral_diagnostics` affiche le mode de la campagne au moment de l'entretien (et le mode actuel à part).
- Skill `/evaluer-langues` : « non évaluable » pour les réponses vides, hésitations prises avec mesure.

### Exploitation
- Scripts de déploiement en UTF-8 avec BOM : la version et le nom de la page ne s'affichent plus « Â· » sur le serveur.

## 3.0.0 (décembre 2026)

### Équité et protection
- L'entretien reste **obligatoirement oral**, avec la transcription sur l'appareil du candidat. Les démarrages bloqués sont comptés par cause et par navigateur, pour le diagnostic seulement.
- **Photo d'identité masquée** côté serveur tant que le score n'est pas validé. *Afficher la photo* est journalisé.
- **Anonymisation des CV renforcée**, avec un module unique (`anonymise.js`) pour le serveur et la page :
  - marqueurs [NOM], [EMAIL], [TEL], [ADRESSE], [NAISSANCE], [AGE], [NATIONALITE], [SITUATION], [URL], [ID], [PHOTO] ;
  - testé sur 6 CV piégés ;
  - le texte copié pour claude.ai est désormais anonymisé, lui aussi.

### Évaluation
- **Pré-évaluation par règles, sans IA**, dans la page :
  - automatique pour chaque dossier terminé, ou sur un bouton (un dossier ou tous) ;
  - une preuve réelle par critère, surlignée sur la fiche ;
  - lecture du CV.
- Critères **obligatoires / souhaitables**, avec des indices (migration 005). Un critère obligatoire sans preuve donne *À examiner*.
- Une **preuve par critère**, vérifiée mot pour mot, pour les évaluations par IA (Claude Code, claude.ai). Consignes v2 : pas de prestige d'école, pas de pénalité pour une interruption de parcours.
- La correction d'un recruteur conserve la proposition d'origine, pour mesurer l'accord.

### Questions et relances
- Test de raisonnement : **banque de 44 questions** (`banques/logique.json`). Chaque candidat en reçoit 6, équilibrées. Les clés de correction restent côté serveur (migration 006). Une campagne peut exclure des questions.
- Relances : notions avec synonymes français et anglais, abréviations et erreurs de dictée, 2 à 3 variantes tirées au hasard (`banques/relances.json`).

### Espace recruteur
- **Vue RH par défaut**, sans réglages techniques. La case *Mode administrateur* les affiche : modèles détaillés, intégrations, vidéos de l'avatar, analyse IA.
- Pagination de la liste des candidats (10 par page).
- *Préparer l'entretien manager* (fiche), *Profils du vivier* (campagne), *Contrôles qualité* (onglet *Audit et contrôles*).
- *Journal des actions sensibles* (onglet Système, export CSV). Recommandations en français. Libellés en mots simples.
- Accueil : durées alignées sur les réglages.

### Claude Code (PC de l'administrateur, forfait Claude, sans clé API)
- Serveur MCP « matine-recrutement » : 15 outils, les grilles en ressources, les consignes en prompt. Chaque écriture demande confirmation et est journalisée. Création d'une campagne, toujours **inactive**.
- 6 skills : `/trier-cv`, `/calibrer-evaluation`, `/creer-campagne`, `/enrichir-relances`, `/preparer-entretien-manager`, `/rapprocher-vivier`.
- Raccourci `Analyse-IA-Claude.cmd` : double-clic pour lancer l'analyse IA avec le forfait.

## 2.0.0 (décembre 2026)

### Lot 0 : fondations
- Dépôt Git, avec une branche par lot.
- Les tests rejoignent le dépôt (`tests/`, lanceur `run-all.js`).
- Migrations versionnées et idempotentes (`schema_migrations`), essayées sur une copie de la base de production avant chaque déploiement.
- Allègement d'environ 28 Mo :
  - seuls 3 fichiers de MediaPipe sont gardés ;
  - le SDK Claude n'est installé que si une clé est configurée.

### Lot A : parcours raccourci
- Test de raisonnement de 6 questions par défaut, tirées en équilibrant les catégories et les niveaux. Le nombre et le temps se règlent par campagne. Le score reste sur 100.
- Entretien de 20 minutes au maximum, **garanti par le serveur** :
  - l'horloge est posée une seule fois ;
  - une reprise ne remet pas le chronomètre à zéro ;
  - les réponses hors délai sont refusées et comptées.
- Compte à rebours, avertissements à 5 minutes et à 1 minute, budget de questions, clôture « temps écoulé » affichée sur la fiche.

### Lot B : embauches
- Types de contrat : Stage PFE et CDI ouverts ; CDD, alternance et autre stage prévus dans le modèle de données mais masqués. Les campagnes existantes sont migrées en Stage PFE.
- Modèles par type (présélection, entretien, grille), dupliquables et copiés dans chaque campagne.
- Page « Offres d'emploi » avec une fiche de poste.
- Formulaire adapté au type, avec des champs choisis par campagne.
- Évaluation, prompts et libellés adaptés au type : pour un CDI, l'expérience compte avant le cursus.
- Type de contrat dans les filtres, le tableau, l'export Excel, le CSV pour l'ATS et l'API.

### Lot C : entretien oral plafonné
- Mode « oral si disponible, sinon écrit » (par défaut).
- Reconnaissance vocale **sur l'appareil uniquement** (`processLocally`), jamais dans le cloud ; voix locales en priorité.
- Le candidat relit et corrige sa transcription avant l'envoi. La fiche indique si la réponse a été dictée, corrigée ou tapée, et le silence avant la réponse.
- Plafond journalier (20 par défaut) avec réservation atomique. Une place est libérée si l'entretien est abandonné dans les 2 premières minutes. Une fois le plafond atteint : passage à l'écrit, ou proposition de revenir le lendemain.
- Plafond mensuel pour d'éventuels fournisseurs payants (0 € : tout appel payant est bloqué).
- Onglet Système et jauge « Entretiens oraux aujourd'hui ».
- **Suppression de l'enregistrement vidéo** : aucun son ni aucune image n'est stocké.

### Lot D : avatar
- Bibliothèque de vidéos préenregistrées : une personne réelle consentante, sans prénom prononcé, 30 Mo au maximum, hébergée sur alwaysdata.
- Lecteur en fondu croisé avec une boucle d'écoute. La voix du navigateur prend le relais pour chaque texte sans vidéo. Sous-titres toujours affichés.
- Script `scripts/clips-build.cjs` : ffmpeg, manifeste, budget, réencodage des seuls clips modifiés.
- Emplacements prévus pour HeyGen (aucun appel n'est codé).
- Transparence : Lina est présentée comme un avatar virtuel, et l'entretien est revu par un recruteur humain.

### Lot E : production
- **Sécurité** :
  - CSP stricte : le script de la page est autorisé par son empreinte ;
  - HSTS derrière HTTPS ;
  - Permissions-Policy restreinte ;
  - double protection CSRF : en-tête dédié et contrôle de l'origine ;
  - vérification du type réel des photos et des CV ;
  - plus d'envoi audio ou vidéo par les candidats ;
  - `npm audit` : 0 vulnérabilité, dépendances de test mises à jour.
- **Données** :
  - consentement conforme à la loi organique 2004-63 (INPDP), avec la case « vivier » ;
  - anonymisation automatique après 12 mois (24 pour le vivier), annoncée dans les 30 jours qui précèdent et prolongeable ;
  - suppression immédiate à la demande du candidat.
- **Sauvegardes** :
  - une sauvegarde par jour avec rotation (7 jours et 4 semaines) ;
  - copie chiffrée en 7z AES-256 vers SharePoint par une tâche Windows ;
  - script de restauration testé.
- **Exploitation** :
  - route `/health` ;
  - journaux JSON avec rotation, sans donnée personnelle ;
  - onglet Système (version, stockage avec alerte à 80 %, sauvegardes, rétention, erreurs) ;
  - tests locaux obligatoires avant chaque déploiement.
- **Documentation** : `docs/EXPLOITATION.md` et `docs/GUIDE-RECRUTEUR.md`.
- **Hors périmètre, à votre demande** : l'envoi des e-mails est inchangé.
