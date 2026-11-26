// 皮肤/主题管理：多套配色，存本地，切换即时生效
const THEMES = [
  {
    key: 'dark',
    label: '夜幕红',
    className: '',
    // 系统级颜色（背景/导航栏），与 app.wxss 里 page 选择器变量保持一致
    bg: '#100d12',
    navBg: '#100d12',
    navText: 'white',
  },
  {
    key: 'light',
    label: '清亮白',
    className: 'theme-light',
    bg: '#f6f5f9',
    navBg: '#f6f5f9',
    navText: 'black',
  },
  {
    key: 'warm',
    label: '暖橙',
    className: 'theme-warm',
    bg: '#191310',
    navBg: '#191310',
    navText: 'white',
  },
  {
    key: 'blue',
    label: '墨蓝',
    className: 'theme-blue',
    bg: '#0d1117',
    navBg: '#0d1117',
    navText: 'white',
  },
]

const STORAGE_KEY = 'karaoke_theme'

function getTheme() {
  try {
    const saved = wx.getStorageSync(STORAGE_KEY)
    const found = THEMES.find((t) => t.key === saved)
    return found || THEMES[0]
  } catch (e) {
    return THEMES[0]
  }
}

function setTheme(key) {
  const theme = THEMES.find((t) => t.key === key)
  if (!theme) return getTheme()
  try {
    wx.setStorageSync(STORAGE_KEY, theme.key)
  } catch (e) {}
  return theme
}

// 设置系统级 UI：页面背景色 + 导航栏颜色。
// 这些区域不吃 CSS 变量，必须用 API 动态改。
function applySystemUI(theme) {
  try {
    wx.setBackgroundColor({ backgroundColor: theme.bg, backgroundColorTop: theme.bg, backgroundColorBottom: theme.bg })
  } catch (e) {}
  try {
    wx.setNavigationBarColor({ frontColor: theme.navText === 'black' ? '#000000' : '#ffffff', backgroundColor: theme.navBg })
  } catch (e) {}
}

// 切换主题（用户点选皮肤时调用）：写存储 + 改当前页 + 改系统 UI
function switchTheme(key) {
  const theme = setTheme(key)
  applyToCurrentPage(theme)
  applySystemUI(theme)
  return theme
}

function applyToCurrentPage(theme) {
  const pages = getCurrentPages()
  const top = pages[pages.length - 1]
  if (top) top.setData({ themeClass: theme.className })
}

// 在页面 onShow 里调用，把主题 class 注入页面 data，并同步系统 UI
function applyTo(page) {
  const theme = getTheme()
  if (page) page.setData({ themeClass: theme.className })
  applySystemUI(theme)
  return theme
}

// 兼容旧的 applyTheme 命名
function applyTheme() {
  const theme = getTheme()
  applyToCurrentPage(theme)
  applySystemUI(theme)
  return theme
}

module.exports = { THEMES, getTheme, setTheme, applyTheme, applyTo, switchTheme }
