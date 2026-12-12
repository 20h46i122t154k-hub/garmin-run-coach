@echo off
cd /d "%~dp0"
start "" http://127.0.0.1:8765
python server.py --host 0.0.0.0 --port 8765
