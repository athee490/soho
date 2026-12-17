#!/usr/bin/env bash
set -Eeuo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"
command -v docker >/dev/null || { echo "Docker is required." >&2; exit 1; }
docker compose version >/dev/null || { echo "Docker Compose v2 is required." >&2; exit 1; }

if [[ -f .env ]]; then
  echo ".env already exists; keeping it and skipping prompts."
else
  read -r -p "Public URL (for example https://soho.example.com): " base_url
  read -r -p "First owner email: " owner_email
  read -r -p "Organisation name [Soho One Organisation]: " organisation_name
  organisation_name=${organisation_name:-Soho One Organisation}
  read -r -s -p "First owner password (14+ chars, upper/lower/digit/symbol): " owner_password
  echo
  [[ "$owner_password" =~ ^.{14,}$ ]] || { echo "Password must be at least 14 characters." >&2; exit 1; }
  [[ "$owner_password" =~ [A-Z] && "$owner_password" =~ [a-z] && "$owner_password" =~ [0-9] && "$owner_password" =~ [^A-Za-z0-9] ]] || { echo "Password must include upper/lowercase letters, a digit and a symbol." >&2; exit 1; }
  postgres_password=$(openssl rand -hex 32)
  app_db_password=$(openssl rand -hex 32)
  jwt_secret=$(openssl rand -hex 32)
  cat > .env <<EOF
POSTGRES_PASSWORD=$postgres_password
SOHO_APP_DB_PASSWORD=$app_db_password
JWT_SECRET=$jwt_secret
DATABASE_URL=postgres://soho_app:$app_db_password@db:5432/soho
MIGRATION_DATABASE_URL=postgres://postgres:$postgres_password@db:5432/soho
SOHO_WEB_PORT=3000
APP_ORIGINS=$base_url
TRUST_PROXY=true
BOOTSTRAP_OWNER_EMAIL=$owner_email
BOOTSTRAP_OWNER_NAME=Organisation Owner
BOOTSTRAP_OWNER_PASSWORD=$owner_password
BOOTSTRAP_ORGANISATION_NAME=$organisation_name
EOF
  chmod 600 .env
  unset owner_password postgres_password app_db_password jwt_secret
fi

echo "Building Soho One images..."
docker compose build

echo "Starting PostgreSQL..."
docker compose up -d db

echo "Applying migrations and runtime grants..."
docker compose --profile maintenance run --rm db-migrate
if ! docker compose --profile maintenance run --rm owner-bootstrap; then
  echo "Bootstrap did not run. If this installation already has users, continue without rerunning it." >&2
fi
docker compose up -d

echo
echo "Soho One is running. Open the configured public URL or http://localhost:${SOHO_WEB_PORT:-3000}."
echo "Check health with: docker compose ps && curl -fsS http://localhost:${SOHO_WEB_PORT:-3000}/healthz"
