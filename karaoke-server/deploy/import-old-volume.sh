#!/usr/bin/env bash
# 把旧的 named volume（karaoke-server_pgdata）里的数据搬到宿主机 DATA_DIR/pgdata。
# 用于「从 named volume 切换到 bind mount」的一次性迁移，物理拷贝，速度快、无损。
# 前提：postgres 版本一致（同一个镜像），且目标目录必须为空。
# 用法：bash deploy/import-old-volume.sh

set -euo pipefail

VOLUME="${1:-karaoke-server_pgdata}"

DIR=""
if [ -f .env ]; then
  DIR="$(grep -E '^DATA_DIR=' .env | tail -1 | cut -d= -f2- | tr -d '"' | tr -d "'" || true)"
fi
DIR="${DIR:-./data}"
TARGET="${DIR}/pgdata"
IMAGE="${POSTGRES_IMAGE:-postgres:16-alpine}"

echo "旧卷：${VOLUME}"
echo "目标：${TARGET}"

if ! docker volume inspect "${VOLUME}" >/dev/null 2>&1; then
  echo "!!! 卷 ${VOLUME} 不存在，无需迁移"
  exit 1
fi

if [ -d "${TARGET}" ] && [ -n "$(ls -A "${TARGET}" 2>/dev/null)" ]; then
  echo "!!! 目标目录非空：${TARGET}"
  echo "    为防覆盖已有数据，脚本已中止。确认要覆盖的话，先手动清空该目录。"
  exit 1
fi

mkdir -p "${TARGET}"

echo "→ 停止容器 ..."
docker compose down

echo "→ 物理拷贝数据 ..."
docker run --rm \
  -v "${VOLUME}":/from:ro \
  -v "$(cd "${TARGET}" && pwd)":/to \
  "${IMAGE}" \
  sh -c 'cp -a /from/. /to/ && echo copy-done'

echo "→ 修正权限（postgres uid=70）..."
chown -R 70:70 "${TARGET}"
chmod 700 "${TARGET}"

echo
echo "✓ 迁移完成。下一步："
echo "   docker compose up -d"
echo "   docker compose exec db psql -U karaoke -d karaoke -c '\\dt'"
echo
echo "确认数据无误后，旧卷可以删除（不可恢复）："
echo "   docker volume rm ${VOLUME}"
