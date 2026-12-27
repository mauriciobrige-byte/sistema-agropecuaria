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
node preparar.mjs
if errorlevel 1 goto erro
rem O navegador abre sozinho quando o sistema estiver pronto.
set ABRIR=1
call npm run start
pause
exit /b 0

:erro
echo.
echo  Nao foi possivel preparar o sistema. Confira a internet e tente de novo.
pause
