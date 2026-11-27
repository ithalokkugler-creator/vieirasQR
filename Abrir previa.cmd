@echo off
rem Abre a previa local do VieirasQR (sem Docker). Duplo clique neste arquivo.
title VieirasQR - previa local
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo O Node.js nao foi encontrado neste computador.
  echo Instale a versao LTS em https://nodejs.org e de um duplo clique de novo.
  echo.
  pause
  exit /b 1
)

if not exist node_modules (
  echo Primeira vez: instalando o que o projeto precisa. Isso leva alguns minutos...
  call npm install
  if errorlevel 1 (
    echo.
    echo A instalacao falhou. Confira a internet e tente de novo.
    pause
    exit /b 1
  )
)

echo Subindo a previa. O navegador abre sozinho quando estiver pronta.
echo Para parar: feche esta janela ou aperte Ctrl+C.
echo.
call npm run previa
echo.
echo A previa foi encerrada.
pause
