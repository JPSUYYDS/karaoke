'use strict'

const db = require('../db')
const oplog = require('../logger')
const { E } = require('../errors')

const DEFAULTS = {
  singing_enabled: true,
  queue_limit: 20,
  notice: '',
  default_quota: 5,
}

async function readSettings() {
  let { rows } = await db.query('SELECT * FROM app_settings WHERE id = 1 LIMIT 1')
  if (!rows[0]) {
    const inserted = await db.query(
      `INSERT INTO app_settings (id, singing_enabled, queue_limit, notice, default_quota)
       VALUES (1, $1, $2, $3, $4)
       ON CONFLICT (id) DO UPDATE SET updated_at = now()
       RETURNING *`,
      [
        DEFAULTS.singing_enabled,
        DEFAULTS.queue_limit,
        DEFAULTS.notice,
        DEFAULTS.default_quota,
      ]
    )
    rows = inserted.rows
  }
  // 打赏码：把 /uploads/xxx 相对路径返回给前端，前端用 resolveUrl 补全
  const s = rows[0]
  return {
    singing_enabled: s.singing_enabled,
    queue_limit: s.queue_limit,
    notice: s.notice || '',
    tip_wechat_qrcode: s.tip_wechat_qrcode || '',
    tip_pay_qrcode: s.tip_pay_qrcode || '',
    default_quota: s.default_quota != null ? Number(s.default_quota) : DEFAULTS.default_quota,
    // 纯免费模式：不再有收费点歌，仅按每日额度限制
    pay_enabled: false,
    price_fen: 0,
    free_quota: 0,
  }
}

module.exports = async function settingsRoutes(fastify) {
  fastify.get('/settings', async (request, reply) => {
    const settings = await readSettings()
    return reply.send(fastify.ok(settings))
  })

  fastify.mutate('/settings', { preHandler: fastify.requireAdmin }, async (request, reply) => {
    const body = request.body || {}
    const sets = []
    const values = []

    if (body.singing_enabled !== undefined) {
      values.push(Boolean(body.singing_enabled))
      sets.push(`singing_enabled = $${values.length}`)
    }
    if (body.queue_limit !== undefined) {
      const n = Number(body.queue_limit)
      if (!Number.isInteger(n) || n < 1 || n > 200) throw E.VALIDATION('队列上限需在 1-200')
      values.push(n)
      sets.push(`queue_limit = $${values.length}`)
    }
    if (body.notice !== undefined) {
      values.push(String(body.notice).slice(0, 120))
      sets.push(`notice = $${values.length}`)
    }
    if (sets.length === 0) throw E.VALIDATION('没有可更新的字段')

    sets.push('updated_at = now()')

    // 先确保 id=1 这行存在
    await readSettings()

    const { rows } = await db.query(
      `UPDATE app_settings SET ${sets.join(', ')} WHERE id = 1 RETURNING *`,
      values
    )

    if (body.notice !== undefined) {
      const actor = oplog.actorOf(request)
      oplog.log({ actorId: actor.actorId, actorName: actor.actorName, action: 'update_notice', target: String(body.notice).slice(0, 120) })
    }

    return reply.send(fastify.ok(await readSettings()))
  })
}
