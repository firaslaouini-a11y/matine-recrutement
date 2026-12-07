# Copie hors hébergement des sauvegardes (lot E) : récupère par SSH la dernière sauvegarde quotidienne du serveur,
# la chiffre en 7z AES-256 (noms de fichiers chiffrés aussi) dans un dossier synchronisé avec SharePoint, et garde
# 7 archives quotidiennes + 4 hebdomadaires.
#
# Une seule fois :
#   powershell -ExecutionPolicy Bypass -File deploy\backup-pull.ps1 -SetPassword
#     (le mot de passe des archives est gardé chiffré par Windows pour CE compte utilisateur : DPAPI ;
#      notez-le aussi dans le coffre de l'entreprise, sans lui les archives sont illisibles)
#   powershell -ExecutionPolicy Bypass -File deploy\backup-pull.ps1 -Dest "C:\Users\...\SharePoint\Recrutement\Sauvegardes" -Register
#     (crée la tâche planifiée « Matine Recrutement - sauvegarde » chaque jour à 03:30)
# Ensuite, la tâche lance : backup-pull.ps1 -Dest "<dossier>"
# Test sans serveur : -LocalSource <dossier contenant des sauvegardes quotidiennes>
param(
  [string] $Dest,
  [string] $Account = "matine-recrutement",
  [string] $SshUser = "matine-recrutement_Firas-Deploy",
  [string] $Key = "$HOME\.ssh\matine_oracle",
  [string] $LocalSource,
  [switch] $SetPassword,
  [switch] $Register
)
$ErrorActionPreference = "Stop"
$Secret = Join-Path $env:LOCALAPPDATA "MatineRecrutement\backup-pass.xml"
$SevenZip = @("C:\Program Files\7-Zip\7z.exe", "$env:LOCALAPPDATA\Programs\7-Zip\7z.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1

if ($SetPassword) {
  $p1 = Read-Host "Mot de passe des archives (16 caractères au moins)" -AsSecureString
  $p2 = Read-Host "Confirmez" -AsSecureString
  $plain = { param($s) [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)) }
  if ((& $plain $p1) -ne (& $plain $p2)) { throw "Les deux saisies diffèrent." }
  if ((& $plain $p1).Length -lt 16) { throw "16 caractères au moins." }
  New-Item -ItemType Directory -Force (Split-Path $Secret) | Out-Null
  $p1 | Export-Clixml $Secret
  Write-Host "Mot de passe enregistré (chiffré pour ce compte Windows) : $Secret"
  return
}
if (-not $Dest) { throw "Indiquez -Dest : le dossier synchronisé avec SharePoint." }
if ($Register) {
  $act = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Dest `"$Dest`""
  $trg = New-ScheduledTaskTrigger -Daily -At 3:30am
  $set = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 30)
  Register-ScheduledTask -TaskName "Matine Recrutement - sauvegarde" -Action $act -Trigger $trg -Settings $set -Description "Copie chiffrée de la sauvegarde quotidienne de la plateforme de recrutement" -Force | Out-Null
  Write-Host "Tâche planifiée créée : chaque jour à 03:30 (et au réveil du PC si l'heure est passée)."
  return
}
if (-not $SevenZip) { throw "7-Zip est introuvable (winget install 7zip.7zip)." }
if (-not (Test-Path $Secret)) { throw "Mot de passe absent : lancez d'abord ce script avec -SetPassword." }
$pass = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR((Import-Clixml $Secret)))
New-Item -ItemType Directory -Force $Dest | Out-Null
$work = Join-Path ([IO.Path]::GetTempPath()) ("mr-backup-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory $work | Out-Null
try {
  if ($LocalSource) {
    $day = (Get-ChildItem $LocalSource -Directory | Where-Object Name -match '^\d{4}-\d{2}-\d{2}$' | Sort-Object Name | Select-Object -Last 1).Name
    if (-not $day) { throw "Aucune sauvegarde dans $LocalSource" }
    Copy-Item (Join-Path $LocalSource $day) $work -Recurse
  } else {
    $Target = "$SshUser@ssh-$Account.alwaysdata.net"
    $ssh = @("-i", $Key, "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes", "-o", "StrictHostKeyChecking=accept-new")
    $day = (ssh -n @ssh $Target "ls -1 backups/quotidien 2>/dev/null | grep -E '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' | sort | tail -n 1").Trim()
    if (-not $day) { throw "Aucune sauvegarde quotidienne sur le serveur (BACKUP_DIR configuré ?)." }
    scp -r @ssh "${Target}:backups/quotidien/$day" $work
    if ($LASTEXITCODE -ne 0) { throw "Copie SSH impossible" }
  }
  $archive = Join-Path $Dest "recrutement-$day.7z"
  if (Test-Path $archive) { Write-Host "Déjà archivée : $archive"; return }
  & $SevenZip a -t7z -mhe=on -mx=7 "-p$pass" $archive (Join-Path $work "$day\*") | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Archivage 7z impossible" }
  & $SevenZip t "-p$pass" $archive | Out-Null
  if ($LASTEXITCODE -ne 0) { Remove-Item $archive -Force; throw "Archive illisible : supprimée" }
  Write-Host ("Archive chiffrée : {0} ({1:N1} Ko)" -f $archive, ((Get-Item $archive).Length / 1KB))
  # rotation: 7 most recent + the latest of each of the 4 previous weeks
  $all = Get-ChildItem $Dest -Filter "recrutement-*.7z" | Sort-Object Name -Descending
  $keep = @($all | Select-Object -First 7 | ForEach-Object Name)
  $weeks = @{}
  foreach ($f in ($all | Select-Object -Skip 7)) {
    $d = [datetime]::ParseExact($f.BaseName.Substring(12), "yyyy-MM-dd", $null)
    $w = [Globalization.ISOWeek]::GetYear($d).ToString() + "-" + [Globalization.ISOWeek]::GetWeekOfYear($d)
    if (-not $weeks.ContainsKey($w) -and $weeks.Count -lt 4) { $weeks[$w] = $f.Name }
  }
  $keep += $weeks.Values
  $all | Where-Object { $keep -notcontains $_.Name } | ForEach-Object { Remove-Item $_.FullName -Force; Write-Host "Ancienne archive supprimée : $($_.Name)" }
} finally {
  Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
  $pass = $null
}
