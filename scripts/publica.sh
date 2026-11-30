#!/usr/bin/env bash
# Publica a main (homologação) e a demonstração (mock com seed da agenda) a partir do commit atual. Uso: bash scripts/publica.sh
set -euo pipefail
cd "$(dirname "$0")/.."
H=$(git rev-parse --short HEAD)
node scripts/gera-ambiente.mjs >/dev/null && node scripts/monta-dist.mjs >/dev/null && node scripts/varre-segredos.mjs dist | tail -1
bash scripts/cli.sh wrangler pages deploy dist --project-name prime-limpeza --branch main --commit-hash "$H" --commit-dirty=true 2>&1 | grep -E "Deployment complete|rror" | head -2
AUTH=mock DADOS=mock SEED_DEMO=agenda node scripts/monta-dist.mjs >/dev/null && node scripts/varre-segredos.mjs dist | tail -1
bash scripts/cli.sh wrangler pages deploy dist --project-name prime-limpeza --branch agenda-escala-demo --commit-hash "$H" --commit-dirty=true 2>&1 | grep -E "Deployment complete|rror" | head -2
