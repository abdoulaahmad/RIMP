"""Generates the animated README hero demo (docs/images/hero.gif and hero.mp4).

Tells the three-part RIMP story in an ~17.5-second seamless loop:
  1. Pause an ordinary video -> buttons in the picture become real, verified actions.
  2. Share through chat/social -> sidecar metadata is stripped, video is trimmed, shrunk & letterboxed.
  3. Recover from pixels alone -> local PDQ frame hashes find & verify the signed manifest,
     align the trimmed timeline and letterbox geometry, and put the clickable buttons back.

Run from the repository root:
    spike/.venv/bin/python -I tools/make-readme-media.py
"""
from __future__ import annotations

import math
import subprocess
import tempfile
from pathlib import Path

import imageio_ffmpeg
from PIL import Image, ImageDraw, ImageFilter, ImageFont

W, H = 1120, 640
FPS = 16
DURATION = 17.5
TOTAL_FRAMES = int(FPS * DURATION)

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "docs" / "images"

HELV = "/System/Library/Fonts/HelveticaNeue.ttc"
MONO = "/System/Library/Fonts/Menlo.ttc"

_FONTS: dict[tuple[str, int, str], ImageFont.FreeTypeFont] = {}
_RECT_CACHE: dict[tuple, tuple[Image.Image, int]] = {}


def get_font(family: str, size: int, weight: str = "regular") -> ImageFont.FreeTypeFont:
    key = (family, size, weight)
    if key not in _FONTS:
        if family == "mono":
            _FONTS[key] = ImageFont.truetype(MONO, size, index=1 if weight == "bold" else 0)
        else:
            idx = {"regular": 0, "medium": 10, "bold": 1}.get(weight, 0)
            _FONTS[key] = ImageFont.truetype(HELV, size, index=idx)
    return _FONTS[key]


def ease_in_out(t: float) -> float:
    t = max(0.0, min(1.0, t))
    return t * t * (3.0 - 2.0 * t)


def ease_out_back(t: float) -> float:
    t = max(0.0, min(1.0, t))
    c1 = 1.70158
    c3 = c1 + 1.0
    return 1.0 + c3 * pow(t - 1.0, 3) + c1 * pow(t - 1.0, 2)


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def aa_rounded_rect(
    canvas: Image.Image,
    box: tuple[float, float, float, float],
    radius: int,
    fill=None,
    outline=None,
    width: int = 1,
    shadow: tuple[int, int, int, int] | None = None,
):
    """Draws a cached 2x-supersampled anti-aliased rounded rectangle onto RGBA canvas."""
    x0, y0, x1, y1 = [int(round(v)) for v in box]
    rw, rh = max(1, x1 - x0), max(1, y1 - y0)
    cache_key = (rw, rh, radius, fill, outline, width, shadow)

    cached = _RECT_CACHE.get(cache_key)
    if cached is None:
        pad = 24 if shadow else 4
        bw = rw + pad * 2
        bh = rh + pad * 2
        scale = 2
        layer = Image.new("RGBA", (bw * scale, bh * scale), (0, 0, 0, 0))
        ld = ImageDraw.Draw(layer)

        rx0 = pad * scale
        ry0 = pad * scale
        rx1 = (pad + rw) * scale
        ry1 = (pad + rh) * scale

        if shadow:
            sx, sy, blur, alpha = shadow
            sh = Image.new("RGBA", (bw * scale, bh * scale), (0, 0, 0, 0))
            sd = ImageDraw.Draw(sh)
            sd.rounded_rectangle(
                (rx0 + sx * scale, ry0 + sy * scale, rx1 + sx * scale, ry1 + sy * scale),
                radius=radius * scale,
                fill=(0, 0, 0, alpha),
            )
            sh = sh.filter(ImageFilter.GaussianBlur(blur * scale))
            layer.alpha_composite(sh)

        ld.rounded_rectangle(
            (rx0, ry0, rx1, ry1),
            radius=radius * scale,
            fill=fill,
            outline=outline,
            width=width * scale,
        )
        down = layer.resize((bw, bh), Image.Resampling.LANCZOS)
        if len(_RECT_CACHE) < 512:
            _RECT_CACHE[cache_key] = (down, pad)
        cached = (down, pad)

    down, pad = cached
    canvas.alpha_composite(down, (x0 - pad, y0 - pad))


def draw_vec_icon(
    canvas: Image.Image,
    kind: str,
    cx: float,
    cy: float,
    size: int = 14,
    color: tuple[int, int, int, int] = (255, 255, 255, 255),
):
    """Draws crisp 2x-supersampled vector icons (check, cross, ext, trim, shrink, bars)."""
    s = size * 2
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    w = max(3, s // 7)

    if kind == "check":
        pts = [(int(s * 0.18), int(s * 0.52)), (int(s * 0.42), int(s * 0.76)), (int(s * 0.84), int(s * 0.26))]
        d.line(pts, fill=color, width=w, joint="curve")
    elif kind == "cross":
        m = int(s * 0.24)
        d.line([(m, m), (s - m, s - m)], fill=color, width=w)
        d.line([(s - m, m), (m, s - m)], fill=color, width=w)
    elif kind == "ext":
        # External link arrow ↗
        m0, m1 = int(s * 0.22), int(s * 0.78)
        d.line([(m0, m1), (m1, m0)], fill=color, width=w)
        d.line([(int(s * 0.42), m0), (m1, m0), (m1, int(s * 0.58))], fill=color, width=w, joint="curve")
    elif kind == "trim":
        # Scissors / cut icon
        d.ellipse((int(s * 0.14), int(s * 0.16), int(s * 0.42), int(s * 0.44)), outline=color, width=max(2, w - 1))
        d.ellipse((int(s * 0.14), int(s * 0.56), int(s * 0.42), int(s * 0.84)), outline=color, width=max(2, w - 1))
        d.line([(int(s * 0.38), int(s * 0.36)), (int(s * 0.86), int(s * 0.78))], fill=color, width=w)
        d.line([(int(s * 0.38), int(s * 0.64)), (int(s * 0.86), int(s * 0.22))], fill=color, width=w)
    elif kind == "shrink":
        # Diagonal down-right shrink arrow ↘
        m0, m1 = int(s * 0.20), int(s * 0.80)
        d.line([(m0, m0), (m1, m1)], fill=color, width=w)
        d.line([(int(s * 0.44), m1), (m1, m1), (m1, int(s * 0.44))], fill=color, width=w, joint="curve")
    elif kind == "bars":
        # Letterbox bars icon
        m = int(s * 0.16)
        d.rounded_rectangle((m, m, s - m, s - m), radius=4, outline=color, width=max(2, w - 1))
        d.rectangle((m, m, s - m, int(s * 0.34)), fill=color)
        d.rectangle((m, int(s * 0.66), s - m, s - m), fill=color)

    down = img.resize((size, size), Image.Resampling.LANCZOS)
    canvas.alpha_composite(down, (int(round(cx - size / 2)), int(round(cy - size / 2))))


def make_cursor_sprite() -> Image.Image:
    """Builds a crisp 2x-supersampled macOS-style pointer arrow with drop shadow."""
    size = 80
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    pts = [
        (14, 10),
        (14, 54),
        (25, 43),
        (33, 61),
        (41, 57),
        (33, 39),
        (48, 39),
    ]
    sh = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    sd = ImageDraw.Draw(sh)
    sd.polygon([(x + 3, y + 5) for x, y in pts], fill=(0, 0, 0, 130))
    sh = sh.filter(ImageFilter.GaussianBlur(4))
    img.alpha_composite(sh)

    d = ImageDraw.Draw(img)
    d.polygon(pts, fill=(255, 255, 255, 255), outline=(15, 23, 42, 255))
    for i in range(len(pts)):
        d.line([pts[i], pts[(i + 1) % len(pts)]], fill=(15, 23, 42, 255), width=3)
    inner_pts = [
        (17, 16),
        (17, 48),
        (25, 40),
        (34, 57),
        (38, 55),
        (29, 37),
        (42, 37),
    ]
    d.polygon(inner_pts, fill=(255, 255, 255, 255))
    return img.resize((40, 40), Image.Resampling.LANCZOS)


CURSOR_SPRITE = make_cursor_sprite()


def draw_cursor(canvas: Image.Image, x: float, y: float, click_age: float | None = None):
    """Draws pointer cursor with hotspot at (x, y) and optional expanding click ring."""
    if click_age is not None and 0.0 <= click_age <= 0.45:
        p = click_age / 0.45
        r = int(lerp(6, 30, ease_in_out(p)))
        alpha = int(lerp(220, 0, p))
        ring = Image.new("RGBA", (80, 80), (0, 0, 0, 0))
        rd = ImageDraw.Draw(ring)
        rd.ellipse((40 - r, 40 - r, 40 + r, 40 + r), outline=(56, 189, 248, alpha), width=3)
        r2 = max(2, int(r * 0.65))
        rd.ellipse((40 - r2, 40 - r2, 40 + r2, 40 + r2), outline=(255, 191, 0, int(alpha * 0.85)), width=2)
        canvas.alpha_composite(ring, (int(x) - 40, int(y) - 40))

    canvas.alpha_composite(CURSOR_SPRITE, (int(x) - 7, int(y) - 5))


def make_base_background() -> Image.Image:
    """Creates rich dark slate backdrop with subtle ambient lighting."""
    bg = Image.new("RGBA", (W, H), (11, 17, 32, 255))
    glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse((-120, -160, 620, 420), fill=(30, 64, 175, 42))
    gd.ellipse((560, 220, 1240, 760), fill=(13, 148, 136, 32))
    glow = glow.filter(ImageFilter.GaussianBlur(70))
    bg.alpha_composite(glow)
    d = ImageDraw.Draw(bg)
    d.rounded_rectangle((1, 1, W - 2, H - 2), radius=14, outline=(51, 65, 85, 180), width=1)
    return bg


BASE_BG = make_base_background()


def draw_stepper(canvas: Image.Image, t: float):
    """Draws the 3-step narrative bar across the top."""
    steps = [
        (0.0, 6.4, "1", "Pause & click inside a video"),
        (6.4, 10.8, "2", "Share & strip all metadata"),
        (10.8, DURATION, "3", "Recover from pixels alone"),
    ]
    margin_x = 36
    gap = 14
    pill_w = (W - margin_x * 2 - gap * 2) // 3
    y0, y1 = 16, 56

    for idx, (s_start, s_end, num, title) in enumerate(steps):
        x0 = margin_x + idx * (pill_w + gap)
        x1 = x0 + pill_w
        active = s_start <= t < s_end
        done = t >= s_end

        if active:
            aa_rounded_rect(
                canvas,
                (x0, y0, x1, y1),
                radius=10,
                fill=(30, 41, 59, 245),
                outline=(56, 189, 248, 220),
                width=2,
            )
            d = ImageDraw.Draw(canvas)
            prog = (t - s_start) / (s_end - s_start)
            pw = max(8, int((pill_w - 16) * prog))
            d.rounded_rectangle((x0 + 8, y1 - 5, x0 + 8 + pw, y1 - 2), radius=2, fill=(56, 189, 248, 230))
        elif done:
            aa_rounded_rect(
                canvas,
                (x0, y0, x1, y1),
                radius=10,
                fill=(15, 23, 42, 210),
                outline=(16, 185, 129, 130),
                width=1,
            )
        else:
            aa_rounded_rect(
                canvas,
                (x0, y0, x1, y1),
                radius=10,
                fill=(15, 23, 42, 180),
                outline=(51, 65, 85, 140),
                width=1,
            )

        d = ImageDraw.Draw(canvas)
        bx, by = x0 + 22, (y0 + y1) // 2
        if done:
            aa_rounded_rect(canvas, (bx - 11, by - 11, bx + 11, by + 11), radius=11, fill=(16, 185, 129, 255))
            draw_vec_icon(canvas, "check", bx, by, size=13, color=(255, 255, 255, 255))
        elif active:
            aa_rounded_rect(canvas, (bx - 11, by - 11, bx + 11, by + 11), radius=11, fill=(37, 99, 235, 255))
            d = ImageDraw.Draw(canvas)
            f_b = get_font("sans", 13, "bold")
            d.text((bx - 4, by - 8), num, font=f_b, fill=(255, 255, 255, 255))
        else:
            aa_rounded_rect(canvas, (bx - 11, by - 11, bx + 11, by + 11), radius=11, fill=(51, 65, 85, 255))
            d = ImageDraw.Draw(canvas)
            f_b = get_font("sans", 13, "bold")
            d.text((bx - 4, by - 8), num, font=f_b, fill=(148, 163, 184, 255))

        d = ImageDraw.Draw(canvas)
        f_t = get_font("sans", 15, "bold" if active else "medium")
        text_col = (255, 255, 255, 255) if active else ((203, 213, 225, 230) if done else (148, 163, 184, 210))
        d.text((x0 + 42, y0 + 11), title, font=f_t, fill=text_col)


def draw_tutorial_video_picture(
    canvas: Image.Image,
    vbox: tuple[int, int, int, int],
    video_time: float,
    show_hotspots: bool,
    hovered_idx: int | None = None,
    degraded: bool = False,
):
    """Draws the simulated tutorial video frame inside `vbox`, plus optional RIMP hotspots."""
    vx0, vy0, vx1, vy1 = vbox
    vw = vx1 - vx0
    vh = vy1 - vy0
    scale = vw / 680.0
    is_mini = scale < 0.60

    pic = Image.new("RGBA", (vw, vh), (13, 45, 52, 255))
    pd = ImageDraw.Draw(pic)

    pd.rectangle((0, 0, vw, int(vh * 0.22)), fill=(9, 33, 40, 255))
    pulse_w = int(vw * (0.28 + 0.04 * math.sin(video_time * 2.2)))
    pd.rectangle(
        (int(vw * 0.07), int(vh * 0.17), int(vw * 0.07) + pulse_w, int(vh * 0.17) + max(2, int(3 * scale))),
        fill=(45, 212, 191, 220),
    )

    f_tag = get_font("mono", max(8, int(12 * scale)), "bold")
    pd.text((int(vw * 0.07), int(vh * 0.06)), "TUTORIAL.MP4  ·  ORDINARY VIDEO PIXELS", font=f_tag, fill=(94, 234, 212, 220))

    f_h = get_font("sans", max(11, int(27 * scale)), "bold")
    pd.text((int(vw * 0.07), int(vh * 0.24)), "Add clickable actions to any video", font=f_h, fill=(255, 255, 255, 255))

    # Terminal box drawn in the video picture
    tx0, ty0, tx1, ty1 = int(vw * 0.07), int(vh * 0.39), int(vw * 0.93), int(vh * 0.56)
    pd.rounded_rectangle(
        (tx0, ty0, tx1, ty1),
        radius=max(4, int(8 * scale)),
        fill=(6, 20, 25, 255),
        outline=(20, 83, 92, 255),
        width=max(1, int(1.5 * scale)),
    )
    f_code = get_font("mono", max(9, int(18 * scale)), "regular")
    cmd_str = "$ npm install @rimp/web"
    pd.text((tx0 + int(16 * scale), ty0 + int((ty1 - ty0 - 21 * scale) / 2)), cmd_str, font=f_code, fill=(167, 243, 208, 255))

    # Two buttons drawn INSIDE the video pixels
    btn_specs = [
        (0.07, 0.64, 0.41, 0.15, "Copy command", "Copy install command", False),
        (0.52, 0.64, 0.41, 0.15, "Read the spec", "Open rimp-demo.vercel.app", True),
    ]
    for rx, ry, rw, rh, drawn_txt, _, has_ext in btn_specs:
        bx0 = int(vw * rx)
        by0 = int(vh * ry)
        bx1 = int(vw * (rx + rw))
        by1 = int(vh * (ry + rh))
        pd.rounded_rectangle((bx0, by0, bx1, by1), radius=max(4, int(9 * scale)), fill=(241, 245, 249, 255))
        f_btn = get_font("sans", max(9, int(17 * scale)), "bold")
        tw = pd.textlength(drawn_txt, font=f_btn)
        icon_extra = int(18 * scale) if has_ext else 0
        tx = bx0 + (bx1 - bx0 - tw - icon_extra) / 2
        ty = by0 + (by1 - by0 - 20 * scale) / 2
        pd.text((tx, ty), drawn_txt, font=f_btn, fill=(15, 23, 42, 255))
        if has_ext:
            draw_vec_icon(
                pic,
                "ext",
                tx + tw + int(11 * scale),
                (by0 + by1) / 2,
                size=max(8, int(14 * scale)),
                color=(15, 23, 42, 255),
            )
            pd = ImageDraw.Draw(pic)

    if degraded:
        factor = 0.56 if is_mini else 0.68
        small = pic.resize((max(1, int(vw * factor)), max(1, int(vh * factor))), Image.Resampling.BILINEAR)
        pic = small.resize((vw, vh), Image.Resampling.BILINEAR)

    canvas.alpha_composite(pic, (vx0, vy0))

    hotspot_rects = []
    for idx, (rx, ry, rw, rh, _, label_txt, _) in enumerate(btn_specs):
        bx0 = vx0 + int(vw * rx)
        by0 = vy0 + int(vh * ry)
        bx1 = vx0 + int(vw * (rx + rw))
        by1 = vy0 + int(vh * (ry + rh))
        hotspot_rects.append((bx0, by0, bx1, by1))

        if show_hotspots:
            is_hover = hovered_idx == idx
            aa_rounded_rect(
                canvas,
                (bx0 - 2, by0 - 2, bx1 + 2, by1 + 2),
                radius=max(5, int(10 * scale)),
                fill=(56, 189, 248, 65) if is_hover else (255, 255, 255, 28),
                outline=(11, 61, 145, 255),
                width=2 if is_mini else 3,
            )
            aa_rounded_rect(
                canvas,
                (bx0, by0, bx1, by1),
                radius=max(4, int(9 * scale)),
                fill=None,
                outline=(255, 255, 255, 255),
                width=1 if is_mini else 2,
            )
            if not is_mini:
                f_lbl = get_font("sans", max(11, int(12 * scale)), "bold")
                d = ImageDraw.Draw(canvas)
                lw = int(d.textlength(label_txt, font=f_lbl)) + 16
                lh = max(20, int(22 * scale))
                ly0 = by1 + 5
                aa_rounded_rect(
                    canvas,
                    (bx0, ly0, bx0 + lw, ly0 + lh),
                    radius=5,
                    fill=(11, 61, 145, 255),
                    outline=(96, 165, 250, 190),
                    width=1,
                )
                d = ImageDraw.Draw(canvas)
                d.text((bx0 + 8, ly0 + 3), label_txt, font=f_lbl, fill=(255, 255, 255, 255))

    return hotspot_rects


def draw_player_controls(
    canvas: Image.Image,
    pbox: tuple[int, int, int, int],
    paused: bool,
    cur_sec: float,
    tot_sec: float,
) -> tuple[int, int]:
    """Draws bottom player control strip and returns center (x, y) of play/pause button."""
    x0, y0, x1, y1 = pbox
    ch = 40
    cy0 = y1 - ch
    d = ImageDraw.Draw(canvas)
    d.rectangle((x0, cy0, x1, y1), fill=(8, 13, 24, 235))

    bar_x0, bar_x1 = x0 + 14, x1 - 14
    bar_y = cy0 + 6
    d.rounded_rectangle((bar_x0, bar_y, bar_x1, bar_y + 4), radius=2, fill=(51, 65, 85, 255))
    prog_x = bar_x0 + int((bar_x1 - bar_x0) * min(1.0, max(0.0, cur_sec / tot_sec)))
    d.rounded_rectangle((bar_x0, bar_y, prog_x, bar_y + 4), radius=2, fill=(56, 189, 248, 255))
    d.ellipse((prog_x - 5, bar_y - 3, prog_x + 5, bar_y + 7), fill=(255, 255, 255, 255))

    btn_cx = x0 + 28
    btn_cy = cy0 + 24
    if paused:
        d.polygon([(btn_cx - 5, btn_cy - 7), (btn_cx - 5, btn_cy + 7), (btn_cx + 7, btn_cy)], fill=(255, 255, 255, 255))
    else:
        d.rectangle((btn_cx - 6, btn_cy - 7, btn_cx - 2, btn_cy + 7), fill=(255, 255, 255, 255))
        d.rectangle((btn_cx + 2, btn_cy - 7, btn_cx + 6, btn_cy + 7), fill=(255, 255, 255, 255))

    f_time = get_font("mono", 12, "regular")
    t_str = f"0:{int(cur_sec):02d}.{int((cur_sec % 1) * 10)} / 0:{int(tot_sec):02d}.0"
    d.text((x0 + 50, cy0 + 16), t_str, font=f_time, fill=(203, 213, 225, 255))

    pill_txt = "PAUSED · HOTSPOTS ACTIVE" if paused else "PLAYING"
    pill_col = (16, 185, 129, 230) if paused else (100, 116, 139, 200)
    f_p = get_font("sans", 11, "bold")
    pw = int(d.textlength(pill_txt, font=f_p)) + 16
    aa_rounded_rect(canvas, (x1 - pw - 14, cy0 + 13, x1 - 14, cy0 + 33), radius=5, fill=pill_col)
    d = ImageDraw.Draw(canvas)
    d.text((x1 - pw - 6, cy0 + 16), pill_txt, font=f_p, fill=(255, 255, 255, 255))

    return (btn_cx, btn_cy)


def render_chapter_1(t: float) -> Image.Image:
    """0.0s .. 6.4s — Pause an ordinary video and click a verified button."""
    canvas = BASE_BG.copy()
    draw_stepper(canvas, t)

    pause_t = 1.45
    click_hotspot_t = 3.20
    click_confirm_t = 4.65

    is_paused = t >= pause_t
    vid_time = 6.2 + (t if not is_paused else pause_t) * 1.1

    # Left: Browser/Player window card
    card_box = (36, 74, 736, 556)
    aa_rounded_rect(
        canvas,
        card_box,
        radius=12,
        fill=(15, 23, 42, 250),
        outline=(71, 85, 105, 200),
        width=1,
        shadow=(0, 10, 18, 120),
    )

    d = ImageDraw.Draw(canvas)
    d.rounded_rectangle((37, 75, 735, 112), radius=12, fill=(30, 41, 59, 255))
    d.rectangle((37, 98, 735, 112), fill=(30, 41, 59, 255))
    for i, col in enumerate([(244, 63, 94), (245, 158, 11), (16, 185, 129)]):
        d.ellipse((54 + i * 18, 88, 64 + i * 18, 98), fill=col)
    f_url = get_font("mono", 12, "regular")
    d.text((120, 86), "rimp-demo.vercel.app  ·  tutorial.mp4 + trailer.rimp.jws", font=f_url, fill=(203, 213, 225, 255))

    vbox = (52, 124, 720, 464)
    pbox = (52, 124, 720, 504)
    hovering_btn0 = is_paused and (2.65 <= t < click_confirm_t)
    hotspots = draw_tutorial_video_picture(
        canvas,
        vbox,
        video_time=vid_time,
        show_hotspots=is_paused,
        hovered_idx=0 if hovering_btn0 else None,
        degraded=False,
    )
    play_btn_pos = draw_player_controls(canvas, pbox, paused=is_paused, cur_sec=vid_time, tot_sec=24.0)

    d = ImageDraw.Draw(canvas)
    f_stat = get_font("sans", 13, "medium")
    if is_paused:
        d.ellipse((56, 520, 66, 530), fill=(16, 185, 129, 255))
        d.text(
            (74, 516),
            "2 actions available  ·  Signed by example.org (Ed25519 verified)",
            font=f_stat,
            fill=(167, 243, 208, 255),
        )
    else:
        d.ellipse((56, 520, 66, 530), fill=(56, 189, 248, 255))
        d.text(
            (74, 516),
            "Manifest verified  ·  Pause the video to interact with buttons in the frame",
            font=f_stat,
            fill=(148, 163, 184, 255),
        )

    # Right column: Explainer + Live Manifest Card
    rx0, rx1 = 758, 1084
    aa_rounded_rect(
        canvas,
        (rx0, 74, rx1, 316),
        radius=12,
        fill=(30, 41, 59, 230),
        outline=(71, 85, 105, 180),
        width=1,
    )
    d = ImageDraw.Draw(canvas)
    f_rk = get_font("mono", 11, "bold")
    d.text((rx0 + 20, 92), "HOW IT WORKS", font=f_rk, fill=(56, 189, 248, 255))
    f_rh = get_font("sans", 19, "bold")
    d.text((rx0 + 20, 114), "Interactivity travels", font=f_rh, fill=(255, 255, 255, 255))
    d.text((rx0 + 20, 138), "beside the video", font=f_rh, fill=(255, 255, 255, 255))

    f_rb = get_font("sans", 14, "regular")
    bullets = [
        "• Video stays a plain MP4 file.",
        "• A signed JSON manifest maps",
        "  regions + timestamps to actions.",
        "• Data, never code: every link or",
        "  clipboard copy asks first.",
    ]
    for i, line in enumerate(bullets):
        d.text((rx0 + 20, 174 + i * 23), line, font=f_rb, fill=(203, 213, 225, 255))

    # Mini JSON snippet card on bottom-right
    aa_rounded_rect(
        canvas,
        (rx0, 332, rx1, 556),
        radius=12,
        fill=(15, 23, 42, 245),
        outline=(51, 65, 85, 200),
        width=1,
    )
    d = ImageDraw.Draw(canvas)
    d.text((rx0 + 18, 348), "SIGNED MANIFEST (.rimp.jws)", font=f_rk, fill=(245, 158, 11, 255))
    f_j = get_font("mono", 12, "regular")
    json_lines = [
        '{ "publisher": "example.org",',
        '  "interactions": [{',
        '    "start": 6000, "end": 14000,',
        '    "region": {"x":0.07, "y":0.64,',
        '               "w":0.41, "h":0.15},',
        '    "action": {',
        '      "type": "copy_text",',
        '      "text": "npm install @rimp/web"',
        "    }",
        "  }] }",
    ]
    for i, jl in enumerate(json_lines):
        col = (167, 243, 208, 255) if '"copy_text"' in jl or '"npm' in jl else (203, 213, 225, 235)
        d.text((rx0 + 18, 372 + i * 17), jl, font=f_j, fill=col)

    # Safety Confirmation Dialog (3.20s .. 4.65s)
    confirm_btn_center = (486, 382)
    if click_hotspot_t <= t < click_confirm_t:
        dim = Image.new("RGBA", (668, 380), (8, 13, 24, 155))
        canvas.alpha_composite(dim, (52, 124))

        pop = ease_out_back((t - click_hotspot_t) / 0.22)
        dw, dh = int(390 * pop), int(206 * pop)
        dx0 = 386 - dw // 2
        dy0 = 304 - dh // 2
        aa_rounded_rect(
            canvas,
            (dx0, dy0, dx0 + dw, dy0 + dh),
            radius=12,
            fill=(255, 255, 255, 255),
            outline=(148, 163, 184, 255),
            width=1,
            shadow=(0, 12, 20, 150),
        )
        if pop > 0.85:
            d = ImageDraw.Draw(canvas)
            f_dh = get_font("sans", 18, "bold")
            d.text((dx0 + 22, dy0 + 18), "Copy this text?", font=f_dh, fill=(17, 24, 39, 255))

            aa_rounded_rect(canvas, (dx0 + 22, dy0 + 52, dx0 + dw - 22, dy0 + 92), radius=6, fill=(241, 245, 249, 255))
            d = ImageDraw.Draw(canvas)
            f_dc = get_font("mono", 14, "bold")
            d.text((dx0 + 34, dy0 + 63), "npm install @rimp/web", font=f_dc, fill=(15, 23, 42, 255))

            f_dt = get_font("sans", 11, "bold")
            d.text((dx0 + 22, dy0 + 104), "ADDED TO THIS VIDEO BY", font=f_dt, fill=(100, 116, 139, 255))
            f_dv = get_font("sans", 14, "medium")
            d.text((dx0 + 22, dy0 + 120), "example.org  (signature verified)", font=f_dv, fill=(17, 24, 39, 255))

            aa_rounded_rect(
                canvas,
                (dx0 + dw - 186, dy0 + dh - 48, dx0 + dw - 106, dy0 + dh - 14),
                radius=6,
                fill=(255, 255, 255, 255),
                outline=(11, 61, 145, 255),
                width=1,
            )
            aa_rounded_rect(
                canvas,
                (dx0 + dw - 96, dy0 + dh - 48, dx0 + dw - 22, dy0 + dh - 14),
                radius=6,
                fill=(11, 61, 145, 255),
            )
            d = ImageDraw.Draw(canvas)
            f_b = get_font("sans", 13, "bold")
            d.text((dx0 + dw - 167, dy0 + dh - 39), "Cancel", font=f_b, fill=(11, 61, 145, 255))
            d.text((dx0 + dw - 76, dy0 + dh - 39), "Copy", font=f_b, fill=(255, 255, 255, 255))
            confirm_btn_center = (dx0 + dw - 59, dy0 + dh - 31)

    # Copied toast after confirmation
    if t >= click_confirm_t:
        aa_rounded_rect(
            canvas,
            (204, 142, 568, 188),
            radius=22,
            fill=(6, 78, 59, 248),
            outline=(16, 185, 129, 255),
            width=2,
            shadow=(0, 6, 14, 120),
        )
        draw_vec_icon(canvas, "check", 230, 165, size=15, color=(52, 211, 153, 255))
        d = ImageDraw.Draw(canvas)
        f_toast = get_font("sans", 15, "bold")
        d.text((246, 155), 'Copied "npm install @rimp/web"', font=f_toast, fill=(236, 253, 245, 255))

    f_cap = get_font("sans", 15, "medium")
    d = ImageDraw.Draw(canvas)
    d.text(
        (38, 588),
        "Viewers never retype commands or URLs from paused pixels — and nothing executes without consent.",
        font=f_cap,
        fill=(148, 163, 184, 245),
    )

    hs0 = hotspots[0]
    hs0_center = ((hs0[0] + hs0[2]) // 2, (hs0[1] + hs0[3]) // 2)
    start_pos = (420, 320)

    if t < 0.7:
        cx, cy = start_pos
    elif t < pause_t:
        p = ease_in_out((t - 0.7) / (pause_t - 0.7))
        cx = lerp(start_pos[0], play_btn_pos[0], p)
        cy = lerp(start_pos[1], play_btn_pos[1], p)
    elif t < 2.2:
        cx, cy = play_btn_pos
    elif t < 3.05:
        p = ease_in_out((t - 2.2) / 0.85)
        cx = lerp(play_btn_pos[0], hs0_center[0], p)
        cy = lerp(play_btn_pos[1], hs0_center[1], p)
    elif t < 3.65:
        cx, cy = hs0_center
    elif t < 4.45:
        p = ease_in_out((t - 3.65) / 0.80)
        cx = lerp(hs0_center[0], confirm_btn_center[0], p)
        cy = lerp(hs0_center[1], confirm_btn_center[1], p)
    else:
        p = ease_in_out(min(1.0, (t - 4.85) / 0.9)) if t > 4.85 else 0.0
        cx = lerp(confirm_btn_center[0], 540, p)
        cy = lerp(confirm_btn_center[1], 430, p)

    click_age = None
    for ct in (pause_t, click_hotspot_t, click_confirm_t):
        if 0.0 <= t - ct <= 0.45:
            click_age = t - ct
            break

    draw_cursor(canvas, cx, cy, click_age=click_age)
    return canvas


def render_chapter_2(t: float) -> Image.Image:
    """6.4s .. 10.8s — Video gets shared through chat/social: metadata stripped, trimmed, shrunk, padded."""
    local_t = t - 6.4
    canvas = BASE_BG.copy()
    draw_stepper(canvas, t)

    d = ImageDraw.Draw(canvas)
    f_h = get_font("sans", 24, "bold")
    d.text((38, 78), "What happens when the video is shared through a messaging app?", font=f_h, fill=(255, 255, 255, 255))
    f_sub = get_font("sans", 15, "regular")
    d.text(
        (38, 110),
        "Every platform strips custom metadata, re-encodes the frames, and often trims or letterboxes the picture.",
        font=f_sub,
        fill=(148, 163, 184, 255),
    )

    # Left Card: Original Published Video + Sidecar
    aa_rounded_rect(
        canvas,
        (38, 152, 342, 536),
        radius=12,
        fill=(15, 23, 42, 245),
        outline=(56, 189, 248, 180),
        width=1,
        shadow=(0, 8, 16, 100),
    )
    d = ImageDraw.Draw(canvas)
    f_tag = get_font("mono", 11, "bold")
    d.text((58, 172), "PUBLISHER'S ORIGINAL", font=f_tag, fill=(56, 189, 248, 255))
    f_card_h = get_font("sans", 18, "bold")
    d.text((58, 194), "tutorial.mp4", font=f_card_h, fill=(255, 255, 255, 255))

    draw_tutorial_video_picture(canvas, (58, 228, 322, 376), video_time=6.5, show_hotspots=True, degraded=False)

    d = ImageDraw.Draw(canvas)
    f_meta = get_font("sans", 13, "medium")
    d.text((58, 412), "1280 × 720  ·  24.0 s", font=f_meta, fill=(203, 213, 225, 255))

    draw_vec_icon(canvas, "check", 65, 448, size=14, color=(52, 211, 153, 255))
    d = ImageDraw.Draw(canvas)
    d.text((78, 439), "Signed trailer.rimp.jws", font=f_meta, fill=(52, 211, 153, 255))

    draw_vec_icon(canvas, "check", 65, 476, size=14, color=(52, 211, 153, 255))
    d = ImageDraw.Draw(canvas)
    d.text((78, 467), "2 interactive buttons", font=f_meta, fill=(52, 211, 153, 255))

    # Center Pipeline: Stripping & Re-encoding Mutations
    cx0, cx1 = 368, 752
    aa_rounded_rect(
        canvas,
        (cx0, 152, cx1, 536),
        radius=12,
        fill=(30, 41, 59, 215),
        outline=(71, 85, 105, 160),
        width=1,
    )
    d = ImageDraw.Draw(canvas)
    d.text((cx0 + 22, 172), "SHARED VIA CHAT / SOCIAL PLATFORM", font=f_tag, fill=(251, 191, 36, 255))
    d.text((cx0 + 22, 194), "Transcoded & stripped in transit", font=f_card_h, fill=(255, 255, 255, 255))

    mutations = [
        (0.35, "cross", "Sidecar & container metadata stripped", "Manifest file is gone; MP4 tags wiped", (244, 63, 94)),
        (0.95, "trim", "Trimmed −3.3 s from the start", "Timestamps no longer start at 0:00", (245, 158, 11)),
        (1.55, "shrink", "Shrunk to 426 × 240 & re-encoded", "Compression alters every pixel value", (245, 158, 11)),
        (2.15, "bars", "Padded into 640 × 640 black bars", "Button coordinates shift inside frame", (245, 158, 11)),
    ]

    for idx, (appear_t, icon_kind, title, sub, accent) in enumerate(mutations):
        my0 = 236 + idx * 70
        prog = ease_in_out((local_t - appear_t) / 0.35)
        if prog <= 0:
            aa_rounded_rect(
                canvas,
                (cx0 + 20, my0, cx1 - 20, my0 + 58),
                radius=9,
                fill=(15, 23, 42, 120),
                outline=(51, 65, 85, 100),
                width=1,
            )
            continue

        slide_x = int(lerp(-12, 0, prog))
        alpha_f = int(255 * prog)
        aa_rounded_rect(
            canvas,
            (cx0 + 20 + slide_x, my0, cx1 - 20 + slide_x, my0 + 58),
            radius=9,
            fill=(15, 23, 42, int(240 * prog)),
            outline=(accent[0], accent[1], accent[2], int(200 * prog)),
            width=1,
        )
        ic_cx, ic_cy = cx0 + 48 + slide_x, my0 + 29
        aa_rounded_rect(
            canvas,
            (ic_cx - 16, ic_cy - 16, ic_cx + 16, ic_cy + 16),
            radius=16,
            fill=(accent[0], accent[1], accent[2], int(42 * prog)),
            outline=(accent[0], accent[1], accent[2], int(215 * prog)),
            width=1,
        )
        draw_vec_icon(canvas, icon_kind, ic_cx, ic_cy, size=15, color=(accent[0], accent[1], accent[2], alpha_f))

        d = ImageDraw.Draw(canvas)
        f_mt = get_font("sans", 14, "bold")
        f_ms = get_font("sans", 12, "regular")
        d.text((cx0 + 76 + slide_x, my0 + 11), title, font=f_mt, fill=(255, 255, 255, alpha_f))
        d.text((cx0 + 76 + slide_x, my0 + 32), sub, font=f_ms, fill=(148, 163, 184, alpha_f))

    # Right Card: Bare Copy Arriving at Viewer
    arrived = ease_in_out((local_t - 2.3) / 0.45)
    aa_rounded_rect(
        canvas,
        (778, 152, 1082, 536),
        radius=12,
        fill=(15, 23, 42, 245),
        outline=(244, 63, 94, int(190 * max(0.35, arrived))),
        width=1,
        shadow=(0, 8, 16, 100),
    )
    d = ImageDraw.Draw(canvas)
    d.text((798, 172), "ARRIVES AT VIEWER", font=f_tag, fill=(251, 113, 133, 255))
    d.text((798, 194), "WA-20261130.mp4", font=f_card_h, fill=(255, 255, 255, 255))

    pad_box = (836, 228, 1024, 398)
    d.rounded_rectangle(pad_box, radius=6, fill=(0, 0, 0, 255), outline=(51, 65, 85, 220), width=1)
    draw_tutorial_video_picture(canvas, (838, 260, 1022, 366), video_time=6.5, show_hotspots=False, degraded=True)
    d = ImageDraw.Draw(canvas)
    f_bar = get_font("mono", 10, "regular")
    d.text((882, 239), "BLACK LETTERBOX", font=f_bar, fill=(100, 116, 139, 220))
    d.text((882, 374), "BLACK LETTERBOX", font=f_bar, fill=(100, 116, 139, 220))

    d.text((798, 412), "426 × 240 padded  ·  20.7 s", font=f_meta, fill=(203, 213, 225, 255))
    draw_vec_icon(canvas, "cross", 805, 448, size=14, color=(251, 113, 133, 255))
    d = ImageDraw.Draw(canvas)
    d.text((818, 439), "0 metadata attached", font=f_meta, fill=(251, 113, 133, 255))
    d.text((800, 467), "?   How do buttons come back?", font=f_meta, fill=(251, 191, 36, 255))

    f_cap = get_font("sans", 15, "medium")
    d.text(
        (38, 588),
        "Embedded MP4 tracks die here. RIMP keeps interactivity alive by recognising the frames themselves.",
        font=f_cap,
        fill=(203, 213, 225, 250),
    )
    return canvas


def render_chapter_3(t: float) -> Image.Image:
    """10.8s .. 17.5s — Viewer's player hashes 12 frames locally, verifies & aligns, restores buttons!"""
    local_t = t - 10.8
    canvas = BASE_BG.copy()
    draw_stepper(canvas, t)

    pause_t = 3.15
    click_t = 4.65
    recovered_ready = local_t >= 2.25
    is_paused = local_t >= pause_t

    copy_cur_sec = 2.9 + (local_t if not is_paused else pause_t) * 0.6

    # Left Card: Viewer's Player playing the bare, padded, trimmed copy
    aa_rounded_rect(
        canvas,
        (36, 74, 654, 556),
        radius=12,
        fill=(15, 23, 42, 250),
        outline=(16, 185, 129, 210) if recovered_ready else (71, 85, 105, 200),
        width=2 if recovered_ready else 1,
        shadow=(0, 10, 18, 120),
    )
    d = ImageDraw.Draw(canvas)
    d.rounded_rectangle((37, 75, 653, 112), radius=12, fill=(30, 41, 59, 255))
    d.rectangle((37, 98, 653, 112), fill=(30, 41, 59, 255))
    for i, col in enumerate([(244, 63, 94), (245, 158, 11), (16, 185, 129)]):
        d.ellipse((54 + i * 18, 88, 64 + i * 18, 98), fill=col)
    f_url = get_font("mono", 12, "regular")
    d.text((120, 86), "WA-20261130.mp4  (bare copy · trimmed · padded · no manifest)", font=f_url, fill=(203, 213, 225, 255))

    outer_v = (54, 124, 636, 464)
    pbox = (54, 124, 636, 504)
    d.rectangle(outer_v, fill=(0, 0, 0, 255))
    f_lb = get_font("mono", 10, "regular")
    d.text((252, 138), "ADDED BLACK BARS (IGNORED BY RIMP)", font=f_lb, fill=(100, 116, 139, 190))
    d.text((252, 442), "ADDED BLACK BARS (IGNORED BY RIMP)", font=f_lb, fill=(100, 116, 139, 190))

    inner_v = (54, 162, 636, 426)
    hovering_btn0 = is_paused and (local_t >= 4.0)
    hotspots = draw_tutorial_video_picture(
        canvas,
        inner_v,
        video_time=copy_cur_sec + 3.3,
        show_hotspots=(recovered_ready and is_paused),
        hovered_idx=0 if hovering_btn0 else None,
        degraded=True,
    )
    play_btn_pos = draw_player_controls(canvas, pbox, paused=is_paused, cur_sec=copy_cur_sec, tot_sec=20.7)

    d = ImageDraw.Draw(canvas)
    f_stat = get_font("sans", 13, "medium")
    if recovered_ready:
        d.ellipse((58, 520, 68, 530), fill=(16, 185, 129, 255))
        d.text(
            (76, 516),
            "Recovered 2 actions (example.org) · Offset +3.3 s (±0.25 s) · 1.1 s",
            font=f_stat,
            fill=(167, 243, 208, 255),
        )
    else:
        d.ellipse((58, 520, 68, 530), fill=(251, 191, 36, 255))
        d.text(
            (76, 516),
            "Sampling 12 local frame fingerprints (32 B each — video stays on device)…",
            font=f_stat,
            fill=(253, 230, 138, 255),
        )

    # Right Column: Live Recovery Pipeline HUD
    rx0, rx1 = 676, 1084
    aa_rounded_rect(
        canvas,
        (rx0, 74, rx1, 556),
        radius=12,
        fill=(30, 41, 59, 235),
        outline=(71, 85, 105, 190),
        width=1,
    )
    d = ImageDraw.Draw(canvas)
    f_rk = get_font("mono", 11, "bold")
    d.text((rx0 + 20, 92), "PERCEPTUAL RECOVERY ENGINE", font=f_rk, fill=(56, 189, 248, 255))
    f_rh = get_font("sans", 19, "bold")
    d.text((rx0 + 20, 114), "Restored in 3 local checks", font=f_rh, fill=(255, 255, 255, 255))

    stages = [
        (
            0.20,
            "1. Sample 12 PDQ frame hashes",
            "32 bytes per frame · Video never uploaded",
            "✓  12 × 256-bit hashes computed locally",
        ),
        (
            0.95,
            "2. Query registry & verify key",
            "Registry is untrusted; signature must match",
            "✓  Valid Ed25519 sig by example.org",
        ),
        (
            1.70,
            "3. Align trim & letterbox geometry",
            "11 / 12 frames match reference at +3.3 s",
            "✓  Time shifted +3.3 s · Bars excluded",
        ),
    ]

    for idx, (st_t, st_title, st_sub, st_ok) in enumerate(stages):
        sy0 = 154 + idx * 108
        done = local_t >= st_t + 0.55
        active = st_t <= local_t < st_t + 0.55

        border_col = (16, 185, 129, 210) if done else ((56, 189, 248, 220) if active else (51, 65, 85, 150))
        aa_rounded_rect(
            canvas,
            (rx0 + 18, sy0, rx1 - 18, sy0 + 94),
            radius=10,
            fill=(15, 23, 42, 235),
            outline=border_col,
            width=2 if (active or done) else 1,
        )
        d = ImageDraw.Draw(canvas)
        f_st = get_font("sans", 14, "bold")
        f_ss = get_font("sans", 12, "regular")
        f_so = get_font("mono", 11, "bold")
        d.text((rx0 + 32, sy0 + 12), st_title, font=f_st, fill=(255, 255, 255, 255))
        d.text((rx0 + 32, sy0 + 34), st_sub, font=f_ss, fill=(148, 163, 184, 255))

        if done:
            d.text((rx0 + 32, sy0 + 62), st_ok, font=f_so, fill=(52, 211, 153, 255))
        elif active:
            n_lit = int(((local_t - st_t) / 0.55) * 12)
            for b_i in range(12):
                bx = rx0 + 32 + b_i * 26
                col = (56, 189, 248, 255) if b_i <= n_lit else (51, 65, 85, 180)
                d.rounded_rectangle((bx, sy0 + 62, bx + 20, sy0 + 76), radius=3, fill=col)
        else:
            d.text((rx0 + 32, sy0 + 62), "Waiting…", font=f_so, fill=(100, 116, 139, 200))

    aa_rounded_rect(
        canvas,
        (rx0 + 18, 484, rx1 - 18, 540),
        radius=9,
        fill=(6, 78, 59, 180) if recovered_ready else (15, 23, 42, 180),
        outline=(16, 185, 129, 180) if recovered_ready else (51, 65, 85, 140),
        width=1,
    )
    d = ImageDraw.Draw(canvas)
    f_bm = get_font("sans", 13, "bold")
    f_bs = get_font("sans", 12, "regular")
    d.text((rx0 + 32, 493), "96 / 96 altered copies recovered", font=f_bm, fill=(236, 253, 245, 255))
    d.text((rx0 + 32, 514), "0 false matches across 672 wrong-video trials", font=f_bs, fill=(167, 243, 208, 230))

    if local_t >= click_t:
        aa_rounded_rect(
            canvas,
            (158, 180, 532, 226),
            radius=22,
            fill=(6, 78, 59, 248),
            outline=(16, 185, 129, 255),
            width=2,
            shadow=(0, 6, 14, 130),
        )
        draw_vec_icon(canvas, "check", 184, 203, size=15, color=(52, 211, 153, 255))
        d = ImageDraw.Draw(canvas)
        f_toast = get_font("sans", 15, "bold")
        d.text((200, 193), 'Copied "npm install @rimp/web"', font=f_toast, fill=(236, 253, 245, 255))

    f_cap = get_font("sans", 15, "medium")
    d.text(
        (38, 588),
        "Buttons land in the right place at the right time — or if anything fails verification, the video plays normally.",
        font=f_cap,
        fill=(203, 213, 225, 250),
    )

    hs0 = hotspots[0]
    hs0_center = ((hs0[0] + hs0[2]) // 2, (hs0[1] + hs0[3]) // 2)
    wait_pos = (520, 340)

    if local_t < 2.35:
        cx, cy = wait_pos
    elif local_t < pause_t:
        p = ease_in_out((local_t - 2.35) / (pause_t - 2.35))
        cx = lerp(wait_pos[0], play_btn_pos[0], p)
        cy = lerp(wait_pos[1], play_btn_pos[1], p)
    elif local_t < 3.65:
        cx, cy = play_btn_pos
    elif local_t < 4.45:
        p = ease_in_out((local_t - 3.65) / 0.80)
        cx = lerp(play_btn_pos[0], hs0_center[0], p)
        cy = lerp(play_btn_pos[1], hs0_center[1], p)
    else:
        p = ease_in_out(min(1.0, (local_t - 5.1) / 0.9)) if local_t > 5.1 else 0.0
        cx = lerp(hs0_center[0], 420, p)
        cy = lerp(hs0_center[1], 320, p)

    click_age = None
    for ct in (pause_t, click_t):
        if 0.0 <= local_t - ct <= 0.45:
            click_age = local_t - ct
            break

    draw_cursor(canvas, cx, cy, click_age=click_age)
    return canvas


def render_frame(n: int) -> Image.Image:
    t = n / FPS
    fade = 0.35

    if t < 6.4 - fade:
        img = render_chapter_1(t)
    elif t < 6.4:
        alpha = ease_in_out((t - (6.4 - fade)) / fade)
        img = Image.blend(render_chapter_1(t), render_chapter_2(6.4), alpha)
    elif t < 10.8 - fade:
        img = render_chapter_2(t)
    elif t < 10.8:
        alpha = ease_in_out((t - (10.8 - fade)) / fade)
        img = Image.blend(render_chapter_2(t), render_chapter_3(10.8), alpha)
    elif t < DURATION - fade:
        img = render_chapter_3(t)
    else:
        alpha = ease_in_out((t - (DURATION - fade)) / fade)
        img = Image.blend(render_chapter_3(t), render_chapter_1(0.0), alpha)

    return img.convert("RGB")


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    mp4_path = OUT_DIR / "hero.mp4"
    gif_path = OUT_DIR / "hero.gif"
    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()

    print(f"Rendering {TOTAL_FRAMES} frames ({W}x{H} @ {FPS} fps)...")
    with tempfile.TemporaryDirectory() as tmpdir:
        raw_mkv = Path(tmpdir) / "lossless.mkv"
        palette_path = Path(tmpdir) / "palette.png"

        # 1. Pipe exact RGB frames once into lossless raw/ffv1 container so both MP4 and GIF
        #    encode from bit-exact pixels (zero H.264 noise in GIF -> tiny size & crisp edges!)
        cmd_raw = [
            ffmpeg,
            "-y",
            "-loglevel",
            "error",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgb24",
            "-s",
            f"{W}x{H}",
            "-r",
            str(FPS),
            "-i",
            "-",
            "-c:v",
            "ffv1",
            "-pix_fmt",
            "bgr0",
            str(raw_mkv),
        ]
        proc = subprocess.Popen(cmd_raw, stdin=subprocess.PIPE)
        for n in range(TOTAL_FRAMES):
            proc.stdin.write(render_frame(n).tobytes())
        proc.stdin.close()
        if proc.wait() != 0:
            raise SystemExit("ffmpeg lossless capture failed")

        # 2. High-quality H.264 MP4 (for optional GitHub drag-and-drop video upload or web docs)
        subprocess.run(
            [
                ffmpeg,
                "-y",
                "-loglevel",
                "error",
                "-i",
                str(raw_mkv),
                "-c:v",
                "libx264",
                "-pix_fmt",
                "yuv420p",
                "-crf",
                "20",
                "-preset",
                "slow",
                "-movflags",
                "+faststart",
                str(mp4_path),
            ],
            check=True,
        )

        # 3. Clean palette-optimized GIF directly from lossless RGB (zero block noise!)
        subprocess.run(
            [
                ffmpeg,
                "-y",
                "-loglevel",
                "error",
                "-i",
                str(raw_mkv),
                "-vf",
                "palettegen=max_colors=256:stats_mode=full",
                str(palette_path),
            ],
            check=True,
        )
        subprocess.run(
            [
                ffmpeg,
                "-y",
                "-loglevel",
                "error",
                "-i",
                str(raw_mkv),
                "-i",
                str(palette_path),
                "-lavfi",
                "paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle",
                "-loop",
                "0",
                str(gif_path),
            ],
            check=True,
        )

    print(f"Wrote {mp4_path.name}: {mp4_path.stat().st_size / 1024:.1f} KB")
    print(f"Wrote {gif_path.name}: {gif_path.stat().st_size / 1024:.1f} KB")


if __name__ == "__main__":
    main()
