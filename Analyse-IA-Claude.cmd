@echo off
rem Analyse IA des candidatures avec VOTRE forfait Claude (Claude Code sur ce PC), sans cle API.
rem Double-cliquez sur ce fichier : une session Claude Code s'ouvre dans le dossier du projet et lance
rem l'analyse choisie. Chaque enregistrement vous est demande (repondez oui ou non).
rem Rien n'est installe sur le serveur ; les dossiers restent anonymises.
cd /d "%~dp0"
chcp 65001 >nul
echo.
echo   Analyse IA des candidatures (forfait Claude, sans cle API)
echo   1. Evaluer les dossiers termines (10 au plus)
echo   2. Trier une campagne (classement en 3 groupes)
echo   3. Calibrer l'evaluation sur vos validations
echo.
set /p CHOIX=Votre choix (1, 2 ou 3) :
if "%CHOIX%"=="2" goto trier
if "%CHOIX%"=="3" goto calibrer
claude "/evaluer-candidatures 10"
goto :eof
:trier
set /p CAMP=Identifiant de la campagne (par exemple demo-pfe-2027) :
claude "/trier-cv %CAMP% 10"
goto :eof
:calibrer
claude "/calibrer-evaluation"
