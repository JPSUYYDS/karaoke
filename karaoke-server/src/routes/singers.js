'use strict'

const db = require('../db')
const singer = require('../singer')
const oplog = require('../logger')
const { E } = require('../errors')

function pickInt(value) {
  const n = Number(value)
  return Number.isInteger(n) && n > 0 ? n : null
}

function pickText(value, max) {
  const text = String(value || '').trim()
  return text ? text.slice(0, max || 80) : ''
}

module.exports = async function singerRoutes(fastify) {
  // ---------- 用户端：可点名的歌手 ----------
  fastify.get('/singers', async (request, reply) => {
    const rows = await singer.listSingers(request.query && request.query.limit)
    return reply.send(
      fastify.ok(
        rows.map((row) => ({
          ownerId: row.owner_id,
          nickname: row.nickname || '歌手',
          avatarUrl: row.avatar_url || '',
          songCount: row.song_count,
        }))
      )
    )
  })

  // 歌手歌单（公开，用户点歌前可以看看这位歌手会唱什么）
  fastify.get('/singers/:id/songs', async (request, reply) => {
    const id = pickText(request.params.id, 64)
    if (!id) throw E.VALIDATION('歌手 id 无效')
    const keyword = pickText(request.query && request.query.keyword, 40)
    const limit = Math.min(pickInt(request.query && request.query.limit) || 120, 300)

    const { rows: profRows } = await db.query(
      `SELECT owner_id, nickname, avatar_url, role, banned FROM user_profiles WHERE owner_id = $1`,
      [id]
    )
    const profile = profRows[0]
    if (!profile || profile.role !== 'admin') throw E.SINGER_NOT_FOUND()

    const params = [id]
    let where = ''
    if (keyword) {
      params.push(`%${keyword}%`)
      where = `AND (title ILIKE $${params.length} OR artist ILIKE $${params.length})`
    }
    params.push(limit)
    const { rows } = await db.query(
      `SELECT id, song_id, source_id, title, artist, created_at
       FROM singer_songs WHERE singer_id = $1 ${where}
       ORDER BY created_at DESC, id DESC LIMIT $${params.length}`,
      params
    )
    const { rows: countRows } = await db.query(
      'SELECT count(*)::int AS count FROM singer_songs WHERE singer_id = $1',
      [id]
    )
    return reply.send(
      fastify.ok({
        singer: {
          ownerId: profile.owner_id,
          nickname: profile.nickname || '歌手',
          avatarUrl: profile.avatar_url || '',
          songCount: countRows[0].count,
        },
        songs: rows,
      })
    )
  })

  // 是否会唱：点歌前预判（真正判定在点歌接口里做，这里只用于界面提示）
  fastify.get('/singers/:id/check', async (request, reply) => {
    const id = pickText(request.params.id, 64)
    if (!id) throw E.VALIDATION('歌手 id 无效')
    const query = request.query || {}
    const known = await singer.knows(db, id, {
      songId: pickInt(query.songId),
      sourceId: pickText(query.sourceId, 32),
      title: pickText(query.title, 80),
      artist: pickText(query.artist, 80),
    })
    return reply.send(fastify.ok({ singerId: id, known: known }))
  })

  // ---------- 歌手本人维护歌单 ----------

  fastify.get('/singers/me/songs', { preHandler: fastify.requireAdmin }, async (request, reply) => {
    const keyword = pickText(request.query && request.query.keyword, 40)
    const limit = Math.min(pickInt(request.query && request.query.limit) || 200, 500)
    const params = [request.openid]
    let where = ''
    if (keyword) {
      params.push(`%${keyword}%`)
      where = `AND (title ILIKE $${params.length} OR artist ILIKE $${params.length})`
    }
    params.push(limit)
    const { rows } = await db.query(
      `SELECT id, song_id, source_id, title, artist, created_at
       FROM singer_songs WHERE singer_id = $1 ${where}
       ORDER BY created_at DESC, id DESC LIMIT $${params.length}`,
      params
    )
    const { rows: countRows } = await db.query(
      'SELECT count(*)::int AS count FROM singer_songs WHERE singer_id = $1',
      [request.openid]
    )
    return reply.send(fastify.ok({ songs: rows, total: countRows[0].count }))
  })

  // 添加：支持单首 {title, artist, songId, sourceId}，也支持批量 {items: [...]}
  fastify.post('/singers/me/songs', { preHandler: fastify.requireAdmin }, async (request, reply) => {
    const body = request.body || {}
    const items = Array.isArray(body.items) ? body.items.slice(0, 300) : [body]
    if (items.length === 0) throw E.VALIDATION('没有要添加的歌曲')

    const result = await db.tx(async (client) => {
      let added = 0
      let duplicated = 0
      const songs = []
      await singer.assertCapacity(client, request.openid, items.length)
      for (const item of items) {
        const out = await singer.addSong(client, request.openid, {
          songId: pickInt(item.songId || item.song_id),
          sourceId: pickText(item.sourceId || item.source_id, 32),
          title: pickText(item.title, 80),
          artist: pickText(item.artist, 80),
        })
        if (out.added) added += 1
        else duplicated += 1
        if (out.song) songs.push(out.song)
      }
      return { added, duplicated, songs }
    })

    const { rows: countRows } = await db.query(
      'SELECT count(*)::int AS count FROM singer_songs WHERE singer_id = $1',
      [request.openid]
    )
    if (result.added > 0) {
      const actor = oplog.actorOf(request)
      const names = result.songs.map((s) => s.title).join('、')
      oplog.log({ actorId: actor.actorId, actorName: actor.actorName, action: 'add_singer_song', target: names, detail: `新增 ${result.added} 首`, meta: { count: result.added } })
    }
    return reply.send(fastify.ok({ ...result, total: countRows[0].count }))
  })

  fastify.delete(
    '/singers/me/songs/:id',
    { preHandler: fastify.requireAdmin },
    async (request, reply) => {
      const id = pickInt(request.params.id)
      if (!id) throw E.VALIDATION('id 无效')
      const { rows } = await db.query(
        'DELETE FROM singer_songs WHERE id = $1 AND singer_id = $2 RETURNING id, title',
        [id, request.openid]
      )
      if (!rows[0]) throw E.NOT_FOUND()
      const actor = oplog.actorOf(request)
      oplog.log({ actorId: actor.actorId, actorName: actor.actorName, action: 'remove_singer_song', target: rows[0].title })
      return reply.send(fastify.ok(rows[0]))
    }
  )

  // 清空自己的歌单（误导入时用得上）
  fastify.post(
    '/singers/me/songs/clear',
    { preHandler: fastify.requireAdmin },
    async (request, reply) => {
      const { rows } = await db.query('DELETE FROM singer_songs WHERE singer_id = $1 RETURNING id', [
        request.openid,
      ])
      const actor = oplog.actorOf(request)
      oplog.log({ actorId: actor.actorId, actorName: actor.actorName, action: 'clear_singer_song', detail: `清空 ${rows.length} 首`, meta: { count: rows.length } })
      return reply.send(fastify.ok({ removed: rows.length }))
    }
  )

  // 我的歌单概况（管理台首页用）
  fastify.get('/singers/me', { preHandler: fastify.requireAdmin }, async (request, reply) => {
    const total = await singer.countSongs(db, request.openid)
    return reply.send(
      fastify.ok({
        ownerId: request.openid,
        nickname: (request.profile && request.profile.nickname) || '',
        total,
      })
    )
  })
}
