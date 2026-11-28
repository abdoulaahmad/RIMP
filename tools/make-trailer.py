"""Draws the demo trailer and writes the manifest that matches it.

The buttons in the picture and the hotspot regions in the manifest come from
the same table below, so they cannot drift apart.

Run from the repository root with a Python that has Pillow and imageio-ffmpeg
(the spike's virtual environment has both):

    spike/.venv/bin/python -I tools/make-trailer.py
"""
import json
import subprocess
from pathlib import Path

import imageio_ffmpeg
from PIL import Image, ImageDraw, ImageFont

W, H, FPS, SECONDS = 1280, 720, 10, 24
OUT = Path(__file__).resolve().parent.parent / "apps" / "demo" / "public"
FONT = "/System/Library/Fonts/Supplemental/Arial.ttf"
BOLD = "/System/Library/Fonts/Supplemental/Arial Bold.ttf"

# Placeholder publisher. Replace with the demo's real domain once it has one.
PUBLISHER = "example.org"

SCENES = [
    {"start": 0, "end": 8, "bg": (16, 42, 92), "title": "RIMP demo trailer",
     "text": "Pause the video to see what you can do."},
    {"start": 8, "end": 16, "bg": (18, 78, 70), "title": "Install the player",
     "text": "npm install @rimp/web", "mono": True},
    {"start": 16, "end": 24, "bg": (88, 36, 84), "title": "That is the whole idea",
     "text": "The video is ordinary. The actions travel beside it."},
]

# Regions are fractions of the frame. Times are seconds.
BUTTONS = [
    {"id": "read-docs", "scene": 0, "start": 1, "end": 8, "label": "Read the docs",
     "region": (0.36, 0.60, 0.28, 0.12),
     "action": {"type": "open_url", "url": f"https://{PUBLISHER}/"}},
    {"id": "copy-install", "scene": 1, "start": 8, "end": 16, "label": "Copy the install command",
     "drawn": "Copy command", "region": (0.36, 0.60, 0.28, 0.12),
     "action": {"type": "copy_text", "text": "npm install @rimp/web"}},
    {"id": "about", "scene": 2, "start": 16, "end": 24, "label": "About this demo",
     "region": (0.14, 0.60, 0.32, 0.12),
     "action": {"type": "show_info", "title": "About this demo",
                "body": "This trailer is an ordinary MP4 file.\n"
                        "The buttons you see while paused come from a separate manifest, "
                        "matched to the video by time and position."}},
    {"id": "watch-again", "scene": 2, "start": 16, "end": 24, "label": "Watch again",
     "region": (0.54, 0.60, 0.32, 0.12),
     "action": {"type": "seek", "to": 0}},
]


def font(path, size):
    return ImageFont.truetype(path, size)


def centred(draw, text, y, f, fill=(255, 255, 255)):
    width = draw.textlength(text, font=f)
    draw.text(((W - width) / 2, y), text, font=f, fill=fill)


def frame(n):
    t = n / FPS
    scene_index = next(i for i, s in enumerate(SCENES) if s["start"] <= t < s["end"])
    scene = SCENES[scene_index]
    img = Image.new("RGB", (W, H), scene["bg"])
    d = ImageDraw.Draw(img)
    centred(d, scene["title"], 150, font(BOLD, 64))
    if scene.get("mono"):
        box = (W * 0.25, 270, W * 0.75, 350)
        d.rounded_rectangle(box, 10, fill=(8, 30, 28))
        centred(d, scene["text"], 290, font("/System/Library/Fonts/Menlo.ttc", 34), (160, 255, 200))
    else:
        centred(d, scene["text"], 290, font(FONT, 34), (220, 228, 245))
    for b in BUTTONS:
        if b["scene"] != scene_index:
            continue
        x, y, w, h = b["region"]
        box = (x * W, y * H, (x + w) * W, (y + h) * H)
        d.rounded_rectangle(box, 14, fill=(255, 255, 255))
        f = font(BOLD, 32)
        text = b.get("drawn", b["label"])
        tw = d.textlength(text, font=f)
        d.text((box[0] + (box[2] - box[0] - tw) / 2, box[1] + (box[3] - box[1] - 36) / 2), text, font=f, fill=scene["bg"])
    # A moving bar and a clock, so playback is visible.
    d.rectangle((0, H - 12, W * t / SECONDS, H), fill=(255, 191, 0))
    d.text((W - 120, 30), f"{t:04.1f} s", font=font(FONT, 28), fill=(255, 255, 255))
    return img


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    target = OUT / "trailer.mp4"
    cmd = [imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-loglevel", "error",
           "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
           "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "23", "-g", str(FPS),
           "-movflags", "+faststart", str(target)]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    for n in range(FPS * SECONDS):
        proc.stdin.write(frame(n).tobytes())
    proc.stdin.close()
    if proc.wait() != 0:
        raise SystemExit("ffmpeg failed")

    manifest = {
        "version": "0.2",
        "mediaId": "urn:uuid:7b1d4c52-9a3e-4f60-8c21-5e0d6a9f3b17",
        "revision": 1,
        "publisher": PUBLISHER,
        "reference": {"width": W, "height": H, "durationMs": SECONDS * 1000},
        "expires": "2027-11-28T00:00:00Z",
        "interactions": [
            {"id": b["id"], "start": b["start"] * 1000, "end": b["end"] * 1000,
             "region": dict(zip("xywh", b["region"])), "trigger": "paused",
             "label": b["label"], "action": b["action"]}
            for b in BUTTONS
        ],
    }
    (OUT / "trailer.rimp.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print("wrote", target, target.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
