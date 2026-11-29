# Architecture

Purpose: describe the parts of the MVP, what each is responsible for, and how they work together.

| Status | Version | Date |
| --- | --- | --- |
| Approved | 1.2 | 2026-11-28 |

Requirement IDs refer to the [SRS](../02-requirements/srs.md). Reasons for the main choices are in the [decision log](decision-log.md).

## 1. Overview

The system has three deployable parts and a set of shared libraries.

| Deployable | Runs on | Role |
| --- | --- | --- |
| Demo site (`apps/demo`) | Vercel, static | Shows the player with an intact file and a stripped file |
| Authoring studio (`apps/studio`) | Vercel, static | Lets a publisher author, fingerprint, sign and register |
| Registry (`services/registry`) | Vercel functions over Neon Postgres | Stores envelopes and fingerprints; answers lookups |

All fingerprinting, signing, verification and alignment happen in the browser. The registry never sees video.

## 2. Repository layout

```
packages/
  spec/          Manifest JSON schema, fingerprint format, conformance fixtures
  core/          Validation, hotspot scheduling, action dispatch
  trust/         Envelope signing and verification, trust policy, action rules
  fingerprint/   Frame sampling, letterbox removal, PDQ, quality filter
  recovery/      Registry client, offset voting, descriptor check, mapping, cache
  web/           HTML5 video adapter, overlay, accessible action list
apps/
  demo/          Reference player and comparison demo
  studio/        Authoring interface (Vue)
services/
  registry/      API functions and database migrations
docs/            This documentation
```

Language: TypeScript throughout. Build: Vite for apps, a workspace-based monorepo for packages.

## 3. Package responsibilities

| Package | Responsibilities | Depends on | Requirements |
| --- | --- | --- | --- |
| `spec` | Schema, types generated from it, fixtures of valid and invalid manifests | none | FR-3, NFR-11 |
| `core` | Parse and validate with limits; decide which interactions are active at a time; dispatch actions through the action rules | `spec` | FR-3 to FR-5, FR-8, NFR-8 |
| `trust` | Create and verify envelopes; hold the trust policy; enforce link and clipboard rules; track accepted revisions | `spec` | FR-9 to FR-14 |
| `fingerprint` | Sample frames, remove letterboxing, compute PDQ and quality, serialise | `spec` | FR-15 to FR-19 |
| `recovery` | Query registries, vote on offset, verify against signed descriptors, map coordinates, cache | `fingerprint`, `trust` | FR-20 to FR-26 |
| `web` | Bind to a video element, draw hotspots, confirmations, action list | `core`, `trust`, `recovery` | FR-1, FR-2, FR-4, FR-6, FR-7, NFR-7 |

`core` has no knowledge of the network or the DOM, so it can be reused by a future native player.

## 4. Main flows

### 4.1 Publishing

1. The publisher loads a video in the studio and defines interactions.
2. The studio computes the fingerprint in the browser and serialises it.
3. The studio builds the payload: the manifest plus the fingerprint's algorithm, record count and SHA-256 digest.
4. The studio signs the payload with the publisher's private key, read from a local file, producing the envelope.
5. The studio sends the envelope and fingerprint to the registry, which verifies both before storing them.

### 4.2 Playback with a known manifest

1. The host page creates the player with a trust policy, a video element and a manifest location.
2. The player fetches the envelope, verifies the signature against a pinned key, and validates the manifest.
3. On pause, the player shows the hotspots active at the current time.
4. On activation, the action rules are applied and the viewer confirms.

### 4.3 Recovery

1. No manifest is supplied. The player samples frames from the received video and computes descriptors.
2. It sends a bounded set of descriptors to each registry in the trust policy.
3. Each registry returns candidate media IDs with matching anchors: pairs of received time and reference time. The player discards any candidate whose publisher is not in the trust policy before doing further work.
4. The player votes on the time offset per candidate and keeps a candidate only if the winner is clear (section 5.2).
5. It fetches the candidate's envelope and fingerprint, verifies the signature against a pinned key, and checks the fingerprint against the signed digest.
6. It compares its own descriptors with the signed fingerprint at the voted offset and requires consistent agreement.
7. It detects letterboxing in the received video and maps hotspot regions.
8. It activates the manifest. Any failure in steps 2 to 7 ends in ordinary playback.

Step 6 is what stops a registry, or anyone who has tampered with it, from pairing a genuine envelope with the wrong video.

## 5. Time and coordinates

- **Time:** integer milliseconds on the reference video's presentation timeline. Intervals are half-open. The MVP models received time as reference time plus a constant offset.
- **Coordinates:** normalised to the reference video's displayed frame, origin at the top left. The player maps them through the received video's content rectangle, which excludes letterbox bars, and then through the element's on-screen box.

### 5.1 Frame sampling in the browser

Frames are read by drawing a video element to a canvas. This needs the media to be same-origin, or served with CORS headers and loaded with `crossorigin="anonymous"`.

- **Player:** a second, hidden, muted video element on the same source seeks to a spread of timestamps and captures one frame at each. The visible element is not disturbed. The number of samples starts at 12 and is tuned from spike data.
- **Studio:** the same sampler steps through the whole video on the 500 ms grid. This is slow, perhaps a minute or two for a five-minute video, which is acceptable for authoring.
- **Scaling:** the frame is drawn at the video's own size, with no scaling by the browser. Our own code computes luminance, cuts out the content box, and resamples it to 256 by 256 by area averaging before PDQ runs (decision D18; specification section 10.1).
- **Black bars:** bars are located to within 0.25% of the frame's width and height, and the content is cut out at source resolution before it is reduced. In the feasibility spike, an error of about 1% cut matching on padded copies from 94% to 61%.
- **Frames at rest:** the player prefers sample points where the picture is not changing, by comparing each candidate frame with one a few frames later and skipping those that differ. In the spike, frames captured during scrolling matched poorly.

Each seek costs time, so the 2-second recovery target (NFR-3) is at risk with this method; see risk R12. A faster decoder path (WebCodecs) is the fallback if measurements require it.

### 5.2 Offset estimation

*As built in sprint 4, this differs from the plan below: the offset is chosen by lowest mean distance against the whole signed fingerprint, on a 50 ms grid of assumed offsets, with no separate fine stage yet. The specification, section 12.3, is the current statement. The fine stage described here is sprint 5's work.*

The player's samples do not fall on the reference grid: a received frame can lie up to 250 ms from the nearest reference sample. Estimation therefore has two stages.

1. **Coarse:** each anchor proposes an offset, reference time minus received time. Offsets are counted in 500 ms bins. The winning bin must clear a minimum count and a margin over the runner-up (FR-21). Anchors from frames that look alike, such as one long static screen, count once.
2. **Fine:** near scene changes inside the winning bin, the player samples densely on the received video and finds the shift that best matches the reference samples on either side of the change. This brings the error at hotspot boundaries within the 250 ms target (NFR-4).

If the video has no scene change near a hotspot boundary, the fine stage has nothing to work with. The boundary is then accurate only to the coarse stage, and the player shortens the hotspot's active interval by that uncertainty at each end rather than risk showing it over the wrong screen.

## 6. Hosting

| Concern | Choice |
| --- | --- |
| Static apps | Vercel |
| Registry API | Vercel functions, Node.js runtime, no state between requests |
| Database | Neon Postgres, with the pgvector extension for Hamming-distance search at larger scale |
| Media files | Vercel for the demo trailer; dedicated storage or a video CDN for anything larger |
| Publisher identity | The registry is served from the publisher's own domain |
| CORS | Response headers set in the Vercel project configuration |

## 7. What depends on the feasibility spike

| Item | If the spike succeeds | If it fails |
| --- | --- | --- |
| Recognition method | PDQ frames only | Add audio fingerprints to `fingerprint` and `recovery` |
| Sampling rate and thresholds | Set from spike data | Revisit together with the method |
| Player sampling method | Hidden video element with seeks | Move to a WebCodecs decoder path if seeks are too slow |

## 8. Deferred

MP4 embedding (`packages/mp4`), audio, watermarking, crop handling, images, a browser extension, and a shared directory of registries.
