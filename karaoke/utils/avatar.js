const { api } = require('./api')

// base64 长度上限：服务端限制原图 1MB，base64 后约 1.37MB，这里留点余量
const MAX_B64_LEN = 1200 * 1000

function readBase64(filePath) {
  return new Promise(function (resolve, reject) {
    wx.getFileSystemManager().readFile({
      filePath: filePath,
      encoding: 'base64',
      success: function (res) {
        resolve(res.data)
      },
      fail: reject,
    })
  })
}

function compressImage(filePath) {
  return new Promise(function (resolve, reject) {
    wx.compressImage({
      src: filePath,
      quality: 70,
      success: function (res) {
        resolve(res.tempFilePath)
      },
      fail: reject,
    })
  })
}

/**
 * 选好的本地头像 → 上传到服务器，返回 { ok, url: '/uploads/xxx.png' }
 * 大图先压一版再传（微信头像原图常常好几 MB）
 */
async function uploadAvatarFile(filePath) {
  let b64 = ''
  try {
    b64 = await readBase64(filePath)
  } catch (err) {
    return { ok: false, message: '读取图片失败，请重试' }
  }

  if (b64.length > MAX_B64_LEN) {
    try {
      b64 = await readBase64(await compressImage(filePath))
    } catch (err) {
      /* 压缩失败就按原图试，服务端会兜底报错 */
    }
  }
  if (!b64 || b64.length > MAX_B64_LEN) {
    return { ok: false, message: '图片太大了，请换一张' }
  }

  const res = await api.uploadAvatar(b64)
  if (!res.ok || !res.data || !res.data.url) {
    return { ok: false, message: res.message || '头像上传失败' }
  }
  return { ok: true, url: res.data.url }
}

module.exports = { uploadAvatarFile, readBase64, compressImage }
