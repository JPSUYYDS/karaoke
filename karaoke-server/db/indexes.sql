-- 爱乐之朋 · 查询路径索引
--
-- 单独成文件，且必须在 db/schema.sql 建表 + COLUMNS 补列「之后」执行。
-- 这里的索引会引用新增字段（如 queue_items.singer_id），如果表还是老的、
-- 列没补上，建索引会报 42703 并连带整个文件回滚。
-- 执行顺序由 src/schema-guard.js 的 applySchema() 统一保证。

CREATE INDEX IF NOT EXISTS idx_songs_status_play      ON songs (status, play_count DESC, id);
CREATE INDEX IF NOT EXISTS idx_songs_title            ON songs (lower(title));
CREATE INDEX IF NOT EXISTS idx_queue_status_rank      ON queue_items (status, priority DESC, created_at ASC, id);
CREATE INDEX IF NOT EXISTS idx_queue_owner            ON queue_items (owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_queue_singer           ON queue_items (singer_id);
CREATE INDEX IF NOT EXISTS idx_profiles_owner         ON user_profiles (owner_id);
CREATE INDEX IF NOT EXISTS idx_pay_orders_owner       ON pay_orders (owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pay_orders_status      ON pay_orders (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_singer_songs_singer    ON singer_songs (singer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_singer_songs_title     ON singer_songs (singer_id, norm_title);
CREATE INDEX IF NOT EXISTS idx_oplog_created          ON operation_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_oplog_action           ON operation_logs (action);
CREATE INDEX IF NOT EXISTS idx_oplog_actor            ON operation_logs (actor_id);
