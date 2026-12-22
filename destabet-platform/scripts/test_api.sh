#!/usr/bin/env bash
# Run the API unit + integration tests in a Node container against the compose Postgres (creates/drops its own test DB).
set -euo pipefail
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
docker compose up -d db
NET=$(docker inspect "$(docker compose ps -q db)" -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}}{{end}}')
docker run --rm --network "$NET" -v "$ROOT":/src -w /src/api \
  -e TEST_DATABASE_URL="postgres://destabet:${POSTGRES_PASSWORD}@db:5432/postgres" \
  node:22-alpine sh -c "npm ci --no-audit --no-fund && npx tsc -p tsconfig.json --noEmit && npx vitest run"
