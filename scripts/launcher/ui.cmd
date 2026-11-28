@echo off
rem Shared look for start.cmd, update.cmd and install.cmd: `call scripts\launcher\ui.cmd :init` once, then
rem `call ...\ui.cmd :banner "subtitle"`, `:step`, `:ok`, `:fail`, `:note`, `:port`, `:probe` and `:deps`. No
rem setlocal, so :init's colors and :port's ORB_PORT land in the caller's environment.
goto %~1

:init
for /f %%e in ('echo prompt $E^| cmd') do set "ORB_ESC=%%e"
if defined NO_COLOR (
  set "ORB_EMBER=" & set "ORB_CREAM=" & set "ORB_DIM=" & set "ORB_RED=" & set "ORB_GREEN=" & set "ORB_BOLD=" & set "ORB_RESET="
  exit /b 0
)
set "ORB_EMBER=%ORB_ESC%[38;2;236;145;69m"
set "ORB_CREAM=%ORB_ESC%[38;2;240;232;220m"
set "ORB_DIM=%ORB_ESC%[2m"
set "ORB_RED=%ORB_ESC%[38;2;232;98;92m"
set "ORB_GREEN=%ORB_ESC%[38;2;134;196;120m"
set "ORB_BOLD=%ORB_ESC%[1m"
set "ORB_RESET=%ORB_ESC%[0m"
exit /b 0

:banner
echo.
echo %ORB_EMBER%            \    ^|    /%ORB_RESET%
echo %ORB_EMBER%        .    \   ^|   /    .%ORB_RESET%
echo %ORB_EMBER%     ---------( @ )---------%ORB_RESET%     %ORB_BOLD%%ORB_CREAM%O R B W E A V E R%ORB_RESET%
echo %ORB_EMBER%        .    /   ^|   \    .%ORB_RESET%     %ORB_DIM%%~2%ORB_RESET%
echo %ORB_EMBER%            /    ^|    \%ORB_RESET%
echo.
exit /b 0

:step
echo %ORB_EMBER%^>%ORB_RESET% %~2
exit /b 0

:ok
echo %ORB_GREEN%+%ORB_RESET% %~2
exit /b 0

:note
echo %ORB_DIM%  %~2%ORB_RESET%
exit /b 0

:fail
echo %ORB_RED%x%ORB_RESET% %~2
exit /b 0

rem Sets ORB_PORT: PORT from .env in the current folder, else the default.
:port
set "ORB_PORT=8788"
if exist .env for /f "usebackq tokens=1,* delims==" %%a in (".env") do if /i "%%a"=="PORT" set "ORB_PORT=%%b"
exit /b 0

rem Installs what the server runs, from the checkout root. A tagged release ships its prebuilt client bundle, so it
rem needs production dependencies only. Any other checkout, or a release with no bundle to download, installs the
rem build tools as well, and the first start builds the client. tooling\src\stack\lib\client-bundle.ts owns the layout.
:deps
call :fetchbundle
if errorlevel 1 goto :depsfull
call pnpm install --frozen-lockfile --prod
exit /b
:depsfull
echo No prebuilt client bundle for this checkout, so the build tools are installed too.
call pnpm install --frozen-lockfile
exit /b

:fetchbundle
set "ORB_ASSET_FILE=scripts\launcher\client-bundle-asset.txt"
if not exist "%ORB_ASSET_FILE%" exit /b 1
for /f "usebackq delims=" %%a in ("%ORB_ASSET_FILE%") do set "ORB_ASSET=%%a"
set "ORB_TAG="
for /f %%t in ('git describe --tags --exact-match --match "v[0-9]*" HEAD 2^>nul') do set "ORB_TAG=%%t"
if not defined ORB_TAG exit /b 1
for /f %%u in ('git remote get-url origin') do set "ORB_BASE=%%u"
if /i "%ORB_BASE:~-4%"==".git" set "ORB_BASE=%ORB_BASE:~0,-4%"
set "ORB_ARCHIVE=%TEMP%\orbweaver-client-bundle.tar.gz"
curl.exe -fsL "%ORB_BASE%/releases/download/%ORB_TAG%/%ORB_ASSET%" -o "%ORB_ARCHIVE%" || exit /b 1
rem The previous bundle goes first: its hashed file names would otherwise pile up with every update.
if exist packages\client\dist rmdir /s /q packages\client\dist
if exist packages\showcase-plugins\dist rmdir /s /q packages\showcase-plugins\dist
tar.exe -xzf "%ORB_ARCHIVE%"
set "ORB_TAR=%errorlevel%"
del /q "%ORB_ARCHIVE%"
exit /b %ORB_TAR%

rem Sets ORB_UP=1 when anything answers on the port: /healthz answers 503 while the server drains.
:probe
set "ORB_UP=0"
for /f %%c in ('curl.exe -s -o nul -w "%%{http_code}" --max-time 2 http://127.0.0.1:%~2/healthz 2^>nul') do if not "%%c"=="000" set "ORB_UP=1"
exit /b 0
