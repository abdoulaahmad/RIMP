# Test plan

Purpose: say how each requirement is shown to be met.

| Status | Version | Date |
| --- | --- | --- |
| Draft; TC-1 to TC-12, TC-14 to TC-17 and ST-1 to ST-3, ST-5 to ST-12 automated | 0.6 | 2026-11-28 |

## 1. Levels

| Level | Covers | When |
| --- | --- | --- |
| Unit | Each package in isolation | Every pull request |
| Conformance | Manifest fixtures, valid and invalid; PDQ reference vectors | Every pull request |
| Integration | Player against a local registry and test database | Every pull request, from M4 |
| End to end | The demo in real browsers | Before each release |
| Security | The threats in the security design | Every pull request for automated cases; manual review before release |
| Benchmark | Accuracy and speed on the corpus | M7, and after any change to recognition |
| Accessibility | Keyboard, focus, names, reduced motion | Before each release |

## 1.1 What exists so far

| Tests | Where | Run with |
| --- | --- | --- |
| TC-3, parser limits | `packages/spec/test`, `packages/core/test`, 56 fixtures in `packages/spec/fixtures` | `npm test` |
| TC-1, TC-2, TC-4 to TC-7 at unit level | `packages/web/test` (simulated browser) | `npm test` |
| TC-1, TC-2, TC-4 to TC-6 end to end | `apps/demo/e2e` (Chrome) | `npm run test:e2e` |
| ST-1 (player side), ST-3, ST-5, ST-6, ST-9 | `packages/trust/test`, `packages/web/test/trust.test.ts` | `npm test` |
| ST-1, ST-3 in real browsers, with revision memory across page loads | `apps/demo/e2e/trust.spec.ts` | `npm run test:e2e` |
| ST-7, ST-8 | `packages/web/test/player.test.ts`, `apps/demo/e2e/demo.spec.ts` | both |
| TC-8, TC-9 | `packages/fingerprint/test` (PDQ against reference vectors, bars, block format, coverage); `apps/demo/e2e/fingerprint.spec.ts` in three engines | both |
| TC-14 to TC-17, ST-11, ST-12 | `services/registry/test`, against Postgres running inside Node | `npm test` |
| TC-15, TC-16 from real browsers across origins | `apps/demo/e2e/registry.spec.ts`; starts a local registry | `npm run test:e2e` |
| ST-10, for the update check only | `packages/web/test/trust.test.ts` | `npm test` |
| TC-10 to TC-12, ST-2, ST-10 | `packages/recovery/test`, `services/registry/test/recover.test.ts`, `apps/demo/e2e/recovery.spec.ts` in three engines | both |

The registry tests have also been run against Neon (59 of 59).

TC-1 covers FR-1 only so far; its FR-24 part belongs to recovery (M5). Browser tests run in Chrome and in Playwright's Firefox and WebKit builds (`RIMP_E2E_BROWSERS=chrome,firefox,webkit`). Safari itself and a screen reader have not been tried.

## 2. Functional tests

| Test | Checks | Requirements |
| --- | --- | --- |
| TC-1 | A video with no manifest plays normally and shows no hotspots | FR-1, FR-24 |
| TC-2 | A sidecar manifest loads; each hotspot appears only when paused inside its interval, including the exact start and end boundaries | FR-2, FR-4 |
| TC-3 | Invalid fixtures are rejected; an unknown major version is ignored; an unknown action is skipped while the rest work | FR-3 |
| TC-4 | Each of the four actions behaves as specified | FR-5 |
| TC-5 | Confirmation shows the full domain or full text and nothing happens without it | FR-6 |
| TC-6 | Every active action can be reached and used by keyboard from the list | FR-7, NFR-7 |
| TC-7 | Markup in a label or body is displayed as literal text | FR-8 |
| TC-8 | Fingerprint of a fixture video matches the stored expected block; letterboxed and plain copies hash close together | FR-15, FR-16, FR-18 |
| TC-9 | Low-quality frames are dropped and timeline coverage is reported | FR-17 |
| TC-10 | A stripped, recompressed copy recovers the correct manifest | FR-20 to FR-22 |
| TC-11 | A copy trimmed by a known amount shows hotspots at the correct shifted times, including a trim that is not a multiple of the 500 ms sampling grid | FR-21, NFR-4 |
| TC-12 | Resized and letterboxed copies place hotspots correctly | FR-23, NFR-5 |
| TC-13 | A cached manifest works offline and is refused after its lifetime | FR-25 |
| TC-14 | Registration succeeds with valid input and fails for each check listed in the API specification | FR-27 |
| TC-15 | Resolve returns the registered video for its own descriptors and nothing for an unrelated video | FR-28 |
| TC-16 | Manifest, fingerprint and key endpoints return what was stored | FR-29, FR-30 |
| TC-17 | Requests over the rate or size limit are refused | FR-31 |
| TC-18 | A video authored in the studio plays back with the same hotspots | FR-33 to FR-35 |

## 3. Benchmark

### Corpus

- At least 30 reference clips of screen recordings.
- At least 100 negatives, including the hard cases: different tutorials in the same application, and earlier and later versions of one tutorial where a button moved or a link changed.
- Variants of each reference: 1080p, 720p and 360p; several bit rates and frame rates; several trim offsets; letterboxed; round trips through at least two named messaging platforms.
- A held-out portion that is not used for choosing thresholds.

### Measures

| Measure | Target | Requirement |
| --- | --- | --- |
| Correct recognition on controlled variants | 95% or more | NFR-1 |
| False activations on negatives | Zero | NFR-2 |
| Median time to recovery from first decoded frame | Under 2 seconds on the declared device | NFR-3 |
| Timing error at hotspot boundaries | 250 ms or less | NFR-4 |
| Hotspot intersection over union | 0.85 or more | NFR-5 |

Also recorded: precision and recall, timeline coverage, CPU and memory use.

### Reporting rules

- Results are given per reference clip as well as per variant, because variants of one clip are not independent.
- Zero false activations in 100 negatives shows only that the true rate is probably below about 3%. The report says so.
- The test device, browsers and versions are stated.
- Thresholds are chosen on the tuning portion and reported on the held-out portion.

## 4. Security tests

| Test | Checks | Threat |
| --- | --- | --- |
| ST-1 | The same video registered by an unpinned publisher with a valid signature is never activated or shown | T1 |
| ST-2 | A genuine envelope served with a different video's candidate is rejected at the descriptor check | T2 |
| ST-3 | A lower revision is rejected after a higher one was accepted; expired manifests are refused; a higher revision with no interactions withdraws the earlier ones; a manifest without an expiry is invalid | T3 |
| ST-4 | Hard negatives do not activate | T4 |
| ST-5 | Non-`https` links, other URL schemes and off-domain links are refused | T5 |
| ST-6 | Clipboard text with control characters, bidirectional overrides and trailing newlines is sanitised, and the copied text equals the shown text | T6 |
| ST-7 | The confirmation shows the real destination when the label says otherwise | T7 |
| ST-8 | Script and markup in manifest text do not execute | T8 |
| ST-9 | Oversized, deeply nested and malformed manifests are rejected within resource limits | T9 |
| ST-10 | No request to a registry outside the trust policy; no request carries frames or video | T10 |
| ST-11 | Registration with a wrong token, bad signature or mismatched digest is refused | T11 |
| ST-12 | A manifest signed by a revoked key is refused once the revocation is known | T12 |

## 5. Environments

- **Local:** unit, conformance and integration tests, with a local Postgres or a Neon branch.
- **Preview:** end-to-end tests against each pull request's Vercel deployment.
- **Browsers:** current desktop Chrome, Firefox and Safari.

## 6. Exit criteria for the Testing phase

- All tests for "Must" requirements pass.
- The benchmark report is written, including results that miss their targets.
- No known failure against a threat in the security design.
