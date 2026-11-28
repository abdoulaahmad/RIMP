"""Writes PDQ test vectors computed by the reference library (pdqhash, which
wraps Meta's C++ implementation).

Test images are drawn from integer formulas, so the TypeScript tests can draw
the very same pixels and only the expected hashes need to be stored.

    spike/.venv/bin/python -I tools/make-pdq-vectors.py
"""
import json
from pathlib import Path

import numpy as np
import pdqhash

SIZES = [(64, 64), (100, 80), (256, 256), (640, 360), (333, 517), (1280, 720), (1080, 2424)]
PATTERNS = ["gradient", "checker", "noise", "rings", "bars", "flat"]


def image(pattern, w, h):
    y, x = np.mgrid[0:h, 0:w].astype(np.int64)
    out = np.zeros((h, w, 3), dtype=np.int64)
    for c in range(3):
        if pattern == "gradient":
            v = [x * 255 // (w - 1), y * 255 // (h - 1), (x + y) * 255 // (w + h - 2)][c]
        elif pattern == "checker":
            v = ((x // 16 + y // 16) % 2) * 200 + 20 + c * 10
        elif pattern == "noise":
            v = (((x // 8) * 73856093) ^ ((y // 8) * 19349663) ^ (c * 83492791)) & 0xFF
        elif pattern == "rings":
            v = ((((2 * x - w) ** 2 + (2 * y - h) ** 2) >> 8) + c * 40) & 0xFF
        elif pattern == "bars":
            v = np.where((y % 24 < 3) & (x % 97 < 60), 255, 30 + (x * y) % 50)
        else:
            v = np.full((h, w), 128)
        out[:, :, c] = v
    return out.astype(np.uint8)


vectors = []
for w, h in SIZES:
    for pattern in PATTERNS:
        bits, quality = pdqhash.compute(image(pattern, w, h))
        vectors.append({"pattern": pattern, "width": w, "height": h,
                        "hash": np.packbits(bits.astype(np.uint8)).tobytes().hex(), "quality": int(quality)})

target = Path(__file__).resolve().parent.parent / "packages" / "fingerprint" / "test" / "pdq-vectors.json"
target.write_text(json.dumps({"source": f"pdqhash {pdqhash.__version__ if hasattr(pdqhash, '__version__') else '0.2.9'}",
                              "vectors": vectors}, indent=1) + "\n")
print(len(vectors), "vectors")
for v in vectors[:8]:
    print(v)
