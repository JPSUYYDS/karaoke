"""把模型生成的吉他剪影规范化：去噪、加音孔与琴桥、统一尺寸与配色"""
import os
from PIL import Image, ImageDraw, ImageFilter

SRC = "raw/Flat_2D_app_icon__solid_dark_c_2026-10-30T02-15-28.png"
BG = (43, 43, 46)
INK = (241, 236, 225)
S = 4
C = 1024 * S
TARGET = 0.52

im = Image.open(SRC).convert("RGB")
W, H = im.size
px = im.load()

# 用亮度做软阈值，得到干净的剪影 alpha（同时抹掉右下角水印）
alpha = Image.new("L", (W, H), 0)
ap = alpha.load()
for y in range(H):
    for x in range(W):
        r, g, b = px[x, y]
        lum = int(0.299 * r + 0.587 * g + 0.114 * b)
        a = 0 if lum <= 100 else (255 if lum >= 200 else int((lum - 100) * 255 / 100))
        if x > 800 and y > 890:
            a = 0
        ap[x, y] = a

# 轻微模糊再提亮，抹平边缘毛刺
alpha = alpha.filter(ImageFilter.GaussianBlur(2))

silh = Image.new("RGBA", (W, H), INK + (0,))
silh.putalpha(alpha)

# 在剪影上挖音孔 / 琴桥（用透明孔，合成后即背景色）
holes = Image.new("L", (W, H), 0)
hd = ImageDraw.Draw(holes)
# 参考琴身范围：上沿约 y=480，下沿约 y=900，宽约 350..700
hd.ellipse([525 - 40, 646 - 40, 525 + 40, 646 + 40], fill=255)     # 音孔
hd.rounded_rectangle([525 - 52, 812, 525 + 52, 826], radius=7, fill=255)  # 琴桥
alpha2 = alpha.copy()
alpha2.paste(0, (0, 0), holes)
silh.putalpha(alpha2)

# 统一尺寸并合成
bbox = alpha2.getbbox()
crop = silh.crop(bbox)
side = max(crop.width, crop.height)
scale = (C * TARGET) / side
crop = crop.resize((int(crop.width * scale), int(crop.height * scale)), Image.LANCZOS)

canvas = Image.new("RGB", (C, C), BG)
canvas.paste(crop, ((C - crop.width) // 2, (C - crop.height) // 2), crop)

base = canvas.resize((1024, 1024), Image.LANCZOS)
os.makedirs("set3", exist_ok=True)
base.save("set3/02-guitar-1024.png", "PNG", optimize=True)
for s in (512, 144):
    base.resize((s, s), Image.LANCZOS).save(f"set3/02-guitar-{s}.png", "PNG", optimize=True)
print("guitar rebuilt")
