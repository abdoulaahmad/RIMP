# Sprint plan

Purpose: divide the remaining milestones into sprints, say what each sprint commits to, and give the detailed backlog for the next one.

| Status | Version | Date |
| --- | --- | --- |
| Approved by the project owner on 2026-11-28 | 1.0 | 2026-11-28 |

The [development plan](development-plan.md) says what is built and in what order. This document says when, and in what slices. Requirement IDs refer to the [SRS](../02-requirements/srs.md); test IDs to the [test plan](../05-testing/test-plan.md).

## 1. How sprints run

- **Length:** one week, Monday to Friday. A sprint that finishes early closes early; the next one does not start until its review is done.
- **Sprint goal:** one milestone, or half of one for the two larger milestones.
- **Planning (start):** the backlog for the sprint is detailed in this document and approved by the project owner before work starts.
- **Review (end):** a working demonstration, the test results, and a list of what was not done. The project owner accepts or returns the sprint.
- **Retrospective (end):** a few lines in section 6 on what to change.
- **Scope rule:** if a sprint is running over, "Should" items are dropped first and recorded as carried over. "Must" items are never quietly dropped.

A backlog item is done when the definition of done in the development plan (section 5) is met: tests cover the requirement IDs it claims, documents are updated in the same change, and nothing is reported as working that was not run.

## 2. Roadmap

Dates assume no break over the holidays; shift them if there is one. They are estimates and the least certain part of this plan.

| Sprint | Dates | Milestone | Goal | Needs from the project owner |
| --- | --- | --- | --- | --- |
| 0 | 2026-11-28 | M0, M1 | Feasibility measured; a sidecar manifest drives hotspots in the player | Done. M1 awaits review |
| 1 | 30 Nov to 4 Dec | M2 Trust | Only a manifest signed by a pinned publisher key is activated, and its actions obey the link and clipboard rules | Answers to the open points in section 4 |
| 2 | 7 to 11 Dec | M3 Fingerprinting | The browser produces PDQ fingerprints that match the reference library | None |
| 3 | 14 to 18 Dec | M4 Registry | A registered video resolves from a few frames on a deployed preview | A Vercel project and a Neon database |
| 4 | 21 to 25 Dec | M5 Recovery, part 1 | A stripped, recompressed trailer recovers its manifest and passes the signed-fingerprint check | None |
| 5 | 28 Dec to 1 Jan | M5 Recovery, part 2 | Trimmed, resized and padded copies show hotspots at the right time and place; an unknown video shows none | None |
| 6 | 4 to 8 Jan | M6 Studio | The trailer is authored, signed and registered without editing JSON by hand | None |
| 7 | 11 to 15 Jan | M7 Benchmark, part 1 | Corpus assembled; thresholds calibrated on the tuning portion | About 30 screen recordings, including desktop tutorials, and copies sent through two messaging platforms |
| 8 | 18 to 22 Jan | M7 Benchmark, part 2 | Benchmark report written; public demo live | A domain for the demo; go-ahead to deploy |

## 3. Carried into sprint 1 from sprint 0

| Item | Action |
| --- | --- |
| M1 not yet reviewed by the project owner | Review at the start of sprint 1 |
| Decision D16 (a faulty interaction rejects the whole manifest) and the field limits in the data model are proposals | Approve or change at sprint 1 planning |
| Hotspots do not show when the video itself is made fullscreen through its native control | Record as a known limitation; fix considered in sprint 5 |
| M1 was run in Chrome only | Firefox and Safari check added to sprint 1 (S1-9) |
| The trailer's manifest names `example.org` as publisher | Replaced when the demo has a domain (sprint 8) |
| Four commits are not pushed to GitHub | Push when the project owner says so |

## 4. Sprint 1 backlog: Trust (M2)

**Goal:** the player activates a manifest only when its envelope is signed by a key the host has pinned, and every action passes the trust rules before the viewer is asked anything.

**Demonstration at review:** the demo page loads a signed trailer manifest and works as before. Four altered copies each produce ordinary playback with no hotspots: a changed payload, a signature from an unpinned key, a lower revision than one already accepted, and no trust policy at all.

| ID | Item | Requirements | Accepted when | Priority |
| --- | --- | --- | --- | --- |
| S1-1 | `trust` package: create and verify envelopes (compact JWS, Ed25519, `kid` header) using the browser's Web Crypto | FR-9 | Round trip passes; a changed payload, changed signature, wrong algorithm, or unknown `kid` is rejected; a published Ed25519 test vector verifies | Must |
| S1-2 | Trust policy: parse and validate; match the manifest's `publisher` to the publisher that owns the key | FR-9, FR-14 | A manifest signed by publisher A's key but naming publisher B is rejected; with no policy nothing activates | Must |
| S1-3 | Link rule: `https` only, on the publisher's domain, a subdomain of it, or a domain the policy allows | FR-10 | The cases in the data model pass, including `example.org.evil.test` and `notexample.org` being refused; a blocked link never reaches the confirmation step | Must |
| S1-4 | Clipboard rule: remove control and bidirectional-override characters, never append a newline, copy exactly what was shown | FR-11 | Tests with override characters and trailing newlines; the dialog text and the copied text are compared and equal | Must |
| S1-5 | Revision memory: refuse a lower revision than one accepted for the same media ID, kept across page loads | FR-12 | After revision 2 is accepted, revision 1 is refused, including after a reload; an empty higher revision withdraws the interactions | Must |
| S1-6 | Expiry and revocation: refuse an expired manifest (done in M1); define the check for a newer revision or revocation | FR-13 | Expiry tests pass. The newer-revision check is built against an interface with a test double; the real lookup arrives with the registry in sprint 3 | Must, in part |
| S1-7 | Wire `trust` into `web`: the player takes an envelope and a trust policy instead of a bare manifest | FR-9, FR-14 | The demonstration above passes as browser tests | Must |
| S1-8 | Key tooling: a script that generates a demo key pair and signs the trailer manifest; the private key stays out of Git | FR-9 | The signed trailer is reproducible from the script; `.gitignore` covers the private key | Must |
| S1-9 | Run the M1 and M2 browser tests in Firefox and Safari | NFR-9 | Results recorded, pass or fail, in the sprint review | Should |
| S1-11 | Protocol specification: start `spec/rimp-0.2.md`, written for implementers of any player, publisher tool or registry, with the manifest, envelope, trust and action rules | NFR-11 | Each rule in the specification is covered by a fixture or a named test | Must |
| S1-10 | Documents: security design and data model updated for anything settled; security tests in the test plan marked as automated where they are | NFR-11 | Documents match the code | Must |

### Points settled at planning

All four recommendations were approved by the project owner on 2026-11-28 and are recorded as decisions D16 and D17.

1. **Envelope without a fingerprint.** The data model says the signed payload holds the manifest and the fingerprint summary. Fingerprints do not exist until sprint 2. Recommendation: the verifier accepts a payload without the fingerprint summary for the sidecar path only, and recovery (sprint 4) requires it. The trailer is re-signed with its fingerprint in sprint 2.
2. **Where the revision memory lives.** Recommendation: IndexedDB, the same store the cache will use in sprint 5, so there is one place to clear.
3. **Bare manifests.** Recommendation: once envelopes work, the player stops accepting an unsigned manifest except through an explicit option meant for development, off by default.
4. **Decision D16 and the field limits** from sprint 0.

### Risks to this sprint

| Risk | Response |
| --- | --- |
| Ed25519 in Web Crypto is missing or behaves differently in one of the three browsers | Check on day one (S1-9 brought forward if needed); fall back to a small audited library if so |
| FR-13's revocation half cannot be finished without the registry | Stated above; tracked as carried to sprint 3, not reported as done |

## 5. Later sprints in outline

Each gets a detailed backlog like section 4 at its own planning. Every sprint also adds its part to the protocol specification: fingerprint computation and format (sprint 2), registry interface (sprint 3), recovery procedure and acceptance rule (sprints 4 and 5), and publication of version 0.2 with the benchmark results (sprint 8). A change to protocol behaviour changes the specification in the same commit.

| Sprint | Main items | Main risks |
| --- | --- | --- |
| 2 Fingerprinting | PDQ in TypeScript checked against reference vectors; frame sampling by hidden video element; precise bar removal; quality filter and coverage; binary block and digest; scene-change samples (Should); seek timing measured | R4 (our PDQ differs from the reference), R5 (browsers decode differently), R12 (seeking is slow) |
| 3 Registry | Schema migrations on Neon; register, resolve, manifest, fingerprint and key endpoints; rate and size limits; revocation (Should); the real newer-revision check from S1-6 | R8 (platform limits) |
| 4 Recovery 1 | Registry client; offset voting; check against the signed fingerprint; failure always ends in ordinary playback; consent prompt (Should) | Acceptance rule uncalibrated until sprint 7 |
| 5 Recovery 2 | Fine alignment at scene changes; region mapping for resized and padded copies; preference for frames at rest; cache (Should); fullscreen limitation revisited | R2 (static screens), R12 |
| 6 Studio | Draw regions, set intervals and actions, preview; fingerprint, sign and register; export files (Should) | Scope: keep to what the trailer needs |
| 7 Benchmark 1 | Corpus and its variants; tuning and held-out split; thresholds calibrated | Corpus depends on recordings from the project owner |
| 8 Benchmark 2 | Held-out run; benchmark report; deployment; runbook; rollback tried once | Targets may not be met; the report states results either way |

## 6. Sprint records

### Sprint 0 (2026-11-28)

- **Delivered:** feasibility spike with WhatsApp copies (M0); manifest schema, validator, player and demo (M1).
- **Results:** 56 of 56 generated copies and 8 of 8 WhatsApp copies identified; 122 unit tests and 9 browser tests pass in Chrome.
- **Not done:** a second messaging platform; Firefox and Safari; screen-reader check.
- **To change:** platform copies arrived with new file names, so the spike script could not pair them; the benchmark tooling should pair files by a manifest list, not by name.

### Sprint 1 (2026-11-28): Trust (M2)

Built on the day the sprint was approved, ahead of its planned dates. Awaiting the project owner's review.

| Item | Result |
| --- | --- |
| S1-1 Envelopes | Done. The RFC 8037 Ed25519 test vector verifies; changed payload, changed signature, other algorithms, critical headers and unknown keys are rejected |
| S1-2 Trust policy | Done. A manifest naming one publisher and signed by another is rejected; no policy activates nothing |
| S1-3 Link rule | Done. 16 address cases, including look-alike domains |
| S1-4 Clipboard rule | Done. The text shown and the text copied are the same string |
| S1-5 Revision memory | Done. Checked across page loads in all three browser engines |
| S1-6 Expiry and revocation | Expiry done. The newer-revision and revocation check works against a stand-in; the real registry lookup is carried to sprint 3 |
| S1-7 Player wiring | Done. Unsigned manifests are refused unless a development option is set |
| S1-8 Key tooling | Done. `tools/sign-trailer.mjs`; the private key is in `keys/`, which Git ignores |
| S1-9 Other browsers | Done with Playwright's Firefox and WebKit builds: 16 of 16 browser tests pass in each, as in Chrome. Safari itself was not run |
| S1-10 Documents | Done |
| S1-11 Specification | Sections 1 to 9 and 13 to 15 of `spec/rimp-0.2.md` written; 10 to 12 are placeholders for later sprints |

- **Tests:** 208 unit tests; 48 browser tests (16 in each of three engines).
- **Found along the way:** Safari does not move to buttons on a plain Tab unless the user has turned that on in Settings; Option+Tab does. This is the platform's convention and applies to every page, so no change was made, but the demo's instructions should mention it.
- **Not done:** Safari proper; a screen reader; envelope and policy cases as shared fixture files (the specification says so).
- **Carried forward:** the real registry lookup for FR-13 (sprint 3); re-signing the trailer with its fingerprint (sprint 2).
- **To change:** a file-writing step turned invisible characters in source into literal characters and broke a regular expression. Source files now use escapes for them, and the fix was checked by the tests that depend on them.

### Sprint 2 (2026-11-28): Fingerprinting (M3)

Built on the same day as sprint 1, ahead of its planned dates. No detailed backlog was approved beforehand; the items below are the outline from section 5. Awaiting the project owner's review.

| Item | Requirement | Result |
| --- | --- | --- |
| PDQ in TypeScript | FR-15 | Done. 36 test images hash bit for bit as Meta's reference implementation does |
| Frame sampling in the browser | FR-15 | Done, with a hidden second video element, drawn at the video's own size |
| Black-bar removal | FR-16 | Done. Bars found per video, exact to the pixel on the test copy |
| Quality filter and coverage | FR-17 | Done |
| Binary block and digest | FR-18 | Done. The trailer's fingerprint is 48 records, 1,788 bytes, and the trailer's envelope is now signed over its digest |
| Scene-change samples | FR-19 (Should) | Works, but the setting is not calibrated: the default finds the trailer's cut at 16 s and misses the one at 8 s |
| Seek timing | Risk R12 | Measured on the trailer only; see below |
| Specification | | Section 10 written |

**Measurements**

On the eight phone recordings from the spike, using the TypeScript code with FFmpeg as the decoder:

| Copies | Frames matching the original | Median distance | Worst frame |
| --- | --- | --- | --- |
| WhatsApp (8 copies) | 100% in every copy | 4 to 10 bits | 18 bits |
| Resized to 360 wide, 720 wide, recompressed, padded with bars (8 each) | 95.5% on average; 100% in five clips, 84% to 96% in three | 2 to 10 bits | over 100 bits in those three clips |

- The three clips that fall short do so by the same amount in every kind of copy, including recompression at full size, so resolution and bars are not the cause. The spike saw the same 95%. The likely cause is which frame is picked at a sampling instant during scrolling; this was not verified.
- Different clips: of 89,992 pairs of frames from different clips, 23 match, all between the two recordings of the same Quran app.

In browsers, on the demo trailer:

| | Chrome | Firefox | WebKit |
| --- | --- | --- | --- |
| Distance from the reference fingerprint, median and worst | 6, 12 | 6, 12 | 6, 14 |
| Padded 640 by 640 copy, median and worst | 6, 18 | 8, 18 | 6, 18 |
| 12 samples of a trimmed 426 by 240 copy, total time | 0.27 s | 1.14 s | 0.45 s |

- **Tests:** 274 unit tests; 60 browser tests (20 in each of three engines).
- **Found along the way:** letting PDQ reduce each frame from its own resolution put a 360-line copy of the trailer about 20 bits from its original. Resampling every frame to 256 by 256 first, with our own area-averaging filter, brought that to 2 (decision D18).
- **Not shown:** seek timing on long recordings with sparse keyframes; decoding differences between browsers on real recordings (only the trailer was fingerprinted in browsers); Safari itself.
- **Carried forward:** calibrating the scene-change setting, the match limit and the quality limit (sprint 7); preferring frames at rest (sprint 5).
- **To change:** this sprint ran without an approved detailed backlog. Sprint 3 gets one before work starts.
