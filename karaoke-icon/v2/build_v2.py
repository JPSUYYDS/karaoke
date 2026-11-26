import os
from PIL import Image

SRC_MIC = "Flat_minimalist_app_icon__Back_2026-10-30T02-08-09.png"
SRC_GUITAR = "Minimalist_mobile_app_icon_on__2026-10-30T02-07-40.png"

BG = (43, 43, 46)        # #2B2B2E 中性深灰
INK = (241, 236, 225)    # #F1ECE1 暖白主体
LO, HI = 95, 205         # 亮度过渡区间，用于生成抗锯齿 alpha


def flatten(src, out_base, kill_watermark=True):
    im = Image.open(src).convert("RGB")
    w, h = im.size
    px = im.load()

    # 用亮度做柔和的 alpha 渐变，得到平滑边缘
    alpha = Image.new("L", (w, h), 0)
    ap = alpha.load()
    for y in range(h):
        for x in range(w):
            r, g, b = px[x, y]
            lum = int(0.299 * r + 0.587 * g + 0.114 * b)
            if lum <= LO:
                a = 0
            elif lum >= HI:
                a = 255
            else:
                a = int((lum - LO) * 255 / (HI - LO))
            # 抹掉右下角水印，主体不在这块区域
            if kill_watermark and x > 820 and y > 900:
                a = 0
            ap[x, y] = a

    canvas = Image.new("RGB", (w, h), BG)
    canvas.paste(Image.new("RGB", (w, h), INK), (0, 0), alpha)

    master = os.path.join(".", f"{out_base}-1024.png")
    canvas.save(master, "PNG", optimize=True)

    for size in (144, 512):
        s = canvas.resize((size, size), Image.LANCZOS)
        s.save(os.path.join(".", f"{out_base}-{size}.png"), "PNG", optimize=True)

    print(out_base, "ok", w, h)
    return canvas


mic = flatten(SRC_MIC, "icon-mic")
gut = flatten(SRC_GUITAR, "icon-guitar")

for f in sorted(os.listdir(".")):
    if f.startswith("icon-") and f.endswith(".png"):
        im = Image.open(f)
        print(f, im.size, round(os.path.getsize(f) / 1024, 1), "KB")
