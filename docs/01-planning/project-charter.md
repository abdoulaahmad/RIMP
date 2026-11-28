# Project charter

Purpose: agree why RIMP is being built, what the MVP covers, and how success is judged.

| Status | Version | Date | Owner |
| --- | --- | --- | --- |
| Approved by the project owner | 1.0 | 2026-11-28 | Project owner |

## 1. Problem

Video is passive: a button recorded in a tutorial is only pixels. Existing interactive players depend on separately hosted metadata or proprietary authoring systems. Metadata embedded in a file is often removed when a platform transcodes it, so a self-contained interaction layer is fragile.

## 2. Vision

A viewer pauses a tutorial, taps the recorded "Download" button, and is taken to the publisher's real download page. The same works on a copy of the video that has been recompressed and stripped of its metadata, because the player recognises the video, retrieves the publisher's signed instructions, and checks them before showing anything.

## 3. Goals for the MVP

1. Define a versioned, declarative interaction manifest for video.
2. Play interactive video in a browser, with hotspots that activate on pause.
3. Recover the signed manifest for a metadata-stripped, recompressed, resized or trimmed copy.
4. Activate interactions only from publishers the player's host has chosen to trust.
5. Produce a reproducible demo and a benchmark report with measured results.

## 4. Scope

### In scope

- MP4 video in current desktop browsers.
- A browser player library, a demo site, a minimal authoring studio and a registry service.
- Recognition by perceptual frame fingerprints (PDQ) with time-offset estimation.
- Signed manifests, pinned publisher keys, and rules for links and clipboard text.
- Hosting on Vercel (apps and registry functions) and Neon (Postgres).

### Out of scope for the MVP

- Embedding the manifest inside the MP4 file.
- Audio fingerprints, unless the feasibility spike shows frames alone are insufficient.
- Watermarking, cropped video, overlays, speed changes and edited montages.
- Images, native SDKs and a browser extension.
- An open, global registry and its governance.
- Making third-party platform players interactive.

## 5. Users and stakeholders

| Role | Interest |
| --- | --- |
| Publisher (video owner) | Authors hotspots, signs manifests, runs or uses a registry for their own videos |
| Viewer | Uses hotspots safely; is never sent to a destination the publisher did not sign |
| Host (site embedding the player) | Chooses which publishers and registries the player trusts |
| Project owner | Decides scope and approves each phase |

## 6. Success criteria

These are targets, not results. They are measured in the Testing phase.

| Criterion | Target |
| --- | --- |
| Correct recognition on controlled resize and compression variants | 95% or more |
| False activations in the negative test set | Zero |
| Median time to recovery, from first decoded frame, on a declared test device | Under 2 seconds |
| Timing error at hotspot boundaries | 250 ms or less |
| Hotspot placement accuracy (intersection over union) | 0.85 or more |
| Manifest from an untrusted publisher | Never activated or offered |

## 7. Assumptions

- A re-shared file reaches a RIMP player through a web page that embeds one. This is the MVP's recovery surface.
- Media hosts used in the demo send CORS headers, so the browser can read video frames.
- PDQ frame hashes can tell apart the publisher's own videos. This is unproven and is the first thing tested.
- One developer works on the project; the schedule in the development plan is an estimate.

## 8. Constraints

- No mandatory vendor infrastructure for playback of intact, trusted media.
- Vercel functions keep no state between requests and have no permanent disk.
- No patent clearance has been done. See the risk register.

## 9. Deliverables

1. This documentation set.
2. Source repository with the packages, apps and registry service listed in the architecture document.
3. A public demo: ordinary player, intact file, stripped file recovered, and a rejected substitution attempt.
4. A benchmark report.

## 10. Open decisions

| Decision | Needed by |
| --- | --- |
| Project name and licence | Before the repository is made public |
| Whether audio fingerprints join the MVP | After the feasibility spike |
| Whether to carry the manifest as a C2PA assertion later | After the MVP |
| Patent clearance approach | Before any public release beyond a demo |
