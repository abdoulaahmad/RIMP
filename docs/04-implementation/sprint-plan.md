# Sprint plan

Purpose: divide the remaining milestones into sprints, say what each sprint commits to, and give the detailed backlog for the next one.

| Status | Version | Date |
| --- | --- | --- |
| Approved; sprint 5 backlog (section 9) approved on 2026-11-28 | 1.6 | 2026-11-28 |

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

## 7. Sprint 3 backlog: Registry (M4)

**Status:** approved by the project owner on 2026-11-28, with the five recommendations below (decision D19). Part A is in progress.

**Goal:** a publisher can register a signed manifest and its fingerprint, and a player can find that video again from a few frame descriptors, on a deployed preview.

**Demonstration at review:** on a deployed preview, the trailer is registered with one command. Descriptors taken from the trimmed, shrunken copy of the trailer are sent to the registry, which returns the trailer as a candidate with anchors that agree on a 3.3-second offset. Descriptors from one of the phone recordings return no candidate. The envelope and fingerprint fetched back are byte-for-byte what was registered.

The sprint is in two parts. Part A needs nothing from the project owner and can start on approval. Part B needs the Vercel project and the Neon database.

### Part A: built and tested locally

| ID | Item | Requirements | Accepted when | Priority |
| --- | --- | --- | --- | --- |
| S3-1 | Database migrations for the schema in the data model, written as plain SQL files with a small runner | NFR-10 | Migrations apply to an empty database and are safe to run twice | Must |
| S3-2 | Registry core as plain functions from an HTTP request to an HTTP response, with the database passed in. The Vercel layer is a thin wrapper | NFR-10 | The whole API runs in tests with no Vercel code loaded | Must |
| S3-3 | `POST /v1/media`: the five checks in the API specification, in order | FR-27 | One test per check and per status code: 201, 400, 401, 403, 409, 413 (TC-14, ST-11) | Must |
| S3-4 | `POST /v1/resolve`: nearest stored descriptors by Hamming distance, grouped into candidates with anchors; optional publisher filter | FR-28 | The registered trailer is returned for its own descriptors and for the trimmed copy's; an unrelated video returns none (TC-15) | Must |
| S3-5 | `GET` manifest state, manifest revision, fingerprint, and publisher keys | FR-29, FR-30 | What is returned equals what was stored, byte for byte (TC-16) | Must |
| S3-6 | Limits: request size, descriptor count, candidates and anchors returned, and request rate per client | FR-31 | Over-limit requests get 413 or 429 with `Retry-After` (TC-17) | Must |
| S3-7 | Revocation of a manifest revision; key revocation honoured at registration | FR-32 | A revoked revision is reported as revoked; an envelope signed with a revoked key is refused (ST-12) | Should |
| S3-8 | CORS as specified: player endpoints open to any origin, registration restricted, no cookies | NFR-6 | Preflight and actual responses carry the right headers in tests | Must |
| S3-9 | Registry client for the player: resolve, fetch envelope and fingerprint, and the newer-revision and revocation lookup carried over from sprint 1 | FR-13, FR-20 | The player's update check passes against the real registry code in place of the stand-in; requests go only to registries in the trust policy (ST-10, in part) | Must |
| S3-10 | Operator tool: add a publisher, a key and a registration token from the command line; tokens stored only as hashes | FR-27 | A fresh database can be made ready for the trailer with documented commands | Must |
| S3-11 | Specification section 11, and the API specification updated for anything settled | NFR-11 | Documents match the code | Must |

### Part B: needs the Vercel project and Neon database

| ID | Item | Requirements | Accepted when | Priority |
| --- | --- | --- | --- | --- |
| S3-12 | Deploy the registry to a Vercel preview backed by a Neon branch; apply migrations | FR-27 to FR-31 | The demonstration above passes against the preview | Must |
| S3-13 | Confirm the search query and Hamming-distance operators on Neon itself, and time a resolve request | FR-28, risk R8 | Timing recorded; any difference from the local database noted | Must |
| S3-14 | Deployment plan updated with the real project names, environment variables and steps | | A second person could repeat the deployment from the document | Must |

### Points settled at planning

1. **Database for local tests.** Recommendation: PGlite, a build of Postgres that runs inside Node with nothing to install, so tests need no account and no network. The same SQL then runs on Neon in Part B. The risk is a behaviour difference between the two, which S3-13 exists to catch.
2. **Search method.** Recommendation: start with an exact scan using Postgres's built-in bit operations, with no pgvector index. The design already says to adopt the index only after measuring the scan. At demo scale, a few thousand descriptors, the scan should be fast; S3-13 measures it.
3. **Rate limiting.** Vercel functions keep no memory between requests, so counters must live somewhere. Recommendation: a small Postgres table of fixed-window counters, keyed by a salted hash of the client address and cleared after each window. This keeps the registry to Postgres alone (NFR-10) and stores no address in the clear. It does add a database write to every request.
4. **One Vercel project or two.** Recommendation: two, one for the demo site and one for the registry. That matches the design, in which a registry sits on the publisher's own domain, and it exercises the cross-origin rules for real. It means creating two projects from the same repository.
5. **Proposed limits**, to be confirmed or changed: 32 descriptors per resolve request; at most 5 candidates and 64 anchors per candidate returned; match cut-off 31 bits; fingerprint block at most 1 MB; 60 resolve requests a minute and 10 registrations a minute per client.

### Risks to this sprint

| Risk | Response |
| --- | --- |
| The GitHub account's billing lock stops CI from running | Does not block the sprint: the same checks run locally. To be cleared by the project owner |
| PGlite and Neon behave differently for the bit operations | S3-13; fall back to a Neon development branch for tests if so |
| Part B cannot start because the accounts are not ready | Part A is reviewed by itself; Part B moves to the start of sprint 4 |
| Vercel's current function and routing conventions differ from what the deployment plan assumes | Check the current Vercel documentation before S3-12, and record what was found |

### Out of scope for this sprint

Publisher sign-up and an administration interface (deferred in the API specification); the pgvector index; the player's offset voting and verification of candidates, which are sprint 4.

### Sprint 3, part A (2026-11-28): Registry, built and tested locally

Awaiting the project owner's review. Part B (deployment) has not started; it needs the Vercel projects and the Neon database.

| Item | Result |
| --- | --- |
| S3-1 Migrations | Done. Plain SQL with a runner; safe to run twice |
| S3-2 Registry core | Done. One function from request to response; no hosting code involved in tests |
| S3-3 Registration | Done. Each of the five checks and each status code has a test |
| S3-4 Resolve | Done. Exact scan in SQL; closest anchors kept per sample |
| S3-5 Fetch endpoints | Done. Envelope and fingerprint come back byte for byte |
| S3-6 Limits | Done. Size, count and rate limits, with 413 and 429 |
| S3-7 Revocation | Done, for revisions and for keys. A key-revocation endpoint was added, since the API specification had none |
| S3-8 Cross-origin rules | Done, and exercised for real: browser on one origin, registry on another |
| S3-9 Registry client | Done. The player now asks the registries in its trust policy for newer revisions and revocations by default, and nothing else. This completes FR-13 from sprint 1, on local evidence |
| S3-10 Operator tool | Done. `npm run admin -w @rimp/registry`; the trailer registers with `node tools/register-trailer.mjs` |
| S3-11 Specification | Section 11 written |

**Demonstration, run locally in three browser engines:** the trimmed 426 by 240 copy of the trailer was sampled in the browser and resolved against a local registry on another origin. The registry returned the trailer alone, and all 12 samples had an anchor at the true offset. The padded copy was found at offset zero. A different video returned no candidate.

| | Chrome | Firefox | WebKit |
| --- | --- | --- | --- |
| Registry answer time, local, 48 stored descriptors | 22 ms | 239 ms | 35 ms |

- **Tests:** 336 unit tests, including 62 for the registry against Postgres running inside Node; 78 browser tests (26 in each of three engines).
- **Found along the way:** the trailer's scenes are nearly still, so one sample matches several reference times and several offsets gather support. Keeping the globally closest anchors let a few samples crowd out the rest; the registry now keeps the closest per sample. Choosing the offset remains the player's job, and since the player fetches the whole signed fingerprint anyway, sprint 4 should vote against that, using the registry's anchors only to pick candidates.
- **Changed from the design:** the player prefers a valid newer revision over a report that its current one is revoked; previously a revocation report ended the check.
- **Not shown:** anything on Vercel or Neon; search time at a realistic size (48 descriptors is tiny); behaviour under concurrent registrations beyond the uniqueness rule.
- **Carried forward:** part B.

### Sprint 3, part B, database half (2026-11-28): Neon

The project owner supplied Neon's setup steps for project `calm-frog-91798778`. Vercel is not set up, so S3-12 is half done and S3-14 is not started.

| Item | Result |
| --- | --- |
| Neon CLI, project link, `neon.ts`, `neon deploy` | Done. Deploy reported no changes: the project already had Postgres. Connection details are in `.env.local`, which Git ignores |
| Driver | `node-postgres`, as Neon's guidance gives for Vercel. Pooled connection for serving, direct connection for migrations |
| S3-13 Confirm the SQL on Neon | Done on a `dev` branch, Postgres 18.7. The bit operations and casts the registry relies on behave as they do locally |
| End to end on Neon | Done on `dev`: migrations applied, the trailer registered through the HTTP interface, read back byte for byte, found again from a trimmed copy and from a padded copy; an unrelated video, an unlisted publisher and a wrong token got nothing; after revoking the revision the trailer was no longer offered |
| `production` branch | Untouched. No tables have been created there |

- **Timing, from this machine to Neon in `us-east-2`:** about 215 ms per query and 2 seconds to open a connection. A resolve request took 0.5 to 0.8 seconds once connected, almost all of it network round trips, since each request makes three or four queries. This says little about a deployment, where the function and database sit in the same region; it does say the number of queries per request matters, and that is worth reducing.
- **Tests on Neon:** the first full run passed 56 tests and lost 3 to timeouts and one dropped connection; those 3 passed when rerun. The run took 30 minutes because of the latency above.
- **Safety:** scripts use Neon only when `REGISTRY_DB=neon` is set, and the test helper refuses to run against a branch named `production`.
- **Side effect:** `neon init -y` installed Neon's plugin and skills into Claude Code, Claude Desktop, VS Code and other coding tools on this machine, beyond this repository.
- **Left on the `dev` branch:** the registry tables, the demo publisher, and the trailer with its one revision revoked. The branch expires on 2026-12-05.

### Sprint 3, part B, Vercel half (2026-11-28): prepared, not deployed

| Item | Result |
| --- | --- |
| Vercel's current conventions checked against its documentation | Done. Functions live in `api/`; the handler is `export default { fetch }`; rewrites send `/v1/...` to one function; a new project's first deployment is always a production deployment; request bodies are limited to 4.5 MB |
| Registry entry point and bundling | Done. `services/registry/src/vercel.ts`, `api/index.mjs`, `scripts/build.mjs`, `vercel.json`. The registry and its workspace packages are bundled into one file, so Vercel compiles nothing from the monorepo |
| Vercel project `rimp-registry` | Created and linked to `services/registry`. Automatic deployments from Git were disconnected for now, because the project's root directory is not yet set for them |
| Environment variables | `DATABASE_URL` and `RATE_SALT` set for production (Neon `production`) and preview (Neon `dev`) |
| Neon `production` | The registry's empty tables were created. No publishers or media |
| Neon `dev` | Emptied of the earlier proof's data. One leftover test schema remains from a dropped connection |
| Local Vercel build | Succeeds: one function, one static page, the rewrite in place |
| Deployment | Not done. Awaiting the project owner's explicit go-ahead |
| Full registry test run on Neon | 59 of 59 pass in a clean rerun |
| Demo site project | Not started |

### Sprint 3, part B, deployment (2026-11-28)

| Item | Result |
| --- | --- |
| S3-12 Registry deployed | Production: done, on the project owner's instruction, at https://rimp-registry.vercel.app, backed by Neon `production` with empty tables. Preview: deployed against Neon `dev`, but it sits behind Vercel's login, so the registration and resolve demonstration has not been run on it |
| Checks on production | The interface answers from the database: unknown publisher and unknown media get 404, resolve returns no candidates, registration without a token gets 401, the wrong method gets 405, and the cross-origin preflight carries the right headers |
| S3-13 Timing | From this machine, 0.6 to 1.0 seconds per request, which includes the distance to the United States. Not measured from inside the region |
| S3-14 Deployment plan | Written with the real project names, settings and commands |
| Demo site | Vercel project `rimp-demo` created and builds locally. Not deployed |

- **Still open:** the demonstration on a deployed registry (blocked by preview protection); the demo site's deployment; reconnecting GitHub deployments; the Preview database's expiry on 2026-12-05.

### Sprint 3, part B, completed (2026-11-28)

On the project owner's go-ahead:

| Item | Result |
| --- | --- |
| Demonstration on a deployed registry | Done on the Vercel preview backed by Neon `dev`, reached with `vercel curl` as the project owner. The trailer registered (201; a second attempt got 409). The trimmed copy and the padded copy each returned the trailer alone; the unrelated video returned nothing; the fingerprint came back byte for byte. A resolve request took 0.6 seconds from this machine |
| Demo site | Deployed to production at https://rimp-demo.vercel.app and checked in Chrome with `apps/demo/e2e/live-check.mjs`: the signed manifest is accepted, one hotspot shows at 4 s and two at 20 s, and the information dialog opens |

Sprint 3 is complete and awaits the project owner's review. Open items carried forward:

- The offsets returned for the trailer tie across neighbours (for the copy trimmed by 3.3 s: 3500, 3000 and 4000 ms). Settling the offset is sprint 4's work.
- The Preview database (`dev`) expires on 2026-12-05.
- GitHub deployments are disconnected; deployments are made from this machine.
- The production registry holds no publishers. The demo publisher and trailer are on `dev` only.
- GitHub CI has still never run, because of the account's billing lock.
- Search time has only been seen with 48 descriptors stored.

## 8. Sprint 4 backlog: Recovery, part 1 (M5)

**Status:** approved by the project owner on 2026-11-28, with the recommendations below (decision D20). In progress.

**Goal:** given only a stripped copy of a video, the player finds the manifest through a registry, proves it belongs to that video and to a trusted publisher, and shows the hotspots at the right time and place. If it cannot prove that, the video plays as usual.

**Demonstration at review:** on the demo site, two players side by side. One is given the trailer and its signed manifest, as today. The other is given only a copy that has been trimmed, shrunk and re-encoded, with no manifest. Pausing either shows the same hotspots over the same buttons. A third player given an unrelated video shows none. The same is shown for a copy padded with black bars.

### Backlog

| ID | Item | Requirements | Accepted when | Priority |
| --- | --- | --- | --- | --- |
| S4-1 | Recovery procedure in `recovery`: sample, resolve, fetch, verify, align, as one function with a typed result that says why it stopped | FR-20 to FR-22, FR-24 | Each step and each way of failing has a unit test with the registry replaced by a stand-in | Must |
| S4-2 | Ask only the registries the trust policy lists, send only descriptors, and drop candidates from publishers that are not pinned before any further work | FR-9, FR-20, NFR-6 | A test records every request made and finds no other address and no frame data (ST-10) | Must |
| S4-3 | Fetch the candidate's envelope and fingerprint; verify the signature against a pinned key; require the fingerprint summary; check the block's digest and record count | FR-22 | A forged envelope, a swapped fingerprint block and an envelope without a summary are each refused | Must |
| S4-4 | Estimate the time offset by comparing the player's samples with the whole signed fingerprint, and accept only a clear winner | FR-21 | The copy trimmed by 3.3 s is placed within one grid step (500 ms); a video whose offsets are ambiguous beyond that is refused | Must |
| S4-5 | Confirm the received video against the signed fingerprint at the chosen offset before activating | FR-22 | A registry that pairs a genuine envelope with a different video is defeated: nothing activates (ST-2) | Must |
| S4-6 | Map time: a hotspot is active when the received time plus the offset falls in its interval, with each interval shortened at both ends by the offset's uncertainty | FR-4, FR-21, NFR-4 | On the trimmed copy, hotspots never show outside their true interval; the measured boundary error is reported | Must |
| S4-7 | Map position through the received video's content box, so resized and padded copies place hotspots over the right buttons | FR-23, NFR-5 | Overlap between the drawn button and the hotspot is 0.85 or more on the shrunken and padded copies (TC-12) | Must |
| S4-8 | Wire recovery into the player: used when the host supplies no manifest and has enabled recovery; revision memory, expiry and the update check apply as for any manifest | FR-12, FR-13, FR-20 | Browser tests for the demonstration above, in three engines (TC-10) | Must |
| S4-9 | Every failure ends in ordinary playback, with at most a neutral notice | FR-1, FR-24 | Tests for: unknown video, ambiguous match, registry unreachable or slow, forged or expired or revoked manifest, video whose pixels cannot be read | Must |
| S4-10 | Consent: the host is asked once per registry before the first lookup, with a plain statement of what is sent; the answer is remembered | FR-26 | No request is made before consent; declining ends in ordinary playback | Should |
| S4-11 | Measure recovery time from first decoded frame to hotspots ready, on the trailer copies in three engines and on one real phone recording locally | NFR-3, risk R12 | Figures recorded; decision D13 (sampling by seeking a hidden video element) confirmed or changed | Must |
| S4-12 | Fewer database round trips per registry request, found in sprint 3 | NFR-3 | Queries per resolve request reduced and counted in a test | Should |
| S4-13 | Demo site: the side-by-side page, using the deployed registry | | The demonstration works at the public address | Must |
| S4-14 | Specification section 12, first part; architecture updated | NFR-11 | Documents match the code | Must |
| S4-15 | Carried items: tidy the rewrite pattern; replace the Preview database before it expires on 2026-12-05 | | Build prints no warning; Preview points at a branch that does not expire in a week | Should |

### Points to settle at planning

1. **Where the offset is decided.** Recommendation: in the player, against the whole signed fingerprint, which it must download anyway. The registry's anchors are then used only to choose candidates. Sprint 3 showed why: for a video of still scenes the registry returns several neighbouring offsets with equal support, and its answer is unsigned in any case.
2. **Position mapping moves into this sprint.** The plan had it in sprint 5. Recommendation: do it now (S4-7), because without it a padded copy would recover and then show its hotspots in the wrong place, which is worse than showing none.
3. **Recovery is off unless the host turns it on.** Recommendation: a host must enable recovery explicitly, and may supply a consent prompt (S4-10). A player given only a trust policy does not contact a registry about a video by itself. This is the cautious reading of the privacy requirement.
4. **Demo data on the production registry.** The public demo needs a registry anyone can reach, and previews are behind a login. Recommendation: add the demo publisher (`example.org`, still a placeholder) and the trailer to the production registry, with a properly issued token.
5. **Acceptance rule, proposed starting values** (not calibrated; calibration is sprint 7):
   - a candidate needs at least 6 samples matching at the winning offset, and at least 60% of the usable samples;
   - any rival, meaning another video or an offset more than one grid step away, may have at most half the winner's support;
   - offsets within one grid step of the winner count as uncertainty, not as rivals, and shorten the hotspots' intervals;
   - if the uncertainty is wider than 1 second, the match is refused.
6. **What waits for sprint 5.** Fine alignment at scene changes to bring boundary error under 250 ms; preferring frames at rest; the on-device cache; the fullscreen limitation.

### Risks to this sprint

| Risk | Response |
| --- | --- |
| Still scenes leave the offset uncertain by a grid step or more, so short hotspots vanish once their intervals are shortened | Report how much of each hotspot's interval survives on the trailer copies; fine alignment in sprint 5 is the fix |
| Seeking in a long recording with sparse keyframes is too slow for the 2-second target | S4-11 measures it on a real recording; the fallback is a decoder path without seeks |
| The proposed thresholds reject good matches or accept bad ones | They are starting values; every refusal is reported with its numbers so they can be tuned in sprint 7 |
| A browser cannot read the video's pixels because the file is served without cross-origin headers | Recovery fails closed (S4-9); the demo serves its own media with the headers |

### Out of scope for this sprint

Fine alignment, frame selection at rest, the cache, cropped or sped-up video, and calibration against a corpus.

### Sprint 4 (2026-11-28): Recovery, part 1 (M5)

Awaiting the project owner's review.

| Item | Result |
| --- | --- |
| S4-1 Recovery procedure | Done, in `packages/recovery`; every refusal carries its reason |
| S4-2 Only listed registries, only descriptors | Done. A test records every request: three per recovery, all to the listed registry, the first carrying 12 hashes and times and nothing else |
| S4-3 Envelope and fingerprint checks | Done. A forged envelope, one signed for other media, and a swapped fingerprint block are each refused |
| S4-4 Offset against the signed fingerprint | Done, by lowest mean distance over assumed offsets. See "changed from the approved rule" below |
| S4-5 Proof against the wrong video | Done. A registry offering a genuine envelope for a different video gets nothing shown |
| S4-6 Time mapping | Done. Intervals are shortened by the uncertainty at both ends |
| S4-7 Position mapping | Done. Overlap with the drawn button: 0.99 on the shrunken copy and 1.00 on the padded copy |
| S4-8 Player wiring | Done. Recovery is off unless the host sets `recover` |
| S4-9 Failures end in ordinary playback | Done for: unknown video, registry unreachable or answering nonsense, forged, mismatched, revoked, ambiguous, consent declined. Not tested: a video whose pixels cannot be read because it lacks cross-origin headers |
| S4-10 Consent | Done. Nothing is sent before consent; the demo page asks once per visit |
| S4-11 Recovery time and real recordings | Measured; see below. Decision D13 stands for now |
| S4-12 Fewer database round trips | Done. A resolve request is two statements, down from three |
| S4-13 Demo page | Done and live at https://rimp-demo.vercel.app/recover.html, using the production registry, which now holds the placeholder publisher and the trailer |
| S4-14 Specification | Section 12 written |
| S4-15 Carried items | The rewrite pattern is tidied and the build warning is gone. The Preview database was not replaced; it still expires on 2026-12-05 |

**On the trailer copies, in three browser engines**

| | Chrome | Firefox | WebKit |
| --- | --- | --- | --- |
| Trimmed 426 by 240 copy: offset found (true 3300 ms) | 3100 | 3100 | 3100 |
| Time from start to hotspots ready, local registry | 0.4 to 1.6 s | 1.3 to 1.6 s | 0.8 s |

At the cut between the first and second buttons (4700 ms in the copy), the first button was last shown at 4300 ms and the second first shown at 5500 ms. Nothing showed on the wrong side; 1.2 seconds around the cut show no button. On the public site, from this machine, with three videos recovering at once against the registry in the United States, each took about 3.4 seconds.

**On the eight phone recordings from the spike** (outside the browser, FFmpeg decoding, twelve frames per copy):

| Copies | Accepted | Why the rest were refused |
| --- | --- | --- |
| WhatsApp | 5 of 8 | Too few matching frames |
| 360 wide | 4 of 8 | Too few matches (3), offset uncertain (1) |
| 15 frames a second | 5 of 8 | Too few matches |
| Padded | 4 of 8 | Too few matches (3), offset uncertain (1) |
| Trimmed 3.3 s | 3 of 8 | Too few matches (4), ambiguous (1) |
| Trimmed 7.7 s and 360 wide | 4 of 8 | Too few matches |
| **All** | **25 of 48** | |

- **No wrong video was ever accepted:** 336 checks of one clip's frames against another clip's fingerprint, none accepted.
- **About half of real copies are refused.** In recordings with scrolling, only 5 to 7 of the 12 frames match, because the player's frames do not fall on the reference's half-second grid and the picture moves in between. The rule asks for 60%. This is the same effect the spike reported, and it is what sprint 5's frame selection and fine alignment are meant to address.
- **Offset error on accepted copies** was up to 525 ms. The uncertainty first stated was 300 ms, which 5 of the 25 exceeded, so a hotspot could have shown up to 225 ms on the wrong side of a boundary. The stated uncertainty is now at least 550 ms, which covers every case measured, at the cost of hotspots appearing later and leaving earlier.

**Changed from the approved rule (D20):** rivals within the same video are judged by how well they explain the frames (mean distance), not by raw count of matching frames. On still scenes, offsets a second or more away still match most frames, so the count-based rule as approved would have refused the trailer itself. The other parts stand: 6 frames and 60%, twice the support of any other video, refusal when the offset is uncertain by more than a second.

- **Tests:** 365 unit tests; 102 browser tests (34 in each of three engines).
- **Seen once:** with the measurement running at the same time, one WebKit fingerprint test failed (a frame further than 31 bits from the reference). It passed three times when rerun by itself. A frame read before the seek had finished is the likely cause; not confirmed.
- **Not shown:** recovery of a real recording inside a browser; recovery time on a long recording; a video without cross-origin headers.
- **Carried to sprint 5:** raising the acceptance rate on recordings with motion; the seek-timing question in WebKit; the Preview database.

## 9. Sprint 5 backlog: Recovery, part 2 (M5)

**Status:** approved by the project owner on 2026-11-28, with the recommendations below (decision D21). In progress.

**Goal:** recovery accepts most real copies of a registered video, still never accepts a wrong one, and places hotspot boundaries more tightly.

**Where sprint 4 left it:** 25 of 48 copies of the eight phone recordings accepted, none wrongly; hotspots withheld for 550 ms either side of each boundary.

**Demonstration at review:** the same measurement, on the same 48 copies, before and after. Then one of the phone recordings and its WhatsApp copy, registered locally and recovered in a browser.

### Backlog

| ID | Item | Requirements | Accepted when | Priority |
| --- | --- | --- | --- | --- |
| S5-1 | Second look, aligned to the reference: after a first estimate of the offset, read frames from the received video at the instants the reference was sampled, and decide on those | FR-21, FR-22, NFR-1 | On the 48 copies: accepted count reported against the target in point 3; wrong accepts still zero in the cross-checks | Must |
| S5-2 | Prefer frames at rest: skip a sample when the picture is changing at that instant, and take one nearby that is not | FR-21 | Share of matching frames per copy reported before and after | Must |
| S5-3 | Fine alignment: after the second look, try small shifts around the estimate and keep the best, to tighten the offset and its uncertainty | NFR-4 | Offset error and stated uncertainty on the accepted copies reported; uncertainty reduced only as far as the measured errors allow | Must |
| S5-4 | The safety rule holds throughout: no hotspot is shown outside its true interval | FR-4, NFR-4 | On every accepted copy with a known trim, the estimate is within the stated uncertainty | Must |
| S5-5 | Read a frame only once the seek has truly finished, in every engine | FR-15 | The fingerprint tests pass 20 times in a row in each engine, including under load | Must |
| S5-6 | A real recording in a real browser: register one phone recording locally and recover its WhatsApp copy and a trimmed copy | NFR-1, NFR-3, NFR-9 | Runs in three engines when the clips are present; recovery time reported | Must |
| S5-7 | Recovery time: measure the cost of the second look; settle decision D13 | NFR-3, risk R12 | Median time reported per engine; D13 confirmed, or the faster decoder path scheduled | Must |
| S5-8 | A video whose pixels cannot be read (no cross-origin headers) ends in ordinary playback | FR-24 | A browser test with such a video | Must |
| S5-9 | Cache of verified manifests and fingerprints on the device, reused offline until expiry or the host's lifetime | FR-25 | A recovered video works with the registry unreachable; it is refused after the lifetime (TC-13) | Should |
| S5-10 | Fullscreen: hotspots when the video is shown fullscreen | FR-4 | Works when the host makes the player's container fullscreen; the limitation with the browser's own fullscreen button is documented | Should |
| S5-11 | Preview database that does not expire weekly; re-run of the deployed demonstration | | Preview environment points at it | Should |
| S5-12 | Specification section 12 completed; architecture section 5 rewritten to match what was built | NFR-11 | Documents match the code | Must |

### Points to settle at planning

1. **Order of work.** Recommendation: the acceptance rate first (S5-1 to S5-4), ahead of the cache and fullscreen, which become "Should". A cache is of little use for videos that are refused.
2. **The second look.** Recommendation: adopt it. In sprint 2, WhatsApp copies compared on the reference's own instants matched on every frame; in sprint 4, compared at arbitrary instants, only about half did. The cost is roughly twice as many frames read, so recovery may take longer than the 2-second target on slower browsers. That target is a "Should"; correct recognition is a "Must".
3. **Target for this sprint.** Proposed: at least 40 of the 48 copies accepted, and no wrong accept. This is a target to measure against, not a promise; if the result falls short, the report says by how much and why.
4. **Thresholds stay uncalibrated.** Eight clips are enough to choose a method and too few to tune numbers. Calibration remains in sprint 7, on the larger corpus with a held-out part.
5. **Optional, from the project owner:** two or three desktop screen recordings with long still screens, the hard case that the phone recordings do not cover. Without them that case stays untested until sprint 7.

### Risks to this sprint

| Risk | Response |
| --- | --- |
| The second look does not raise acceptance as expected, because motion defeats matching even at the right instant | S5-2 addresses motion directly; if both fall short, report it and consider audio fingerprints, the fallback held since the spike |
| A first estimate too poor to align the second look | Use the best few candidate offsets, not only the first |
| Tightening the uncertainty lets a hotspot show on the wrong side of a boundary | S5-4: uncertainty is reduced only as far as measured errors allow |
| Recovery time grows past what viewers accept | S5-7 measures it; the faster decoder path is the fallback |

### Out of scope for this sprint

Calibration against a corpus, hard negatives, audio fingerprints, cropped or sped-up video, and the authoring studio.

### Sprint 5 (2026-11-28): Recovery, part 2 (M5)

Awaiting the project owner's review. The acceptance target was met; three "Must" items were not done as planned and are listed plainly below.

**The measurement, before and after**, on the same 48 copies of the eight phone recordings:

| | End of sprint 4 | Tool fixed | With the second look |
| --- | --- | --- | --- |
| Accepted | 25 | 31 | 43 (31 first look, 12 second) |
| Wrongly accepted | 0 of 336 trials | 0 | 0 of 455 trials |
| Worst offset error on accepted copies | 525 ms | 275 ms | 375 ms |
| Accepted copies outside their stated uncertainty | 5 | 0 | 0 |

The target was 40. The five copies still refused are four of one recording (`YouTube__setting`) and one of another (`quran__scroll`); each scrolls so much that only five frames at rest were found, one short of the six required.

**Real recordings in real browsers** (two recordings, a WhatsApp copy and a trimmed copy of each, against a local registry): all 12 runs across three engines recovered the right recording at the right offset.

| Time to recover | Chrome | Firefox | WebKit |
| --- | --- | --- | --- |
| Little motion, first look enough | 2.7 to 4.3 s | 5.3 to 7.2 s | 2.1 to 3.4 s |
| Scrolling throughout, second look needed | 15.6 to 31.8 s | 19.8 to 29.4 s | 3.8 to 12.8 s |

| Item | Result |
| --- | --- |
| S5-1 Second look aligned to the reference's instants | **Not built as planned.** An experiment showed that on fast scrolling, frames taken at exactly the reference's instants still fail to match, because one frame's difference is enough. The effort went into S5-2 instead |
| S5-2 Frames at rest | Done, as a second look used when the first is not enough. Among frames at rest, nearly every one matches |
| S5-3 Fine alignment | **Not done.** The stated uncertainty stays at 550 ms, so hotspots still appear late and leave early by that much |
| S5-4 Safety rule | Holds on everything measured: every accepted copy's offset is within its stated uncertainty |
| S5-5 Wait for the frame after a seek | Done. The fingerprint test then passed 10 times in a row in WebKit and in Chrome. Not run 20 times, not in Firefox, and not under load |
| S5-6 Real recording in a real browser | Done; runs where the recordings and the demo key exist, and is skipped elsewhere |
| S5-7 Recovery time | Measured, above. **The 2-second target is missed on real recordings**, badly when the second look runs. Decision D13 (reading frames by seeking a hidden video element) is not adequate for real recordings; the faster decoder path is needed and is not yet scheduled |
| S5-8 Unreadable video | Done in Chrome only. In Firefox and WebKit the test tool's stand-in response was readable by the page, so the case could not be set up |
| S5-9 Cache | Not done |
| S5-10 Fullscreen | Not done |
| S5-11 Preview database | Not done; it expires on 2026-12-05 |
| S5-12 Specification | Section 12.4 added; architecture section 5 carries a note and was not rewritten |

- **A fault in the measurement tool, found and fixed.** Its reference frames were taken with FFmpeg's default rounding, which returns a frame up to a quarter second after each sampling instant. This made sprint 4's figures on real recordings worse than the method deserved, and made the demo trailer's fingerprint slightly late. The trailer was fingerprinted again under a new media ID and registered on the production registry; the earlier one was revoked. Fingerprints made in the browser were never affected.
- **Tests:** 367 unit tests; in the last full run, 115 of 117 browser tests passed across three engines, the two failures being the S5-8 case in Firefox and WebKit described above, now skipped there.
- **Carried forward:** fine alignment; the faster decoder path; the cache; fullscreen; the Preview database; desktop recordings with long still screens, which remain untested.

## 10. Sprint 6 backlog: Recovery speed and fine alignment (M5)

**Status:** scope chosen by the project owner on 2026-11-28 ("speed and fine alignment first"); the items below are the engineer's breakdown of that scope and were not separately approved. The authoring studio moves to sprint 7, and the benchmark to sprints 8 and 9 (decision D22).

**Goal:** recovery on a real phone recording takes seconds, not tens of seconds, and hotspots are withheld for less time around each boundary, with no loss of safety.

**Diagnosis from sprint 5:** a frame read costs about 160 ms in Chrome even on a 286 by 642 copy, so the cost is the seek, not the picture size. Reading frames one seek at a time is the wrong shape.

| ID | Item | Accepted when | Priority |
| --- | --- | --- | --- |
| S6-1 | Read frames while a hidden copy of the video plays through quickly, in a few short stretches spread across it, with no seek per frame | Recovery time on the two real recordings reported per engine, against sprint 5's figures | Must |
| S6-2 | One pass serves both looks: every frame read is kept, and frames at rest are known from their neighbours, so the second look reads nothing more | The second look adds no frame reads | Must |
| S6-3 | Fall back to the sprint 5 method where a browser cannot report frames as they play | Tests pass with the new method disabled | Must |
| S6-4 | Tighter timing: use the larger number of frames to narrow the offset, and set the stated uncertainty from measured errors on the 48 copies | Every accepted copy's offset is within its stated uncertainty; the uncertainty and the gap around a cut are reported against sprint 5's 550 ms | Must |
| S6-5 | Acceptance must not fall: the 48-copy measurement repeated with the new sampling | At least 43 accepted, no wrong accept | Must |
| S6-6 | Preview database that does not expire weekly | Preview points at it | Should |

### Sprint 6 (2026-11-28): Recovery speed and fine alignment

Awaiting the project owner's review. **The goal was only partly met.** Recovery is faster, by a factor of about 1.3 to 2.7; it is not down to seconds on recordings that scroll; and fine alignment was not done.

| Item | Result |
| --- | --- |
| S6-1 Read frames while a hidden copy plays through | **Built, measured, and rejected as the default.** In Chrome it was no faster than seeking (3.1 to 3.7 s against 2.7 to 4.3 s). In WebKit it was far slower (9.6 s on the trailer against 0.8 s) and several recoveries failed. The scrolling recording, recovered by the seek method, was refused in every engine. It remains in the code as an option so the measurement can be repeated |
| S6-2 One pass for both looks | Followed from S6-1, and shares its fate |
| S6-3 Fallback to the sprint 5 method | The sprint 5 method is the default again |
| What was done instead | Frames are read on three hidden decoders at once. Simple, and it helps in most cases |
| S6-4 Tighter timing | **Not done.** The stated uncertainty is still 550 ms |
| S6-5 Acceptance must not fall | Not re-measured on the 48 copies, since the method that decides acceptance did not change. In browsers, all 12 real-recording runs recovered the right recording at the right offset |
| S6-6 Preview database | Not done; it expires on 2026-12-05 |

**Time to recover a real phone recording**, three decoders against one, measured while three browsers ran side by side, so all figures are on the slow side:

| | Chrome | Firefox | WebKit |
| --- | --- | --- | --- |
| Little motion, WhatsApp copy | 1.2 s (was 1.7) | 2.3 s (was 3.9) | 1.3 s (was 1.7) |
| Little motion, trimmed full-size copy | 1.8 s (was 2.5) | 2.7 s (was 4.4) | 5.1 s (was 3.5) |
| Scrolling, WhatsApp copy | 11.4 s (was 14.8) | 10.0 s (was 23.5) | 4.5 s (was 7.4) |
| Scrolling, trimmed full-size copy | 25.0 s (was 34.1) | 17.5 s (was 47.0) | 20.1 s (was 19.2) |

- The 2-second target is met only for recordings with little motion, in Chrome and WebKit, on the first look. A recording that scrolls throughout still takes 4 to 25 seconds, because the second look reads up to 96 frames and each read is a seek.
- In two WebKit cases three decoders were slower than one. Not investigated.
- **A correction to sprint 5's record.** The test for a video the page may not read was reported as shown in Chrome. It was not: the test tool's stand-in response was readable by the page in every engine, and the Chrome run had failed for another reason. The test now uses a real second origin that sends no cross-origin headers, and passes in all three engines.
- **Tests:** 369 unit tests; 117 browser tests across three engines, all passing in a full run after the last change.
- **What would actually fix the speed:** decoding without a seek per frame through the browser's video decoder interface, with a parser for the file format. That is a larger piece of work with its own risks in Safari, and is not started. A cheaper step is to make the second look stop as soon as it has enough frames at rest and to look first where the first look's matching frames were.
- **Carried forward:** fine alignment; the decoder path; the cache; fullscreen; the Preview database; desktop recordings with long still screens.

## 11. Sprint 6, continued: the cheap steps

**Status:** chosen by the project owner on 2026-11-28 ("take the cheap steps, then move to the studio"). The decoder path is put off until the benchmark gives data to judge it by. The studio follows, as sprint 7, with its own backlog for approval.

| ID | Item | Accepted when | Priority |
| --- | --- | --- | --- |
| S6-7 | Second look guided by the signed fingerprint: look where the candidate's fingerprint says the picture is at rest, at the offsets the first look suggested, and stop as soon as the match is decided | Frame reads in the second look reported against the present 96; acceptance on the 48 copies not below 43, with no wrong accept | Must |
| S6-8 | Fine alignment: after a match is accepted, find where the received video changes scene and compare with where the signed fingerprint says it does; narrow the offset only when two or more changes agree | Every refined offset on the 48 copies within its stated uncertainty; the uncertainty reported against 550 ms | Must |
| S6-9 | Fine alignment runs after hotspots are already shown, so it adds nothing to the time to recover | Shown in a browser test | Should |
| S6-10 | Real recordings re-timed in three browsers | Figures reported against the table above | Must |

### Sprint 6, continued (2026-11-29): the cheap steps

Awaiting the project owner's review. All four items were met.

| Item | Result |
| --- | --- |
| S6-7 Guided second look | Done. On the 48 copies, 19 needed a second look. For 11 the guide decided it in 12 to 18 frame reads; the other 8 fell back to looking everywhere and took 36 to 78, since that look now also stops when decided. Before, a second look read about 90 to 98. **All 48 copies accepted, none against another recording** |
| S6-8 Fine alignment | Done. 42 of 48 narrowed, from ±550 ms to between ±175 and ±338 ms (middle value ±250). The true offset lay inside the stated range in all 42; the closest margin was 50 ms. Six copies, all of the one recording that scrolls without settling, could not be narrowed |
| S6-9 Narrowing after hotspots are shown | Done. `ready` settles as before; a new `refined` settles when narrowing has been tried |
| S6-10 Real recordings in three browsers | Done; table below. All 12 runs recovered the right recording, with the true offset inside both the first and the narrowed range |

**Time until hotspots are in place**, three browsers running side by side, so on the slow side. In brackets, sprint 6's figure:

| | Chrome | Firefox | WebKit |
| --- | --- | --- | --- |
| Little motion, WhatsApp copy | 1.8 s (1.2) | 1.2 s (2.3) | 1.5 s (1.3) |
| Little motion, trimmed full-size copy | 2.4 s (1.8) | 3.8 s (2.7) | 5.2 s (5.1) |
| Scrolling, WhatsApp copy | 5.4 s (11.4) | 3.0 s (10.0) | 1.7 s (4.5) |
| Scrolling, trimmed full-size copy | 5.3 s (25.0) | 4.8 s (17.5) | 7.8 s (20.1) |

- Chrome running alone took 0.9, 1.7, 1.7 and 4.1 s for the four rows.
- The first two rows did not change in method; their differences from sprint 6 are run-to-run variation under load. The gain is in the scrolling rows: the second look read 12 frames in every case.
- **The 2-second target is still not met** for full-size copies, and for scrolling copies only sometimes.
- **Narrowing takes a further 2 to 14 seconds** in the background (33 to 48 frame reads). Until it finishes, hotspots use the ±550 ms margin.
- **The demo trailer is not narrowed.** It has one change of scene sharp enough to use, and two are required. Its margin stays ±550 ms.

**Two corrections to earlier records.**

- *The "true" offsets of trimmed copies were wrong.* These phone recordings have gaps between frames of up to a second. A copy trimmed at 3.3 s starts at the next frame, which for one recording is at 3.578 s. Measurements since sprint 4 took 3.3 s as the truth, so some reported errors were overstated; the 525 ms "worst error" that set the ±550 ms margin in sprint 4 may be one of them. The margin was not lowered on that account.
- *The 43 of 48 from sprint 5* came from a tool that read the frame after each instant, not the frame shown at it. Reading frames as a browser does, the same rule accepts all 48. The method did not get better; the measurement was pessimistic.

**A finding about browsers.** Chrome and WebKit place that trimmed copy's first frame 278 ms into its timeline; Firefox places it at zero. Each browser's recovered offset is right for its own timeline (3.3 s and 3.58 s). The test now accepts either. An offset must not be shared between players (specification section 12.5).

- **Tests:** 382 unit tests and 117 browser tests across three engines, all passing in a full run after the last change. An earlier three-engine run had one failure, on the wrong "true" offset in Firefox described above; the test was corrected, not the code. One unit test failed once in one earlier run and passed in every run before and after; which test was not captured.
- **Not done, and not in scope:** the decoder path; the cache; fullscreen; the Preview database (expires 2026-12-05).
- **Open:** narrowing is slow; why the guide fails on one recording (`YouTube__setting`, 7 of the 8 fallbacks) was not investigated; all thresholds remain uncalibrated, and these 48 copies were used both to choose the 100 ms allowance and to check it.

## 12. Sprint 7 backlog: Authoring studio (M6)

**Status:** approved by the project owner on 2026-11-29, including Vue (point 1).

**Goal:** a publisher can take a video file, mark what is clickable, and end with a signed, registered manifest that plays in the demo and can be recovered from a stripped copy, without editing JSON by hand or using the command-line tools (FR-33 to FR-35).

### Backlog

| ID | Item | Accepted when | Priority |
| --- | --- | --- | --- |
| S7-1 | `apps/studio`: a static site, built like the demo | Builds; opens with no network requests other than its own files | Must |
| S7-2 | Open a video file from the device. The file is never uploaded | Plays in the studio; the network log shows no request carrying it | Must |
| S7-3 | Draw a region over the paused picture; move and resize it; regions stored as fractions of the picture | A drawn region matches its stored fractions to within one pixel at two window sizes | Must |
| S7-4 | Set an interaction's interval from the current time ("starts here", "ends here") and by typing; a list of interactions in time order | Intervals are whole milliseconds, half-open, and survive a reload of the saved manifest | Must |
| S7-5 | Label and action forms for the four actions, checked as you type by the same validator the player uses, with the limits shown | An invalid manifest cannot be signed; each fault is named next to the field | Must |
| S7-6 | Manifest settings: publisher domain, expiry, media ID (generated), revision | The result passes `validateManifest` | Must |
| S7-7 | Preview with the real player, not an imitation | Pausing in the preview shows what a viewer would see | Must |
| S7-8 | Fingerprint the video in the browser, with progress and a coverage report | The block is the one `fingerprintVideo` gives; coverage and discarded frames are shown | Must |
| S7-9 | Sign with a private key read from a file on the device at each signing. The key is not stored and not sent | The envelope verifies under the matching public key; a test shows no request and no storage holds the key | Must |
| S7-10 | Register the envelope and fingerprint with a registry, using a publisher token typed in and kept only in memory | The trailer authored in the studio is registered on a local registry and then recovered from a stripped copy in a browser test | Must |
| S7-11 | Export the manifest, envelope and fingerprint as files | The exported files work in the demo when hosted statically (FR-35) | Should |
| S7-12 | Open an existing manifest or envelope to edit, and publish it as the next revision | Revision 2 replaces revision 1 for a viewer | Should |
| S7-13 | Show the trust policy entry a host needs to pin this publisher | The entry, pasted into the demo's policy, makes the manifest play | Should |
| S7-14 | Generate a key pair in the studio and save the private key to a file | The public key matches; the private key appears nowhere but the saved file | Could |
| S7-15 | Deploy the studio as a third Vercel site | Reachable; done only on the project owner's word | Could |

### Points to settle at planning

1. **Framework.** The architecture names Vue for the studio. The player and demo use none. Recommendation: Vue, as designed, because the studio is forms, lists and shared state, which is where a framework pays for itself; it adds one dependency to one app and none to the player.
2. **Publishers and keys are still created by the registry's administrator**, with the command-line tool. The studio registers media for a publisher that already exists. Self-service sign-up is outside the MVP.
3. **Which browser fingerprints.** Browsers decode video slightly differently (risk R5). Sprint 2 measured the difference as a few bits. The studio will state which browser made a fingerprint; whether that matters is a question for the benchmark.
4. **A private key in a web page.** The studio will load no third-party script and will carry a strict content security policy, since any script on the page could read the key while it is in use.

### Risks to this sprint

| Risk | Response |
| --- | --- |
| Scope grows into a video editor | Keep to what authoring the trailer needs: rectangles, intervals, four actions. No undo history, no moving regions, no phone layout |
| Fingerprinting a long video in a browser tab is slow | Progress shown and cancellable; the measured rate is reported |
| The studio's drawing and the player's placement disagree | Both use the same geometry code; S7-3 and S7-7 test it |

### Out of scope for this sprint

Accounts and sign-up, several people editing at once, regions that move with the picture, undo history, phone layouts, and the decoder path for faster recovery.

### Sprint 7 (2026-11-29): Authoring studio (M6)

Awaiting the project owner's review. The goal was met: the trailer was authored from nothing but its video file, signed, registered, and recovered by a player from a stripped, trimmed, shrunken copy, with no JSON edited and no command-line tool used. Shown by a browser test in Chrome, Firefox and WebKit.

| Item | Result |
| --- | --- |
| S7-1 Static site | Done. `apps/studio`, Vue 3 written as render functions (decision D24). 132 kB of script, 49 kB compressed |
| S7-2 Open a video; never uploaded | Done. The test watches every request the page makes: none leaves the site until registration, and that one is under 20 kB |
| S7-3 Draw, move, resize regions | Done. Within one pixel of the stored fractions at two window sizes; stops at the picture's edge |
| S7-4 Intervals from the video's position or typed | Done |
| S7-5 Forms for the four actions, checked by the player's validator | Done. The fault is shown under the field and flagged in the list; signing is disabled until it is fixed. The validator reports one fault at a time, so the studio shows one at a time |
| S7-6 Manifest settings | Done |
| S7-7 Preview with the real player | Done. The preview tab runs `attachRimp` on the draft |
| S7-8 Fingerprint in the browser | Done, with progress, cancel, coverage and discarded frames. The 24-second trailer takes about 2 seconds |
| S7-9 Sign with a key read from a file | Done. Imported as a key that cannot be exported; the result is verified as a player would before it is shown. The test finds the key's secret in no request and in none of the page's storage |
| S7-10 Register | Done. Token typed in, held in memory, sent in the one request |
| S7-11 Export files | Done: manifest, envelope, fingerprint |
| S7-12 Open and publish the next revision | Done. Opening an envelope sets the next revision; the registry then reports revision 2. Editing after signing discards the signature |
| S7-13 Trust policy entry for a host | Done; the test recovers using the key taken from it |
| S7-14 Generate a key pair | Done: saved to a file, not kept. **Not covered by a test** |
| S7-15 Deploy | Not done; awaits the project owner's word. The production registry would need the studio's address in `STUDIO_ORIGINS` before it accepts registrations from it |

- **Page protection.** The page allows only its own scripts and no script evaluation, by a policy in the page and again in the response headers for deployment. Styles are allowed inline, because the player adds its own style element.
- **Tests:** 21 unit tests of the studio's model and 6 browser tests, run in three engines.
- **A bug found by a test:** IDs made from labels with accented letters came out broken ("Über" gave "u-ber"). Fixed.

**Found on the way: the same video registered twice cannot be recovered.** A new manifest gets a new media ID. If a publisher authors the same video again from scratch and registers it, the registry holds two entries with the same fingerprint, and a player rightly refuses to choose ("more than one registered video fits this one"). The tests hit this and now revoke what they register. For a publisher the way out today is to revoke the old entry or to open the old envelope and publish a new revision. The studio does not yet warn before registering a video the registry already knows. This needs a decision: warn in the studio, refuse in the registry, or have players prefer the newest.

- **Not done:** undo; keyboard-only drawing of a region (a region can be selected and its fields edited by keyboard, but drawing needs a pointer); checking the studio with a screen reader; fingerprinting speed on a long video was not measured; a fingerprint made in one browser and recovered in another was not tested here (risk R5).

## 13. Sprint 8 backlog: Benchmark, part 1 (M7)

**Status:** approved by the project owner on 2026-11-29. No new recordings had arrived when work began, so it began on the eight in hand (point 2 below).

**Goal:** the numbers that decide whether a video is accepted stop being guesses. A corpus is assembled, split once into a tuning part and a held-out part, and the thresholds are chosen on the tuning part only. The held-out part is not looked at in this sprint; it is run once, in sprint 9, for the report.

**What exists already:** eight phone recordings, their 48 copies, and two measuring tools (`tools/measure-recovery.mjs`, `tools/measure-refine.mjs`). Every threshold in the specification was set by reasoning or on those same 48 copies, and is marked as uncalibrated.

### What is needed from the project owner

The test plan asks for at least 30 reference recordings and 100 negatives. Recordings cannot be made by the engineer.

| Wanted | How many | Why |
| --- | --- | --- |
| New screen recordings, 20 to 90 seconds each | 22 or more, to reach 30 | The count the test plan sets |
| Of those, desktop tutorials with long still screens | 8 or more | Untested so far, and the case most likely to be refused or confused (risk R2) |
| Of those, pairs that are easily confused: two different tutorials in one application, or an earlier and a later take of the same tutorial | 5 pairs or more | The hard negatives. Zero wrong accepts means little without them |
| Copies sent through messaging platforms and saved back | Each recording through WhatsApp; 10 or more through a second platform | Real re-encoding, which the engineer cannot imitate |

They go in `spike/clips/originals` and `spike/clips/platform/<platform>`, as before. They are not committed.

### Backlog

| ID | Item | Accepted when | Priority |
| --- | --- | --- | --- |
| S8-1 | Corpus list: every recording with its kind (phone or desktop, scrolling or still), its confusable partner if any, and which part it belongs to | The list is committed (names and labels only, no video); every recording is in exactly one part | Must |
| S8-2 | The split, made once and by recording, not by copy: all copies of a recording go where the recording goes, and so does its confusable partner. About two thirds tuning, one third held out, balanced by kind | The rule and the result are committed before any tuning run; the tools refuse to read held-out recordings unless told to | Must |
| S8-3 | Variants made by one script from the originals: 1080p, 720p, 360p; two bit rates; 15 and 30 frames per second; three trim offsets; letterboxed. The true offset of each trimmed copy taken from the frame times, not the trim point | The script is committed; the variant list is reproducible from the originals | Must |
| S8-4 | One benchmark tool in place of the two measuring tools: for each copy, the decision against its own reference and against every other reference, the offset error, the stated uncertainty, and frames read | One command produces one results file for a chosen part | Must |
| S8-5 | Negatives: every copy against every other recording's reference, and the confusable pairs reported on their own | At least 100 negative trials in each part, with the confusable pairs listed separately | Must |
| S8-6 | Thresholds chosen on the tuning part: match limit (31 bits), quality floor (50), rest limit (8), change limit (64), the support and share needed, the allowance for narrowing (100 ms), and the uncertainty floor (550 ms) | For each, the value chosen, the range tried, and what it cost or gained, in a table. A value is changed only where the tuning part shows a clear gain with no wrong accept | Must |
| S8-7 | Where the timing margin comes from: with true offsets now measured properly, whether the 550 ms floor can come down | The floor is restated from measured errors, or kept with the reason given | Must |
| S8-8 | The same recordings in real browsers: a sample of the tuning part run in Chrome, Firefox and WebKit, to compare with the tool's figures | The difference between tool and browser is reported; a difference that would change a threshold is investigated | Must |
| S8-9 | A fingerprint made in one browser, recovered in another | Reported for the three engines, on at least five recordings (risk R5) | Should |
| S8-10 | Speed on the declared test device, per engine, median and worst | Reported against the 2-second target; the case for or against the decoder path stated from these figures | Should |
| S8-11 | Specification updated with the calibrated values and the measurements behind them | Every "starting value, not calibrated" note is replaced or explicitly kept | Must |
| S8-12 | Preview database replaced before it expires on 2026-12-05 | Preview points at a database that does not expire | Should |

### Points to settle at planning

1. **The same video registered twice** (found in sprint 7) is not a benchmark matter and is not in this backlog. It still needs a decision; the recommendation stands: the studio asks the registry first and offers "publish as a new revision".
2. **If fewer than 30 recordings arrive,** the sprint runs on what there is and the report says how many. The split is still made, and is not remade when more arrive: later recordings are added to the parts by the same rule.
3. **The eight existing recordings have been looked at many times** and helped choose the present values. They go in the tuning part, all of them.
4. **Test device.** The figures so far are from this Mac. Unless told otherwise it is the declared test device, and the report names its model and the browser versions.

### Risks to this sprint

| Risk | Response |
| --- | --- |
| Too few recordings, or too few of the hard kinds | Run on what there is; state the count; do not claim what the corpus cannot show |
| Tuning leaks into the held-out part | The split is by recording and committed first; the tools refuse held-out recordings by default; the held-out run happens once, in sprint 9 |
| Thresholds tuned to these recordings and no others | Change a value only for a clear gain; prefer the customary values where the data does not decide |
| A threshold change breaks the live demo's trailer | The trailer's recovery tests run on every change |

### Out of scope for this sprint

The held-out run and the benchmark report (sprint 9), the decoder path, the on-device cache, fullscreen, and deploying the studio.

## 14. Sprint 10 backlog: Assisted authoring by MCP (run alongside sprint 8)

**Status:** requested and ordered built by the project owner on 2026-11-29 ("draft the requirements and backlog, build it now in parallel"). The items below are the engineer's breakdown and were not separately reviewed before work began. Requirements FR-36 to FR-43; decision D25.

**Goal:** a publisher points their AI assistant at a video file and ends with a signed, registered manifest they have approved, without drawing a single rectangle by hand.

| ID | Item | Accepted when | Priority |
| --- | --- | --- | --- |
| S10-1 | The studio's draft logic moves to `packages/authoring`, used by both | The studio's tests pass unchanged | Must |
| S10-2 | `packages/mcp`: an MCP server over standard input and output, built to one file | An MCP client lists its tools | Must |
| S10-3 | `open_video`: size, length, and the stretches where the picture holds still and where it changes | The trailer's two scene changes are reported at the right times | Must |
| S10-4 | `get_frame`: a still image at a time, optionally with a grid to help place regions | Returns an image an assistant can read | Must |
| S10-5 | Draft tools: add, update, remove and list interactions; manifest settings; validate | An invalid draft is refused in words naming the interaction and field | Must |
| S10-6 | `preview`: the frame with the drafted regions drawn on it | The regions fall where their fractions say | Must |
| S10-7 | `fingerprint`, `sign`, `register`, `export` | The trailer, authored through the tools alone, is recovered from a trimmed copy | Must |
| S10-8 | Secrets by path or environment variable only | A test finds the key and the token in no tool result and no error | Must |
| S10-9 | Signing summarises what is signed and is marked as needing approval | The summary lists every link; the tool is not marked read-only | Must |
| S10-10 | Save and reopen a draft; open an existing manifest or envelope for a new revision | Revision 2 is produced from revision 1's envelope | Should |
| S10-11 | A short guide: install, connect to an assistant, an example session, and what the server cannot guarantee | In the package's README | Must |
| S10-12 | How well an assistant places regions | Measured on a few frames and reported, or stated as not measured | Should |

**Out of scope:** running any model; publishing the server to npm or a release page; audio; batch processing of many videos; a hosted version.

### Sprint 10 (2026-11-29): Assisted authoring by MCP

Awaiting the project owner's review. Built alongside sprint 8, which is still running. The goal was met as far as it can be shown without a person and their assistant in the loop: the demo trailer was authored, signed and registered through the server's tools alone, and recovered from a trimmed, shrunken copy.

| Item | Result |
| --- | --- |
| S10-1 Draft logic shared | Done: `packages/authoring`. The studio's 18 browser tests and the 21 model tests pass unchanged |
| S10-2 The server, built to one file | Done: `packages/mcp`, twelve tools; `npm run build -w @rimp/mcp` writes one 1.4 MB file. Started as a real process and driven over standard input and output, it listed its tools, opened the trailer and returned a frame |
| S10-3 `open_video` | Done. The trailer's scene changes are reported at 8 s and 16 s |
| S10-4 `get_frame` | Done, with an optional grid every tenth of the picture |
| S10-5 Draft tools and validation | Done. Faults read, for example, `In "read-the-docs", field action.url: ...` |
| S10-6 `preview` | Done: regions outlined in named colours, with a list saying which is which |
| S10-7 Fingerprint, sign, register, export | Done. Fingerprinting happens when the video is opened. The exported envelope verifies and the registered trailer is recovered at the right offset |
| S10-8 Secrets by path or environment variable | Done. A test searches every tool result, every error and every question put to the person for the key's secret and the token, and finds neither. A file that is not a key is refused without repeating its contents |
| S10-9 Approval before signing | Done as far as a server can. The summary lists every link and action. Where the host can put a question to the person, the server asks and signs only on yes; tests cover yes, no, and a host that cannot ask. `sign` and `register` are marked as changing things, `register` as reaching outside |
| S10-10 Continue from an envelope | Done: revision 2 is produced from revision 1's envelope and registered. **A draft that is not yet valid cannot be saved**; only a valid manifest can be exported and reopened |
| S10-11 Guide | Done: `packages/mcp/README.md` |
| S10-12 How well an assistant places regions | **Not measured.** One informal check: reading the grid image of the trailer at 4 s, the engineer (itself an assistant) put the button at left 36%, top 60%, 28% wide, 12% tall, which is where it was authored. That is one frame of a clean synthetic video and proves little |

- **What a server cannot guarantee,** and the guide says: if the host approves tools automatically, nothing stops an assistant from signing; and an assistant with its own file tools could read the key file without going through this server.
- **Instructions to the assistant** are sent with the server: only links seen in the video or given by the person, never sign or register unasked, never ask for a key or token in the conversation. These are requests to a model, not controls.
- **Tests:** 16, of which 13 need FFmpeg and are skipped, with a warning, where it is missing.
- **Not done:** publishing the server anywhere; a trial with a real assistant and a real screen recording; more than one video at a time; saving an unfinished draft.

### Sprint 8 (2026-11-29): Benchmark, part 1

Awaiting the project owner's review. **The goal was met only in part.** The machinery is in place and the thresholds were tried against a corpus for the first time, but the corpus is the eight phone recordings already in hand. No new recordings arrived; the project owner has since said to expect three, not twenty-two. The held-out part is empty and nothing has been confirmed on unseen recordings.

| Item | Result |
| --- | --- |
| S8-1 Corpus list | Done: `benchmark/corpus.json`, eight recordings with device, motion and group. Names and labels only |
| S8-2 The split | Done as a rule and a seal; **there is nothing in the held-out part.** The rule is committed, the eight are all in tuning, and the tools refuse the held-out part unless told to and log each time they are |
| S8-3 Variants | Done: `tools/benchmark/variants.mjs`, eleven copies of each recording. True offsets of trimmed copies come from frame times |
| S8-4 One benchmark tool | Done: `tools/benchmark/run.mjs` and `sweep.mjs`. The two earlier measuring tools are removed. A full run takes about 16 seconds once every copy has been decoded |
| S8-5 Negatives | Done: 672 trials, 96 of them between recordings of the same application. **They are easy:** no wrong video matched more than 2 frames of 12 |
| S8-6 Thresholds | Done: eight values tried over a range, one at a time; table in specification section 12.8. Two changed |
| S8-7 Timing margin | Done: the floor moves from 500 to 300 ms, so hotspots start with ±350 ms instead of ±550 |
| S8-8 Browsers | Done in part. With the new values the trailer and two real recordings were run in Chrome, Firefox and WebKit: all recovered, each offset within its stated uncertainty, the real recordings narrowed to between ±144 and ±219 ms. The tool's figures and the browsers' were not compared copy by copy |
| S8-9 Fingerprint in one browser, recovery in another | **Not done** |
| S8-10 Speed | **Not done as specified:** no median per engine on a declared device. Figures from the runs above are below |
| S8-11 Specification | Done: section 12.8 says where each number comes from and what the corpus cannot show. "Uncalibrated" is replaced by "checked on a small tuning corpus, not confirmed on held-out recordings" |
| S8-12 Preview database | Done: the expiry was removed from the Neon `dev` branch, which Preview already uses |

**On the tuning part (96 copies of eight recordings), with the values now in force:**

| Measure | Result | Target |
| --- | --- | --- |
| Copies accepted | 96 of 96 | 95% or more (NFR-1) |
| Wrong accepts | 0 in 672 trials | Zero (NFR-2) |
| Offset within its stated uncertainty | 96 of 96 | |
| Narrowed | 94 of 96, to ±238 ms at the middle, ±331 ms at worst | |
| Narrowed to ±250 ms or better | 66 of 96 | 250 ms or less (NFR-4) |
| Frames read to decide | 12 at the middle, 90 at worst | |

These are results on the recordings the values were chosen on. They are not the benchmark's result.

**What changed, and why only that.** The floor on the stated uncertainty came down because the measured errors allow it: 225 ms at worst where the floor governed. The limit for a change of scene came down because more copies could then be narrowed, and the demo trailer among them, with none outside its range. Every other value was left where it was: the corpus could not tell it from its neighbours, and a value that makes no measurable difference is not worth moving on eight recordings.

**Time until hotspots appear,** from the runs of the two real recordings; not medians, and Chrome's were taken running alone while the others ran side by side:

| | Chrome | Firefox | WebKit |
| --- | --- | --- | --- |
| Little motion, WhatsApp copy | 0.9 s | 2.1 s | 1.6 s |
| Little motion, trimmed full-size copy | 1.9 s | 2.5 s | 4.8 s |
| Scrolling, WhatsApp copy | 1.8 s | 1.4 s | 1.7 s |
| Scrolling, trimmed full-size copy | 7.3 s, with the other engines running | 7.8 s | 12.1 s |

- **Tests:** 419 unit tests and 117 demo browser tests across three engines, all passing in a full run after the last change. Two earlier runs each lost tests to causes outside the code: Firefox failing to open a page for fourteen minutes, and a page reloading in the middle of a test. Neither was investigated further once a clean run was had.
- **A fault in the tests, found and fixed:** the demo's browser tests used the same local address as a developer's own registry, so they wrote test registrations into the project owner's running registry and were subject to its rate limits. They now use a port of their own.
- **Still open from the backlog's points:** which split rule applies to the three recordings expected. The engineer recommends holding all three out of tuning; the committed rule would put first-of-a-kind recordings in tuning. Not yet decided by the project owner.
- **Carried to sprint 9:** the three recordings; the held-out run; S8-9 and S8-10; a copy-by-copy comparison of tool and browser; the benchmark report.

### Sprint 10, addition (2026-11-29): two places to publish

Requested by the project owner after the sprint ("publish to the public registry, and self-hosted too; it should have two options"). FR-44, FR-45.

- `register` now takes `"public"`, the default, or the address of a registry the publisher hosts. The public address is `https://rimp-registry.vercel.app`.
- `create_key` makes a key pair for a publisher who has none. The private key is written to a file only its owner can read and is never returned or overwritten.
- A refusal for want of a token or a known publisher now says what a registry needs before it will accept someone.
- Tests: 18 in the package, among them that the default goes to the public address, that a named address is used as given, and that a made key signs and shows only its public half.
- **What this does not do:** let a stranger onto the public registry. A publisher exists there only when the operator has added them by hand. Section 15 proposes how to change that.

## 15. Sprint 11 backlog: Joining the public registry without the operator (draft)

**Status:** draft for the project owner's approval. Nothing here is built. It changes who may publish as whom, so it needs a security review before code, not after.

**Goal:** someone who controls a domain can become a publisher on the public registry, with their key, by proving that control, and without anyone at the project doing anything.

**Why proof is needed:** a publisher is a domain name. Without proof, anyone could register as any domain. Viewers would still be safe, because a player uses only keys the embedding site has pinned; but the registry would fill with false claims, links would be shown as belonging to domains that never made them, and a real owner arriving later would find their name taken.

### Proposed requirements

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-46 | A person can ask the registry to enrol a domain with a public key. The registry answers with a challenge to place on that domain. | Must |
| FR-47 | Control is proved by serving a file at `https://<domain>/.well-known/rimp.json` that lists the public key and repeats the challenge. The registry fetches it over HTTPS with a valid certificate, following no redirect to another host. | Must |
| FR-48 | On proof, the registry records the publisher and key and issues a token, shown once. | Must |
| FR-49 | A domain already enrolled can add or replace a key only by proving control again. A token alone cannot change keys. | Must |
| FR-50 | The registry re-checks the file from time to time. A domain that stops serving it for a stated period is suspended: its manifests are no longer offered to players until it is proved again. | Should |
| FR-51 | Enrolment is limited per address and per domain, and the registry will not fetch from private or local addresses. | Must |
| FR-52 | The MCP server and the studio can carry out enrolment: make the key, show the person the file to place, check it, and store the token in a file. | Should |
| FR-53 | The operator can refuse or remove a publisher, and can turn open enrolment off. | Must |

### Backlog

| ID | Item | Accepted when | Priority |
| --- | --- | --- | --- |
| S11-1 | Security design: threats of open enrolment and the answer to each, added to the security design document | Reviewed and approved by the project owner before any code | Must |
| S11-2 | Data model: pending enrolments with their challenges and expiry; when a domain was last proved | Migration applies to a copy of production | Must |
| S11-3 | `POST /v1/publishers` to begin, `POST /v1/publishers/{domain}/verify` to complete | A domain serving the right file is enrolled; one serving the wrong key, the wrong challenge, or nothing is not | Must |
| S11-4 | The fetch itself made safe: HTTPS only, certificate checked, no redirect off the host, small size and short time limits, no private or local addresses | Each of these has a test that tries it | Must |
| S11-5 | Adding and replacing keys by fresh proof | A stolen token cannot add a key | Must |
| S11-6 | Limits on enrolment attempts | Exceeding them is refused and the limit is reported | Must |
| S11-7 | Periodic re-check and suspension | A domain that removes the file stops being offered after the stated period, and returns when it is proved again | Should |
| S11-8 | Operator controls: list, remove, and an off switch for open enrolment | Shown in tests | Must |
| S11-9 | `enrol` in the MCP server, and a panel in the studio | A new publisher goes from nothing to a registered manifest without the operator | Should |
| S11-10 | Specification section 11 and the API specification updated | In the same change | Must |

### Points to settle at planning

1. **A file on the domain, or a DNS record.** A file is easier for most people and is what is proposed. A DNS record proves more (control of the whole domain, not one web server) and suits people with no website. Both could be offered; one is enough to start.
2. **Subdomains.** Whether proving `example.org` covers `videos.example.org`. Proposed: no; each name is proved by itself.
3. **Hosting platforms.** On a shared platform such as `someone.github.io`, the person controls their own subdomain and can prove it; they cannot prove the platform's own name. That falls out of point 2 with no extra rule.
4. **Cost and abuse.** Open enrolment invites automated sign-ups against a free database and a free hosting plan. Limits help; a waiting list or operator approval can be switched on if they do not.
5. **Whether to do this at all for the MVP.** Enrolling by hand works for a handful of publishers and costs nothing to build. This sprint is worth it once strangers are actually asking.

### Risks

| Risk | Response |
| --- | --- |
| The registry is tricked into fetching an internal address | S11-4, tested |
| A domain changes hands and the old owner keeps publishing | Re-check and suspension (S11-7); the new owner replaces the key by proving control |
| A compromised web server lets an attacker enrol a key for a real domain | The same compromise defeats any proof by file. Sites embedding the video still pin keys themselves, so viewers are not exposed unless the site is also deceived. Stated in the security design |
| The registry becomes a target once it is open | Limits, the off switch, and nothing in the registry being trusted by players in the first place |

### Out of scope

Accounts with passwords or email, payment, a web dashboard for publishers, and moderation of what manifests say.

### After sprint 8 (2026-11-29): a placement fault found by the project owner

The project owner made a video interactive with the authoring tools, recovered it on the demo's recovery page, and reported that the buttons were a little out of place.

- **Cause.** Regions are fractions of the reference frame. The player placed recovered regions inside the *visible picture* of the received frame, on the assumption that any black border was added by the copy. This video has black margins of its own, above and below a terminal window, so every region was squeezed into the smaller area. The fault affects any original with black margins, which is common in phone recordings; it was not seen before because the demo trailer fills its frame.
- **Fix.** The player now tells the two cases apart by shape (specification section 12.6). A received frame with the reference's aspect ratio has had nothing added, so regions go over the whole frame. One with another shape was padded: regions go in the centred frame of the reference's shape when the visible picture lies within it, and in the visible picture otherwise.
- **Checked.** On the project owner's video the three regions measured now sit at exactly the fractions authored. The padded trailer still overlaps its target fully in three engines. Five unit tests cover the rule.
- **What remains wrong.** A copy padded off centre, or cropped, of an original that has black margins is still placed inexactly. Placing it exactly needs the original's own content box to be signed alongside the fingerprint, which is a change to the envelope and is not specified. Not built.
- **Also added:** a card on the demo's recovery page for choosing a video file of one's own; the permission question now scrolls into view, after the project owner was left looking at "Looking at the video…" while the question waited out of sight at the top of the page.
- **Tests moved off the developer's ports.** The browser tests now start their own demo, studio and registry on ports of their own, so they neither read nor write the servers a person is using.
- **Tests:** 425 unit tests; 117 demo and 18 studio browser tests across three engines, all passing in full runs after the last change. The new recovery-page card has no automated test.

### Deployments on 2026-11-29

Ordered by the project owner ("push and deploy to production", then "deploy the studio too").

- **Demo:** redeployed to `https://rimp-demo.vercel.app` with the tuned values, the placement fix and the choose-your-own-file card. Live check passed.
- **Studio (S7-15):** deployed for the first time, as a third Vercel project `rimp-studio`, at `https://rimp-studio.vercel.app`. It is served with the content security policy and other headers from its `vercel.json`; these were read back from the live site.
- **Registry:** `STUDIO_ORIGINS` set to `https://rimp-studio.vercel.app` for Production, and the registry redeployed to pick it up. Read back from the live registry: it now allows registration requests from that address and from no other. The live check passed again afterwards.
- **Not checked on the live sites:** signing and registering from the deployed studio against production. Doing so would write to the production registry, and was not ordered.
- A studio running on a developer's own machine (`localhost:5174`) is still not accepted by the production registry; only the deployed one is.

### Sprint 8, items carried over (2026-11-30)

Done without new recordings, after the project owner asked "what next". Awaiting review.

**S8-9. A fingerprint made by one decoder, recovered by another: done.** `tools/benchmark/cross-browser.mjs`. For five recordings, each of Chrome, Firefox and WebKit fingerprinted the original and took twelve frames of the WhatsApp copy; every reference, FFmpeg's included, was then tried against every engine's frames.

| | Result |
| --- | --- |
| Trials | 60: five recordings, four references, three players |
| Accepted | 60 of 60, among them all 45 where the reference and the player are different decoders |
| How far two decoders' references differ, record by record | 0.3 to 4.6 bits on average; 12 bits at worst (FFmpeg against WebKit); never over the match limit of 31 |

So a manifest fingerprinted in the studio in one browser, or by the MCP server with FFmpeg, is recovered in the others. Risk R5 did not show itself. The limits: five phone recordings, one copy of each, all of them recordings accepted on the first look; copies that need the second look were not part of this.

**S8-10. Speed per engine: done in part.** Time until hotspots are in place, for the two real recordings, each engine running alone on a 2019 13-inch MacBook Pro (four-core Intel i7-8569U), on battery. Five runs each for Chrome and Firefox; the WebKit runs were stopped early, at three or four, when the project owner noticed the machine running hot.

| Median (worst), seconds | Chrome | Firefox | WebKit |
| --- | --- | --- | --- |
| Little motion, WhatsApp copy | 0.9 (1.0) | 1.0 (1.1) | 1.1 (1.4) |
| Little motion, trimmed full-size copy | 1.7 (1.7) | 2.4 (2.6) | 4.5 (4.7) |
| Scrolling, WhatsApp copy | 1.7 (1.7) | 1.3 (2.4) | 1.0 (1.2) |
| Scrolling, trimmed full-size copy | 4.2 (4.2) | 4.8 (16.6) | 6.5 (6.5) |

- **Against the 2-second target (NFR-3):** met for the small WhatsApp copies in all three engines; missed for full-size copies everywhere except Chrome on the recording with little motion. Nothing was refused in any run.
- **Narrowing the offset afterwards** took a further 1.6 to 9 seconds at the median, in the background.
- **The case for the decoder path,** from these figures: what is slow is full-size video, where each frame read costs most. A copy that has been through a messaging platform is small and already fast. Whether the decoder path is worth building depends on how often players meet full-size originals without a manifest, which the project cannot yet say.
- These are two recordings on one machine. They are not a benchmark of speed.

**Tests added.** One for the recovery page's choose-your-own-file card, which also checks that only small requests to the registry leave the page; one for making a key in the studio (S7-14, untested until now), which checks the private key is in the saved file and nowhere in the page or its storage.

**A fault the first of those found.** On the recovery page, the hint that scrolls to the permission question ran only for the first video to ask. A file chosen while the question was already showing got no hint and sat on "Looking at the video…". This is very likely what the project owner met. Fixed: the hint runs for every video that asks while the question is unanswered.

- **Tests:** the recovery spec (30) and the studio spec (21) passed in three engines after the last change. An earlier run of both was ruined by the machine sleeping part-way, with tests taking fifteen minutes each; it was discarded. The unit tests and the rest of the demo suite were not run again, as nothing they cover changed; type check and lint pass.
- **Still not done from sprint 8:** a copy-by-copy comparison of the benchmark tool's figures with the browsers'.

### Local Player PWA & Container Fullscreen (2026-12-04)

Built at the project owner's request ("a local player to watch this kind of content"), closing carried-over item **S5-10** (container fullscreen) alongside it.

| Item | Result |
| --- | --- |
| `@rimp/recovery` discovery | Done: `publisherKeys()` and optional publisher filter in `resolve()` (`client.ts`); `discoverCandidates()` + `formatKeyFingerprint()` (`discover.ts`). Existing `recover()` remains strictly fail-closed on pinned keys |
| `@rimp/web` container fullscreen (S5-10) & mount option | Done: `fullscreenchange` / `webkitfullscreenchange` relayout listener and optional `actionsContainer` mount point in `attachRimp()` |
| `apps/player` (`@rimp/player`) PWA | Done: installable standalone PWA (`manifest.webmanifest`, `file_handlers`, `launchQueue`, offline app-shell `sw.js`, strict CSP). Supports drag-and-drop & file picker for local videos + optional `.rimp.jws` sidecars, custom timeline with grouped clickable hotspot markers, Prev/Next hotspot (`P`/`N`), container fullscreen (`F`), Trusted Publishers drawer (Studio JSON import + registry config), and Trust-on-First-Sight modal (default focus on Ignore) |
| Documentation | Updated `docs/03-design/security-design.md` (§6 viewer-hosted TOFU model & mitigations) and `README.md` |
| Tests & build | `npm run check`: 21 files, 441 unit tests pass (16 new tests across `discover.test.ts`, `trust-store.test.ts`, `timeline.test.ts`, plus fixed pre-existing date drift in `services/registry/test/helpers.ts`). `npm run build -w @rimp/player`: 27 KB gzipped. `npm run test:e2e -w @rimp/player`: 2 browser tests pass in Chrome (offline sidecar + fullscreen relayout, and stripped-copy recovery + Trust-on-First-Sight) |
| Not done / limits | Native `<video>` browser fullscreen button still cannot show DOM overlays (container fullscreen is used); browser tests run in Chrome only so far (not yet run in Firefox/WebKit); on-device manifest cache (`S5-9`) remains unbuilt |
