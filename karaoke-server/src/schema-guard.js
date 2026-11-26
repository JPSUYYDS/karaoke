'use strict'

const fs = require('fs')
const path = require('path')
const db = require('./db')

/**
 * 启动时的表结构自检。
 *
 * 起因：线上反复出现 `column "is_manual" ... does not exist`、`column q.singer_id
 * does not exist` 这类错误——老库没有跑迁移、或者容器重建后连回了旧库。
 * 与其让人记住「部署后必须 docker compose run --rm migrate」，不如让服务自己补。
 *
 * 执行顺序是硬约定（applySchema 里固定）：
 *   1. COLUMNS 逐列 ADD COLUMN IF NOT EXISTS   ← 必须最先
 *   2. db/schema.sql   建表（CREATE TABLE IF NOT EXISTS）
 *   3. db/indexes.sql  建索引
 *   4. 曲库为空时灌 seed.sql
 *
 * 为什么顺序不能反（真实事故）：
 *   索引会引用新增字段（idx_queue_singer → queue_items.singer_id）。曾经的实现是
 *   「先 schema.sql 再补列」，而索引写在 schema.sql 末尾 —— 老库没这列，建索引
 *   报 42703，pg 执行多语句是隐式事务，整个文件回滚；异常进 catch 后只是重试，
 *   补列永远执行不到。6 次重试全部失败后只打一行告警、服务照常启动，于是所有
 *   队列接口 500：column q.singer_id does not exist。
 *
 * 两层防护：
 *   - 顺序正确：索引永远在补列之后
 *   - 执行容错：整体执行失败时退化成逐条执行，能建的先建，失败的单独报出来，
 *     避免「一条语句挂掉、整份 DDL 全丢」
 */

// 历史迁移补丁清单：新加列时在这里追加一行（schema.sql 里也要加，供全新库使用）
const COLUMNS = [
  ['queue_items', 'is_manual', 'BOOLEAN NOT NULL DEFAULT false'],
  ['queue_items', 'source_id', 'TEXT'],
  ['queue_items', 'paid_fen', 'INTEGER NOT NULL DEFAULT 0'],
  ['queue_items', 'singer_id', 'TEXT'],
  ['queue_items', 'singer_name', 'TEXT'],
  ['queue_items', 'singer_missing', 'BOOLEAN NOT NULL DEFAULT false'],
  ['user_profiles', 'avatar_url', 'TEXT'],
  ['app_settings', 'pay_enabled', 'BOOLEAN NOT NULL DEFAULT false'],
  ['app_settings', 'price_fen', 'INTEGER NOT NULL DEFAULT 0'],
  ['app_settings', 'free_quota', 'INTEGER NOT NULL DEFAULT 2'],
  ['app_settings', 'tip_wechat_qrcode', 'TEXT'],
  ['app_settings', 'tip_pay_qrcode', 'TEXT'],
  ['app_settings', 'default_quota', 'INTEGER NOT NULL DEFAULT 5'],
]

// DDL 脚本执行顺序：建表在前，建索引在后（索引依赖新列，必须等补列完成）
const DDL_FILES = ['schema.sql', 'indexes.sql']

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function readSql(name) {
  return fs.readFileSync(path.join(__dirname, '..', 'db', name), 'utf8')
}

/** 去掉注释后是否还有实质内容 */
function hasStatement(sql) {
  const bare = sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .trim()
  return bare.length > 0
}

/**
 * 按分号拆语句。跳过单引号字符串、双引号标识符、$$/$tag$ 块和注释里的分号，
 * 这样以后往 SQL 里加 DO $$ ... $$ 也不会被拆碎。
 */
function splitSql(sql) {
  const out = []
  const n = sql.length
  let buf = ''
  let i = 0

  const push = () => {
    const text = buf.trim()
    if (text && hasStatement(text)) out.push(text)
    buf = ''
  }

  while (i < n) {
    const ch = sql[i]

    // 行注释
    if (ch === '-' && sql[i + 1] === '-') {
      const end = sql.indexOf('\n', i)
      const stop = end === -1 ? n : end
      buf += sql.slice(i, stop)
      i = stop
      continue
    }

    // 块注释
    if (ch === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2)
      const stop = end === -1 ? n : end + 2
      buf += sql.slice(i, stop)
      i = stop
      continue
    }

    // 单引号字符串（'' 为转义）
    if (ch === "'") {
      let j = i + 1
      while (j < n) {
        if (sql[j] === "'" && sql[j + 1] === "'") j += 2
        else if (sql[j] === "'") {
          j += 1
          break
        } else j += 1
      }
      buf += sql.slice(i, j)
      i = j
      continue
    }

    // 双引号标识符（"" 为转义）
    if (ch === '"') {
      let j = i + 1
      while (j < n) {
        if (sql[j] === '"' && sql[j + 1] === '"') j += 2
        else if (sql[j] === '"') {
          j += 1
          break
        } else j += 1
      }
      buf += sql.slice(i, j)
      i = j
      continue
    }

    // $$ ... $$ / $tag$ ... $tag$
    if (ch === '$') {
      const m = /^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/.exec(sql.slice(i))
      if (m) {
        const tag = m[0]
        const end = sql.indexOf(tag, i + tag.length)
        const stop = end === -1 ? n : end + tag.length
        buf += sql.slice(i, stop)
        i = stop
        continue
      }
    }

    if (ch === ';') {
      push()
      i += 1
      continue
    }

    buf += ch
    i += 1
  }

  push()
  return out
}

/** 执行一个 SQL 文件的全部语句；整体失败则逐条重试，把失败的收集起来 */
async function runSqlFile(name, failed, say) {
  const sql = readSql(name)

  try {
    await db.query(sql)
    return
  } catch (err) {
    // 多语句是隐式事务，一条失败会把前面建好的表一起回滚，这里退化成逐条执行
    say(`[schema] ${name} 整体执行失败：${err.message} → 改为逐条执行，保住能建的部分`)
  }

  for (const stmt of splitSql(sql)) {
    try {
      await db.query(stmt)
    } catch (err) {
      failed.push({
        source: name,
        sql: stmt.replace(/\s+/g, ' ').slice(0, 160),
        message: err.message,
      })
    }
  }
}

/**
 * 执行全部 DDL：补列 → 建表 → 建索引。
 * 启动自愈和 scripts/migrate.js 都走这里，顺序只维护一份。
 * @returns {Promise<Array<{source:string, sql:string, message:string}>>} 失败项，空数组=全成功
 */
async function applySchema(say = console.log) {
  const failed = []

  // 1) 补列必须最先：后面的索引会引用这些新列
  for (const [table, column, type] of COLUMNS) {
    try {
      await db.query(`ALTER TABLE IF EXISTS ${table} ADD COLUMN IF NOT EXISTS ${column} ${type}`)
    } catch (err) {
      failed.push({ source: 'COLUMNS', sql: `${table}.${column} ${type}`, message: err.message })
    }
  }

  // 2) 建表 3) 建索引
  for (const name of DDL_FILES) {
    await runSqlFile(name, failed, say)
  }

  return failed
}

/** 主流程：返回 true 表示结构已就绪（连接失败会重试，DDL 失败不重试） */
async function ensureSchema(logger) {
  const log = logger || console
  const say = (msg) => (typeof log.info === 'function' ? log.info(msg) : console.log(msg))

  for (let attempt = 1; attempt <= 6; attempt++) {
    let failed
    try {
      failed = await applySchema(say)
    } catch (err) {
      // 连不上库 / 权限不足：等一下再试（容器可能比数据库后就绪）
      if (attempt === 6) {
        console.error('[schema] 连接数据库失败，表结构未检查：', err.message)
        return false
      }
      await sleep(2000)
      continue
    }

    if (failed.length) {
      // DDL 错误重试也没有意义（同样的语句、同样的库），直接报清楚并放行启动，
      // 由 /health/schema 暴露缺失项，避免把整个站点拖挂
      console.error(`[schema] ${failed.length} 条 DDL 执行失败，相关接口可能返回 500：`)
      for (const item of failed) {
        console.error(`  - [${item.source}] ${item.message}\n    ${item.sql}`)
      }
      console.error('[schema] 处理：docker compose run --rm migrate 查看同样报错并修正')
      return false
    }

    // 4) 全新库灌初始数据
    try {
      const { rows } = await db.query('SELECT count(*)::int AS count FROM songs')
      if (rows[0].count === 0) {
        say('[schema] 曲库为空，正在灌入 seed.sql')
        await db.query(readSql('seed.sql'))
      }
    } catch (err) {
      console.error('[schema] 初始数据灌入失败：', err.message)
    }

    say('[schema] 表结构检查完成')
    return true
  }

  return false
}

/** 自检用：返回缺失的 表.列 列表（空数组代表结构完整） */
async function checkSchema() {
  const tables = Array.from(new Set(COLUMNS.map(([table]) => table)))
  const { rows } = await db.query(
    `SELECT table_name, column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
    [tables]
  )
  const have = new Set(rows.map((row) => `${row.table_name}.${row.column_name}`))
  const missingColumns = COLUMNS.filter(([table, column]) => !have.has(`${table}.${column}`)).map(
    ([table, column]) => `${table}.${column}`
  )

  const { rows: tableRows } = await db.query(
    `SELECT to_regclass('public.app_settings') AS settings,
            to_regclass('public.pay_orders')   AS pay_orders,
            to_regclass('public.singer_songs') AS singer_songs,
            to_regclass('public.operation_logs') AS operation_logs`
  )
  const missingTables = []
  if (!tableRows[0].settings) missingTables.push('app_settings')
  if (!tableRows[0].pay_orders) missingTables.push('pay_orders')
  if (!tableRows[0].singer_songs) missingTables.push('singer_songs')
  if (!tableRows[0].operation_logs) missingTables.push('operation_logs')

  return missingTables.concat(missingColumns)
}

module.exports = { ensureSchema, applySchema, checkSchema, splitSql, COLUMNS }
