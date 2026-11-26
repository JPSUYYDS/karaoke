#!/usr/bin/env bash
# PostgreSQL 逻辑备份：pg_dump 输出到宿主机目录，自动清理过期备份
# 用法：bash scripts/backup.sh [备份目录]
# 建议用 cron 每天跑一次

set -euo pipefail

# 备份目录：优先命令行参数，其次 .env 里的 DATA_DIR，最后默认 ./data
_data_dir=""
if [ -f .env ]; then
  _data_dir="$(grep -E '^DATA_DIR=' .env | tail -1 | cut -d= -f2- | tr -d '"' | tr -d "'" || true)"
fi
_data_dir="${_data_dir:-./data}"

BACKUP_DIR="${1:-${_data_dir}/backup}"
KEEP_DAYS="${KEEP_DAYS:-14}"
STAMP="$(date +%Y%m%d_%H%M%S)"
FILE="${BACKUP_DIR}/karaoke_${STAMP}.sql.gz"

mkdir -p "${BACKUP_DIR}"

echo "→ 备份开始：${FILE}"

# -T 关闭 TTY，否则 cron 下会报 "input device is not a TTY"
docker compose exec -T db \
  pg_dump -U karaoke -d karaoke --no-owner --no-privileges \
  | gzip > "${FILE}.tmp"

# 校验：gzip 能完整解开才算成功
if ! gzip -t "${FILE}.tmp" 2>/dev/null; then
  echo "!!! 备份文件损坏：${FILE}.tmp" >&2
  rm -f "${FILE}.tmp"
  exit 1
fi

mv "${FILE}.tmp" "${FILE}"
SIZE="$(du -h "${FILE}" | cut -f1)"
echo "✓ 备份完成：${FILE} (${SIZE})"

# 清理超期备份
if [ "${KEEP_DAYS}" -gt 0 ]; then
  find "${BACKUP_DIR}" -name 'karaoke_*.sql.gz' -mtime "+${KEEP_DAYS}" -delete 2>/dev/null || true
  echo "✓ 已清理 ${KEEP_DAYS} 天前的备份"
fi

echo "--- 现有备份 ---"
ls -lh "${BACKUP_DIR}"/karaoke_*.sql.gz 2>/dev/null | tail -10 || echo "(无)"
