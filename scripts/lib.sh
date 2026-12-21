# Shared helpers for scripts/*.sh (sourced, not executed)
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# ENV_FILE: which settings to use (default ./.env). scripts/project.sh sets it to projects/<name>/.env to run a 2nd property.
ENV_FILE="${ENV_FILE:-$ROOT/.env}"; case "$ENV_FILE" in /*) ;; *) ENV_FILE="$ROOT/$ENV_FILE" ;; esac
[ -f "$ENV_FILE" ] && set -a && . "$ENV_FILE" && set +a
API_URL="${API_URL:-http://localhost:${WEB_PORT:-8088}/api/v1}"
json() { python3 -c "import json,sys; d=json.load(sys.stdin); print(eval('d'+sys.argv[1]))" "$1"; }
login() {
  curl -fsS -X POST "$API_URL/auth/login" -H 'content-type: application/json' \
    -d "{\"username\":\"${ADMIN_USERNAME:-admin}\",\"password\":\"${ADMIN_PASSWORD:?ADMIN_PASSWORD not set}\"}" | json "['token']"
}
