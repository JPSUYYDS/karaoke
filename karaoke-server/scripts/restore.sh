#!/usr/bin/env bash
# 从备份文件恢复数据库
# 用法：bash scripts/restore.sh /data/karaoke/backup/karaoke_20261030_030000.sql.gz

set -euo pipefail

FILE="${1:-}"
if [ -z "${FILE}" ]; then
  echo "用法：bash scripts/restore.sh <备份文件.sql.gz>" >&2
  exit 1
fi
if [ ! -f "${FILE}" ]; then
  echo "!!! 文件不存在：${FILE}" >&2
  exit 1
fi

echo "⚠️  即将用 ${FILE} 覆盖当前数据库，现有数据会全部丢失。"
read -r -p "确认继续？输入 yes 继续：" CONFIRM
if [ "${CONFIRM}" != "yes" ]; then
  echo "已取消"
  exit 0
fi

echo "→ 清空现有 schema 并恢复 ..."

# 先清空 public schema，避免重复插入冲突
docker compose exec -T db psql -U karaoke -d karaoke -c \
  "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"

gunzip -c "${FILE}" | docker compose exec -T db psql -U karaoke -d karaoke

echo "✓ 恢复完成，检查数据："
docker compose exec -T db psql -U karaoke -d karaoke -c \
  "SELECT 'songs' t, count(*) FROM songs UNION ALL SELECT 'queue_items', count(*) FROM queue_items UNION ALL SELECT 'user_profiles', count(*) FROM user_profiles;"
