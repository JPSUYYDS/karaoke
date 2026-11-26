'use strict'

const db = require('../db')
const config = require('../config')
const enqueue = require('../enqueue')
const oplog = require('../logger')
const { E } = require('../errors')

// 队列写操作的全局咨询锁：保证「队列上限」「切歌」这类跨用户判断不会并发穿透
const QUEUE_LOCK = enqueue.QUEUE_LOCK
const ITEM_STATUSES = ['waiting', 'singing', 'done', 'cancelled']

function pickInt(value) {
  const n = Number(value)
  return Number.isInteger(n) && n > 0 ? n : null
}

module.exports = async function queueRoutes(fastify) {
  // 大厅队列：待唱 + 正在唱
  // owner_name 用 JOIN 取用户最新昵称（用户改昵称后队列立即同步），
  // 用户档案不存在时回退到点歌时的快照。
  fastify.get('/queue', async (request, reply) => {
    const { rows } = await db.query(
      `SELECT q.*, COALESCE(p.nickname, q.owner_name) AS owner_name,
              COALESCE(sp.nickname, q.singer_name) AS singer_name
       FROM queue_items q
       LEFT JOIN user_profiles p ON p.owner_id = q.owner_id
       LEFT JOIN user_profiles sp ON sp.owner_id = q.singer_id
       WHERE q.status IN ('waiting','singing')
       ORDER BY q.priority DESC, q.created_at ASC, q.id ASC
       LIMIT 60`
    )
    return reply.send(fastify.ok(rows))
  })

  fastify.get('/queue/mine', { preHandler: fastify.authenticate }, async (request, reply) => {
    const { rows } = await db.query(
      `SELECT q.*, COALESCE(p.nickname, q.owner_name) AS owner_name,
              COALESCE(sp.nickname, q.singer_name) AS singer_name
       FROM queue_items q
       LEFT JOIN user_profiles p ON p.owner_id = q.owner_id
       LEFT JOIN user_profiles sp ON sp.owner_id = q.singer_id
       WHERE q.owner_id = $1
       ORDER BY q.created_at DESC, q.id DESC LIMIT 40`,
      [request.openid]
    )
    return reply.send(fastify.ok(rows))
  })

  fastify.get('/queue/count-today', { preHandler: fastify.requireAdmin }, async (request, reply) => {
    const { rows } = await db.query(
      `SELECT count(*)::int AS count FROM queue_items
       WHERE status <> 'cancelled'
         AND created_at >= date_trunc('day', now() AT TIME ZONE $1) AT TIME ZONE $1`,
      [config.quotaTimezone]
    )
    return reply.send({ ok: true, data: null, count: rows[0].count })
  })

  // 历史点歌总数（管理台首页卡片）：排除已取消
  fastify.get('/queue/count-all', { preHandler: fastify.requireAdmin }, async (request, reply) => {
    const { rows } = await db.query(
      `SELECT count(*)::int AS count FROM queue_items WHERE status <> 'cancelled'`
    )
    return reply.send({ ok: true, data: null, count: rows[0].count })
  })

  // 历史点歌记录（管理台）：支持按日期范围、用户、歌曲关键词查询 + 分页。
  // startDate/endDate 为 YYYY-MM-DD（按 quotaTimezone 判定当天边界）；缺省则不限日期。
  fastify.get('/queue/history', { preHandler: fastify.requireAdmin }, async (request, reply) => {
    const q = request.query || {}
    const startDate = String(q.startDate || '').trim().slice(0, 10)
    const endDate = String(q.endDate || '').trim().slice(0, 10)
    const user = String(q.user || '').trim().slice(0, 40)
    const song = String(q.song || '').trim().slice(0, 80)
    const page = Math.max(1, parseInt(q.page, 10) || 1)
    const pageSize = Math.min(Math.max(1, parseInt(q.pageSize, 10) || 50), 200)
    const offset = (page - 1) * pageSize

    const where = []
    const params = []
    if (/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
      params.push(startDate)
      where.push(`q.created_at >= ($${params.length + 1}::date AT TIME ZONE $1)`)
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      params.push(endDate)
      where.push(
        `q.created_at < (($${params.length + 1}::date + interval '1 day') AT TIME ZONE $1)`
      )
    }
    if (user) {
      params.push(`%${user}%`)
      where.push(`COALESCE(p.nickname, q.owner_name) ILIKE $${params.length + 1}`)
    }
    if (song) {
      params.push(`%${song}%`)
      where.push(`(q.title ILIKE $${params.length + 1} OR q.artist ILIKE $${params.length + 1})`)
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''

    const tzParams = [config.quotaTimezone, ...params]

    const { rows } = await db.query(
      `SELECT q.*, COALESCE(p.nickname, q.owner_name) AS owner_name,
              COALESCE(sp.nickname, q.singer_name) AS singer_name
       FROM queue_items q
       LEFT JOIN user_profiles p ON p.owner_id = q.owner_id
       LEFT JOIN user_profiles sp ON sp.owner_id = q.singer_id
       ${whereSql}
       ORDER BY q.created_at DESC, q.id DESC
       LIMIT $${tzParams.length + 1} OFFSET $${tzParams.length + 2}`,
      [...tzParams, pageSize, offset]
    )

    const { rows: countRows } = await db.query(
      `SELECT count(*)::int AS count FROM queue_items q
       LEFT JOIN user_profiles p ON p.owner_id = q.owner_id
       ${whereSql}`,
      tzParams
    )

    return reply.send(
      fastify.ok({ items: rows, total: countRows[0].count, page, pageSize })
    )
  })

  // 我的额度：免费/收费模式下各剩多少、下一首要不要付钱
  fastify.get('/quota', { preHandler: fastify.authenticate }, async (request, reply) => {
    const result = await db.tx(async (client) => {
      const { rows: profRows } = await client.query(
        'SELECT * FROM user_profiles WHERE owner_id = $1',
        [request.openid]
      )
      const profile = profRows[0]
      if (!profile) throw E.NO_PROFILE()
      const settings = await enqueue.readSettings(client, false)
      const counts = await enqueue.countToday(client, request.openid)
      return enqueue.quotaSnapshot(profile, settings, counts)
    })
    return reply.send(fastify.ok(result))
  })

  // 点歌：所有限制都在这里判定，客户端无法绕过
  // 免费额度内直接入队；超出后返回 needPay + 支付参数，付完再入队
  fastify.post('/queue', { preHandler: fastify.authenticate }, async (request, reply) => {
    const body = request.body || {}
    const songId = pickInt(body.songId)
    if (!songId) throw E.VALIDATION('songId 无效')
    const remark = String(body.remark || '').trim().slice(0, 80) || null
    // 指定歌手 + 「歌单没收录也照点」的确认标记
    const singerId = String(body.singerId || body.singer_id || '').trim().slice(0, 64) || null
    const force = body.force === true || body.force === 'true' || body.force === 1

    const prepared = await db.tx(async (client) => {
      const ctx = await enqueue.prepare(client, request.openid)

      const { rows: songRows } = await client.query(
        `SELECT * FROM songs WHERE id = $1 AND status = 1`,
        [songId]
      )
      const song = songRows[0]
      if (!song) throw E.SONG_UNAVAILABLE()

      // 未指定歌手 → 保持原行为；指定了但歌单没收录 → 409 SINGER_NOT_READY
      const singerInfo = await enqueue.resolveRequestedSinger(client, {
        singerId,
        force,
        songId: song.id,
        title: song.title,
        artist: song.artist,
      })

      // 纯免费模式：没有 needPay，直接入队
      const result = await enqueue.enqueueFree(client, ctx, {
        songId: song.id,
        title: song.title,
        artist: song.artist,
        remark,
        isManual: false,
        singerId: singerInfo.singerId,
        singerName: singerInfo.singerName,
        singerMissing: singerInfo.singerMissing,
      })
      await client.query(`UPDATE songs SET play_count = play_count + 1 WHERE id = $1`, [song.id])
      return { ctx, song, singerInfo, result }
    })

    const actor = oplog.actorOf(request)
    oplog.log({
      actorId: actor.actorId,
      actorName: actor.actorName,
      action: 'enqueue',
      target: prepared.song.title,
      detail: prepared.singerInfo && prepared.singerInfo.singerName
        ? `指定 ${prepared.singerInfo.singerName} 演唱`
        : '',
      meta: { songId: prepared.song.id, singerId: prepared.singerInfo.singerId || null, singerMissing: !!prepared.singerInfo.singerMissing },
    })
    return reply.send(fastify.ok(prepared.result))
  })

  // 取消：只能取消自己那首，且必须还在排队
  fastify.post('/queue/:id/cancel', { preHandler: fastify.authenticate }, async (request, reply) => {
    const id = pickInt(request.params.id)
    if (!id) throw E.VALIDATION('id 无效')
    const { rows } = await db.query(
      `UPDATE queue_items SET status = 'cancelled'
       WHERE id = $1 AND owner_id = $2 AND status = 'waiting'
       RETURNING id, title, status`,
      [id, request.openid]
    )
    if (!rows[0]) throw E.NOT_FOUND()
    const actor = oplog.actorOf(request)
    oplog.log({ actorId: actor.actorId, actorName: actor.actorName, action: 'cancel', target: rows[0].title, meta: { queueItemId: id } })
    return reply.send(fastify.ok(rows[0]))
  })

  // 切歌：当前这首标记已唱，下一位上台
  fastify.post('/queue/advance', { preHandler: fastify.requireAdmin }, async (request, reply) => {
    const result = await db.tx(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock($1)', [QUEUE_LOCK])

      await client.query(
        `UPDATE queue_items SET status = 'done', finished_at = now() WHERE status = 'singing'`
      )

      const { rows: nextRows } = await client.query(
        `SELECT id, title FROM queue_items WHERE status = 'waiting'
         ORDER BY priority DESC, created_at ASC, id ASC
         LIMIT 1 FOR UPDATE`
      )
      if (!nextRows[0]) {
        const actor = oplog.actorOf(request)
        oplog.log({ actorId: actor.actorId, actorName: actor.actorName, action: 'advance', target: '队列已空' })
        return { next: null }
      }

      const { rows } = await client.query(
        `WITH updated AS (
           UPDATE queue_items SET status = 'singing', started_at = now()
           WHERE id = $1 RETURNING *
         )
         SELECT u.*, COALESCE(p.nickname, u.owner_name) AS owner_name,
                COALESCE(sp.nickname, u.singer_name) AS singer_name
         FROM updated u
         LEFT JOIN user_profiles p ON p.owner_id = u.owner_id
         LEFT JOIN user_profiles sp ON sp.owner_id = u.singer_id`,
        [nextRows[0].id]
      )
      const actor = oplog.actorOf(request)
      oplog.log({ actorId: actor.actorId, actorName: actor.actorName, action: 'advance', target: rows[0].title })
      return { next: rows[0] }
    })
    return reply.send(fastify.ok(result))
  })

  fastify.mutate('/queue/:id/status', { preHandler: fastify.requireAdmin }, async (request, reply) => {
    const id = pickInt(request.params.id)
    const status = request.body && request.body.status
    if (!id) throw E.VALIDATION('id 无效')
    if (!ITEM_STATUSES.includes(status)) throw E.VALIDATION('status 非法')

    const { rows } = await db.query(
      `UPDATE queue_items
         SET status = $1,
             started_at  = CASE WHEN $1 = 'singing' THEN COALESCE(started_at, now()) ELSE started_at END,
             finished_at = CASE WHEN $1 IN ('done','cancelled') THEN now() ELSE finished_at END
       WHERE id = $2 RETURNING *`,
      [status, id]
    )
    if (!rows[0]) throw E.NOT_FOUND()
    const actor = oplog.actorOf(request)
    oplog.log({ actorId: actor.actorId, actorName: actor.actorName, action: 'set_status', target: rows[0].title, detail: status, meta: { queueItemId: id, status } })
    return reply.send(fastify.ok(rows[0]))
  })

  fastify.post('/queue/:id/pin', { preHandler: fastify.requireAdmin }, async (request, reply) => {
    const id = pickInt(request.params.id)
    if (!id) throw E.VALIDATION('id 无效')
    const { rows } = await db.query(
      `UPDATE queue_items SET priority = 99 WHERE id = $1 AND status = 'waiting' RETURNING *`,
      [id]
    )
    if (!rows[0]) throw E.NOT_FOUND()
    const actor = oplog.actorOf(request)
    oplog.log({ actorId: actor.actorId, actorName: actor.actorName, action: 'pin_item', target: rows[0].title, meta: { queueItemId: id } })
    return reply.send(fastify.ok(rows[0]))
  })

  fastify.delete('/queue/:id', { preHandler: fastify.requireAdmin }, async (request, reply) => {
    const id = pickInt(request.params.id)
    if (!id) throw E.VALIDATION('id 无效')
    const { rows } = await db.query('DELETE FROM queue_items WHERE id = $1 RETURNING id, title', [id])
    if (!rows[0]) throw E.NOT_FOUND()
    const actor = oplog.actorOf(request)
    oplog.log({ actorId: actor.actorId, actorName: actor.actorName, action: 'remove_queue', target: rows[0].title, meta: { queueItemId: id } })
    return reply.send(fastify.ok(rows[0]))
  })

  fastify.post('/queue/clear', { preHandler: fastify.requireAdmin }, async (request, reply) => {
    const { rows } = await db.query(
      `DELETE FROM queue_items WHERE status = 'waiting' RETURNING id`
    )
    const actor = oplog.actorOf(request)
    oplog.log({ actorId: actor.actorId, actorName: actor.actorName, action: 'clear_queue', detail: `清空 ${rows.length} 首待唱`, meta: { count: rows.length } })
    return reply.send(fastify.ok({ removed: rows.length }))
  })
}
