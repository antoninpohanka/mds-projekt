@echo off
rem MDS Live: spusti nginx, prevod do 3 kvalit a rezii.
cd /d "%~dp0"

where node >nul 2>&1 || (echo Chybi Node.js. Je potreba nainstalovat Node.js LTS. & pause & exit /b 1)
where ffmpeg >nul 2>&1 || (echo Chybi FFmpeg v PATH. Kontrola: ffmpeg -version & pause & exit /b 1)

if not exist node_modules call npm install
if not exist director\node_modules (pushd director & call npm install & popd)
if not exist director\.env (
  echo Chybi director\.env. Je potreba zkopirovat director\.env.example jako director\.env a vyplnit OBS_PASSWORD.
  pause
  exit /b 1
)

start "MDS nginx" /D "%~dp0nginx" NGINX.exe
start "MDS prevod" cmd /k node "%~dp0nginx\transcode.js"
rem node primo (ne npm start), aby se dal proces najit a zastavit podle cesty
start "MDS rezie" /D "%~dp0director" cmd /k node "%~dp0director\server.js"

timeout /t 3 /nobreak >nul
start "" "http://localhost:3000/"
start "" "https://127.0.0.1/"

echo.
echo Bezi 3 okna: MDS nginx, MDS prevod, MDS rezie.
echo Rezie:   http://localhost:3000  nebo  https://127.0.0.1:8443
echo Divaci:  https://127.0.0.1/     (z jineho zarizeni https://IP-tohoto-PC/)
echo Vysilani se spousti v OBS tlacitkem Start Streaming. Vse zastavi stop-all.bat.
