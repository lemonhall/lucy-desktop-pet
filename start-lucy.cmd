@echo off
setlocal
rem Launcher for this machine: Chromium sandbox fails in the current
rem Windows session, so the raw exe exits silently unless --no-sandbox is passed.
rem It also keeps Lucy's data on E: instead of AppData.
set "LUCY_DATA_DIR=%~dp0data"
start "" "%~dp0release\win-unpacked\Lucy Desktop Pet.exe" --no-sandbox %*
