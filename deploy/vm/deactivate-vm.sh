#!/usr/bin/env bash
# Lado VM da desativacao do Deal Radar. Chamado pelo deploy/windows/deactivate.ps1:
#
#   scp deploy/vm/deactivate-vm.sh n8n-poc:/tmp/ && ssh n8n-poc bash /tmp/deactivate-vm.sh <carimbo>
#
# 1. exporta o static data (historico, arremates, ajustes do bot) e o corpus de posts
#    para ~/deal-radar-state/<carimbo>, de onde o Windows copia e apaga;
# 2. encerra a sessao da conta no servidor do Telegram (radar.logout);
# 3. derruba a stack, apaga volumes, imagens e ~/deal-radar (com o .env).
# Toca so no projeto Compose "deal-radar". O n8n do outro projeto fica intacto.
# Pode rodar mais de uma vez: o que ja foi removido e pulado.
set -uo pipefail

STAMP="${1:?uso: deactivate-vm.sh <carimbo>}"
STACK="$HOME/deal-radar/deploy"
OUT="$HOME/deal-radar-state/$STAMP"

if [ ! -d "$STACK" ]; then
  echo "stack: ~/deal-radar nao existe, nada a desativar"
  exit 0
fi
cd "$STACK"

mkdir -p "$OUT" && chmod 700 "$HOME/deal-radar-state" "$OUT"
if docker ps --format '{{.Names}}' | grep -qx deal-radar-n8n; then
  docker exec deal-radar-n8n sh -c 'n8n export:workflow --all --output=/tmp/wf-all.json >/dev/null 2>&1' \
    && docker cp deal-radar-n8n:/tmp/wf-all.json "$OUT/workflows-with-static.json" \
    && docker exec deal-radar-n8n rm -f /tmp/wf-all.json \
    && echo "export: static data salvo"
else
  echo "export: deal-radar-n8n parado, static data NAO exportado" >&2
fi
if docker ps -a --format '{{.Names}}' | grep -qx deal-radar-listener; then
  docker cp deal-radar-listener:/data/. "$OUT/listener-data/" && echo "export: corpus de posts salvo"
fi

docker compose stop listener >/dev/null 2>&1
docker compose run --rm --no-deps listener python -m radar.logout 2>&1 | tail -1

docker compose down -v --remove-orphans >/dev/null 2>&1 && echo "stack: containers, rede e volumes removidos"
docker rmi deal-radar/listener:local >/dev/null 2>&1
# So o apelido: a imagem por baixo e a mesma n8nio/n8n do outro projeto
docker rmi "$(grep -m1 'image: deal-radar/n8n:' docker-compose.yml | awk '{print $2}')" >/dev/null 2>&1
echo "stack: imagens do radar removidas"

cd "$HOME" && rm -rf "$HOME/deal-radar" && echo "stack: ~/deal-radar e .env apagados"
docker ps --format 'restante: {{.Names}} {{.Status}}'
