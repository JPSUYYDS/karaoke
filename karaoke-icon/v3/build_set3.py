"""深灰极简乐器图标 v3c — 终版候选

改动：
  - 吉他改为电吉他轮廓：双角琴身 + 拾音器 + 细长琴颈，与提琴拉开区别
  - 麦克风声波外移、不再压住拾音头
  - 组合方案里音符放大并靠近主体
"""

import os
from PIL import Image, ImageDraw

S = 4
C = 1024 * S
BG = (255, 255, 255)
INK = (43, 43, 46)
MID = (120, 120, 126)
TARGET = 0.50


def K(v):
    return int(v * S)


def new_layer():
    return Image.new("RGBA", (C, C), (0, 0, 0, 0))


def finish(layer, name, out="set3"):
    crop = layer.crop(layer.getbbox())
    side = max(crop.width, crop.height)
    scale = (C * TARGET) / side
    nw, nh = int(crop.width * scale), int(crop.height * scale)
    crop = crop.resize((nw, nh), Image.LANCZOS)
    canvas = Image.new("RGB", (C, C), BG)
    canvas.paste(crop, ((C - nw) // 2, (C - nh) // 2), crop)
    base = canvas.resize((1024, 1024), Image.LANCZOS)
    os.makedirs(out, exist_ok=True)
    base.save(f"{out}/{name}-1024.png", "PNG", optimize=True)
    for s in (512, 144):
        base.resize((s, s), Image.LANCZOS).save(f"{out}/{name}-{s}.png", "PNG", optimize=True)
    return base


def piano():
    L = new_layer()
    d = ImageDraw.Draw(L)
    n, kw, gap, kh = 7, K(66), K(10), K(310)
    total = n * kw + (n - 1) * gap
    x0, y0 = (C - total) // 2, (C - kh) // 2
    for i in range(n):
        x = x0 + i * (kw + gap)
        d.rounded_rectangle([x, y0, x + kw, y0 + kh], radius=K(9), fill=INK)
    bw, bh = K(40), K(200)
    for i in (0, 1, 3, 4, 5):
        bx = x0 + i * (kw + gap) + kw + gap // 2
        d.rounded_rectangle([bx - bw // 2, y0, bx + bw // 2, y0 + bh], radius=K(7), fill=BG)
    return finish(L, "01-piano")


def guitar():
    """电吉他：双角琴身 + 拾音器 + 长琴颈"""
    L = new_layer()
    d = ImageDraw.Draw(L)
    cx = C // 2

    # 琴身：上下两个圆 + 中间矩形
    up = (cx, K(636), K(88))
    lo = (cx, K(742), K(112))
    for c in (up, lo):
        d.ellipse([c[0] - c[2], c[1] - c[2], c[0] + c[2], c[1] + c[2]], fill=INK)
    d.rectangle([cx - K(80), up[1], cx + K(80), lo[1]], fill=INK)

    # 腰身内凹
    for sign in (-1, 1):
        ex, er = cx + sign * K(108), K(48)
        d.ellipse([ex - er, K(700) - er, ex + er, K(700) + er], fill=BG)

    # 双角：上方两个凸起，中间挖 V
    for sign in (-1, 1):
        hx = cx + sign * K(66)
        d.ellipse([hx - K(30), K(556) - K(30), hx + K(30), K(556) + K(30)], fill=INK)
    d.polygon([(cx - K(38), K(586)), (cx + K(38), K(586)), (cx, K(536))], fill=BG)

    # 琴颈 + 琴头
    d.rectangle([cx - K(13), K(206), cx + K(13), K(600)], fill=INK)
    d.rounded_rectangle([cx - K(31), K(128), cx + K(31), K(212)], radius=K(12), fill=INK)
    for yy in (K(240), K(300), K(360)):
        d.line([(cx - K(13), yy), (cx + K(13), yy)], fill=BG, width=K(5))

    # 拾音器：两条横杠，电吉他的识别关键
    for yy in (K(700), K(752)):
        d.rounded_rectangle([cx - K(46), yy, cx + K(46), yy + K(16)], radius=K(7), fill=BG)

    return finish(L, "02-guitar")


def mic_wave():
    L = new_layer()
    d = ImageDraw.Draw(L)
    cx = C // 2
    top = K(210)
    cw, ch, gap = K(196), K(206), K(18)
    d.rounded_rectangle([cx - cw // 2, top, cx + cw // 2, top + ch], radius=cw // 2, fill=INK)
    d.rectangle([cx - cw // 2, top + ch - cw // 2, cx + cw // 2, top + ch], fill=INK)
    for i in range(3):
        yy = top + int(ch * (0.28 + 0.14 * i))
        d.line([(cx - int(cw * 0.32), yy), (cx + int(cw * 0.32), yy)], fill=BG, width=K(10))
    h0 = top + ch + gap
    ht, hb, hh = K(148), K(102), K(250)
    d.polygon([(cx - ht // 2, h0), (cx + ht // 2, h0),
               (cx + hb // 2, h0 + hh - K(24)), (cx - hb // 2, h0 + hh - K(24))], fill=INK)
    d.rounded_rectangle([cx - hb // 2, h0 + hh - K(48), cx + hb // 2, h0 + hh], radius=K(24), fill=INK)

    # 声波外移，起点避开拾音头
    ocx, ocy = cx + K(18), top + ch // 2 - K(10)
    for r in (K(168), K(228)):
        d.arc([ocx - r, ocy - r, ocx + r, ocy + r], start=-48, end=42, fill=INK, width=K(22))

    rot = L.rotate(-12, resample=Image.BICUBIC, center=(cx, K(470)))
    return finish(rot, "03-mic-wave")


def draw_note(d, hx, hy, s=1.0):
    """统一的八分音符造型：符头 + 符干 + 符尾。hx/hy 为符头中心。"""
    hw, hh = K(76 * s), K(54 * s)
    d.ellipse([hx - hw, hy - hh, hx + hw, hy + hh], fill=INK)
    sx = hx + hw - K(2 * s)
    sw = K(24 * s)
    top = hy - K(322 * s)
    d.rectangle([sx, top, sx + sw, hy], fill=INK)
    d.polygon([
        (sx, top),
        (sx + sw, top),
        (sx + K(126 * s), top + K(86 * s)),
        (sx + K(102 * s), top + K(108 * s)),
    ], fill=INK)
    return sx + sw  # 返回符干右侧，便于接声波


def note_wave():
    L = new_layer()
    d = ImageDraw.Draw(L)
    cx = C // 2
    sx = draw_note(d, cx - K(46), K(580), 1.0)
    ocx, ocy = sx, K(330)
    for r in (K(150), K(206)):
        d.arc([ocx - r, ocy - r, ocx + r, ocy + r], start=-40, end=40, fill=INK, width=K(22))
    return finish(L, "04-note-wave")


def vinyl():
    L = new_layer()
    d = ImageDraw.Draw(L)
    cx = cy = C // 2
    R = K(300)
    d.ellipse([cx - R, cy - R, cx + R, cy + R], outline=INK, width=K(30))
    for r in (K(232), K(196)):
        d.ellipse([cx - r, cy - r, cx + r, cy + r], outline=MID, width=K(7))
    rl = K(84)
    d.ellipse([cx - rl, cy - rl, cx + rl, cy + rl], fill=INK)
    rh = K(17)
    d.ellipse([cx - rh, cy - rh, cx + rh, cy + rh], fill=BG)
    px, py = cx + K(214), cy - K(214)
    hx, hy = cx + K(56), cy - K(56)
    d.line([(px, py), (hx, hy)], fill=INK, width=K(22))
    d.ellipse([px - K(30), py - K(30), px + K(30), py + K(30)], fill=INK)
    d.ellipse([hx - K(24), hy - K(24), hx + K(24), hy + K(24)], fill=INK)
    return finish(L, "05-vinyl")


def mic_note():
    """麦克风 + 双联音符（♪♪ 造型，识别度比单音符高）"""
    L = new_layer()
    d = ImageDraw.Draw(L)
    cx = C // 2 - K(90)
    top = K(300)
    cw, ch, gap = K(162), K(172), K(16)
    d.rounded_rectangle([cx - cw // 2, top, cx + cw // 2, top + ch], radius=cw // 2, fill=INK)
    d.rectangle([cx - cw // 2, top + ch - cw // 2, cx + cw // 2, top + ch], fill=INK)
    for i in range(2):
        yy = top + int(ch * (0.30 + 0.18 * i))
        d.line([(cx - int(cw * 0.30), yy), (cx + int(cw * 0.30), yy)], fill=BG, width=K(9))
    h0 = top + ch + gap
    ht, hb, hh = K(122), K(86), K(210)
    d.polygon([(cx - ht // 2, h0), (cx + ht // 2, h0),
               (cx + hb // 2, h0 + hh - K(20)), (cx - hb // 2, h0 + hh - K(20))], fill=INK)
    d.rounded_rectangle([cx - hb // 2, h0 + hh - K(40), cx + hb // 2, h0 + hh], radius=K(20), fill=INK)

    # 音符：复用统一造型，缩至 0.68，靠近麦克风右上
    draw_note(d, cx + K(196), K(498), 0.68)

    return finish(L, "06-mic-note")


if __name__ == "__main__":
    for fn in (piano, guitar, mic_wave, note_wave, vinyl, mic_note):
        fn()
    print("done")
