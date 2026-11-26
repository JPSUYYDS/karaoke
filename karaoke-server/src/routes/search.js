'use strict'

const db = require('../db')
const enqueue = require('../enqueue')
const netease = require('../netease')
const { E } = require('../errors')

function pickInt(value) {
  const n = Number(value)
  return Number.isInteger(n) && n > 0 ? n : null
}

/** 在线搜索：代理网易云，返回标准化结果（不落库，点歌时才落库） */
async function searchNetEase(keyword, limit) {
  try {
    return await netease.searchSongs(keyword, limit)
  } catch (err) {
    throw E.UPSTREAM_SEARCH_FAILED('在线曲库请求失败')
  }
}

module.exports = async function searchRoutes(fastify) {
  // 在线曲库搜索：搜不到本地时，前端调用这里
  fastify.get('/search/online', async (request, reply) => {
    const keyword = String(request.query && request.query.keyword || '').trim().slice(0, 40)
    if (!keyword) throw E.VALIDATION('关键词不能为空')
    const limit = Math.min(pickInt(request.query && request.query.limit) || 30, 50)
    const rows = await searchNetEase(keyword, limit)
    return reply.send(fastify.ok(rows))
  })

  // 手动点歌：用户自定义歌名（+可选歌手），纯免费模式直接入队
  fastify.post('/queue/manual', { preHandler: fastify.authenticate }, async (request, reply) => {
    const body = request.body || {}
    const title = String(body.title || '').trim().slice(0, 80)
    if (!title) throw E.VALIDATION('歌名不能为空')
    const artist = String(body.artist || '').trim().slice(0, 80) || null
    const remark = String(body.remark || '').trim().slice(0, 80) || null
    // 在线点歌时前端会带上网易云歌曲 id，取歌词时可直接命中，省一次搜索
    const rawSource = String(body.sourceId || body.source_id || '').trim()
    const sourceId = /^\d{1,20}$/.test(rawSource) ? rawSource : null
    const singerId = String(body.singerId || body.singer_id || '').trim().slice(0, 64) || null
    const force = body.force === true || body.force === 'true' || body.force === 1

    const result = await db.tx(async (client) => {
      const ctx = await enqueue.prepare(client, request.openid)

      const singerInfo = await enqueue.resolveRequestedSinger(client, {
        singerId,
        force,
        sourceId,
        title,
        artist,
      })

      return enqueue.enqueueFree(client, ctx, {
        songId: null,
        title,
        artist,
        remark,
        isManual: true,
        sourceId,
        singerId: singerInfo.singerId,
        singerName: singerInfo.singerName,
        singerMissing: singerInfo.singerMissing,
      })
    })

    return reply.send(fastify.ok(result))
  })
}
