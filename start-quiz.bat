@echo off
cd /d "%~dp0"
title Arnholms Julequiz - ikke lukk dette vinduet
if not exist node_modules call npm install
node server.js --open
pause
