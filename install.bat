@echo off
setlocal EnableExtensions
where docker >nul 2>nul || (echo Docker is required.& exit /b 1)
docker compose version >nul 2>nul || (echo Docker Compose v2 is required.& exit /b 1)
if exist .env goto start
set /p BASE_URL=Public URL (for example https://soho.example.com): 
set /p OWNER_EMAIL=First owner email: 
set /p ORG_NAME=Organisation name [Soho One Organisation]: 
if "%ORG_NAME%"=="" set ORG_NAME=Soho One Organisation
set /p OWNER_PASSWORD=First owner password (14+ chars): 
for /f %%s in ('powershell -NoProfile -Command "[guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')"') do set SECRET=%%s
> .env echo POSTGRES_PASSWORD=%SECRET:~0,64%
>>.env echo SOHO_APP_DB_PASSWORD=%SECRET:~64,64%
>>.env echo JWT_SECRET=%SECRET:~0,64%a
>>.env echo DATABASE_URL=postgres://soho_app:%SECRET:~64,64%@db:5432/soho
>>.env echo MIGRATION_DATABASE_URL=postgres://postgres:%SECRET:~0,64%@db:5432/soho
>>.env echo SOHO_WEB_PORT=3000
>>.env echo APP_ORIGINS=%BASE_URL%
>>.env echo TRUST_PROXY=true
>>.env echo BOOTSTRAP_OWNER_EMAIL=%OWNER_EMAIL%
>>.env echo BOOTSTRAP_OWNER_NAME=Organisation Owner
>>.env echo BOOTSTRAP_OWNER_PASSWORD=%OWNER_PASSWORD%
>>.env echo BOOTSTRAP_ORGANISATION_NAME=%ORG_NAME%
:start
docker compose build || exit /b 1
docker compose up -d db || exit /b 1
docker compose --profile maintenance run --rm db-migrate || exit /b 1
docker compose --profile maintenance run --rm owner-bootstrap
docker compose up -d
 echo Soho One is running at the configured URL or http://localhost:3000.
