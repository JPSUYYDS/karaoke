import os
from PIL import Image, ImageDraw

S = 4
CANVAS = 1024 * S
BG = (43, 43, 46)       # #2B2B2E
INK = (241, 236, 225)   # #F1ECE1
CUT = (43, 43, 46)      # 拾音头开槽色＝背景色


def build(cap_w=330, cap_h=330, handle_top=228, handle_bot=150, handle_h=400,
          gap=30, tilt=18, grille=0, name="x"):
    layer = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)

    total_h = cap_h + gap + handle_h
    top = (CANVAS - total_h * S) // 2
    cx = CANVAS // 2

    cw, ch = cap_w * S, cap_h * S
    # 拾音头：顶部大圆角，下端略窄，形成明显的收音头轮廓
    d.rounded_rectangle([cx - cw // 2, top, cx + cw // 2, top + ch], radius=cw // 2, fill=INK)
    d.rectangle([cx - cw // 2, top + ch - cw // 2, cx + cw // 2, top + ch], fill=INK)
    d.rounded_rectangle([cx - cw // 2, top + ch - 150 * S, cx + cw // 2, top + ch],
                        radius=52 * S, fill=INK)

    if grille:
        # 拾音头开槽：几条等宽的横线，只在上半部，保持克制
        for i in range(grille):
            yy = top + int(ch * (0.30 + 0.13 * i))
            half = int(cw * 0.30)
            d.line([(cx - half, yy), (cx + half, yy)], fill=CUT, width=13 * S)

    # 手柄：梯形 + 底部倒角
    hy0 = top + ch + gap * S
    hy1 = hy0 + handle_h * S
    r = 24 * S
    d.polygon([
        (cx - handle_top * S // 2, hy0),
        (cx + handle_top * S // 2, hy0),
        (cx + handle_bot * S // 2, hy1 - r),
        (cx - handle_bot * S // 2, hy1 - r),
    ], fill=INK)
    d.rounded_rectangle([cx - handle_bot * S // 2, hy1 - 2 * r, cx + handle_bot * S // 2, hy1],
                        radius=r, fill=INK)

    rot = layer.rotate(-tilt, resample=Image.BICUBIC, center=(cx, CANVAS // 2))
    crop = rot.crop(rot.getbbox())
    canvas = Image.new("RGB", (CANVAS, CANVAS), BG)
    canvas.paste(crop, ((CANVAS - crop.width) // 2, (CANVAS - crop.height) // 2), crop)

    base = canvas.resize((1024, 1024), Image.LANCZOS)
    base.save(f"{name}-1024.png", "PNG", optimize=True)
    for size in (512, 144):
        base.resize((size, size), Image.LANCZOS).save(f"{name}-{size}.png", "PNG", optimize=True)
    print(name, os.path.getsize(f"{name}-144.png"), "bytes")
    return base


build(name="A-mic-plain")
build(grille=3, name="B-mic-grille")
build(cap_w=340, cap_h=320, handle_top=222, handle_bot=146, handle_h=410, tilt=22,
      grille=4, name="C-mic-grille-tilt")
