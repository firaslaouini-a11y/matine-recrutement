# Mise en ligne d'urgence — campagne en cours

Solution temporaire et gratuite : la plateforme actuelle, sans modification, sur une machine virtuelle
**Oracle Cloud « Always Free »** en Europe, avec HTTPS automatique. Durée : environ une demi-journée.
Les données existantes (campagne, 16 dossiers, évaluations) sont reprises telles quelles.

## 1. Compte Oracle Cloud (15 min — à faire par Matine)
1. Créez un compte sur https://www.oracle.com/cloud/free/ avec une adresse **professionnelle Matine**.
2. **Région d'origine : Frankfurt, Paris ou Marseille** (RGPD). Elle ne peut plus être changée ensuite.
3. Une carte bancaire est demandée pour vérifier l'identité. Les ressources « Always Free » ne sont pas facturées.
4. **Passez le compte en « Pay As You Go »** (Billing → Upgrade) et créez une **alerte de budget à 1 €**
   (Billing → Budgets). Raison : sur un compte resté « Free Tier », Oracle peut récupérer une machine jugée inactive
   (très faible utilisation pendant 7 jours), ce qui couperait la plateforme. Les ressources « Always Free » restent
   gratuites après le passage ; l'alerte prévient de toute facturation imprévue. Vérifiez les conditions en vigueur.

## 2. Machine virtuelle (15 min)
Compute → Instances → Create instance :
- Image : **Ubuntu 24.04**.
- Forme : **VM.Standard.A1.Flex** (Ampere), 2 OCPU / 12 Go. Si « out of capacity » : réessayez plus tard ou prenez
  **VM.Standard.E2.1.Micro** (suffisant pour une campagne).
- Clé SSH : « Generate a key pair », **téléchargez la clé privée** (ex. `oracle.key`).
- Après création, notez l'**adresse IP publique**.

Ouvrez les ports web : Networking → Virtual Cloud Networks → votre VCN → Security Lists → Default →
Add Ingress Rules : source `0.0.0.0/0`, TCP, ports **80** et **443**.

## 3. Nom de domaine (HTTPS obligatoire pour la caméra et le micro)
- **Recommandé** : demandez au service informatique un enregistrement DNS
  `recrutement.matineconsulting.com  A  <IP publique>`.
- **En attendant** (sans démarche) : `<IP avec des tirets>.sslip.io`, ex. `141-144-12-34.sslip.io`.
  ⚠️ Les liens d'invitation contiennent ce nom : choisissez le nom définitif **avant** d'envoyer les invitations.

## 4. Préparer le fichier `.env` de production (sur le PC)
Dans le dossier de l'application, copiez `.env` en `.env.production` et changez :
- `ADMIN_PASSWORD=` → un **nouveau** mot de passe d'au moins 16 caractères (différent de celui du PC) ;
- laissez `ANTHROPIC_API_KEY=` vide (mode gratuit).
Le script règle lui-même `COOKIE_SECURE`, `TRUST_PROXY`, `HOST` et `PORT`.

## 5. Déployer en une commande (PowerShell, sur le PC)
```powershell
powershell -ExecutionPolicy Bypass -File deploy\push.ps1 -Ip <IP publique> -Key "$HOME\Downloads\oracle.key" -Domain recrutement.matineconsulting.com
```
Le script copie le code et une copie cohérente de la base, installe tout et vérifie que le site répond en HTTPS.
Mises à jour ultérieures du code, **sans toucher aux données du serveur** : ajoutez `-CodeOnly`.

### Variante manuelle (si le script ne convient pas)
Arrêtez d'abord le serveur local (pour une copie propre de la base), puis :
```powershell
cd "$HOME\Downloads"
$ip = "<IP publique>"; $key = "$HOME\Downloads\oracle.key"
tar --exclude=node_modules --exclude=".env" --exclude=".env.production" -czf recrutement.tgz -C Recrutement .
scp -i $key recrutement.tgz "Recrutement\.env.production" "ubuntu@${ip}:/tmp/"
ssh -i $key "ubuntu@$ip"
```
Puis, sur la machine (session SSH) :
```bash
sudo mkdir -p /opt/recrutement && sudo tar -xzf /tmp/recrutement.tgz -C /opt/recrutement
sudo mv /tmp/.env.production /opt/recrutement/.env
sudo sed -i 's/\r$//' /opt/recrutement/deploy/setup.sh
sudo bash /opt/recrutement/deploy/setup.sh recrutement.matineconsulting.com   # ou xxx.sslip.io
rm /tmp/recrutement.tgz
```

## 6. Vérifier
- `https://<domaine>` : page candidat ; `https://<domaine>/recruteur` : espace recruteur (identifiant `recruteur`).
- Faites un parcours complet avec un faux candidat (micro + caméra) depuis un téléphone en 4G.
- Supprimez ensuite ce faux dossier depuis sa fiche.

## Exploitation pendant la campagne
| Besoin | Commande (sur la machine) |
|---|---|
| État du service | `systemctl status recrutement` |
| Journaux | `journalctl -u recrutement -n 100` |
| Redémarrer | `sudo systemctl restart recrutement` |
| Mettre à jour la page | copier le nouveau `.html` dans `/opt/recrutement/`, rien à redémarrer |
| Sauvegarde manuelle | `sudo /usr/local/bin/recrutement-backup` |
| Récupérer les sauvegardes sur le PC | `scp -i $key "ubuntu@${ip}:/var/backups/recrutement/*" .` (après `sudo chmod -R a+r` sur le dossier, ou via `sudo cp` vers /tmp) |

Sauvegarde automatique chaque nuit à 02:30 dans `/var/backups/recrutement` (14 jours gardés).
Récupérez une copie sur un poste Matine au moins une fois par semaine : la machine n'est pas sauvegardée par Oracle.

## Fin de campagne (RGPD)
1. Exportez les résultats (CSV + rapports PDF) depuis l'espace recruteur.
2. Récupérez une dernière sauvegarde, stockée sur un espace Matine sécurisé.
3. Supprimez l'instance Oracle (Terminate, avec « delete boot volume ») : toutes les données hébergées disparaissent.
4. Mettez à jour le registre des traitements : hébergeur Oracle Cloud, région, période, date de suppression.
