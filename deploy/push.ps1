# Déploie la plateforme depuis ce PC vers la machine Oracle (première installation ou mise à jour).
# Usage :  powershell -ExecutionPolicy Bypass -File deploy\push.ps1 -Ip 141.144.12.34 -Key "$HOME\Downloads\oracle.key" -Domain recrutement.matineconsulting.com
#          ajoutez -CodeOnly pour une mise à jour du code SANS écraser les données du serveur.
param(
  [Parameter(Mandatory)] [string] $Ip,
  [Parameter(Mandatory)] [string] $Key,
  [Parameter(Mandatory)] [string] $Domain,
  [string] $User = "ubuntu",
  [switch] $CodeOnly,
  [switch] $DryRun   # construit et vérifie le paquet, sans rien envoyer
)
$ErrorActionPreference = "Stop"
$App = Split-Path $PSScriptRoot -Parent
if (-not (Test-Path "$App\.env.production")) { throw ".env.production manquant dans $App" }
if (-not $DryRun) {
  if (-not (Test-Path $Key)) { throw "Clé SSH introuvable : $Key" }
  # OpenSSH refuse une clé privée lisible par d'autres comptes Windows
  icacls $Key /inheritance:r /grant:r "$($env:USERNAME):(R)" | Out-Null
}
$ssh = @("-i", $Key, "-o", "StrictHostKeyChecking=accept-new", "-o", "ConnectTimeout=20")

Write-Host "== Préparation du paquet"
$stage = Join-Path ([IO.Path]::GetTempPath()) ("recrutement-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory $stage | Out-Null
Get-ChildItem $App -Force | Where-Object { $_.Name -notin @("node_modules", "data", ".env", ".env.production") -and $_.Name -notlike "*(original)*" } |
  ForEach-Object { Copy-Item $_.FullName -Destination $stage -Recurse }
if (-not $CodeOnly) {
  New-Item -ItemType Directory "$stage\data" | Out-Null
  Get-ChildItem "$App\data" -Force | Where-Object { $_.Name -notlike "recrutement.sqlite*" } | ForEach-Object { Copy-Item $_.FullName -Destination "$stage\data" -Recurse }
  # copie cohérente de la base, même si le serveur local tourne
  node "$PSScriptRoot\snapshot.cjs" "$App\data\recrutement.sqlite" "$stage\data\recrutement.sqlite"
  if ($LASTEXITCODE -ne 0) { throw "Copie de la base impossible" }
}
$tgz = Join-Path ([IO.Path]::GetTempPath()) "recrutement.tgz"
if (Test-Path $tgz) { Remove-Item $tgz }
tar -czf $tgz -C $stage .
Remove-Item $stage -Recurse -Force
Write-Host ("   paquet : {0:N1} Mo" -f ((Get-Item $tgz).Length / 1MB))
if ($DryRun) { tar -tzf $tgz; Remove-Item $tgz; return }

Write-Host "== Envoi"
scp @ssh $tgz "$App\.env.production" "${User}@${Ip}:/tmp/"
Remove-Item $tgz

Write-Host "== Installation sur la machine"
$remote = @"
set -e
sudo mkdir -p /opt/recrutement
if [ "$($CodeOnly.IsPresent)" = "True" ] && [ -f /opt/recrutement/data/recrutement.sqlite ]; then sudo /usr/local/bin/recrutement-backup || true; fi
sudo tar -xzf /tmp/recrutement.tgz -C /opt/recrutement
sudo mv /tmp/.env.production /opt/recrutement/.env
rm -f /tmp/recrutement.tgz
sudo sed -i 's/\r$//' /opt/recrutement/deploy/setup.sh
sudo bash /opt/recrutement/deploy/setup.sh $Domain
"@
ssh @ssh "${User}@${Ip}" ($remote -replace "`r", "")

Write-Host "== Vérification"
Start-Sleep 5
try { $s = Invoke-RestMethod "https://$Domain/api/ai-status" -TimeoutSec 30; Write-Host "   https://$Domain répond (IA configurée : $($s.configured))" }
catch { Write-Host "   Pas encore de réponse HTTPS (certificat en cours ?). Réessayez dans une minute : https://$Domain" }
