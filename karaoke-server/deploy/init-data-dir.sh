#!/usr/bin/env bash
# 初始化数据目录：建 pgdata / uploads / backup 三个子目录并设置正确权限。
# 必须在首次 docker compose up 之前执行，否则 postgres 容器会因无写权限启动失败。
#
# 用法：
#   bash deploy/init-data-dir.sh                # 全量初始化（默认）
#   bash deploy/init-data-dir.sh --uploads-only # 只修上传目录权限（不用动数据库目录）
#   bash deploy/init-data-dir.sh /data/karaoke  # 指定目录（默认读 .env 的 DATA_DIR）
#
# 出现 EACCES: permission denied, open '/app/uploads/xxx.png' 时，
# 直接重跑本脚本（--uploads-only 即可）修复，然后 docker compose restart api。

set -euo pipefail

MODE="all"
ARGS=()
for arg in "$@"; do
  case "${arg}" in
    --uploads-only) MODE="uploads" ;;
    -h|--help) sed -n '2,14p' "$0"; exit 0 ;;
    *) ARGS+=("${arg}") ;;
  esac
done

# 优先用参数，其次读 .env 的 DATA_DIR
DIR="${ARGS[0]:-}"
if [ -z "${DIR}" ] && [ -f .env ]; then
  DIR="$(grep -E '^DATA_DIR=' .env | tail -1 | cut -d= -f2- | tr -d '"' | tr -d "'" || true)"
fi
DIR="${DIR:-./data}"

if [ "$(id -u)" -ne 0 ]; then
  echo "需要 root 权限改属主，请用 sudo 执行：sudo bash $0 $*" >&2
  exit 1
fi

echo "数据目录：${DIR}"

mkdir -p "${DIR}/pgdata" "${DIR}/uploads" "${DIR}/backup"

if [ "${MODE}" = "all" ]; then
  # postgres:16-alpine 里 postgres 用户 uid=gid=70
  chown -R 70:70 "${DIR}/pgdata"
  # 数据目录只有属主可访问，postgres 要求
  chmod 700 "${DIR}/pgdata"
fi

# node:22-alpine 里 node 用户 uid=gid=1000
chown -R 1000:1000 "${DIR}/uploads"
chmod 755 "${DIR}/uploads"

echo
echo "✓ 目录已就绪："
ls -ld "${DIR}/pgdata" "${DIR}/uploads" "${DIR}/backup"
echo
if [ "${MODE}" = "uploads" ]; then
  echo "下一步：docker compose restart api"
else
  echo "下一步：docker compose up -d"
fi
