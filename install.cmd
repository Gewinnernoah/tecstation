@echo off
setlocal
chcp 65001 >nul
title TEC Station Installer
cd /d "%~dp0"

set "BUN="
for %%I in (bun.exe) do if not "%%~$PATH:I"=="" set "BUN=%%~$PATH:I"
if not defined BUN if exist "%USERPROFILE%\.bun\bin\bun.exe" set "BUN=%USERPROFILE%\.bun\bin\bun.exe"

if not defined BUN (
  echo.
  echo Bun 1.2 oder neuer wurde nicht gefunden.
  echo Bitte zuerst Bun installieren: https://bun.sh/docs/installation
  echo Danach dieses Fenster schliessen und install.cmd erneut starten.
  echo.
  pause
  exit /b 1
)

"%BUN%" run setup -- %*
set "RESULT=%ERRORLEVEL%"

if not "%RESULT%"=="0" (
  echo.
  echo Die Installation ist fehlgeschlagen.
  if "%~1"=="" pause
  exit /b %RESULT%
)

if "%~1"=="" pause
exit /b 0
