import os
from PIL import Image, ImageDraw

S = 4                  # 超采样倍数
CANVAS = 1024 * S
BG = (43, 43, 46)      # #2B2B2E
INK = (241, 236, 225)  # #F1ECE1


def build_mic(tilt=18, ink=INK, accent=None):
    """在透明层上画一支几何麦克风，再整体旋转、居中合成到深灰底。"""
    layer = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)

    total_h = 720 * S
    top = (CANVAS - total_h) // 2

    cap_w = 300 * S
    cap_h = 320 * S
    gap = 26 * S
    handle_top_w = 250 * S
    handle_bot_w = 176 * S
    handle_h = total_h - cap_h - gap
    cx = CANVAS // 2

    # 拾音头：上方整圆，下方微圆角
    d.rounded_rectangle(
        [cx - cap_w // 2, top, cx + cap_w // 2, top + cap_h],
        radius=cap_w // 2,
        fill=ink,
    )
    # 让拾音头底部收成略平的圆角，避免看起来像胶囊
    d.rectangle([cx - cap_w // 2, top + cap_h - cap_w // 2, cx + cap_w // 2, top + cap_h], fill=ink)
    d.rounded_rectangle(
        [cx - cap_w // 2, top + cap_h - 120 * S, cx + cap_w // 2, top + cap_h],
        radius=44 * S,
        fill=ink,
    )

    # 手柄：上宽下窄的梯形，底部倒角
    hy0 = top + cap_h + gap
    hy1 = hy0 + handle_h
    r = 26 * S
    pts_top_l = (cx - handle_top_w // 2, hy0)
    pts_top_r = (cx + handle_top_w // 2, hy0)
    pts_bot_r = (cx + handle_bot_w // 2, hy1 - r)
    pts_bot_l = (cx - handle_bot_w // 2, hy1 - r)
    d.polygon([pts_top_l, pts_top_r, pts_bot_r, pts_bot_l], fill=ink)
    d.rounded_rectangle(
        [cx - handle_bot_w // 2, hy1 - 2 * r, cx + handle_bot_w // 2, hy1],
        radius=r,
        fill=ink,
    )

    # 旋转
    rot = layer.rotate(-tilt, resample=Image.BICUBIC, center=(cx, CANVAS // 2))

    # 按包围盒居中
    bbox = rot.getbbox()
    crop = rot.crop(bbox)
    canvas = Image.new("RGB", (CANVAS, CANVAS), BG)
    ox = (CANVAS - crop.width) // 2
    oy = (CANVAS - crop.height) // 2
    canvas.paste(crop, (ox, oy), crop)
    return canvas


def save(img, name):
    base = img.resize((1024, 1024), Image.LANCZOS)
    base.save(f"{name}-1024.png", "PNG", optimize=True)
    for size in (512, 144):
        base.resize((size, size), Image.LANCZOS).save(f"{name}-{size}.png", "PNG", optimize=True)
    print(name, "done")


save(build_mic(), "icon-vec-mic")
save(build_mic(tilt=24), "icon-vec-mic-tilt24")

for f in sorted(os.listdir(".")):
    if f.startswith("icon-vec") and f.endswith(".png"):
        print(f, Image.open(f).size, round(os.path.getsize(f) / 1024, 1), "KB")
