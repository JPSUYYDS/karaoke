"""深灰极简乐器图标 v3b — 修正版

修正点：
  - 吉他：拉长琴颈、加品丝、加琴桥，避免读成小提琴
  - 麦克风：声波改为从拾音头同心扩散，加粗，贴紧主体
  - 黑胶：唱臂改为带枢轴和唱头的完整结构
  - 新增组合方案：麦克风 + 音符（元素更丰富）
"""

import os
from PIL import Image, ImageDraw

S = 4
C = 1024 * S
BG = (43, 43, 46)
INK = (241, 236, 225)
MID = (108, 108, 116)
TARGET = 0.50


def K(v):
    return int(v * S)


def new_layer():
    return Image.new("RGBA", (C, C), (0, 0, 0, 0))


def finish(layer, name):
    crop = layer.crop(layer.getbbox())
    side = max(crop.width, crop.height)
    scale = (C * TARGET) / side
    nw, nh = int(crop.width * scale), int(crop.height * scale)
    crop = crop.resize((nw, nh), Image.LANCZOS)
    canvas = Image.new("RGB", (C, C), BG)
    canvas.paste(crop, ((C - nw) // 2, (C - nh) // 2), crop)
    base = canvas.resize((1024, 1024), Image.LANCZOS)
    os.makedirs("set2", exist_ok=True)
    base.save(f"set2/{name}-1024.png", "PNG", optimize=True)
    for s in (512, 144):
        base.resize((s, s), Image.LANCZOS).save(f"set2/{name}-{s}.png", "PNG", optimize=True)
    return base


# ---------- 钢琴键盘 ----------
def piano():
    L = new_layer()
    d = ImageDraw.Draw(L)
    n, kw, gap, kh = 7, K(66), K(10), K(310)
    total = n * kw + (n - 1) * gap
    x0, y0 = (C - total) // 2, (C - kh) // 2
    for i in range(n):
        x = x0 + i * (kw + gap)
        d.rounded_rectangle([x, y0, x + kw, y0 + kh], radius=K(9), fill=INK)
    bw, bh = K(40), K(196)
    for i in (0, 1, 3, 4, 5):
        bx = x0 + i * (kw + gap) + kw + gap // 2
        d.rounded_rectangle([bx - bw // 2, y0, bx + bw // 2, y0 + bh], radius=K(7), fill=BG)
    return finish(L, "01-piano")


# ---------- 原声吉他（长颈 + 品丝 + 琴桥）----------
def guitar():
    L = new_layer()
    d = ImageDraw.Draw(L)
    cx = C // 2
    up = (cx, K(500), K(92))
    lo = (cx, K(690), K(132))
    for c in (up, lo):
        d.ellipse([c[0] - c[2], c[1] - c[2], c[0] + c[2], c[1] + c[2]], fill=INK)
    d.rectangle([cx - K(84), up[1], cx + K(84), lo[1]], fill=INK)
    for sign in (-1, 1):   # 腰身
        ex, er = cx + sign * K(116), K(58)
        d.ellipse([ex - er, K(590) - er, ex + er, K(590) + er], fill=BG)
    # 琴颈（贯穿到琴身内）
    d.rectangle([cx - K(15), K(196), cx + K(15), K(540)], fill=INK)
    # 品丝
    for yy in (K(240), K(282), K(324)):
        d.line([(cx - K(15), yy), (cx + K(15), yy)], fill=BG, width=K(5))
    # 琴头
    d.rounded_rectangle([cx - K(35), K(140), cx + K(35), K(204)], radius=K(13), fill=INK)
    # 音孔
    hr = K(34)
    d.ellipse([cx - hr, K(548) - hr, cx + hr, K(548) + hr], fill=BG)
    # 琴桥
    d.rounded_rectangle([cx - K(52), K(742), cx + K(52), K(760)], radius=K(8), fill=BG)
    return finish(L, "02-guitar")


# ---------- 麦克风 + 同心声波 ----------
def mic_wave():
    L = new_layer()
    d = ImageDraw.Draw(L)
    cx = C // 2
    top = K(210)
    cw, ch, gap = K(200), K(210), K(18)
    d.rounded_rectangle([cx - cw // 2, top, cx + cw // 2, top + ch], radius=cw // 2, fill=INK)
    d.rectangle([cx - cw // 2, top + ch - cw // 2, cx + cw // 2, top + ch], fill=INK)
    for i in range(3):
        yy = top + int(ch * (0.28 + 0.14 * i))
        d.line([(cx - int(cw * 0.32), yy), (cx + int(cw * 0.32), yy)], fill=BG, width=K(10))
    h0 = top + ch + gap
    ht, hb, hh = K(150), K(104), K(250)
    d.polygon([(cx - ht // 2, h0), (cx + ht // 2, h0),
               (cx + hb // 2, h0 + hh - K(24)), (cx - hb // 2, h0 + hh - K(24))], fill=INK)
    d.rounded_rectangle([cx - hb // 2, h0 + hh - K(48), cx + hb // 2, h0 + hh], radius=K(24), fill=INK)

    # 声波：以拾音头中心为圆心，向右扩散（角度取 -46..46 只落在右侧）
    ocx, ocy = cx, top + ch // 2
    for r in (K(148), K(206)):
        d.arc([ocx - r, ocy - r, ocx + r, ocy + r], start=-46, end=46, fill=INK, width=K(22))

    rot = L.rotate(-12, resample=Image.BICUBIC, center=(cx, K(470)))
    return finish(rot, "03-mic-wave")


# ---------- 音符 + 声波 ----------
def note_wave():
    L = new_layer()
    d = ImageDraw.Draw(L)
    cx = C // 2
    hw, hh = K(76), K(54)
    hx, hy = cx - K(46), K(580)
    d.ellipse([hx - hw, hy - hh, hx + hw, hy + hh], fill=INK)
    sx = hx + hw - K(2)
    d.rectangle([sx, K(258), sx + K(24), hy], fill=INK)
    d.polygon([(sx, K(258)), (sx + K(24), K(258)), (sx + K(126), K(344)), (sx + K(102), K(366))], fill=INK)
    ocx, ocy = sx + K(24), K(330)
    for r in (K(150), K(206)):
        d.arc([ocx - r, ocy - r, ocx + r, ocy + r], start=-40, end=40, fill=INK, width=K(22))
    return finish(L, "04-note-wave")


# ---------- 黑胶唱片（完整唱臂）----------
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
    # 唱臂：枢轴 → 臂杆 → 唱头
    px, py = cx + K(214), cy - K(214)
    hx, hy = cx + K(56), cy - K(56)
    d.line([(px, py), (hx, hy)], fill=INK, width=K(22))
    d.ellipse([px - K(30), py - K(30), px + K(30), py + K(30)], fill=INK)
    d.ellipse([hx - K(24), hy - K(24), hx + K(24), hy + K(24)], fill=INK)
    return finish(L, "05-vinyl")


# ---------- 组合：麦克风 + 音符 ----------
def mic_note():
    L = new_layer()
    d = ImageDraw.Draw(L)
    cx = C // 2 - K(70)
    top = K(250)
    cw, ch, gap = K(170), K(180), K(16)
    d.rounded_rectangle([cx - cw // 2, top, cx + cw // 2, top + ch], radius=cw // 2, fill=INK)
    d.rectangle([cx - cw // 2, top + ch - cw // 2, cx + cw // 2, top + ch], fill=INK)
    for i in range(2):
        yy = top + int(ch * (0.32 + 0.18 * i))
        d.line([(cx - int(cw * 0.30), yy), (cx + int(cw * 0.30), yy)], fill=BG, width=K(9))
    h0 = top + ch + gap
    ht, hb, hh = K(128), K(90), K(220)
    d.polygon([(cx - ht // 2, h0), (cx + ht // 2, h0),
               (cx + hb // 2, h0 + hh - K(20)), (cx - hb // 2, h0 + hh - K(20))], fill=INK)
    d.rounded_rectangle([cx - hb // 2, h0 + hh - K(40), cx + hb // 2, h0 + hh], radius=K(20), fill=INK)

    # 音符：放在右上
    nx, ny = cx + K(210), K(250)
    hw, hh = K(58), K(42)
    d.ellipse([nx - hw, ny - hh, nx + hw, ny + hh], fill=INK)
    sx = nx + hw - K(2)
    d.rectangle([sx, K(158), sx + K(20), ny], fill=INK)
    d.polygon([(sx, K(158)), (sx + K(20), K(158)), (sx + K(96), K(226)), (sx + K(76), K(246))], fill=INK)

    rot = L.rotate(-8, resample=Image.BICUBIC, center=(C // 2, K(430)))
    return finish(rot, "06-mic-note")


if __name__ == "__main__":
    for fn in (piano, guitar, mic_wave, note_wave, vinyl, mic_note):
        fn()
    print("done")
