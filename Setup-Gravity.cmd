@echo off
setlocal
powershell.exe -NoProfile -File "%~dp0scripts\setup-gravity.ps1"
if errorlevel 1 (
    echo Setup failed. See LOCAL_SETUP.md.
    pause
    exit /b 1
)
echo Gravity is ready. Open the shortcut on your desktop.
pause
