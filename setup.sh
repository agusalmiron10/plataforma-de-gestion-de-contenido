#!/usr/bin/env bash
# =============================================================
#  Setup de un solo comando.
#
#    ./setup.sh            → local, sin cuenta de Cloudflare
#    ./setup.sh --remoto   → crea la base real y deja listo el deploy
# =============================================================
set -euo pipefail

cd "$(dirname "$0")"

azul()  { printf '\033[1;34m%s\033[0m\n' "$1"; }
verde() { printf '\033[1;32m%s\033[0m\n' "$1"; }
gris()  { printf '\033[0;90m%s\033[0m\n' "$1"; }

REMOTO=false
[[ "${1:-}" == "--remoto" ]] && REMOTO=true

azul "▸ 1/4  Instalando dependencias"
npm install --no-audit --no-fund --silent
gris "      ok"

if $REMOTO; then
  azul "▸ 2/4  Creando la base en Cloudflare"

  if ! npx wrangler whoami >/dev/null 2>&1; then
    gris "      Falta autenticarse. Se abre el navegador…"
    npx wrangler login
  fi

  SALIDA=$(npx wrangler d1 create sac-os 2>&1 || true)

  # Toma el UUID de la salida, sea cual sea el formato que use wrangler.
  ID=$(printf '%s' "$SALIDA" | grep -Eo '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' | head -1)

  if [[ -z "$ID" ]]; then
    gris "      La base ya existía o no se pudo leer el id. Buscando en la lista…"
    ID=$(npx wrangler d1 list --json 2>/dev/null \
         | grep -B3 -A3 '"sac-os"' \
         | grep -Eo '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' | head -1)
  fi

  if [[ -z "$ID" ]]; then
    printf '\033[1;31m%s\033[0m\n' "      No se pudo obtener el database_id."
    echo "      Corré 'npx wrangler d1 list', copiá el id y pegalo en wrangler.jsonc"
    exit 1
  fi

  # Reemplaza el placeholder en wrangler.jsonc
  if [[ "$OSTYPE" == "darwin"* ]]; then
    sed -i '' "s/00000000-0000-0000-0000-000000000000/$ID/" wrangler.jsonc
  else
    sed -i "s/00000000-0000-0000-0000-000000000000/$ID/" wrangler.jsonc
  fi
  gris "      database_id: $ID  (ya quedó en wrangler.jsonc)"

  gris "      Creando el bucket R2 para archivos…"
  npx wrangler r2 bucket create sac-os-media 2>&1 | tail -1 || gris "      (el bucket ya existía)"

  azul "▸ 3/4  Cargando schema y datos en la base remota"
  npx wrangler d1 execute sac-os --remote --file=./schema.sql --yes
  npx wrangler d1 execute sac-os --remote --file=./seed.sql   --yes
else
  azul "▸ 2/4  Modo local (no hace falta cuenta de Cloudflare)"
  gris "      ok"

  azul "▸ 3/4  Cargando schema y datos de ejemplo"
  npx wrangler d1 execute sac-os --local --file=./schema.sql --yes
  npx wrangler d1 execute sac-os --local --file=./seed.sql   --yes
fi

azul "▸ 4/4  Verificando"
node scripts/check-scoped-queries.mjs
node --test "test/**/*.test.mjs" 2>&1 | grep -E '^# (tests|pass|fail)' || true

echo
verde "✓ Listo."
echo
if $REMOTO; then
  echo "  Antes de publicar, en wrangler.jsonc:"
  echo "    DEV_MODE  → \"false\""
  echo "    APP_URL   → tu dominio real"
  echo
  echo "  Después:  npx wrangler secret put RESEND_API_KEY  &&  npm run deploy"
else
  echo "  Levantá el servidor:   npm start"
  echo "  Abrí:                  http://localhost:8877"
  echo "  Entrá con:             agustin.almiron@unab.edu.ar"
  echo
  gris "  El enlace de acceso aparece en pantalla (modo desarrollo)."
fi
echo
