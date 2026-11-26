"""深灰极简乐器图标 — 统一规范批量生产

规范：
  - 底色 #2B2B2E（中性炭灰），主体 #F1ECE1（暖白），第三色 #6E6E76 仅用于需要层次的地方
  - 主体外接框最大边 = 画布的 50%（留白充足，这是这次改版的核心）
  - 所有端点圆角、笔画等宽，4 倍超采样后降采样，边缘平滑
"""

import os
import math
from PIL import Image, ImageDraw

S = 4
C = 1024 * S
BG = (43, 43, 46)        # #2B2B2E
INK = (241, 236, 225)    # #F1ECE1
MID = (110, 110, 118)    # #6E6E76
TARGET = 0.50            # 主体最大边占画布比例

def K(v):
    return int(v * S)

def new_layer():
    return Image.new("RGBA", (C, C), (0, 0, 0, 0))

def finish(layer, name):
    """按外接框缩放到统一视觉大小并居中，再输出各尺寸"""
    crop = layer.crop(layer.getbbox())
    side = max(crop.width, crop.height)
    scale = (C * TARGET) / side
    nw, nh = int(crop.width * scale), int(crop.height * scale)
    crop = crop.resize((nw, nh), Image.LANCZOS)
    canvas = Image.new("RGB", (C, C), BG)
    canvas.paste(crop, ((C - nw) // 2, (C - nh) // 2), crop)
    base = canvas.resize((1024, 1024), Image.LANCZOS)
    os.makedirs("set", exist_ok=True)
    base.save(f"set/{name}-1024.png", "PNG", optimize=True)
    for s in (512, 144):
        base.resize((s, s), Image.LANCZOS).save(f"set/{name}-{s}.png", "PNG", optimize=True)
    return base


# ---------- 1. 钢琴键盘 ----------
def piano():
    L = new_layer()
    d = ImageDraw.Draw(L)
    n, kw, gap, kh = 7, K(64), K(11), K(300)
    total = n * kw + (n - 1) * gap
    x0, y0 = (C - total) // 2, (C - kh) // 2
    for i in range(n):
        x = x0 + i * (kw + gap)
        d.rounded_rectangle([x, y0, x + kw, y0 + kh], radius=K(8), fill=INK)
    # 黑键：用底色挖出来，形成钢琴的黑白错位
    bw, bh = K(42), K(188)
    for i in (0, 1, 3, 4, 5):
        cx_ = x0 + i * (kw + gap) + kw + gap // 2
        d.rounded_rectangle([cx_ - bw // 2, y0, cx_ + bw // 2, y0 + bh], radius=K(7), fill=BG)
    return finish(L, "01-piano")


# ---------- 2. 吉他 ----------
def guitar():
    L = new_layer()
    d = ImageDraw.Draw(L)
    cx = C // 2
    up = (cx, K(425), K(96))
    lo = (cx, K(620), K(136))
    for c in (up, lo):
        d.ellipse([c[0] - c[2], c[1] - c[2], c[0] + c[2], c[1] + c[2]], fill=INK)
    d.rectangle([cx - K(90), up[1], cx + K(90), lo[1]], fill=INK)
    # 腰身内凹
    for sign in (-1, 1):
        ex = cx + sign * K(126)
        er = K(64)
        d.ellipse([ex - er, K(520) - er, ex + er, K(520) + er], fill=BG)
    # 琴颈 + 琴头
    d.rectangle([cx - K(17), K(214), cx + K(17), K(430)], fill=INK)
    d.rounded_rectangle([cx - K(37), K(150), cx + K(37), K(218)], radius=K(14), fill=INK)
    # 音孔
    hr = K(40)
    d.ellipse([cx - hr, K(470) - hr, cx + hr, K(470) + hr], fill=BG)
    return finish(L, "02-guitar")


# ---------- 3. 麦克风 + 声波 ----------
def mic_wave():
    L = new_layer()
    d = ImageDraw.Draw(L)
    # 先在正坐标系画，再整体旋转
    cx, top = C // 2, K(230)
    cw, ch, gap = K(196), K(206), K(18)
    d.rounded_rectangle([cx - cw // 2, top, cx + cw // 2, top + ch], radius=cw // 2, fill=INK)
    d.rectangle([cx - cw // 2, top + ch - cw // 2, cx + cw // 2, top + ch], fill=INK)
    for i in range(3):
        yy = top + int(ch * (0.30 + 0.14 * i))
        d.line([(cx - int(cw * 0.30), yy), (cx + int(cw * 0.30), yy)], fill=BG, width=K(9))
    h0 = top + ch + gap
    ht, hb, hh = K(146), K(104), K(250)
    d.polygon([(cx - ht // 2, h0), (cx + ht // 2, h0),
               (cx + hb // 2, h0 + hh - K(22)), (cx - hb // 2, h0 + hh - K(22))], fill=INK)
    d.rounded_rectangle([cx - hb // 2, h0 + hh - K(44), cx + hb // 2, h0 + hh], radius=K(22), fill=INK)

    # 声波：两道弧，位于麦克风右上
    ocx, ocy = C // 2 + K(196), K(330)
    for r in (K(96), K(150)):
        d.arc([ocx - r, ocy - r, ocx + r, ocy + r], start=-56, end=18, fill=INK, width=K(20))

    rot = L.rotate(-14, resample=Image.BICUBIC, center=(cx, K(480)))
    return finish(rot, "03-mic-wave")


# ---------- 4. 黑胶唱片 ----------
def vinyl():
    L = new_layer()
    d = ImageDraw.Draw(L)
    cx = cy = C // 2
    R = K(300)
    d.ellipse([cx - R, cy - R, cx + R, cy + R], outline=INK, width=K(34))
    r2 = K(210)
    d.ellipse([cx - r2, cy - r2, cx + r2, cy + r2], outline=MID, width=K(10))
    r3 = K(86)
    d.ellipse([cx - r3, cy - r3, cx + r3, cy + r3], fill=INK)
    r4 = K(18)
    d.ellipse([cx - r4, cy - r4, cx + r4, cy + r4], fill=BG)
    # 唱臂
    d.line([(cx + K(268), cy - K(268)), (cx + K(120), cy - K(60))], fill=INK, width=K(26), joint="curve")
    d.ellipse([cx + K(112) - K(26), cy - K(60) - K(26), cx + K(112) + K(26), cy - K(60) + K(26)], fill=INK)
    return finish(L, "04-vinyl")


# ---------- 5. 音符 + 声波 ----------
def note_wave():
    L = new_layer()
    d = ImageDraw.Draw(L)
    cx = C // 2
    # 符头
    hw, hh = K(78), K(56)
    hx, hy = cx - K(40), K(560)
    d.ellipse([hx - hw, hy - hh, hx + hw, hy + hh], fill=INK)
    d.polygon([(hx + hw - K(6), hy), (hx + hw + K(26), hy - K(10)), (hx + hw + K(26), hy + K(10))], fill=INK)
    # 符干
    sx = hx + hw + K(4)
    d.rectangle([sx, K(250), sx + K(26), hy], fill=INK)
    # 符尾
    d.polygon([(sx, K(250)), (sx + K(26), K(250)), (sx + K(120), K(330)), (sx + K(94), K(352))], fill=INK)
    # 声波
    ocx, ocy = cx + K(150), K(430)
    for r in (K(92), K(146)):
        d.arc([ocx - r, ocy - r, ocx + r, ocy + r], start=-52, end=16, fill=INK, width=K(20))
    return finish(L, "05-note-wave")


# ---------- 6. 架子鼓 ----------
def drum():
    L = new_layer()
    d = ImageDraw.Draw(L)
    cx = C // 2
    # 鼓身
    bw, bh = K(300), K(230)
    top = K(470)
    d.rounded_rectangle([cx - bw // 2, top, cx + bw // 2, top + bh], radius=K(26), fill=INK)
    # 鼓面高光边：挖一条横向缝分隔鼓面与鼓身
    d.line([(cx - bw // 2 + K(10), top + K(58)), (cx + bw // 2 - K(10), top + K(58))], fill=BG, width=K(12))
    # 两根鼓棒交叉
    d.line([(cx - K(150), top - K(120)), (cx + K(70), top + K(40))], fill=INK, width=K(24))
    d.line([(cx + K(150), top - K(120)), (cx - K(70), top + K(40))], fill=INK, width=K(24))
    return finish(L, "06-drum")


if __name__ == "__main__":
    icons = [piano(), guitar(), mic_wave(), vinyl(), note_wave(), drum()]
    print("生成完成：", len(icons))
    for f in sorted(os.listdir("set")):
        if f.endswith("-144.png"):
            print(" ", f, round(os.path.getsize(os.path.join("set", f)) / 1024, 1), "KB")
