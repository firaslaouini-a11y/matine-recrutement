# Recueil des candidatures déposées dans Odoo (partie 2, lot 2.1)

## Ce que fait la liaison
- Toutes les 5 minutes (réglable), la plateforme **lit** dans Odoo les candidatures créées depuis la date de mise en service. **Elle n'écrit jamais dans Odoo** : le client XML-RPC n'autorise que les méthodes de lecture (`odoo-xmlrpc.js`).
- Chaque candidature dont le **poste Odoo est relié à une campagne** devient un dossier de la plateforme :
  - à l'étape **« Nouveau »** du pipeline, avec la pastille « Odoo » ;
  - avec le prénom, le nom, l'e-mail et le téléphone saisis dans Odoo, et un lien vers la fiche Odoo ;
  - avec une **copie du CV PDF**. Son texte est celui qu'Odoo a indexé (module `attachment_indexation`) ; sinon, la page du recruteur le lit à la première ouverture de la fiche, comme pour les CV déposés dans la plateforme.
- Un CV joint plus tard dans Odoo est ajouté automatiquement, pendant 14 jours.
- **Traçabilité :** chaque changement d'étape fait dans Odoo est noté, et affiché sur la fiche (« Étapes dans Odoo »). Le pipeline de la plateforme n'est pas déplacé pour autant.
- Une candidature dont le poste n'est pas relié **attend**, sans qu'aucune donnée ne soit copiée. Elle arrive dès que le poste est relié.
- Il n'y a pas de doublon : une candidature Odoo correspond à un seul dossier.

## Mise en service (par l'administrateur)
1. Dans le `.env` du serveur (en local : `.env.production`, recopié au déploiement), renseigner :
   ```
   ODOO_ENABLED=true
   ODOO_URL=https://mymatine.com
   ODOO_DB=<nom de la base Odoo>
   ODOO_USER=<identifiant du compte Odoo>
   ODOO_PASSWORD=<mot de passe>
   ODOO_DEPUIS=<AAAA-MM-JJ, jour de mise en service>
   ```
   Le compte doit avoir au moins les droits *Recrutement : Utilisateur*. Pour l'instant, c'est le compte recrutement de l'administrateur ; il faudra passer à un compte dédié dès que possible (si son mot de passe change, la liaison s'arrête, avec un message clair).
2. Redémarrer le site.
3. Dans l'espace recruteur, onglet **Odoo** : cliquer sur *Synchroniser maintenant*, puis relier chaque poste Odoo à une campagne.

## Suivi
- L'onglet **Odoo** affiche la dernière lecture réussie ou le dernier problème, les compteurs (reçues, CV pas encore déposé, en attente d'une campagne), la correspondance des postes et le journal de la liaison.
- Ce journal ne contient que des numéros Odoo, des étapes, des postes et des compteurs : **aucune donnée personnelle**.

## Arrêter la liaison
- `ODOO_ENABLED=false` dans le `.env` du serveur, puis redémarrer le site. Les dossiers déjà reçus restent dans la plateforme.

## Données personnelles
- Les dossiers reçus d'Odoo suivent les mêmes règles que les autres : anonymisation après 12 mois sans activité, droit de suppression.
- **À déclarer à l'INPDP** : ce nouveau flux d'Odoo vers la plateforme de recrutement.

## Tests
`node tests/lot-r.js` (30 vérifications) teste la liaison contre un faux Odoo 13 :
- interrupteur désactivé ;
- attente du poste ;
- dossiers et CV ;
- texte lu dans la page ;
- CV ajouté plus tard ;
- étapes tracées ;
- pas de doublon ;
- candidatures antérieures ignorées ;
- lecture seule ;
- mot de passe refusé.
