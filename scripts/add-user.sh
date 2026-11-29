#!/usr/bin/env bash
# add-user.sh — registers a user in the kickabouts D1 database (remote by default).
#
# Usage:
#   ./scripts/add-user.sh [--local] <email> <username> [player|admin]
#   ./scripts/add-user.sh [--local] list
#
# Examples:
#   ./scripts/add-user.sh carlos@amarrete.com carlos            # player (default)
#   ./scripts/add-user.sh luis@amarrete.com luis admin          # administrator
#   ./scripts/add-user.sh --local carlos@amarrete.com carlos    # local dev DB
#   ./scripts/add-user.sh list                                # list remote users
#
# The username is the in-game name shown inside the app: 3-16 characters,
# letters, digits, hyphens and underscores. It must be unique.
# The google_sub starts NULL and is linked on the user's first Google login.

set -uo pipefail

DB="kickabouts-db"
TARGET="--remote"
[ "${1:-}" = "--local" ] && { TARGET="--local"; shift; }

EMAIL_PATTERN='^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
USERNAME_PATTERN='^[A-Za-z0-9_-]{3,16}$'
escape_sql() { printf "%s" "$1" | sed "s/'/''/g"; }

run() { npx wrangler d1 execute "$DB" $TARGET --command "$1"; }

if [ "${1:-}" = "list" ]; then
  echo "Usuarios en $DB ($TARGET):"
  run "SELECT id, email, username, role, google_sub IS NOT NULL AS logged_in FROM users ORDER BY id"
  exit 0
fi

if [ $# -lt 2 ] || [ $# -gt 3 ]; then
  echo "Uso: ./scripts/add-user.sh [--local] <email> <username> [player|admin] | ./scripts/add-user.sh [--local] list" >&2
  exit 1
fi

EMAIL="$1"
USERNAME="$2"
ROLE="${3:-player}"

if ! [[ $EMAIL =~ $EMAIL_PATTERN ]]; then
  echo "Error: '$EMAIL' no es un correo válido." >&2
  exit 1
fi

if ! [[ $USERNAME =~ $USERNAME_PATTERN ]]; then
  echo "Error: el nombre de usuario debe tener entre 3 y 16 caracteres, solo letras, números, guiones y guiones bajos." >&2
  exit 1
fi

case "$ROLE" in
  player | admin) ;;
  *) echo "Error: el rol debe ser 'player' o 'admin' (recibido: '$ROLE')." >&2; exit 1 ;;
esac

ESCAPED_USERNAME=$(escape_sql "$USERNAME")
ESCAPED_EMAIL=$(escape_sql "$EMAIL")

# Duplicate check: report instead of relying on a failed INSERT.
EXISTING=$(npx wrangler d1 execute "$DB" $TARGET --json --command \
  "SELECT COUNT(*) AS n FROM users WHERE email = '$ESCAPED_EMAIL'" 2>/dev/null |
  node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const i=d.indexOf('[');try{const j=JSON.parse(d.slice(i));console.log(j[0].results[0].n ?? 0)}catch{console.log(0)}})")

if [ "${EXISTING:-0}" != "0" ]; then
  echo "El usuario $EMAIL ya está registrado en $DB ($TARGET). Nada que hacer."
  exit 0
fi

INSERT_ERR=$(run "INSERT INTO users (google_sub, email, username, role) VALUES (NULL, '$ESCAPED_EMAIL', '$ESCAPED_USERNAME', '$ROLE')" 2>&1 >/dev/null) || true

if echo "$INSERT_ERR" | grep -q "UNIQUE constraint failed: users.email"; then
  echo "El usuario $EMAIL ya está registrado en $DB ($TARGET). Nada que hacer."
  exit 0
fi

if echo "$INSERT_ERR" | grep -q "UNIQUE constraint failed: users.username"; then
  echo "Error: el nombre de usuario '$USERNAME' ya está registrado en $DB ($TARGET)." >&2
  exit 1
fi

if [ -n "$INSERT_ERR" ]; then
  echo "Error al insertar el usuario:" >&2
  echo "$INSERT_ERR" >&2
  exit 1
fi

echo "Usuario registrado en $DB ($TARGET): $EMAIL — $USERNAME (rol: $ROLE)"
echo "google_sub quedará enlazado en su primer inicio de sesión con Google."
