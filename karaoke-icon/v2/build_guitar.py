import os
from PIL import Image, ImageDraw

S = 4
C = 1024 * S
BG = (43, 43, 46)
INK = (241, 236, 225)
CUT = (43, 43, 46)


def build_guitar(name="D-guitar"):
    layer = Image.new("RGBA", (C, C), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    cx = C // 2

    # 琴身：两个圆叠成上下弧度
    lower = (cx, 640 * S, 158 * S)   # 下大圆
    upper = (cx, 402 * S, 122 * S)   # 上小圆
    d.ellipse([lower[0] - lower[2], lower[1] - lower[2], lower[0] + lower[2], lower[1] + lower[2]], fill=INK)
    d.ellipse([upper[0] - upper[2], upper[1] - upper[2], upper[0] + upper[2], upper[1] + upper[2]], fill=INK)
    # 填平两圆之间的过渡
    d.rectangle([cx - 110 * S, 402 * S, cx + 110 * S, 640 * S], fill=INK)

    # 腰线：在两侧各挖一个圆，做出内凹
    waist_y = 512 * S
    for sign in (-1, 1):
        ex = cx + sign * (100 * S + 34 * S)
        er = 62 * S
        d.ellipse([ex - er, waist_y - er, ex + er, waist_y + er], fill=CUT)

    # 琴颈
    neck_w = 46 * S
    d.rectangle([cx - neck_w // 2, 120 * S, cx + neck_w // 2, 320 * S], fill=INK)
    # 琴头
    d.rounded_rectangle([cx - 40 * S, 74 * S, cx + 40 * S, 132 * S], radius=18 * S, fill=INK)

    # 音孔
    hr = 44 * S
    d.ellipse([cx - hr, 470 * S - hr, cx + hr, 470 * S + hr], fill=CUT)

    crop = layer.crop(layer.getbbox())
    canvas = Image.new("RGB", (C, C), BG)
    canvas.paste(crop, ((C - crop.width) // 2, (C - crop.height) // 2), crop)

    base = canvas.resize((1024, 1024), Image.LANCZOS)
    for size in (512, 144):
        base.resize((size, size), Image.LANCZOS).save(f"{name}-{size}.png", "PNG", optimize=True)
    print(name, "ok")


build_guitar()
for f in sorted(os.listdir(".")):
    if f.endswith("-144.png"):
        print(f, round(os.path.getsize(f) / 1024, 1), "KB")
