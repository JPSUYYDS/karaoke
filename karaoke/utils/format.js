const COVER_COLORS = ['#ff3b5c', '#7b5cff', '#2ec4b6', '#ffb340', '#4d7cff', '#e05cff', '#ff7a45', '#31c48d']

function pad(value) {
  return value < 10 ? '0' + value : '' + value
}

function durationText(seconds) {
  const total = Number(seconds) || 0
  return Math.floor(total / 60) + ':' + pad(total % 60)
}

function clockText(iso) {
  if (!iso) return ''
  const date = new Date(iso)
  if (isNaN(date.getTime())) return ''
  return pad(date.getHours()) + ':' + pad(date.getMinutes())
}

// 带具体日期的时间：M月D日 HH:MM
function dateText(iso) {
  if (!iso) return ''
  const date = new Date(iso)
  if (isNaN(date.getTime())) return ''
  return (date.getMonth() + 1) + '月' + date.getDate() + '日 ' + clockText(iso)
}

function relativeText(iso) {
  if (!iso) return ''
  const date = new Date(iso)
  if (isNaN(date.getTime())) return ''
  const diff = Math.floor((Date.now() - date.getTime()) / 1000)
  if (diff < 60) return '刚刚'
  if (diff < 3600) return Math.floor(diff / 60) + ' 分钟前'
  if (diff < 86400) return Math.floor(diff / 3600) + ' 小时前'
  return clockText(iso)
}

function decorateSongs(rows) {
  return (rows || []).map(function (song, index) {
    const title = song.title || ''
    return {
      id: song.id,
      title: title,
      artist: song.artist || '未知',
      category: song.category || '其他',
      status: song.status,
      playCount: song.play_count || 0,
      durationText: durationText(song.duration),
      initial: title ? title.slice(0, 1) : '♪',
      coverColor: COVER_COLORS[(Number(song.id) || index) % COVER_COLORS.length],
      playText: (song.play_count || 0) + ' 次点唱',
    }
  })
}

module.exports = { durationText, clockText, dateText, relativeText, decorateSongs }
