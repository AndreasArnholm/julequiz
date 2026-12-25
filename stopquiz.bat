@echo off
rem Stopper quizen (port 3000) og lukker det svarte vinduet. Andre programmer blir ikke rort.
setlocal
set "QUIZPORT=%~1"
if "%QUIZPORT%"=="" set "QUIZPORT=3000"
powershell -NoProfile -Command "$c = Get-NetTCPConnection -LocalPort $env:QUIZPORT -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1; if (-not $c) { 'Quizen kjorer ikke.'; exit }; $p = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $c.OwningProcess); if ($p.Name -ne 'node.exe' -or $p.CommandLine -notlike '*server.js*') { 'Et annet program bruker porten. Ingenting ble stoppet.'; exit }; $w = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $p.ParentProcessId); if ($w.Name -eq 'cmd.exe' -and $w.CommandLine -like '*start-quiz.bat*') { Stop-Process -Id $w.ProcessId -Force }; Stop-Process -Id $p.ProcessId -Force; 'Quizen er stoppet.'"
timeout /t 3 >nul 2>&1
