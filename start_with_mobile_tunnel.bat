@echo off
cd /d "%~dp0"
start "GarminRunLabServer" cmd /k "python server.py --host 0.0.0.0 --port 8765"
timeout /t 2 >nul
start "" http://127.0.0.1:8765
echo Starting Cloudflare Quick Tunnel (copy the https://*.trycloudflare.com URL shown below to Android Chrome)...
tools\cloudflared.exe tunnel --url http://127.0.0.1:8765 --no-autoupdate --protocol http2
