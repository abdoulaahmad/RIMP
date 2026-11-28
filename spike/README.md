# Feasibility spike (M0)

Purpose: measure, on real screen recordings, whether PDQ frame fingerprints are good enough before the design is frozen. This is throwaway code; nothing here ships.

It answers four questions from the development plan:

1. Do copies of a clip (recompressed, resized, trimmed, letterboxed, sent through a messaging app) still match the original?
2. Can different clips be told apart, especially two recordings of the same application?
3. Is the time offset of a trimmed copy recovered?
4. How much of each clip has frames good enough to use?

It does not compare browsers. It decodes with FFmpeg and hashes with the reference PDQ library, so the cross-browser check moves to M3, when the browser implementation exists.

## What you need to provide

1. **About 10 screen recordings** in `clips/originals/`. Short is fine: 20 seconds to 3 minutes each.
2. **Name each file `<app>__<title>.mp4`**, with two underscores, for example `figma__export-assets.mp4`. Files with the same `<app>` part are treated as recordings of the same application.
3. **Include two or three recordings of the same application.** This is the hard case and the main thing being tested.
4. **Messaging round trips** for at least a few clips, on at least two platforms. Send the clip to yourself, download it again, and save it under `clips/platform/<platform>/` with the same file name as the original, for example `clips/platform/whatsapp/figma__export-assets.mp4`.

Send clips as video, not as a document or file attachment, so that the platform recompresses them.

## How to run it

From this folder:

```
.venv/bin/python -I spike.py variants
.venv/bin/python -I spike.py run
```

The first command makes seven test variants of every original in `out/variants/`. The second hashes everything and writes `out/report.md` and `out/results.json`.

## Status

The script has been run end to end on three synthetic clips to check that it works. Those numbers are not evidence about real recordings and are not kept.
