# Évaluer les candidatures en lot avec Claude Code (par SSH, sans clé API)

Les entretiens se déroulent en **mode guidé** : questions et relances préparées, sans IA. L'évaluation des dossiers terminés se fait de deux façons :
- **à l'unité** : bouton « Évaluer via claude.ai » sur la fiche du candidat (copier-coller) ;
- **en lot** : depuis ce PC, avec Claude Code et la commande `/evaluer-candidatures`.

## Règles à ne jamais enfreindre
- **Aucune clé API Anthropic** sur le serveur, ni maintenant ni plus tard.
- **L'abonnement Claude ne va jamais sur le serveur.** Pas de Claude Code installé sur alwaysdata, pas de jeton dans `.env`, pas de `claude -p` lancé par le serveur, par une tâche planifiée ou par un script automatique.
- Seule utilisation autorisée : **vous, dans une session Claude Code interactive sur votre PC.**

## Comment cela fonctionne
1. Sur le serveur, `scripts/eval-export.js` (lecture seule) produit les dossiers terminés et pas encore évalués, **anonymisés** :
   - pas de nom, d'e-mail, de téléphone, de photo ni de nom de fichier de CV ;
   - ces informations sont aussi masquées dans le texte du CV et dans les réponses ;
   - chaque dossier n'est désigné que par un identifiant opaque (`d_…`).
2. Claude Code, sur votre PC, évalue chaque dossier selon sa grille et les consignes versionnées de `prompts/evaluation.md`.
3. `scripts/eval-local.cjs send` vérifie le résultat contre le schéma, puis l'envoie à `scripts/eval-import.js` sur le serveur. Celui-ci vérifie le résultat une seconde fois et l'enregistre dans une transaction, sans gêner le site en marche.
4. L'évaluation apparaît aussitôt dans l'espace recruteur avec :
   - l'origine « Claude Code (SSH) » ;
   - le statut **« IA, à valider »**.
5. Le dossier `evaluations/` du PC est vidé après l'envoi. Il est exclu de Git. Aucune donnée de candidat ne reste sur le PC.

## Configuration (une seule fois)
1. **Alias SSH**, dans `C:\Users\<vous>\.ssh\config`. Il est déjà ajouté sur ce PC :
   ```
   Host matine-prod
     HostName ssh-matine-recrutement.alwaysdata.net
     User matine-recrutement_Firas-Deploy
     IdentityFile ~/.ssh/matine_oracle
     IdentitiesOnly yes
   ```
   Pour vérifier, lancez `ssh matine-prod "echo ok"`. Aucune information de connexion n'est dans le dépôt.
2. **Permissions de Claude Code**, dans `.claude/settings.json` : seules les commandes `node scripts/eval-local.cjs fetch|send|clean` sont autorisées sans confirmation. Toute autre commande, en particulier toute autre commande SSH vers la production, vous sera demandée.

## Lancer une évaluation
Dans Claude Code, ouvert dans le dossier du projet :
```
/evaluer-candidatures        (10 dossiers par défaut)
/evaluer-candidatures 5
```
La commande récupère les dossiers, les évalue un par un, les envoie, vide `evaluations/`, puis affiche un récapitulatif : dossiers évalués, dossiers en erreur, et nombre de dossiers restant à évaluer. Comptez une à deux minutes par dossier. 10 dossiers au plus par lancement permettent de ménager votre quota.

**Le plus simple** : double-cliquez sur `Analyse-IA-Claude.cmd` à la racine du projet, puis choisissez :
1. évaluer les dossiers terminés ;
2. trier une campagne (`/trier-cv`) ;
3. calibrer l'évaluation (`/calibrer-evaluation`).

Claude Code s'ouvre avec votre forfait, sans clé API.

**Preuves (v3)** :
- chaque critère porte une **citation exacte** du CV ou d'une réponse, ou « non trouvé » ;
- la plateforme refuse une citation qu'elle ne retrouve pas mot pour mot dans le dossier anonymisé ;
- un critère obligatoire sans preuve impose la recommandation `rev` (à examiner).

**Remarque** : chaque dossier terminé reçoit d'abord une pré-évaluation automatique (sans IA), au statut « à valider ». Tant qu'un recruteur ne l'a pas validée, le dossier reste proposé à l'analyse IA, et votre évaluation la remplace. Une fois validée ou corrigée par un recruteur, elle n'est remplacée qu'avec `--force`.

## Valider les résultats
Dans l'espace recruteur, onglet **Candidats** :
- le compteur « X dossiers à évaluer · Y IA à valider » s'affiche ;
- le filtre **« IA, à valider »** liste les évaluations à relire.

Sur chaque fiche, la carte **« Évaluation de l'entretien »** donne l'origine et le statut. Deux boutons :
- **Valider l'évaluation** ;
- **Corriger les notes** : vous modifiez les notes par critère et l'analyse ; le score est recalculé.

L'origine de l'évaluation figure aussi dans le rapport PDF. Les signaux d'intégrité restent des indices, jamais des preuves. La décision vous appartient.

## En cas d'erreur
- **« Non conforme au schéma »** : Claude Code corrige le fichier et réessaie, deux fois au plus.
- **« Une évaluation existe déjà »** : le dossier a déjà été évalué, par exemple via claude.ai. Rien n'est écrasé. Pour forcer, lancez vous-même `node scripts/eval-local.cjs send <id> --force` ; la commande, elle, ne force jamais.
- **« Aucune candidature ne correspond »** : l'export est trop ancien, relancez `/evaluer-candidatures`.
- Les deux scripts écrivent une ligne dans `data/logs/app.log`, sur le serveur : date et nombre de dossiers, sans contenu.

## Relances de l'entretien guidé (sans IA)
Règles appliquées dans l'ordre, avec au plus une relance par question et en respectant le budget de 20 minutes :
1. Partie anglaise répondue en français : la question est reposée en anglais.
2. Réponse trop courte (moins de N mots, réglable par campagne, 25 par défaut) : « Pouvez-vous développer avec un exemple concret ? »
3. Réponse hors sujet (aucun mot de la question, aucun mot-clé attendu, aucun vocabulaire professionnel) : la question est reformulée.
4. Mots-clés attendus absents, définis par campagne et par numéro de question : relance ciblée.
5. Question de mise en situation (méthode STAR) : s'il manque l'action ou le résultat, la relance porte sur la partie manquante.

Les textes se modifient par type de campagne : *Campagnes*, puis *Modèles*, bloc « Textes de relance ». Ils restent génériques, sans prénom.
