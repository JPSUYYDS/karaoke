import os
from PIL import Image, ImageFilter

SRC = r"C:\Users\11978\WorkBuddy\2026-10-29-17-44-32\karaoke-icon\A_cute_cheerful_sun_mascot_app_2026-10-30T02-04-56.png"
OUT = r"C:\Users\11978\WorkBuddy\2026-10-29-17-44-32\karaoke-icon"

img = Image.open(SRC).convert("RGB")
W, H = img.size
print("source", W, H)

# --- 1. 去掉右下角水印：用左下方的同高度天空镜像填充，并做羽化合成 ---
BOX = (846, 896, W, H)            # 需要清理的区域
pw, ph = BOX[2] - BOX[0], BOX[3] - BOX[1]
srcbox = (0, BOX[1], pw, BOX[3])
patch = img.crop(srcbox).transpose(Image.FLIP_LEFT_RIGHT)

# 羽化遮罩：只在左、上两侧做渐变，右、下是画布边缘，必须完全覆盖
F = 48
mask = Image.new("L", (pw, ph), 255)
mp = mask.load()
for yy in range(ph):
    for xx in range(min(F, pw)):
        v = int(255 * xx / F)
        if v < mp[xx, yy]:
            mp[xx, yy] = v
for xx in range(pw):
    for yy in range(min(F, ph)):
        v = int(255 * yy / F)
        if v < mp[xx, yy]:
            mp[xx, yy] = v
mask = mask.filter(ImageFilter.GaussianBlur(4))

img.paste(patch, (BOX[0], BOX[1]), mask)

# 轻微模糊整块，抹平残留颗粒
region = img.crop(BOX).filter(ImageFilter.GaussianBlur(3))
img.paste(region, (BOX[0], BOX[1]), mask)

clean = os.path.join(OUT, "icon-1024.png")
img.save(clean, "PNG", optimize=True)
print("clean ->", clean, os.path.getsize(clean))

# --- 2. 生成 144x144 交付尺寸 ---
for size in (144, 512):
    small = img.resize((size, size), Image.LANCZOS)
    p = os.path.join(OUT, f"icon-{size}.png")
    small.save(p, "PNG", optimize=True)
    print(size, "->", p, os.path.getsize(p), "bytes")

# --- 3. 圆角版预览（微信列表里实际是圆角方形，方便看效果）---
from PIL import ImageDraw
s = img.resize((144, 144), Image.LANCZOS)
rad = 32
m = Image.new("L", (144 * 4, 144 * 4), 0)
ImageDraw.Draw(m).rounded_rectangle((0, 0, 144 * 4 - 1, 144 * 4 - 1), radius=rad * 4, fill=255)
m = m.resize((144, 144), Image.LANCZOS)
rounded = Image.new("RGB", (144, 144), (255, 255, 255))
rounded.paste(s, (0, 0), m)
p = os.path.join(OUT, "icon-144-rounded-preview.png")
rounded.save(p, "PNG")
print("rounded preview ->", p)
