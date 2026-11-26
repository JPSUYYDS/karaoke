-- 初始数据：全局设置 + 20 首预置曲目
-- 幂等：曲库已有数据时不会重复插入

INSERT INTO app_settings (id, singing_enabled, queue_limit, notice)
VALUES (1, true, 20, '欢迎光临，今晚的舞台属于你')
ON CONFLICT (id) DO NOTHING;

INSERT INTO songs (title, artist, category, duration, play_count)
SELECT v.title, v.artist, v.category, v.duration, v.play_count
FROM (VALUES
  ('晴天',            '周杰伦',        '流行', 269, 128),
  ('海阔天空',        'Beyond',        '摇滚', 326,  97),
  ('小幸运',          '田馥甄',        '流行', 268,  86),
  ('起风了',          '买辣椒也用券',  '流行', 325,  74),
  ('七里香',          '周杰伦',        '流行', 299,  65),
  ('后来',            '刘若英',        '经典', 330,  58),
  ('孤勇者',          '陈奕迅',        '流行', 260,  52),
  ('十年',            '陈奕迅',        '经典', 205,  47),
  ('演员',            '薛之谦',        '流行', 265,  41),
  ('稻香',            '周杰伦',        '流行', 223,  38),
  ('忽然之间',        '莫文蔚',        '经典', 246,  33),
  ('光年之外',        '邓紫棋',        '流行', 235,  29),
  ('平凡之路',        '朴树',          '民谣', 302,  26),
  ('成都',            '赵雷',          '民谣', 328,  22),
  ('情非得已',        '庾澄庆',        '经典', 268,  19),
  ('江南',            '林俊杰',        '流行', 250,  16),
  ('爱你',            '王心凌',        '流行', 212,  13),
  ('倒带',            '蔡依林',        '流行', 245,  11),
  ('朋友',            '周华健',        '合唱', 258,   9),
  ('海阔天空(现场版)', 'Beyond',       '摇滚', 341,   7)
) AS v(title, artist, category, duration, play_count)
WHERE NOT EXISTS (SELECT 1 FROM songs);
