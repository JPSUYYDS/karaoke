'use strict'

/**
 * 网易云公开接口封装（搜索 / 歌词）。
 * 只用到 web 端公开接口，不需要 key，也拿不到版权音频，只取文本。
 */

const SEARCH_URL = 'https://music.163.com/api/search/get/web'
const LYRIC_URL = 'https://music.163.com/api/song/lyric'
const TIMEOUT = 8000

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  Referer: 'https://music.163.com/',
  Cookie: 'os=pc; appver=8.9.70',
}

// 歌词基本不变，进程内缓存一份，省掉重复请求上游
const CACHE_TTL = 12 * 3600 * 1000
const CACHE_MAX = 300
const cache = new Map()

function cacheGet(key) {
  const hit = cache.get(key)
  if (!hit) return null
  if (Date.now() - hit.at > CACHE_TTL) {
    cache.delete(key)
    return null
  }
  return hit.data
}

function cacheSet(key, data) {
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value
    cache.delete(oldest)
  }
  cache.set(key, { at: Date.now(), data })
}

async function getJson(url) {
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(TIMEOUT) })
  if (!res.ok) throw new Error('HTTP ' + res.status)
  return res.json()
}

/** 关键词搜索，返回标准化结果 */
async function searchSongs(keyword, limit = 30) {
  const url =
    SEARCH_URL + '?s=' + encodeURIComponent(keyword) + '&type=1&limit=' + limit + '&offset=0'
  const payload = await getJson(url)
  const songs = (payload && payload.result && payload.result.songs) || []
  return songs
    .map((s) => ({
      source_id: String(s.id || ''),
      title: s.name,
      artist: (s.artists || []).map((a) => a.name).join('/') || '未知',
      duration: Math.round((s.duration || 0) / 1000) || 240,
    }))
    .filter((s) => s.title && s.source_id)
}

// 归一化：去掉空格、标点、括号等，减少「歌名对不上」造成的漏配
function norm(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[\s\-_/·,.、，。()（）[\]【】'"《》!?！？]/g, '')
}

/** 按歌名 + 歌手找最像的一首，返回网易云歌曲 id（找不到返回 null） */
async function findSongId(title, artist) {
  const keyword = [title, artist].filter(Boolean).join(' ').slice(0, 60)
  if (!keyword) return null
  const candidates = await searchSongs(keyword, 10)
  const nt = norm(title)
  const na = norm(artist)
  let best = null
  let bestScore = 0
  for (const c of candidates) {
    const ct = norm(c.title)
    let score = 0
    if (ct === nt) score += 100
    else if (ct && nt && (ct.includes(nt) || nt.includes(ct))) score += 50
    else continue // 歌名都不像，直接跳过
    const ca = norm(c.artist)
    if (na && ca && (ca.includes(na) || na.includes(ca))) score += 40
    if (score > bestScore) {
      bestScore = score
      best = c
    }
  }
  return best ? best.source_id : null
}

// [mm:ss.xx] / [mm:ss:xx] 都兼容，一行可带多个时间标签（副歌复用）
const TIME_TAG_ALL = /\[(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g

/** LRC 文本 → [{ t: 秒, text }]，按时间升序 */
function parseLrc(text) {
  const rows = []
  if (!text) return rows
  for (const rawLine of String(text).split('\n')) {
    const line = rawLine.trim()
    if (!line) continue
    const times = []
    TIME_TAG_ALL.lastIndex = 0
    let m
    while ((m = TIME_TAG_ALL.exec(line)) !== null) {
      const min = Number(m[1])
      const sec = Number(m[2])
      const frac = m[3] ? Number('0.' + m[3]) : 0
      times.push(min * 60 + sec + frac)
    }
    if (!times.length) continue
    const content = line.replace(/\[(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g, '').trim()
    if (!content) continue
    for (const t of times) rows.push({ t: Math.round(t * 100) / 100, text: content })
  }
  return rows.sort((a, b) => a.t - b.t)
}

/** 把翻译按时间点合并到原文行上（译文可选） */
function mergeTranslation(rows, translations) {
  if (!translations.length) return rows
  const map = new Map()
  for (const row of translations) map.set(row.t, row.text)
  return rows.map((row) => {
    const tr = map.get(row.t)
    return tr && tr !== row.text ? { t: row.t, text: row.text, tr } : row
  })
}

// 开头那几行「作词 : 黄家驹 / 编曲 : xxx」不是唱的内容，投屏时抖出来很出戏，直接丢掉
const CREDIT_RE =
  /^(作词|作曲|编曲|制作人?|监制|出品|发行|录音|混音|母带|和声|吉他|贝斯|鼓|键盘|弦乐|企划|统筹|词|曲|OP|SP)\s*[:：]/i

function stripCredits(rows) {
  return rows.filter((row) => !CREDIT_RE.test(row.text))
}

/**
 * 取歌词。优先按网易云 id 直取，没有 id 就按歌名 + 歌手搜一版再取。
 * 返回 { id, title, artist, hasLyric, lines: [{t, text, tr?}] }
 */
async function getLyric({ id, title, artist }) {
  const qKey = 'q:' + norm(title) + '|' + norm(artist)
  const hit = (id && cacheGet('id:' + id)) || cacheGet(qKey)
  if (hit) return hit

  let songId = id || null
  if (!songId) songId = await findSongId(title, artist)
  if (!songId) {
    return { id: null, title, artist, hasLyric: false, lines: [] }
  }

  const payload = await getJson(
    LYRIC_URL + '?id=' + encodeURIComponent(songId) + '&lv=-1&kv=-1&tv=-1&os=pc'
  )
  const lrcText = (payload && payload.lrc && payload.lrc.lyric) || ''
  const trText = (payload && payload.tlyric && payload.tlyric.lyric) || ''
  const lines = stripCredits(mergeTranslation(parseLrc(lrcText), parseLrc(trText)))

  const data = {
    id: String(songId),
    title: title || '',
    artist: artist || '',
    hasLyric: lines.length > 0,
    lines,
  }
  cacheSet(qKey, data)
  cacheSet('id:' + songId, data)
  return data
}

module.exports = { searchSongs, getLyric, parseLrc }
