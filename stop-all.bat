@echo off
rem MDS Live: zastavi nginx, prevod (vcetne FFmpeg) a rezii.
taskkill /IM NGINX.exe /F >nul 2>&1
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and ($_.CommandLine -like '*nginx\transcode.js*' -or $_.CommandLine -like '*director\server.js*' -or $_.CommandLine -like '*rtmp://127.0.0.1/input/*') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
taskkill /FI "WINDOWTITLE eq MDS prevod*" /F >nul 2>&1
taskkill /FI "WINDOWTITLE eq MDS rezie*" /F >nul 2>&1
taskkill /FI "WINDOWTITLE eq MDS nginx*" /F >nul 2>&1
echo MDS Live zastaveno.
