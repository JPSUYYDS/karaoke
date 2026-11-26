-- 爱乐之朋 · 点歌小程序 数据库结构
-- PostgreSQL 13+ ，可重复执行

CREATE TABLE IF NOT EXISTS user_profiles (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id     TEXT NOT NULL UNIQUE,                      -- 微信 openid
  nickname     TEXT,
  avatar_url   TEXT,
  role         TEXT NOT NULL DEFAULT 'user',              -- user | admin
  daily_quota  INTEGER NOT NULL DEFAULT 5,
  banned       BOOLEAN NOT NULL DEFAULT false,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at TIMESTAMPTZ,
  CONSTRAINT user_profiles_role_check CHECK (role IN ('user', 'admin')),
  CONSTRAINT user_profiles_quota_check CHECK (daily_quota >= 0)
);

CREATE TABLE IF NOT EXISTS songs (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  title      TEXT NOT NULL,
  artist     TEXT,
  category   TEXT,
  duration   INTEGER NOT NULL DEFAULT 240,
  status     INTEGER NOT NULL DEFAULT 1,                  -- 1 上架 / 0 下架
  play_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT songs_status_check CHECK (status IN (0, 1))
);

-- 歌手曲目库：管理员（驻场歌手）标记「自己会唱」的歌
-- 在线曲库的歌不在 songs 表里，所以同时存 song_id / source_id / 文字快照，
-- 判定时优先精确命中，匹配不到再按规范化歌名兜底（见 src/singer.js）
CREATE TABLE IF NOT EXISTS singer_songs (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  singer_id  TEXT NOT NULL,                               -- 歌手 openid（role = admin）
  song_id    BIGINT REFERENCES songs(id) ON DELETE SET NULL,
  source_id  TEXT,                                        -- 在线曲库 id（网易云）
  title      TEXT NOT NULL,
  artist     TEXT,
  song_key   TEXT NOT NULL,                               -- 归一化「歌名|歌手」，去重与精确匹配用
  norm_title TEXT NOT NULL,                               -- 只用归一化歌名，兜底匹配用
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT singer_songs_unique UNIQUE (singer_id, song_key)
);

CREATE TABLE IF NOT EXISTS queue_items (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  song_id     BIGINT REFERENCES songs(id) ON DELETE SET NULL,
  title       TEXT NOT NULL,
  artist      TEXT,
  owner_id    TEXT NOT NULL,
  owner_name  TEXT,
  status      TEXT NOT NULL DEFAULT 'waiting',            -- waiting | singing | done | cancelled
  remark      TEXT,
  is_manual   BOOLEAN NOT NULL DEFAULT false,             -- true = 用户手动输入的歌（无 song_id）
  source_id   TEXT,                                       -- 在线曲库歌曲 id（网易云），取歌词用
  singer_id   TEXT,                                       -- 用户指定的演唱歌手（管理员 openid），NULL = 不指定
  singer_name TEXT,                                       -- 歌手昵称快照（歌手下一次改名前也看得懂）
  singer_missing BOOLEAN NOT NULL DEFAULT false,           -- true = 该歌手歌单没收录，用户仍坚持点
  paid_fen    INTEGER NOT NULL DEFAULT 0,                 -- 这一首实际支付了多少分（0 = 免费额度内）
  priority    INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at  TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  CONSTRAINT queue_items_status_check CHECK (status IN ('waiting', 'singing', 'done', 'cancelled'))
);

CREATE TABLE IF NOT EXISTS app_settings (
  id              INTEGER PRIMARY KEY DEFAULT 1,
  singing_enabled BOOLEAN NOT NULL DEFAULT true,
  queue_limit     INTEGER NOT NULL DEFAULT 20,
  notice          TEXT,
  -- 收费模式：false = 免费模式（沿用每人每日额度）；true = 每日前 free_quota 首免费，之后按 price_fen 收费
  pay_enabled     BOOLEAN NOT NULL DEFAULT false,
  price_fen       INTEGER NOT NULL DEFAULT 0,          -- 超出免费额度后每首单价，单位：分
  free_quota      INTEGER NOT NULL DEFAULT 2,          -- 收费模式下每人每日免费首数
  -- 打赏码（个人微信二维码 / 收款码），存 /uploads/xxx 相对路径，空 = 未设置
  tip_wechat_qrcode TEXT,
  tip_pay_qrcode    TEXT,
  -- 全局默认每日点歌额度：新用户建档时用它，超级管理员可在用户页统一覆盖
  default_quota     INTEGER NOT NULL DEFAULT 5,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT app_settings_single_row CHECK (id = 1)
);

-- 支付订单：一笔订单对应一次「付费点歌」，支付成功后由服务端入队
CREATE TABLE IF NOT EXISTS pay_orders (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  out_trade_no   TEXT NOT NULL UNIQUE,                  -- 商户订单号（自己生成）
  owner_id       TEXT NOT NULL,                         -- 微信 openid
  amount_fen     INTEGER NOT NULL,                      -- 金额（分）
  status         TEXT NOT NULL DEFAULT 'pending',       -- pending | paid | closed | failed
  payload        JSONB NOT NULL DEFAULT '{}'::jsonb,    -- 待入队的点歌参数
  transaction_id TEXT,                                  -- 微信支付订单号
  queue_item_id  BIGINT,                                -- 支付成功后入队的那条记录的 id
  paid_at        TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT pay_orders_status_check CHECK (status IN ('pending', 'paid', 'closed', 'failed')),
  CONSTRAINT pay_orders_amount_check CHECK (amount_fen > 0)
);

-- 操作日志：记录所有用户的动作（点歌、取消、切歌、删歌、加/移除管理员、限制点歌、
-- 置顶、公告编辑、歌单增删等），超管可在管理台查询 / 筛选 / 搜索。
CREATE TABLE IF NOT EXISTS operation_logs (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id    TEXT,                                      -- 操作人 openid（可空：系统/匿名）
  actor_name  TEXT,                                      -- 操作人昵称快照
  action      TEXT NOT NULL,                             -- 动作标识：enqueue / cancel / delete_song ...
  target      TEXT,                                      -- 作用对象描述（歌名 / 用户名 / 歌曲 id 等）
  detail      TEXT,                                      -- 补充说明
  meta        JSONB NOT NULL DEFAULT '{}'::jsonb,        -- 结构化信息（歌名、目标 id 等，便于筛选）
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 注意：索引不写在本文件里，全部放在 db/indexes.sql。
--
-- 原因（真实事故）：本文件曾经把 `CREATE INDEX ... ON queue_items (singer_id)`
-- 放在末尾。老库的 queue_items 还没有 singer_id 列，建索引直接报 42703，
-- 而 pg 一次执行多语句是隐式事务——一条失败整个文件回滚。当年「先执行
-- schema.sql 再补列」的顺序下，补列永远轮不到执行，服务却照常启动，
-- 表现为所有队列接口 500：column q.singer_id does not exist。
--
-- 现在的约定：本文件只管「表 + 约束」，索引单独成文件，在补列之后执行。
-- 新增字段时记得同步 src/schema-guard.js 的 COLUMNS 清单。
