'use strict'

/**
 * 歌手与「会唱歌单」。
 *
 * 歌手 = role = 'admin' 的用户（现场驻场歌手同时也是管理台操作员）。
 * 每个歌手维护一份自己的曲目库 singer_songs，用户点歌时可以指定谁来唱；
 * 指定的歌手如果没收录这首歌，服务端返回 SINGER_NOT_READY，由前端提示
 * 「XX 还未收录这首歌，是否继续点歌」，用户坚持时带 force 重提。
 *
 * 匹配规则（从严格到宽松）：
 *   1. 同一首曲库歌（song_id 相同）
 *   2. 同一首在线歌（source_id 相同）
 *   3. 归一化「歌名|歌手」完全一致
 *   4. 归一化歌名一致（歌手写法有出入，如 "周杰伦" vs "周杰伦/Jay Chou"）
 */

const db = require('./db')
const { E } = require('./errors')

const MAX_SONGS_PER_SINGER = 3000

/**
 * 归一化：去空白、全角转半角、去掉括号补充说明（Live / 伴奏 / 现场版）、去掉常见标点，
 * 统一小写。目的是让「后来（Live）」和「后来」判成同一首。
 */
function normalizeText(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[（(【[].*?[）)】\]]/g, '')
    .replace(/\s+/g, '')
    .replace(/[·・.,，、\-_/\\'"“”‘’!！?？:：;；&+]/g, '')
    .trim()
}

function normalizeTitle(title) {
  return normalizeText(title)
}

function songKey(title, artist) {
  return normalizeText(title) + '|' + normalizeText(artist)
}

/** 校验并取出歌手档案（必须是管理员且未被封禁） */
async function resolveSinger(client, singerId) {
  const id = String(singerId || '').trim()
  if (!id) return null
  const { rows } = await client.query(
    `SELECT owner_id, nickname, avatar_url, role, banned FROM user_profiles WHERE owner_id = $1`,
    [id]
  )
  const profile = rows[0]
  if (!profile || profile.role !== 'admin' || profile.banned) {
    throw E.SINGER_NOT_FOUND()
  }
  return profile
}

/** 补全歌曲信息：只给了 songId / sourceId 时，把歌名歌手取出来 */
async function fillSongRef(client, ref) {
  const out = {
    songId: ref.songId || null,
    sourceId: ref.sourceId ? String(ref.sourceId) : null,
    title: String(ref.title || '').trim(),
    artist: String(ref.artist || '').trim(),
  }
  if (out.songId && (!out.title || !out.artist)) {
    const { rows } = await client.query('SELECT title, artist FROM songs WHERE id = $1', [out.songId])
    if (rows[0]) {
      out.title = out.title || rows[0].title || ''
      out.artist = out.artist || rows[0].artist || ''
    }
  }
  return out
}

/** 这首歌在不在该歌手的歌单里 */
async function knows(client, singerId, ref) {
  const song = await fillSongRef(client, ref)
  if (!song.songId && !song.sourceId && !song.title) return true // 没信息就不拦

  const clauses = []
  const params = [String(singerId)]

  if (song.songId) {
    params.push(song.songId)
    clauses.push(`song_id = $${params.length}`)
  }
  if (song.sourceId) {
    params.push(song.sourceId)
    clauses.push(`source_id = $${params.length}`)
  }
  if (song.title) {
    params.push(songKey(song.title, song.artist))
    clauses.push(`song_key = $${params.length}`)
    params.push(normalizeTitle(song.title))
    clauses.push(`norm_title = $${params.length}`)
  }

  const { rows } = await client.query(
    `SELECT 1 FROM singer_songs
     WHERE singer_id = $1 AND (${clauses.join(' OR ')})
     LIMIT 1`,
    params
  )
  return rows.length > 0
}

/** 把一首歌加进歌手歌单（幂等：已收录就直接返回原记录） */
async function addSong(client, singerId, ref) {
  const song = await fillSongRef(client, ref)
  if (!song.title) throw E.VALIDATION('歌名不能为空')

  const key = songKey(song.title, song.artist)
  const { rows } = await client.query(
    `INSERT INTO singer_songs (singer_id, song_id, source_id, title, artist, song_key, norm_title)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (singer_id, song_key) DO NOTHING
     RETURNING *`,
    [
      String(singerId),
      song.songId,
      song.sourceId,
      song.title.slice(0, 80),
      song.artist ? song.artist.slice(0, 80) : null,
      key,
      normalizeTitle(song.title).slice(0, 80),
    ]
  )
  if (rows[0]) return { song: rows[0], added: true }

  const { rows: exist } = await client.query(
    'SELECT * FROM singer_songs WHERE singer_id = $1 AND song_key = $2',
    [String(singerId), key]
  )
  return { song: exist[0] || null, added: false }
}

/** 歌单条数（超上限时拒绝继续添加） */
async function countSongs(client, singerId) {
  const { rows } = await client.query(
    'SELECT count(*)::int AS count FROM singer_songs WHERE singer_id = $1',
    [String(singerId)]
  )
  return rows[0].count
}

async function assertCapacity(client, singerId, adding) {
  const current = await countSongs(client, singerId)
  if (current + adding > MAX_SONGS_PER_SINGER) {
    throw E.VALIDATION(`歌单最多 ${MAX_SONGS_PER_SINGER} 首，请先清理一些`)
  }
}

/** 可被点名的歌手列表（管理员且未封禁） */
async function listSingers(limit) {
  const { rows } = await db.query(
    `SELECT p.owner_id, p.nickname, p.avatar_url,
            COALESCE(count(s.id), 0)::int AS song_count
     FROM user_profiles p
     LEFT JOIN singer_songs s ON s.singer_id = p.owner_id
     WHERE p.role = 'admin' AND p.banned = false
     GROUP BY p.owner_id, p.nickname, p.avatar_url, p.last_login_at
     ORDER BY song_count DESC, p.last_login_at DESC NULLS LAST
     LIMIT $1`,
    [Math.min(Number(limit) || 50, 100)]
  )
  return rows
}

module.exports = {
  MAX_SONGS_PER_SINGER,
  normalizeText,
  normalizeTitle,
  songKey,
  resolveSinger,
  fillSongRef,
  knows,
  addSong,
  countSongs,
  assertCapacity,
  listSingers,
}
