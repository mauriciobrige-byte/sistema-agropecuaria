@echo off
chcp 65001 >nul
title Sistema da loja
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  O Node.js ainda nao esta instalado neste computador.
  echo  Baixe a versao LTS em https://nodejs.org, instale e abra este arquivo de novo.
  echo.
  pause
  exit /b 1
)
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=18)?0:1)"
if errorlevel 1 (
  echo.
  echo  A versao do Node.js e antiga. Instale a versao LTS de https://nodejs.org
  echo.
  pause
  exit /b 1
)
if not exist node_modules (
  echo  Primeira vez: preparando o sistema. Leva alguns minutos e precisa de internet.
  call npm ci --no-audit --no-fund
  if errorlevel 1 goto erro
)
if not exist dist\index.html (
  call npm run build
  if errorlevel 1 goto erro
)
start "" cmd /c "timeout /t 4 >nul & start http://localhost:3333"
call npm start
pause
exit /b 0

:erro
echo.
echo  Nao foi possivel preparar o sistema. Confira a internet e tente de novo.
pause
exit /b 1
