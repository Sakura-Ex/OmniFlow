@echo off
setlocal
title OmniFlow
node "%~dp0scripts\launch.mjs" %*
set "OMNIFLOW_EXIT_CODE=%ERRORLEVEL%"
if "%OMNIFLOW_EXIT_CODE%"=="9009" echo Install Node.js 22.12+ or 24 LTS and try again.
if not "%OMNIFLOW_EXIT_CODE%"=="0" (
  echo.
  echo OmniFlow could not start. See the message above.
  pause
)
exit /b %OMNIFLOW_EXIT_CODE%
