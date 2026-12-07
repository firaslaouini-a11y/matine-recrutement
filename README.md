# Matine Consulting · Recrutement IA — version hébergée

La plateforme tourne désormais **hors de claude.ai**, sur votre propre serveur. Les candidats externes n'ont besoin d'aucun compte : un lien suffit, et l'entretien oral fonctionne pour eux.

## Ce qui remplace quoi

| Fonction | Dans claude.ai (artefact) | Version hébergée |
|---|---|---|
| Base de données + règles d'accès | `db` de la plateforme | SQLite (`data/recrutement.sqlite`), mêmes règles appliquées par `server.js` |
| Accès recruteur | Éditeurs de l'artefact | Mot de passe (`ADMIN_PASSWORD`), session de 12 h |
| Identité candidat | Compte claude.ai | Cookie anonyme propre au navigateur (le candidat reprend son dossier depuis le même navigateur) |
| IA (Lina, analyse CV, évaluation) | `sample` | API Claude appelée **par le serveur** (`claude-opus-5-5`), clé jamais exposée |
| Voix de Lina | `tts` claude.ai | Synthèse vocale du navigateur (voix « Natural » d'Edge, voix Google de Chrome, voix de Safari) |
| Dictée | `dictation` claude.ai | Reconnaissance vocale du navigateur (Chrome, Edge, Safari) |
| Vidéos | `assets` | Fichiers dans `data/uploads/`, visibles des seuls recruteurs |

Un seul fichier de page sert les deux modes : `Matine Consulting · Recrutement IA.html` charge `claude-shim.js`, qui n'agit que lorsque la page est servie par `server.js`.

## Démarrer en local

Prérequis : Node.js 22.13 ou plus récent.

```bash
npm install
cp .env.example .env      # puis renseigner ANTHROPIC_API_KEY et ADMIN_PASSWORD
npm start                 # http://localhost:3000
```

- Page candidat : `http://localhost:3000/#postuler`
- Espace recruteur : `http://localhost:3000/recruteur` (adresse séparée : le site candidat n'y mène jamais)

## Mise en production

1. **HTTPS obligatoire** : sans HTTPS, les navigateurs bloquent le micro et la caméra (sauf sur `localhost`).
2. Deux options simples :
   - **Un serveur (VPS)** avec Node.js et Caddy en reverse proxy, qui gère le certificat HTTPS automatiquement :
     ```
     recrutement.matineconsulting.com {
         reverse_proxy localhost:3000
     }
     ```
     Lancez l'application avec un gestionnaire de service (systemd ou pm2) et mettez `TRUST_PROXY=true` dans `.env`.
   - **Une plateforme d'hébergement Node** (Render, Railway, Fly.io…), avec un **disque persistant** monté sur `DATA_DIR`. Sans disque persistant, la base et les vidéos sont perdues à chaque redéploiement.
3. **Sauvegardez régulièrement le dossier `data/`** : il contient la base et les vidéos.
4. Partagez ensuite les liens de campagne (onglet Campagnes) ou les invitations personnelles. Ils pointent automatiquement vers votre domaine.

## Navigateurs des candidats

| Navigateur | Entretien oral | Remarque |
|---|---|---|
| Chrome, Edge (ordinateur) | Oui | Recommandé. Edge propose les voix les plus naturelles. |
| Safari (Mac, iPhone) | Oui | Dictée Apple requise (activée par défaut). |
| Firefox | Non, entretien écrit | Firefox n'a pas de reconnaissance vocale. La page le signale et propose l'écrit, sans pénalité automatique. |

## Données personnelles (RGPD) : points à valider avec votre DPO

- **Reconnaissance vocale** : la dictée du navigateur envoie l'audio au service de l'éditeur du navigateur (Google pour Chrome, Microsoft pour Edge, Apple pour Safari) pour le transcrire. Le texte de consentement mentionne la transcription automatique. Si vous voulez que l'audio ne passe par aucun tiers autre qu'Anthropic, il faudra un service de transcription côté serveur. L'adaptateur est prévu pour être remplacé à cet endroit précis.
- **IA** : les réponses, le CV et la transcription sont envoyés à l'API Claude (Anthropic) pour l'entretien et l'évaluation.
- **Conservation** : le bouton « Supprimer le dossier » efface le dossier, l'évaluation, les vidéos et l'invitation. Fixez une durée de conservation et purgez à échéance.
- **Hébergement** : choisissez la région du serveur en fonction de vos obligations (UE, Tunisie…).

## Sécurité en place

- **Règles d'accès côté serveur** : un candidat ne lit et n'écrit que son propre dossier. Il n'a accès ni aux autres dossiers, ni aux évaluations, ni aux invitations, ni à la clé du test.
- **Clé de correction du test** : uniquement dans la base, lisible par les seuls recruteurs.
- **IA côté candidat** : limitée à la conduite de l'entretien, pendant l'étape d'entretien, avec un plafond d'appels. Impossible de s'en servir comme IA gratuite.
- **Mot de passe recruteur** : comparé en temps constant, avec 10 tentatives maximum par quart d'heure.
- **Cookies** : `HttpOnly`, `SameSite=Lax`, `Secure`, plus un en-tête anti-CSRF obligatoire sur chaque modification.
- **Limites d'usage** : taille des documents (256 Ko), nombre de documents et de vidéos par candidat, débit des requêtes.

## Phase 2 : intégrations, identité, rendez-vous, audit

### Export et API pour l'ATS (onglet « Intégrations »)
- **Export CSV** (onglet Candidats, bouton « Exporter pour l'ATS ») : colonnes standard (`external_id`, `first_name`, `last_name`, `email`, `phone`, `school`, `global_score`, `recommendation`, `decision`, `manager_interview`…), en UTF-8. Les cellules qui commencent par `=`, `+`, `-` ou `@` sont neutralisées pour bloquer les formules malveillantes dans Excel.
- **API REST** (version hébergée) : créez une clé dans l'onglet Intégrations. Elle n'est affichée qu'une fois et seule son empreinte est stockée.

| Route | Rôle |
|---|---|
| `GET /api/v1/campaigns` | Campagnes |
| `GET /api/v1/candidates?status=&campaign=&recommendation=&updated_since=&limit=` | Candidats notés (mêmes scores que l'écran recruteur) |
| `GET /api/v1/candidates/{id}?include=transcript` | Fiche complète |
| `PATCH /api/v1/candidates/{id}/decision` `{"status": "...", "comment": "..."}` | Mise à jour de la décision depuis l'ATS |

En-tête : `Authorization: Bearer mk_…`. Limite : 120 requêtes par minute et par clé. L'API n'accepte jamais les cookies de session.

- **Webhooks** : un POST JSON signé est envoyé pour `candidate.completed`, `candidate.evaluated`, `candidate.decision` et `interview.scheduled`.
  - Signature : `X-Matine-Signature: sha256=HMAC(secret, X-Matine-Timestamp + "." + corps)`. Refusez tout horodatage de plus de 5 minutes.
  - En cas d'échec, deux nouvelles tentatives sont faites (après 30 s, puis 5 min). Un journal des envois est visible dans l'onglet.
  - L'URL de réception doit être en HTTPS.

### Contrôle d'identité léger
Avec l'accord du candidat (case facultative), une photo est prise au début de l'entretien et une autre au début du test. Le recruteur les compare lui-même lors de l'entretien manager. Il n'y a **aucune reconnaissance faciale automatique** : aucune donnée n'est calculée à partir du visage. Un refus ou une caméra indisponible n'empêche pas de continuer ; c'est simplement signalé dans la fiche.

### Entretien manager et rapport PDF
- **Rendez-vous** : depuis la fiche, le recruteur propose jusqu'à 3 créneaux. Le candidat en choisit un en rouvrant son lien, depuis le même navigateur que pour sa candidature, et peut télécharger un fichier agenda `.ics`. Le serveur refuse tout créneau qui n'a pas été proposé.
- **Rapport PDF** : bouton dans la fiche, qui passe par la fenêtre d'impression du navigateur (« Enregistrer au format PDF »).

### Audit de biais (onglet « Audit de biais »)
- **Comparaison des groupes** : l'onglet compare le taux de recommandation et le score moyen selon des facteurs qui ne devraient pas compter : mode de réponse (oral ou écrit), vidéo, photo, coupures, niveau d'études, spécialité, établissement.
- **Seuils d'alerte** : un groupe est signalé si son taux de recommandation est inférieur à 80 % de celui du meilleur groupe (règle des quatre cinquièmes), ou si son score moyen est inférieur de 10 points ou plus à la moyenne. Les groupes de moins de 5 dossiers ne sont pas jugés.
- **Données protégées** : aucune n'est collectée.
- **Stabilité de l'IA** : un bouton réévalue jusqu'à 5 entretiens et mesure l'écart avec les notes d'origine, sans rien enregistrer. Coût : environ 0,16 $ par dossier.
- **Historique** : les audits enregistrés sont datés et conservés, ce qui est utile pour la documentation AI Act.

Les règles de calcul des scores existent en deux exemplaires : dans la page et dans `scoring.js`, utilisé par l'API. Toute modification doit être faite dans les deux. Le test de bout en bout vérifie que l'API et l'écran recruteur donnent le même score.

## Configuration (`.env`)

| Variable | Rôle |
|---|---|
| `ANTHROPIC_API_KEY` | Clé de l'API Claude (obligatoire pour l'IA) |
| `ADMIN_PASSWORD` | Mot de passe recruteur (12 caractères minimum) |
| `PORT` | Port d'écoute (3000 par défaut) |
| `CLAUDE_MODEL` | Modèle utilisé (`claude-opus-5-5` par défaut) |
| `CLAUDE_FALLBACKS` | `off` pour désactiver le repli automatique en cas de refus par les filtres de sécurité |
| `TRUST_PROXY` | `true` derrière un reverse proxy |
| `DATA_DIR` | Emplacement de la base et des vidéos |
| `COOKIE_SECURE` | `false` uniquement pour un test en HTTP hors localhost |
