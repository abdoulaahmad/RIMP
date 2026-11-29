# Development plan

Purpose: say what is built, in what order, and when each piece counts as done.

| Status | Version | Date |
| --- | --- | --- |
| Draft | 0.1 | 2026-11-28 |

Durations are estimates for one developer and are the least certain part of this plan.

## 1. Milestones

| ID | Milestone | Delivers | Requirements | Done when | Estimate |
| --- | --- | --- | --- | --- | --- |
| M0 | Feasibility spike | A throwaway script and a short written result | Informs FR-15 to FR-21 | We know whether similar clips stay apart, whether trims are recovered, and how much of each timeline has usable frames | 2 to 3 days |
| M1 | Manifest and sidecar player | `spec`, `core`, `web`, first `apps/demo` | FR-1 to FR-8, NFR-7, NFR-8 | The trailer's three hotspots work from a sidecar manifest; all fixtures pass | 1 week |
| M2 | Trust | `trust` | FR-9 to FR-14 | Tests reject bad signatures, unpinned publishers, unsafe links, unsafe clipboard text and lower revisions | 1 week |
| M3 | Fingerprinting | `fingerprint` | FR-15 to FR-19 | PDQ output matches the reference test vectors; a transcoded copy hashes close to its original | 1 week |
| M4 | Registry | `services/registry`, migrations | FR-27 to FR-32 | A registered video resolves from a handful of frames on a deployed preview | 1 week |
| M5 | Recovery | `recovery`, wired into `web` | FR-20 to FR-26 | The stripped, trimmed, resized trailer shows correct hotspots; an unknown video shows none | 1 to 2 weeks |
| M6 | Studio | `apps/studio` | FR-33 to FR-35 | The trailer can be authored, signed and registered without editing JSON by hand | 1 week |
| M7 | Benchmark and demo | Corpus, benchmark report, public demo | NFR-1 to NFR-6 | The test plan is executed and the report written | 1 to 2 weeks |

### Status

| ID | Status |
| --- | --- |
| M0 | Done 2026-11-28. See the [spike report](../03-design/spike-report-2026-11-28.md). |
| M1 | Built 2026-11-28. 122 unit tests and 9 browser tests pass in Chrome. The trailer has four hotspots, one per action type. Not yet tried in Firefox or Safari, or with a screen reader. |
| M2 | Built 2026-11-28 as sprint 1; awaiting the project owner's review. 208 unit tests; 16 browser tests passing in each of Chrome, Firefox and WebKit. The newer-revision and revocation lookup (part of FR-13) waits for the registry. |
| M3 | Built 2026-11-28 as sprint 2; awaiting the project owner's review. PDQ matches the reference bit for bit; WhatsApp copies of the eight spike clips match on every frame. Results are in the sprint plan. |
| M4 | Built and deployed 2026-11-28 in sprint 3 (registry at rimp-registry.vercel.app, empty; demonstration run on a preview). Part A: the registry runs and is tested locally, including from browsers across origins. The same code has run against the project's Neon database on a `dev` branch. Not deployed; deployment waits for the Vercel projects. |
| M5 | Part 1 built 2026-11-28 in sprint 4: recovery works end to end and is live on the demo site. Part 2 (sprint 5): 43 of 48 copies of the eight phone recordings are accepted, none wrongly; real recordings recover in real browsers but take 2 to 32 seconds, far over the 2-second target. Fine alignment, the cache and fullscreen are not done. Sprint 6 made recovery about 1.3 to 2.7 times faster with three decoders at once: 1 to 5 seconds for recordings with little motion, still 4 to 25 seconds for ones that scroll. Sprint 6, continued (2026-11-29): a guided second look brought scrolling recordings to 2 to 8 seconds, and fine alignment narrows the timing margin from ±550 ms to about ±250 ms on 42 of 48 copies. The cache, fullscreen and the decoder path are not done. |
| M6 | Built 2026-11-29 in sprint 7: the trailer is authored, signed and registered in `apps/studio` and recovered from a stripped copy, in three browser engines. Not deployed. |
| M7 | Not started. |

## 2. Order and dependencies

M0 runs first because its result can change M3 and M5. M1 and M2 do not depend on it and can start alongside. M4 needs the Vercel project and Neon database. M5 needs M2, M3 and M4.

**Decision point after M0:** if frame hashes cannot tell similar recordings apart, add audio fingerprints to M3 and M5, or narrow the scope, before going further.

## 3. M0 in detail

1. Collect about 10 screen recordings, including two or three of the same application.
2. Produce variants: recompressed, resized to 720p and 360p, trimmed, and sent through at least two messaging platforms.
3. Confirm the platform copies really have lost their metadata.
4. Hash originals and variants at two frames per second.
5. Measure: distance between matching frames; distance between different clips of the same application; offset recovered against the known trim; share of frames with usable quality.
6. Write one page of results and a recommendation.

The spike decodes with FFmpeg and hashes with the reference PDQ library. Comparing two browsers needs the browser implementation, so that check is part of M3.

## 4. Tools and conventions

- **Language and build:** TypeScript, a workspace monorepo, Vite for apps.
- **Tests:** a unit test runner for packages; a browser test runner for `web`, `fingerprint` and the apps.
- **Version control:** Git, short-lived branches, one milestone slice per pull request.
- **Commits and pull requests:** name the requirement IDs they address.
- **Continuous integration:** type check, lint, unit tests and schema fixtures on every pull request.
- **Environments:** local, Vercel preview per pull request, production.

Specific tool choices are recorded in the decision log (D15).

## 5. Definition of done

A milestone slice is done when:

- the code is reviewed and merged;
- unit tests cover the requirement IDs it claims;
- the relevant document is updated in the same change;
- nothing is reported as working that was not run.

## 6. Prerequisites

| Item | Needed for | Status |
| --- | --- | --- |
| Node.js on the development machine | Everything from M1 | Installed: 26.13.1 (LTS), under the home directory |
| Spike tooling (`spike/`) | M0 | Used; see the spike report |
| Git repository | Everything | Initialised; two commits not yet pushed to GitHub |
| Sample screen recordings and messaging round trips | M0 | 8 recordings and their WhatsApp copies provided |
| Vercel project | Preview deployments, M4 | Not created |
| Neon database | M4 | Not created |
| Publisher key pair for the demo | M2 | Generated during M2 |
