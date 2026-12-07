# Capacité de stockage (alwaysdata, pack de 10 Go)

Mesures du 7 décembre 2026, prises sur le serveur avec `du` et des requêtes d'agrégats SQLite (tailles et nombres, aucun contenu lu). Le volume d'Odoo est un simple comptage (`docs/odoo/CORRESPONDANCE.md`).

## 1. Occupation actuelle

| Poste | Taille |
|---|---|
| Application (`recrutement/`, code et données) | 18 Mo |
| dont base SQLite : 0,5 Mo de base et 4 Mo de journal WAL, avec 56 documents (dont 16 dossiers) | 4,6 Mo |
| dont fichiers joints (18 photos, 22 Ko en moyenne) | 0,4 Mo |
| `node_modules` | 0 Mo : aucune dépendance installée sur le serveur |
| Clips vidéo de Lina | 0 Mo : pas encore tournés |
| Sauvegardes (`backups/`, dont `quotidien/`) | 1,6 Mo |
| Journaux (`admin/logs`) | 0,8 Mo |
| Cache npm (`.npm`) | 9,4 Mo : inutile, candidat à la purge (étape 6) |
| **Total** | **32 Mo sur 10 240 Mo, soit 0,3 %** |

## 2. Place prise par un dossier venu d'Odoo

| Contenu | Taille |
|---|---|
| Fiche (identité, poste, liens Odoo, diplôme, profil) | environ 1 Ko |
| Texte du CV (moyenne mesurée sur les dossiers existants : 5,2 Ko) | environ 5 Ko |
| Lignes techniques (`odoo_links`, `odoo_stages`, `odoo_events`, pipeline, journal) | environ 1 Ko |
| Marge SQLite (index, pages) | environ 30 % |
| **Sans le PDF** | **environ 10 Ko** |
| Réponses d'entretien, évaluation et feedback, si le candidat va plus loin | de 5 à 10 Ko de plus |
| **Avec une copie du PDF** (moyenne Odoo : 445 Ko) | **environ 455 Ko**, 45 fois plus |

**Sauvegardes :**
- La base est copiée et compressée chaque jour : 7 quotidiennes, 4 hebdomadaires, 5 avant déploiement, environ 18 copies au total, compressées environ 3 fois. Elles pèsent donc environ **6 fois la base**.
- Les fichiers joints sont **liés** (lien physique), pas copiés : un PDF ne compte qu'une fois, quel que soit le nombre de sauvegardes.

## 3. Projection

Volume Odoo : 1 089 candidatures par an (91 par mois), pointe à 239 par mois. La projection est **sans tenir compte** de l'anonymisation à 12 ou 24 mois, qui réduit encore la place.

| Scénario | Base par an | Avec les sauvegardes (environ 7 fois) | PDF par an | Total par an | Années avant 8 Go (80 %) |
|---|---|---|---|---|---|
| Sans PDF, rythme moyen | 16 Mo | 110 Mo | 0 | **110 Mo** | **plus de 70 ans** |
| Sans PDF, pointe toute l'année (2 870 par an) | 43 Mo | 300 Mo | 0 | 300 Mo | environ 27 ans |
| Avec copie du PDF, rythme moyen | 16 Mo | 110 Mo | 485 Mo | 595 Mo | environ 13 ans |
| Avec copie du PDF, pointe toute l'année | 43 Mo | 300 Mo | 1 280 Mo | 1 580 Mo | environ 5 ans |

**Conclusion :** 10 Go suffisent largement dans tous les cas. Laisser le PDF dans Odoo divise la croissance par 5 à 6, et évite de garder une deuxième copie de données personnelles.

## 4. Seuils d'alerte (onglet Système)

| Seuil | Affichage |
|---|---|
| moins de 80 % du quota | vert |
| 80 % (8 Go) | **orange** : purger ou archiver |
| 95 % | **rouge** : risque d'arrêt des écritures et des sauvegardes |

Le quota de 10 240 Mo est réglable (`QUOTA_MO` dans `.env`). La mesure (dossier de l'application et sauvegardes) est faite par le serveur toutes les heures. Elle est livrée avec le lot 1.3.

## 5. Purge

À valider ligne par ligne à l'étape 6 :
- cache npm : 9,4 Mo ;
- `backups/avant-v2.sqlite` et `backups/apres-v2.sqlite`, non compressés ;
- sauvegardes manuelles anciennes, au-delà de la rotation.
