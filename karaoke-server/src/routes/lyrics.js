'use strict'

const netease = require('../netease')
const { E } = require('../errors')

module.exports = async function lyricsRoutes(fastify) {
  // 取歌词：优先用网易云歌曲 id，没有就按歌名 + 歌手自动匹配
  // GET /api/lyrics?title=海阔天空&artist=Beyond&id=346089
  fastify.get('/lyrics', async (request, reply) => {
    const query = request.query || {}
    const title = String(query.title || '').trim().slice(0, 80)
    const artist = String(query.artist || '').trim().slice(0, 80)
    const rawId = String(query.id || '').trim()
    const id = /^\d{1,20}$/.test(rawId) ? rawId : ''

    if (!title && !id) throw E.VALIDATION('缺少歌名')

    let data
    try {
      data = await netease.getLyric({ id, title, artist })
    } catch (err) {
      request.log.warn({ err, title, artist }, '歌词获取失败')
      throw E.LYRIC_UNAVAILABLE('歌词服务暂时不可用，稍后再试')
    }

    // 歌词基本不变，让中间层也能缓存一会儿
    return reply.header('Cache-Control', 'public, max-age=600').send(fastify.ok(data))
  })
}
