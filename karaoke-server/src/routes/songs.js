'use strict'

const db = require('../db')
const oplog = require('../logger')
const { E } = require('../errors')

const MAX_LIMIT = 200

function pickInt(value) {
  const n = Number(value)
  return Number.isInteger(n) && n > 0 ? n : null
}

function sanitizeSong(payload, partial) {
  const out = {}
  const fields = ['title', 'artist', 'category', 'duration', 'status']

  for (const key of fields) {
    if (payload[key] === undefined) {
      if (!partial) {
        if (key === 'title') throw E.VALIDATION('title 必填')
        if (key === 'duration') out.duration = 240
        if (key === 'status') out.status = 1
      }
      continue
    }
    if (key === 'duration') {
      const d = Number(payload.duration)
      if (!Number.isInteger(d) || d <= 0 || d > 3600) throw E.VALIDATION('duration 需在 1-3600 秒')
      out.duration = d
    } else if (key === 'status') {
      const s = Number(payload.status)
      if (![0, 1].includes(s)) throw E.VALIDATION('status 只能是 0 或 1')
      out.status = s
    } else {
      const v = String(payload[key] || '').trim().slice(0, 80)
      if (key === 'title' && !v) throw E.VALIDATION('歌名不能为空')
      out[key] = v || null
    }
  }

  if (partial && Object.keys(out).length === 0) throw E.VALIDATION('没有可更新的字段')
  return out
}

module.exports = async function songRoutes(fastify) {
  // 前台曲库：只返回上架歌曲
  fastify.get('/songs', async (request, reply) => {
    const { keyword, category } = request.query || {}
    const limit = Math.min(pickInt(request.query && request.query.limit) || 60, MAX_LIMIT)
    const params = []
    const where = ['status = 1']

    if (keyword) {
      params.push(`%${String(keyword).slice(0, 40)}%`)
      where.push(`(title ILIKE $${params.length} OR artist ILIKE $${params.length})`)
    }
    if (category && category !== '全部') {
      params.push(String(category))
      where.push(`category = $${params.length}`)
    }

    params.push(limit)
    const { rows } = await db.query(
      `SELECT * FROM songs WHERE ${where.join(' AND ')}
       ORDER BY play_count DESC, id ASC LIMIT $${params.length}`,
      params
    )
    return reply.send(fastify.ok(rows))
  })

  fastify.get('/songs/count', { preHandler: fastify.requireAdmin }, async (request, reply) => {
    const { rows } = await db.query('SELECT count(*)::int AS count FROM songs')
    return reply.send({ ok: true, data: null, count: rows[0].count })
  })

  // 后台曲库：含下架歌曲
  fastify.get('/songs/admin/list', { preHandler: fastify.requireAdmin }, async (request, reply) => {
    const keyword = request.query && request.query.keyword
    if (keyword) {
      const like = `%${String(keyword).slice(0, 40)}%`
      const { rows } = await db.query(
        `SELECT * FROM songs WHERE title ILIKE $1 OR artist ILIKE $1
         ORDER BY created_at DESC, id DESC LIMIT 200`,
        [like]
      )
      return reply.send(fastify.ok(rows))
    }
    const { rows } = await db.query(
      `SELECT * FROM songs ORDER BY created_at DESC, id DESC LIMIT 200`
    )
    return reply.send(fastify.ok(rows))
  })

  fastify.get('/songs/:id', async (request, reply) => {
    const id = pickInt(request.params.id)
    if (!id) throw E.VALIDATION('id 无效')
    const { rows } = await db.query('SELECT * FROM songs WHERE id = $1 LIMIT 1', [id])
    if (!rows[0]) throw E.NOT_FOUND()
    return reply.send(fastify.ok(rows[0]))
  })

  fastify.post('/songs', { preHandler: fastify.requireAdmin }, async (request, reply) => {
    const payload = sanitizeSong(request.body || {}, false)
    const cols = Object.keys(payload)
    const values = cols.map((c) => payload[c])
    const placeholders = cols.map((_, i) => `$${i + 1}`)
    const { rows } = await db.query(
      `INSERT INTO songs (${cols.join(',')}) VALUES (${placeholders.join(',')}) RETURNING *`,
      values
    )
    const actor = oplog.actorOf(request)
    oplog.log({ actorId: actor.actorId, actorName: actor.actorName, action: 'create_song', target: rows[0].title, meta: { songId: rows[0].id } })
    return reply.send(fastify.ok(rows[0]))
  })

  fastify.mutate('/songs/:id', { preHandler: fastify.requireAdmin }, async (request, reply) => {
    const id = pickInt(request.params.id)
    if (!id) throw E.VALIDATION('id 无效')
    const payload = sanitizeSong(request.body || {}, true)
    const cols = Object.keys(payload)
    const values = cols.map((c) => payload[c])
    values.push(id)
    const sets = cols.map((c, i) => `${c} = $${i + 1}`)
    const { rows } = await db.query(
      `UPDATE songs SET ${sets.join(', ')} WHERE id = $${values.length} RETURNING *`,
      values
    )
    if (!rows[0]) throw E.NOT_FOUND()
    const actor = oplog.actorOf(request)
    oplog.log({ actorId: actor.actorId, actorName: actor.actorName, action: 'update_song', target: rows[0].title, meta: { songId: id } })
    return reply.send(fastify.ok(rows[0]))
  })

  fastify.delete('/songs/:id', { preHandler: fastify.requireAdmin }, async (request, reply) => {
    const id = pickInt(request.params.id)
    if (!id) throw E.VALIDATION('id 无效')
    const { rows } = await db.query('DELETE FROM songs WHERE id = $1 RETURNING id, title', [id])
    if (!rows[0]) throw E.NOT_FOUND()
    const actor = oplog.actorOf(request)
    oplog.log({ actorId: actor.actorId, actorName: actor.actorName, action: 'delete_song', target: rows[0].title, meta: { songId: id } })
    return reply.send(fastify.ok(rows[0]))
  })
}
