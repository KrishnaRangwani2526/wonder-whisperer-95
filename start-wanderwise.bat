@echo off
pushd "%~dp0"
start "Wanderwise Launcher" powershell -NoProfile -ExecutionPolicy Bypass -NoExit -File "%~dp0start-wanderwise.ps1"
popd
