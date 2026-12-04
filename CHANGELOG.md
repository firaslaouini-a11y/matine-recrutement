# Journal des modifications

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
