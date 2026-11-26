'use strict'

/**
 * 建表 + 灌初始数据。
 * 用法：npm run migrate  或  docker compose run --rm migrate
 * 可重复执行，不会重复插入曲目。
 *
 * DDL 的顺序（补列 → 建表 → 建索引）直接复用 src/schema-guard.js 的 applySchema()，
 * 启动自愈和这里只有一份实现，避免两边顺序再走偏。
 */

const fs = require('fs')
const path = require('path')
const db = require('../src/db')
const { applySchema } = require('../src/schema-guard')

function readSql(name) {
  return fs.readFileSync(path.join(__dirname, '..', 'db', name), 'utf8')
}

async function main() {
  const failed = await applySchema((msg) => console.log(msg))
  if (failed.length) {
    for (const item of failed) {
      console.error(`  ✗ [${item.source}] ${item.message}`)
      console.error(`      ${item.sql}`)
    }
    throw new Error(`${failed.length} 条 DDL 执行失败（见上方明细）`)
  }
  console.log('✓ 补列 / 建表 / 建索引 完成')

  // 初始曲目（与 app_settings 默认行），幂等
  process.stdout.write('→ 执行 seed.sql ... ')
  await db.query(readSql('seed.sql'))
  console.log('ok')

  // 历史队列中的点唱人昵称回填为当前昵称（之前是点歌时的快照，不会随改名更新）
  process.stdout.write('→ 同步队列里的点唱人昵称 ... ')
  const sync = await db.query(
    `UPDATE queue_items q SET owner_name = p.nickname
     FROM user_profiles p
     WHERE p.owner_id = q.owner_id
       AND p.nickname IS NOT NULL
       AND q.owner_name IS DISTINCT FROM p.nickname`
  )
  console.log(`ok（更新 ${sync.rowCount} 条）`)

  const { rows } = await db.query(`
    SELECT (SELECT count(*)::int FROM songs)          AS songs,
           (SELECT count(*)::int FROM app_settings)   AS settings,
           (SELECT count(*)::int FROM user_profiles)  AS profiles,
           (SELECT count(*)::int FROM queue_items)    AS queue
  `)
  console.log('数据统计:', rows[0])
  await db.close()
}

main().catch(async (err) => {
  console.error('迁移失败:', err.message)
  await db.close().catch(() => {})
  process.exit(1)
})
