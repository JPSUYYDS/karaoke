'use strict'

/**
 * 业务错误。
 * code 沿用小程序侧已有的错误码，前端据此显示中文提示，不需要改文案表。
 */
class ApiError extends Error {
  constructor(code, status = 400, detail) {
    super(code)
    this.name = 'ApiError'
    this.code = code
    this.status = status
    this.detail = detail
  }
}

const E = {
  NOT_AUTHENTICATED: () => new ApiError('NOT_AUTHENTICATED', 401),
  FORBIDDEN: () => new ApiError('FORBIDDEN', 403),
  BANNED: () => new ApiError('BANNED', 403),
  NO_PROFILE: () => new ApiError('NO_PROFILE', 401),
  CLOSED: () => new ApiError('CLOSED', 409),
  QUEUE_FULL: () => new ApiError('QUEUE_FULL', 409),
  QUOTA_EXCEEDED: () => new ApiError('QUOTA_EXCEEDED', 409),
  SONG_UNAVAILABLE: () => new ApiError('SONG_UNAVAILABLE', 404),
  SINGER_NOT_FOUND: () => new ApiError('SINGER_NOT_FOUND', 404),
  // 指定歌手的歌单里没有这首歌：前端据此弹「是否继续点歌」，用户确认后带 force 重提
  SINGER_NOT_READY: (detail) => new ApiError('SINGER_NOT_READY', 409, detail),
  NOT_FOUND: () => new ApiError('NOT_FOUND', 404),
  // 该账号由 .env 的 ADMIN_OPENIDS 强制指定为管理员，界面上降级后下次登录会被改回来
  ROLE_LOCKED: (detail) => new ApiError('ROLE_LOCKED', 409, detail),
  // 目标是超级管理员：任何人都不能在界面上改它（权限来自环境变量，数据库只是缓存）
  PROTECTED: (detail) => new ApiError('PROTECTED', 403, detail),
  VALIDATION: (detail) => new ApiError('VALIDATION', 400, detail),
  WECHAT_LOGIN_FAILED: (detail) => new ApiError('WECHAT_LOGIN_FAILED', 401, detail),
  UPSTREAM_SEARCH_FAILED: (detail) => new ApiError('UPSTREAM_SEARCH_FAILED', 502, detail),
  LYRIC_UNAVAILABLE: (detail) => new ApiError('LYRIC_UNAVAILABLE', 502, detail),
  PAY_NOT_CONFIGURED: (detail) => new ApiError('PAY_NOT_CONFIGURED', 503, detail),
  PAY_FAILED: (detail) => new ApiError('PAY_FAILED', 502, detail),
  PAY_PENDING: (detail) => new ApiError('PAY_PENDING', 409, detail),
  SERVER_ERROR: (detail) => new ApiError('SERVER_ERROR', 500, detail),
}

module.exports = { ApiError, E }
