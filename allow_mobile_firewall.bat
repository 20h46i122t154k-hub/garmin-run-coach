@echo off
echo Garmin Run Lab AI - Windows Firewall Port 8765 Allow Rule
netsh advfirewall firewall show rule name="Garmin Run Lab AI (Port 8765)" >nul 2>&1
if %errorlevel%==0 (
  netsh advfirewall firewall set rule name="Garmin Run Lab AI (Port 8765)" new profile=private,public
) else (
  netsh advfirewall firewall add rule name="Garmin Run Lab AI (Port 8765)" dir=in action=allow protocol=TCP localport=8765 profile=private,public
)
pause
