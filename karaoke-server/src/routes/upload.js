'use strict'

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const db = require('../db')
const { E } = require('../errors')

// 头像等文件存放目录。默认 /app/uploads（容器内），可用 UPLOAD_DIR 覆盖。
// 注意：该目录通常是宿主机 bind mount，镜像里的 chown 会被挂载覆盖，
// 宿主机目录属主必须是 uid 1000（node 用户），否则写入会 EACCES。
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, '..', '..', 'uploads')

// 允许的图片类型
const MIME_TYPES = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
}

// 单张头像上限（解码后的字节数）
const MAX_BYTES = 1024 * 1024

const PERM_HINT =
  '\n[upload] 宿主机执行以下命令修复权限后重试：\n' +
  '  sudo chown -R 1000:1000 "$DATA_DIR/uploads" && sudo chmod 755 "$DATA_DIR/uploads"\n' +
  '  或重新执行：bash deploy/init-data-dir.sh\n'

/** 建目录并探测可写性；不可写只告警，不阻塞启动 */
function ensureDir() {
  try {
    if (!fs.existsSync(UPLOAD_DIR)) {
      fs.mkdirSync(UPLOAD_DIR, { recursive: true })
    }
  } catch (err) {
    console.error(`[upload] 创建目录失败 ${UPLOAD_DIR}: ${err.code || err.message}${PERM_HINT}`)
    return
  }

  // 真正写一个探针文件，比 access(W_OK) 更可靠（能发现只读挂载）
  const probe = path.join(UPLOAD_DIR, `.probe-${process.pid}`)
  try {
    fs.writeFileSync(probe, 'ok')
    fs.unlinkSync(probe)
    console.log(`[upload] 上传目录可用：${UPLOAD_DIR}`)
  } catch (err) {
    console.error(`[upload] 上传目录不可写 ${UPLOAD_DIR}: ${err.code || err.message}${PERM_HINT}`)
  }
}

module.exports = async function uploadRoutes(fastify) {
  ensureDir()

  // 上传头像：接收 base64，写入磁盘，返回可访问的相对 URL
  // bodyLimit 单独放大：全局只有 256KB，而 1MB 图片转 base64 后约 1.37MB
  fastify.post(
    '/api/upload/avatar',
    { preHandler: fastify.authenticate, bodyLimit: 2 * 1024 * 1024 },
    async (request, reply) => {
      const body = request.body || {}
      const raw = body.data || body.base64 || ''
      if (typeof raw !== 'string' || raw.length < 32) {
        throw E.VALIDATION('图片数据为空')
      }

      // 解析 data URL 前缀（如 data:image/png;base64,xxx）
      let ext = 'png'
      let b64 = raw
      const m = raw.match(/^data:(image\/(png|jpe?g|webp|gif));base64,(.+)$/i)
      if (m) {
        ext = m[2].toLowerCase() === 'jpeg' ? 'jpg' : m[2].toLowerCase()
        b64 = m[3]
      }

      const buf = Buffer.from(b64, 'base64')
      // 头像限制 1MB 以内
      if (buf.length === 0 || buf.length > MAX_BYTES) {
        throw E.VALIDATION('图片大小需在 1MB 以内')
      }

      const owner = (request.profile && request.profile.owner_id) || 'anon'
      const name = `${crypto.createHash('md5').update(owner).digest('hex').slice(0, 8)}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}.${ext}`
      const filePath = path.join(UPLOAD_DIR, name)

      try {
        fs.mkdirSync(UPLOAD_DIR, { recursive: true })
        fs.writeFileSync(filePath, buf, { mode: 0o644 })
      } catch (err) {
        if (err.code === 'EACCES' || err.code === 'EPERM' || err.code === 'EROFS') {
          request.log.error({ err, filePath }, '上传目录不可写')
          throw E.SERVER_ERROR('服务器上传目录不可写，请联系管理员')
        }
        request.log.error({ err, filePath }, '写入头像失败')
        throw E.SERVER_ERROR('头像保存失败，请重试')
      }

      return reply.send(fastify.ok({ url: `/uploads/${name}` }))
    }
  )

  // 上传打赏码（个人微信二维码 / 收款码）：仅超级管理员，写入后直接落到 app_settings
  fastify.post(
    '/api/upload/tip-qrcode',
    { preHandler: fastify.requireSuperAdmin, bodyLimit: 2 * 1024 * 1024 },
    async (request, reply) => {
      const body = request.body || {}
      const kind = body.kind === 'pay' ? 'pay' : 'wechat'
      const raw = body.data || body.base64 || ''
      if (typeof raw !== 'string' || raw.length < 32) {
        throw E.VALIDATION('图片数据为空')
      }

      let ext = 'png'
      let b64 = raw
      const m = raw.match(/^data:(image\/(png|jpe?g|webp|gif));base64,(.+)$/i)
      if (m) {
        ext = m[2].toLowerCase() === 'jpeg' ? 'jpg' : m[2].toLowerCase()
        b64 = m[3]
      }

      const buf = Buffer.from(b64, 'base64')
      if (buf.length === 0 || buf.length > MAX_BYTES) {
        throw E.VALIDATION('图片大小需在 1MB 以内')
      }

      const name = `tip_${kind}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}.${ext}`
      const filePath = path.join(UPLOAD_DIR, name)
      try {
        fs.mkdirSync(UPLOAD_DIR, { recursive: true })
        fs.writeFileSync(filePath, buf, { mode: 0o644 })
      } catch (err) {
        if (err.code === 'EACCES' || err.code === 'EPERM' || err.code === 'EROFS') {
          throw E.SERVER_ERROR('服务器上传目录不可写，请联系管理员')
        }
        throw E.SERVER_ERROR('打赏码保存失败，请重试')
      }

      const column = kind === 'pay' ? 'tip_pay_qrcode' : 'tip_wechat_qrcode'
      await db.query(
        `UPDATE app_settings SET ${column} = $1, updated_at = now() WHERE id = 1`,
        [`/uploads/${name}`]
      )

      return reply.send(fastify.ok({ url: `/uploads/${name}` }))
    }
  )

  // 静态返回上传的图片
  fastify.get('/uploads/:file', async (request, reply) => {
    const file = String(request.params.file || '')
    // 防目录穿越：只允许纯文件名
    if (!/^[a-zA-Z0-9._-]+$/.test(file)) {
      return reply.status(404).send({ ok: false, code: 'NOT_FOUND', message: 'NOT_FOUND' })
    }
    const filePath = path.join(UPLOAD_DIR, file)
    if (!fs.existsSync(filePath)) {
      return reply.status(404).send({ ok: false, code: 'NOT_FOUND', message: 'NOT_FOUND' })
    }
    const ext = file.split('.').pop().toLowerCase()
    const type = MIME_TYPES[ext] || 'application/octet-stream'
    const data = fs.readFileSync(filePath)
    return reply
      .type(type)
      .header('Cache-Control', 'public, max-age=31536000, immutable')
      .send(data)
  })
}
