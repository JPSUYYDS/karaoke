'use strict'

const { Pool } = require('pg')
const config = require('./config')

const pool = new Pool({
  connectionString: config.databaseUrl,
  max: config.dbPoolMax,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
})

pool.on('error', (err) => {
  console.error('[db] idle client error:', err.message)
})

/** 普通查询 */
function query(text, params) {
  return pool.query(text, params)
}

/**
 * 事务封装：回调内抛错即回滚。
 * 用法：tx(async (client) => { await client.query(...) })
 */
async function tx(fn) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await fn(client)
    await client.query('COMMIT')
    return result
  } catch (err) {
    try {
      await client.query('ROLLBACK')
    } catch (_) {
      /* 忽略回滚失败，向上抛原始错误 */
    }
    throw err
  } finally {
    client.release()
  }
}

async function close() {
  await pool.end()
}

module.exports = { pool, query, tx, close }
