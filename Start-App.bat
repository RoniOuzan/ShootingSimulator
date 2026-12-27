@echo off
title Shooting Simulator
cd /d "%~dp0"

where node >nul 2>&1
if errorlevel 1 (
    echo Node.js is not installed. Install it from https://nodejs.org, then open this again.
    pause
    exit /b 1
)

:: Builds what changed, opens the app, and ends when the app's window is closed
node "ShootingSimulator-Frontend\scripts\launch.mjs"

:: Keep the window open only when something went wrong, to read the error
if errorlevel 1 pause
