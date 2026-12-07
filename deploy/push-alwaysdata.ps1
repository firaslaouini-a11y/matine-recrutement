# Déploie la plateforme sur alwaysdata (hébergement Node.js, HTTPS fourni par alwaysdata).
# Mise à jour (par défaut, le CODE seulement : les données du serveur ne sont jamais touchées) :
#   powershell -ExecutionPolicy Bypass -File deploy\push-alwaysdata.ps1
# Première installation avec les données du PC : ajoutez -WithData. Si le serveur a déjà une base, l'envoi est refusé,
# sauf avec -ReplaceServerData (la base du serveur est alors sauvegardée puis REMPLACÉE par celle du PC).
param(
  [string] $Account = "matine-recrutement",
  [string] $SshUser = "matine-recrutement_Firas-Deploy",
  [string] $Key = "$HOME\.ssh\matine_oracle",
  [switch] $WithData,
  [switch] $ReplaceServerData,
  [switch] $CodeOnly,  # ancien nom, gardé pour compatibilité : c'est désormais le comportement par défaut
  [switch] $SkipTests  # à éviter : par défaut, toutes les suites de tests locales passent AVANT l'envoi (pas de préproduction)
)
$CodeOnly = -not $WithData
$ErrorActionPreference = "Stop"
$OutputEncoding = New-Object Text.UTF8Encoding $false
$App = Split-Path $PSScriptRoot -Parent
$Target = "$SshUser@ssh-$Account.alwaysdata.net"
$ssh = @("-i", $Key, "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes", "-o", "StrictHostKeyChecking=accept-new")
if (-not (Test-Path "$App\.env.production")) { throw ".env.production manquant dans $App" }
if ($WithData -and -not $ReplaceServerData) {
  ssh -n @ssh $Target "test -f recrutement/data/recrutement.sqlite"
  if ($LASTEXITCODE -eq 0) { throw "Le serveur a déjà une base de données (candidatures en ligne). Envoi des données refusé pour ne rien écraser. Relancez sans -WithData (code seulement), ou avec -ReplaceServerData si vous voulez vraiment remplacer la base du serveur par celle du PC." }
}

if (-not $SkipTests) {
  Write-Host "== Tests locaux (toutes les suites ; échec = rien n'est envoyé)"
  if (-not (Test-Path "$App\tests\node_modules")) { Push-Location "$App\tests"; npm ci --no-audit --no-fund --loglevel=error; Pop-Location }
  node "$App\tests\run-all.js"
  if ($LASTEXITCODE -ne 0) { throw "Des tests échouent : déploiement annulé." }
}

Write-Host "== Préparation du paquet"
# face-presence files (MediaPipe is a dev dependency: only the 3 useful files go to the server)
node "$App\scripts\vendor-face.cjs"
if ($LASTEXITCODE -ne 0) { throw "vendor/face impossible à préparer (lancez npm ci sur ce PC)" }
$stage = Join-Path ([IO.Path]::GetTempPath()) ("recrutement-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory $stage | Out-Null
Get-ChildItem $App -Force | Where-Object { $_.Name -notin @("node_modules", "data", ".env", ".env.production", ".git", ".github", "tests", "backups", "docs", "clips", ".claude", "evaluations", "mcp", ".mcp.json") -and $_.Name -notlike "*(original)*" -and $_.Name -notlike ".env.*" -and $_.Name -notlike "*.txt" -and $_.Name -notlike "*.cmd" } |
  ForEach-Object { Copy-Item $_.FullName -Destination $stage -Recurse }
# avatar clips (lot D): the compressed library only (never clips/raw), within its budget
if (Test-Path "$App\clips\manifest.json") {
  $clipFiles = @(Get-Item "$App\clips\manifest.json") + @(Get-ChildItem "$App\clips" -Filter *.mp4 -File)
  $clipMb = ($clipFiles | Measure-Object Length -Sum).Sum / 1MB
  if ($clipMb -gt 30) { throw ("Vidéos de l'avatar : {0:N1} Mo, au-delà du budget de 30 Mo. Relancez scripts\clips-build.cjs." -f $clipMb) }
  New-Item -ItemType Directory "$stage\clips" | Out-Null
  $clipFiles | ForEach-Object { Copy-Item $_.FullName -Destination "$stage\clips" }
  Write-Host ("   vidéos de l'avatar : {0} fichiers, {1:N1} Mo" -f $clipFiles.Count, $clipMb)
}
# without an API key the Claude SDK (about 19 MB) is not installed on the server
$withSdk = [bool]((Get-Content "$App\.env.production") -match '^ANTHROPIC_(API_KEY|AUTH_TOKEN)=\S')
$omit = if ($withSdk) { "--omit=dev" } else { "--omit=dev --omit=optional" }
if (-not $CodeOnly) {
  New-Item -ItemType Directory "$stage\data" | Out-Null
  Get-ChildItem "$App\data" -Force | Where-Object { $_.Name -notlike "recrutement.sqlite*" } | ForEach-Object { Copy-Item $_.FullName -Destination "$stage\data" -Recurse }
  node "$PSScriptRoot\snapshot.cjs" "$App\data\recrutement.sqlite" "$stage\data\recrutement.sqlite"
  if ($LASTEXITCODE -ne 0) { throw "Copie de la base impossible" }
}
# production settings: HTTPS cookies, behind alwaysdata's proxy; PORT and IP are given by alwaysdata
$envText = ((Get-Content "$App\.env.production") | Where-Object { $_ -notmatch '^(PORT|HOST|COOKIE_SECURE|TRUST_PROXY|PUBLIC_URL|BACKUP_DIR)=' }) + @("COOKIE_SECURE=true", "TRUST_PROXY=true", "PUBLIC_URL=https://$Account.alwaysdata.net", "BACKUP_DIR=../backups/quotidien")
[IO.File]::WriteAllText("$stage\.env", (($envText -join "`n") + "`n"), (New-Object Text.UTF8Encoding $false))
# version shown in the "Système" tab
$git = @("$env:LOCALAPPDATA\Programs\Git\cmd\git.exe", "git") | Where-Object { Get-Command $_ -ErrorAction SilentlyContinue } | Select-Object -First 1
$ver = if ($git) { (& $git -C $App describe --always --dirty 2>$null) } else { "" }
[IO.File]::WriteAllText("$stage\VERSION", ("{0} · {1}" -f ((Get-Content "$App\package.json" -Raw | ConvertFrom-Json).version), ($ver + " · " + (Get-Date -Format "yyyy-MM-dd HH:mm"))), (New-Object Text.UTF8Encoding $false))
$tgz = Join-Path ([IO.Path]::GetTempPath()) "recrutement.tgz"
if (Test-Path $tgz) { Remove-Item $tgz }
tar -czf $tgz -C $stage .
Remove-Item $stage -Recurse -Force
Write-Host ("   paquet : {0:N1} Mo" -f ((Get-Item $tgz).Length / 1MB))

Write-Host "== Envoi"
scp @ssh $tgz "${Target}:recrutement.tgz"
if ($LASTEXITCODE -ne 0) { throw "Envoi impossible" }
Remove-Item $tgz

Write-Host "== Installation"
$remote = @'
set -e
cd ~
mkdir -p recrutement
if [ -f recrutement/data/recrutement.sqlite ]; then
  mkdir -p backups && node recrutement/deploy/snapshot.cjs recrutement/data/recrutement.sqlite "backups/avant-deploiement-$(date +%F-%H%M).sqlite" || true
  # compressed, and only the 5 most recent: the daily backups (backups/quotidien) cover the rest
  for f in backups/avant-deploiement-*.sqlite; do [ -f "$f" ] && gzip -f "$f"; done
  ls -1t backups/avant-deploiement-*.sqlite.gz 2>/dev/null | tail -n +6 | xargs -r rm -f
fi
# migrations of the NEW code are tried first on a copy of the server database: on failure nothing is installed
if [ -f recrutement/data/recrutement.sqlite ]; then
  rm -rf ~/mig-check && mkdir -p ~/mig-check/app && tar -xzf recrutement.tgz -C ~/mig-check/app
  node ~/mig-check/app/deploy/snapshot.cjs recrutement/data/recrutement.sqlite ~/mig-check/copie.sqlite
  if ! node ~/mig-check/app/scripts/migrate.js ~/mig-check/copie.sqlite; then rm -rf ~/mig-check recrutement.tgz; echo "MIGRATION REFUSÉE : rien n'a été installé"; exit 1; fi
  rm -rf ~/mig-check
fi
# a database sent from the PC replaces the server's: drop the server's journal files so SQLite cannot mix them in
if tar -tzf recrutement.tgz | grep -q "data/recrutement.sqlite$"; then rm -f recrutement/data/recrutement.sqlite-wal recrutement/data/recrutement.sqlite-shm; fi
# a new clip library replaces the old one entirely (no orphan videos left taking space)
if tar -tzf recrutement.tgz | grep -q "clips/manifest.json$"; then rm -rf recrutement/clips; fi
tar -xzf recrutement.tgz -C recrutement && rm recrutement.tgz
cd recrutement
PAGE="Matine Consulting · Recrutement IA.html"
for f in Matine\ Consulting*Recrutement\ IA.html; do case "$f" in *original*) continue ;; esac; [ "$f" = "$PAGE" ] || mv -f "$f" "$PAGE"; done
# the site runs as the main account: share with its group only (never with other users)
# (only on files this deploy user owns: files written by the site itself, e.g. candidate photos, already belong to it)
find . -user "$(id -un)" -not -path "./node_modules/*" -exec chgrp matine-recrutement {} + 2>/dev/null || true
chmod 640 .env
find data -user "$(id -un)" -exec chmod g+rwX {} + 2>/dev/null || true
npm ci __OMIT__ --no-audit --no-fund --loglevel=errorchgrp -R matine-recrutement node_modules 2>/dev/null || true
# alwaysdata starts "node server.js" from the home folder: small launcher that hands over to ./recrutement
cat > ~/server.js <<'EOF'
// alwaysdata starts "node server.js" from the home folder: hand over to the platform installed in ./recrutement
process.chdir(__dirname + "/recrutement");
import("./recrutement/server.js");
EOF
chgrp matine-recrutement ~/server.js 2>/dev/null || true; chmod 640 ~/server.js
node --check server.js && echo "INSTALL-OK"
# restart: the server watches restart.txt and exits; alwaysdata starts it again with the new code
touch restart.txt && chgrp matine-recrutement restart.txt 2>/dev/null; echo "redémarrage demandé (≤ 5 s)"
'@ -replace "`r", "" -replace "__OMIT__", $omit
# the script travels as a file (piping from Windows PowerShell adds an invisible BOM)
$rs = Join-Path ([IO.Path]::GetTempPath()) "recrutement-install.sh"
[IO.File]::WriteAllText($rs, $remote, (New-Object Text.UTF8Encoding $false))
scp @ssh $rs "${Target}:recrutement-install.sh"
Remove-Item $rs
ssh @ssh $Target "bash recrutement-install.sh; e=`$?; rm -f recrutement-install.sh; exit `$e"
if ($LASTEXITCODE -ne 0) { throw "Installation échouée" }

Write-Host "== Vérification"
Start-Sleep 12
try { $s = Invoke-RestMethod "https://$Account.alwaysdata.net/healthz" -TimeoutSec 30; Write-Host "   https://$Account.alwaysdata.net répond : $($s | ConvertTo-Json -Compress)" }
catch { Write-Host "   Le site ne répond pas encore : vérifiez la configuration du site dans l'administration alwaysdata (voir DEPLOY-alwaysdata)." }
