#!/usr/bin/env bash
# Create .env with random secrets (refuses to overwrite an existing one).
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env ] && { echo ".env already exists — not overwriting"; exit 0; }
rnd() { openssl rand -base64 "$1" | tr -d '/+=\n' | cut -c1-"$2"; }
sed -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(rnd 32 32)|" \
    -e "s|^JWT_SECRET=.*|JWT_SECRET=$(rnd 48 48)|" \
    -e "s|^ADMIN_PASSWORD=.*|ADMIN_PASSWORD=$(rnd 18 16)|" .env.example > .env
chmod 600 .env
echo "Wrote .env. Admin login: $(grep ^ADMIN_USERNAME .env | cut -d= -f2) / $(grep ^ADMIN_PASSWORD .env | cut -d= -f2)"
