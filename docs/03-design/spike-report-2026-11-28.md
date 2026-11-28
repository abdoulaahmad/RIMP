# Feasibility spike report (M0), 2026-11-28

Purpose: report what was measured about PDQ frame fingerprints on real screen recordings, and what it means for the design.

| Status | Version | Date |
| --- | --- | --- |
| Partial: generated variants measured; messaging-platform copies not yet provided | 0.1 | 2026-11-28 |

## Summary

On 8 phone screen recordings and 56 generated copies, frame fingerprints identified the right clip every time and never matched a clip from a different app. The evidence supports continuing with frame fingerprints alone, without audio. The main claim, survival of a real messaging-platform transcode, is still untested.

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

- **Messaging platforms.** No platform copies were provided, so the central claim is untested.
- **Desktop tutorials.** All clips are phone recordings with frequent motion. Long static screens, the expected hard case for desktop software demos, were not exercised.
- **Browsers.** Frames were decoded with FFmpeg, not in a browser.
- **Accuracy figures.** Eight clips give a go or no-go signal. They do not establish the benchmark targets.
- **Calibrated thresholds.** The match distance, quality cut-off and sample count were defaults, not tuned.

## Recommendation

1. **Proceed with PDQ frame fingerprints alone.** Decision D4 can move from provisional to accepted for the MVP. Audio fingerprints are not needed on this evidence.
2. **Run the messaging round trip before relying on that.** It takes a few clips sent through two platforms and one rerun of the script.
3. **Add a precision requirement for bar detection** to the fingerprint design.
4. **Have the player prefer frames at rest** when choosing samples, and treat the acceptance rule as something to calibrate in the benchmark.

## Reproducing

The script and instructions are in `spike/`. Raw results are in `spike/out/results.json` and `spike/out/fps4/results.json`, which are not committed.
