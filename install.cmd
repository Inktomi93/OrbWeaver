@echo off
rem Install Orbweaver on Windows: double-click this file. It installs Git and pnpm with winget when they are
rem missing, clones the stable `release` branch into %USERPROFILE%\OrbWeaver (or ORB_DIR), then runs the published
rem Docker image when Docker Compose is present, else from source. `install.cmd --source` (or ORB_MODE=source) runs
rem from source anyway. ORB_START=0 installs and stops before starting it.
rem Standalone on purpose: it runs before the repository exists on this machine.
rem A run that stops after the clone leaves a marker inside .git, so running install.cmd again finishes that install
rem instead of refusing the folder.
setlocal
for /f %%e in ('echo prompt $E^| cmd') do set "ESC=%%e"
set "E=%ESC%[38;2;236;145;69m" & set "C=%ESC%[38;2;240;232;220m" & set "D=%ESC%[2m" & set "R=%ESC%[38;2;232;98;92m"
set "G=%ESC%[38;2;134;196;120m" & set "B=%ESC%[1m" & set "X=%ESC%[0m"
if defined NO_COLOR (set "E=" & set "C=" & set "D=" & set "R=" & set "G=" & set "B=" & set "X=")
set "REPO_URL=https://github.com/Inktomi93/OrbWeaver.git"
if not defined ORB_DIR set "ORB_DIR=%USERPROFILE%\OrbWeaver"

echo.
echo %E%            \    ^|    /%X%
echo %E%        .    \   ^|   /    .%X%
echo %E%     ---------( @ )---------%X%     %B%%C%O R B W E A V E R%X%
echo %E%        .    /   ^|   \    .%X%     %D%roleplay with your friends, live%X%
echo %E%            /    ^|    \%X%
echo.
echo %D%  One dude built this, and it's an alpha. Your characters, chats and keys stay on this machine.%X%
echo.

set "PENDING=.git\orb-install-pending"
set "RESUME="
if exist "%ORB_DIR%\%PENDING%" (
  set "RESUME=1"
) else if exist "%ORB_DIR%" (
  echo %R%x%X% %ORB_DIR% already exists. To update it, run update.cmd inside it.
  goto :failed
)

where git >nul 2>nul
if errorlevel 1 call :wingetinstall Git.Git "Git" "%ProgramFiles%\Git\cmd"
where git >nul 2>nul || (echo %R%x%X% Git still isn't available. Install Git for Windows, then run install.cmd again. & goto :failed)

rem With Docker Compose present the published image runs, with nothing to build. --source (or ORB_MODE=source) runs
rem it from the checkout instead; ORB_MODE=docker insists on the image.
set "MODE=source"
if defined ORB_MODE set "MODE=%ORB_MODE%"
if /i "%~1"=="--source" (set "MODE=source" & goto :choosepnpm)
if not "%~1"=="" (echo %R%x%X% Unknown option %~1. The one option is --source. & goto :failed)
if defined ORB_MODE goto :choosepnpm
where docker >nul 2>nul || goto :choosepnpm
docker compose version >nul 2>nul || goto :choosepnpm
set "MODE=docker"
echo %D%  Docker Compose is here, so this runs the published image. Run install.cmd --source to run it from the checkout.%X%

:choosepnpm
rem `docker compose version` answers without the daemon; `docker info` needs Docker running and reachable.
if "%MODE%"=="docker" (
  docker info >nul 2>nul || (echo %R%x%X% Docker is installed, but it isn't running or this user can't reach it. Start Docker Desktop and run install.cmd again, or run install.cmd --source to run it from the checkout. & goto :failed)
  goto :clone
)
where pnpm >nul 2>nul
if errorlevel 1 call :wingetinstall pnpm.pnpm "pnpm" "%LOCALAPPDATA%\Microsoft\WinGet\Links"
where pnpm >nul 2>nul || (echo %R%x%X% pnpm still isn't available. Open a new window and run install.cmd again. & goto :failed)

:clone
if defined RESUME (
  cd /d "%ORB_DIR%"
  echo %E%^>%X% Finishing the install an earlier run started in %ORB_DIR%
  goto :cloned
)
echo %E%^>%X% Cloning the stable release into %ORB_DIR%
rem The tip alone: an install needs no history, and update.cmd keeps the clone shallow.
git clone --quiet --depth 1 --branch release "%REPO_URL%" "%ORB_DIR%" || goto :failed
cd /d "%ORB_DIR%"
type nul > "%PENDING%"
echo %G%+%X% Cloned.
:cloned
if "%MODE%"=="docker" goto :docker

rem The clone's scripts\launcher\ui.cmd holds the same install; this copy also runs over a release older than its :deps.
call :fetchbundle
if errorlevel 1 goto :fullinstall
echo %E%^>%X% Installing production dependencies, with the release's prebuilt client bundle
call pnpm install --frozen-lockfile --prod || goto :failed
goto :installdone
:fullinstall
echo %E%^>%X% Installing dependencies and the build tools, as this release has no prebuilt client bundle
call pnpm install --frozen-lockfile || goto :failed
:installdone
del /q "%PENDING%" 2>nul
if "%ORB_START%"=="0" goto :installed
echo %G%+%X% Installed. From now on: start.cmd runs it, update.cmd updates it.
call start.cmd
exit /b

:docker
if "%ORB_START%"=="0" (
  del /q "%PENDING%" 2>nul
  goto :installed
)
echo %E%^>%X% Starting the container. The first pull takes a minute.
docker compose up -d || (echo %R%x%X% The container didn't start. Fix what Docker said above, then run install.cmd again; it picks up where it stopped. & goto :failed)
del /q "%PENDING%" 2>nul
echo %G%+%X% Orbweaver is running at http://localhost:8788
echo %D%  Update later with update.cmd in %ORB_DIR%. docker\README.md covers logins, LAN and backups.%X%
start "" http://localhost:8788
pause
exit /b 0

:installed
if "%MODE%"=="docker" goto :installeddocker
echo %G%+%X% Installed in %ORB_DIR%. Start it with start.cmd, update it with update.cmd.
exit /b 0
:installeddocker
echo %G%+%X% Installed in %ORB_DIR%. Start it with: docker compose up -d
exit /b 0

rem The release's prebuilt client bundle, unpacked at the checkout root (tooling\src\stack\lib\client-bundle.ts), so the
rem install needs production dependencies only. A release that predates it has no asset name file and no asset.
:fetchbundle
set "ASSET_FILE=scripts\launcher\client-bundle-asset.txt"
if not exist "%ASSET_FILE%" exit /b 1
for /f "usebackq delims=" %%a in ("%ASSET_FILE%") do set "ASSET=%%a"
set "TAG="
for /f %%t in ('git describe --tags --exact-match --match "v[0-9]*" HEAD 2^>nul') do set "TAG=%%t"
if not defined TAG exit /b 1
set "ARCHIVE=%TEMP%\orbweaver-client-bundle.tar.gz"
curl.exe -fsL "%REPO_URL:~0,-4%/releases/download/%TAG%/%ASSET%" -o "%ARCHIVE%" || exit /b 1
tar.exe -xzf "%ARCHIVE%"
set "TAR_CODE=%errorlevel%"
del /q "%ARCHIVE%"
exit /b %TAR_CODE%

rem :wingetinstall <winget id> <name> <folder its command lands in>. A fresh install is not on this window's PATH
rem until a new console opens, so the folder is added here.
:wingetinstall
where winget >nul 2>nul || (echo %R%x%X% %~2 isn't installed and winget isn't available to install it. Install %~2, then run install.cmd again. & exit /b 1)
echo %E%^>%X% Installing %~2 with winget
winget install --exact --id %~1 --accept-source-agreements --accept-package-agreements || exit /b 1
set "PATH=%PATH%;%~3"
exit /b 0

:failed
echo.
pause
exit /b 1
