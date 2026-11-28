# Feasibility spike report (M0), 2026-11-28

Purpose: report what was measured about PDQ frame fingerprints on real screen recordings, and what it means for the design.

| Status | Version | Date |
| --- | --- | --- |
| Reported: generated variants and WhatsApp copies measured; a second platform not tested | 0.2 | 2026-11-28 |

## Summary

On 8 phone screen recordings, 56 generated copies and 8 copies sent through WhatsApp, frame fingerprints identified the right clip every time and never matched a clip from a different app. Every sampled frame of every WhatsApp copy matched its original. The evidence supports continuing with frame fingerprints alone, without audio. Only one messaging platform was tested.

## What was tested

- **Clips:** 8 portrait phone screen recordings, 1080 by 2424, 22 to 52 seconds each. Three are of YouTube, two of a Quran app, three of other apps.
- **Copies:** 7 per clip, made with FFmpeg: recompressed, resized to 720 and 360 pixels wide, frame rate reduced to 15, trimmed by 3.3 seconds, trimmed by 7.7 seconds and resized, and padded with black bars to a square.
- **Method:** frames sampled twice a second, hashed with the reference PDQ library. A match is a distance of 31 bits or less out of 256. Recovery imitates the player: 12 sampled frames, matched against all 8 originals, voting on the time offset.

## Results

### Identification

| Kind of copy | Frames matching the original | Right clip identified | Passes a stricter rule |
| --- | --- | --- | --- |
| Recompressed | 95% | 8 of 8 | 8 of 8 |
| 720 wide | 95% | 8 of 8 | 8 of 8 |
| 360 wide | 95% | 8 of 8 | 7 of 8 |
| Padded with bars | 94% | 8 of 8 | 7 of 8 |
| 15 frames per second | 63% | 8 of 8 | 5 of 8 |
| Trimmed 3.3 s | 61% | 8 of 8 | 7 of 8 |
| Trimmed 7.7 s and 360 wide | 55% | 8 of 8 | 5 of 8 |
| **All** | | **56 of 56** | **47 of 56** |

The stricter rule requires at least 5 supporting samples and twice the support of the runner-up. It was chosen after seeing the data, so it illustrates the trade-off and is not a calibrated threshold. Under it, 9 copies would show no interactions rather than risk a wrong match.

### WhatsApp copies

All 8 clips were sent through WhatsApp as video and downloaded again. WhatsApp reduced six of them from 1080 by 2424 to 286 by 642 and two to 576 by 1296, and cut the bitrate from between 7 and 15 Mbit/s to between 1 and 3.

| Measure | Result |
| --- | --- |
| Right clip identified | 8 of 8 |
| Passes the stricter rule | 8 of 8 |
| Frames matching the original | 100% in every copy |
| Median distance of a matching frame | 4 to 8 bits (threshold 31) |
| Worst single frame | 16 bits |
| Offset recovered | 0 ms in every copy (none was trimmed) |

The downloaded files had new names, so each was paired with its original by duration, which agreed to within 0.02 seconds and is independent of the fingerprint. One copy passed the stricter rule at its limit, with support of 8 against a runner-up of 4.

WhatsApp also removed the recording time, the Android version tag and the track handler names from every file, leaving only the generic container brand tags. This is the metadata loss the protocol is designed to survive.

These copies matched better than the FFmpeg-generated ones. The generated set includes trims and a frame-rate change, which shift where samples fall; WhatsApp kept each clip's length and frame rate.

### Telling clips apart

| Pair type | Frames of one clip that match the other |
| --- | --- |
| Different apps (48 ordered pairs) | 0% in every pair |
| YouTube clips with each other | 0% |
| The two Quran app clips | 14% and 17% |

Typical distance between frames of different clips was 96 to 116 bits, far from the match threshold of 31. The Quran clips share some screens, but neither was ever identified as the other.

### Time offset

The coarse offset estimate was exact for untrimmed copies and within 200 to 300 ms for trimmed ones. That is what a half-second sampling grid allows, and it confirms that the fine alignment stage in the architecture (section 5.2) is needed to reach the 250 ms target.

### Frame quality

92% to 100% of frames in every clip were of usable quality.

## Findings that affect the design

1. **Black-bar detection must be precise.** Detecting bars at coarse resolution left about 1% of border in the frame, and matching on padded copies fell to 61%, with one clip not recovered at all. Detecting at higher resolution raised it to 94%. Requirement FR-16 needs a stated precision.
2. **Frames captured during motion are poor anchors.** Trimmed and frame-rate-reduced copies matched on only 55% to 63% of frames. The likely cause is scrolling: the picture changes within tens of milliseconds, so two samples a fraction of a second apart differ. This explanation was not verified directly.
3. **Sampling more densely did not help.** Repeating the run at 4 samples a second left those figures at 64% to 74% and made the stricter rule pass less often (38 of 56), because more reference frames produce more competing offsets. The reference rate stays at 2 a second for now.
4. **Some clips have weak margins.** In one clip the runner-up offset had more than half the winner's support, which suggests repeated screens within a clip. The acceptance rule in FR-21 needs calibration on a larger set.

## What this does not show

- **Other messaging platforms.** Only WhatsApp was tested. Telegram, X and others may transcode differently.
- **Trimmed platform copies.** No WhatsApp copy was trimmed, so a trim combined with a platform transcode is untested.
- **Desktop tutorials.** All clips are phone recordings with frequent motion. Long static screens, the expected hard case for desktop software demos, were not exercised.
- **Browsers.** Frames were decoded with FFmpeg, not in a browser.
- **Accuracy figures.** Eight clips give a go or no-go signal. They do not establish the benchmark targets.
- **Calibrated thresholds.** The match distance, quality cut-off and sample count were defaults, not tuned.

## Recommendation

1. **Proceed with PDQ frame fingerprints alone.** Decision D4 can move from provisional to accepted for the MVP. Audio fingerprints are not needed on this evidence.
2. **Test a second platform in the benchmark (M7), not now.** The WhatsApp result is strong enough to pass the design gate; a second platform belongs in the benchmark corpus.
3. **Add a precision requirement for bar detection** to the fingerprint design.
4. **Have the player prefer frames at rest** when choosing samples, and treat the acceptance rule as something to calibrate in the benchmark.

## Reproducing

The script and instructions are in `spike/`. Raw results are in `spike/out/results.json`, `spike/out/fps4/results.json` and `spike/out/platform-results.json`, which are not committed. The WhatsApp copies were measured with a one-off script that pairs files by duration, because `spike.py run` expects platform copies to carry the original file names.
