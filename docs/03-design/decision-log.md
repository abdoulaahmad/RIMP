# Decision log

Purpose: record choices that would be expensive to reverse, with the alternatives considered.

| Status | Version | Date |
| --- | --- | --- |
| Living document | 0.1 | 2026-11-28 |

Add a new entry rather than rewriting an old one. To reverse a decision, add an entry that supersedes it.

## D1. Trust comes from keys pinned by the host

- **Date:** 2026-11-28. **Status:** accepted.
- **Decision:** the player activates manifests only from publisher keys listed in the host's trust policy.
- **Why:** a signature shows who signed, not who owns the video. With an open registry, an attacker's validly signed manifest for the same video passes every check.
- **Alternatives:** a global registry with verified identities (does not stop substitution); asking the viewer to choose between publishers (they cannot judge).
- **Consequence:** a player cannot recover videos from publishers it has not been told about.

## D2. The signature covers the fingerprint, not the file

- **Date:** 2026-11-28. **Status:** accepted.
- **Decision:** the envelope signs the manifest together with the SHA-256 digest of the fingerprint block.
- **Why:** a file digest breaks on the first transcode, which is the case recovery exists for. The fingerprint describes what the video looks like, which survives.
- **Alternatives:** signing a file digest (useless after transcoding); inlining all descriptors in the payload (large for long videos).
- **Consequence:** the player must fetch the fingerprint block and compare its own frames against it.

## D3. JWS with Ed25519, signing exact bytes

- **Date:** 2026-11-28. **Status:** accepted for the MVP.
- **Decision:** envelopes are compact JWS, `alg: EdDSA`.
- **Why:** an existing format with library support; signing the bytes as sent avoids defining a canonical JSON form.
- **Alternatives:** a custom envelope with canonical JSON (more to specify and get wrong); a C2PA assertion (see D8).

## D4. Recognition by PDQ frame hashes with offset voting

- **Date:** 2026-11-28. **Status:** accepted for the MVP on 2026-11-28, after the feasibility spike (8 clips, 56 generated copies, 8 WhatsApp copies; see the spike report).
- **Decision:** sample frames, hash with PDQ, match by Hamming distance, and vote on the time offset.
- **Why:** it matches frame by frame, so trimmed clips work; the same hash serves images later; it is small enough for a browser.
- **Alternatives:** whole-video hashes such as TMK+PDQF (poor for trimmed clips); learned copy-detection models (heavy in a browser); audio fingerprints (held as the fallback, since they tell similar screen recordings apart better).
- **Consequence:** cropped or overlaid video is not recognised. Similar recordings of one application may be confused; the spike measures this.

## D5. Fingerprints are computed in the browser

- **Date:** 2026-11-28. **Status:** accepted.
- **Decision:** the studio and the player use the same in-browser fingerprint code.
- **Why:** Vercel functions are a poor place for video decoding; using one code path on both sides keeps hashes consistent; raw video never leaves the device.
- **Alternatives:** FFmpeg on a server at registration (needs different hosting and a second decoder path).
- **Consequence:** browsers may decode slightly differently. The spike includes a cross-browser check.

## D6. Vercel for hosting and Neon for the database

- **Date:** 2026-11-28. **Status:** accepted (project owner's choice).
- **Decision:** static apps and registry functions on Vercel; Postgres on Neon; descriptor search in the database.
- **Why:** Vercel functions keep no state and have no permanent disk, so SQLite and an in-memory index are unsuitable. Postgres can hold records and searchable hashes together.
- **Alternatives:** a long-running Node.js server with SQLite and an in-memory index (the whitepaper's original prototype stack).
- **Consequence:** the registry is stateless and portable. Video delivery at scale needs a separate host.

## D7. Registries are run by publishers

- **Date:** 2026-11-28. **Status:** accepted for the MVP.
- **Decision:** each publisher runs, or is given, a registry for their own videos. There is no central RIMP registry.
- **Why:** a central registry must decide who may claim which video, and sees what everyone watches. It follows from D1.
- **Alternatives:** a central registry; a shared directory that only points to owner registries (possible later).

## D8. C2PA is evaluated after the MVP

- **Date:** 2026-11-28. **Status:** deferred.
- **Decision:** the MVP uses its own envelope (D3).
- **Why:** C2PA already defines signed manifests in MP4 and fingerprint-based recovery, but adopting it adds certificate handling and a large specification before the core hypothesis is tested.
- **Revisit when:** the MVP benchmark is complete.

## D9. The MVP's recovery surface is a web page embedding the player

- **Date:** 2026-11-28. **Status:** accepted for the MVP.
- **Decision:** the demo plays a re-hosted, stripped copy on a page we control.
- **Why:** it needs no extension permissions and no platform cooperation.
- **Alternatives:** a browser extension (broader reach, more permissions); a standalone app.

## D10. MP4 embedding is moved after the benchmark

- **Date:** 2026-11-28. **Status:** accepted.
- **Decision:** the manifest is not embedded in the file for the MVP.
- **Why:** it is the least novel part, and a browser cannot read container boxes from a video element without fetching the file a second time.

## D11. Every manifest has an expiry

- **Date:** 2026-11-28 (design review). **Status:** accepted; approved by the project owner on 2026-11-28.
- **Decision:** `expires` is required. The studio defaults to one year.
- **Why:** the registry is untrusted and can serve an old revision to a device that has never seen the newer one. Expiry is the only bound on that.
- **Alternatives:** optional expiry (unbounded exposure for manifests that omit it).
- **Consequence:** publishers must re-sign before expiry or their interactions stop working.

## D12. A publisher withdraws a manifest by signing a higher revision

- **Date:** 2026-11-28 (design review). **Status:** accepted; approved by the project owner on 2026-11-28.
- **Decision:** withdrawal is a signed revision, with an empty interaction list if nothing should remain. The registry's `revoked_at` flag stays as the operator's takedown switch only.
- **Why:** an unsigned "revoked" flag from an untrusted registry can be forged or withheld. A signed higher revision cannot be forged and is enforced by the existing revision rule.
- **Alternatives:** a separate signed revocation list (more to build for the same effect).

## D13. The player samples frames with a hidden second video element

- **Date:** 2026-11-28 (design review). **Status:** under review. It is fast on the small demo trailer (0.3 to 1.6 seconds) and too slow on real phone recordings at 1080 by 2424: 2 to 7 seconds for twelve frames, and 4 to 32 seconds when a second look is needed (sprint 5). A decoder path that does not seek for each frame is needed for real recordings. Not yet scheduled. Sprint 6 tried playing a hidden copy through at high speed instead: no faster in Chrome, much worse in WebKit, so it was not adopted. Reading on three decoders at once was adopted and gives a factor of about 1.3 to 2.7.
- **Decision:** a hidden, muted video element on the same source seeks to sample points; the studio uses the same sampler.
- **Why:** it works in all three target browsers with no demuxer and does not disturb the visible playback.
- **Alternatives:** capturing frames during normal playback (recovery would wait on viewing time); WebCodecs with a demuxer (faster, more code, held as the fallback).
- **Consequence:** seeks are slow, so the 2-second recovery target may not be met (risk R12).

## D14. Defaults settled in the design review

- **Date:** 2026-11-28 (design review). **Status:** accepted; approved by the project owner on 2026-11-28.
- **Cache lifetime:** 24 hours unless the host sets another value.
- **`seek`:** no confirmation, since it has no effect outside the player.
- **Publisher's own domain:** the publisher's domain and its subdomains, as defined in the data model.
- **Key identifiers:** unique per publisher, not globally.

## D15. Build and test tooling

- **Date:** 2026-11-28 (start of M1). **Status:** accepted; reversible at low cost.
- **Decision:** npm workspaces; TypeScript checked with `tsc`; Vitest for unit tests, with happy-dom for `web`; Playwright for browser tests, driving the Chrome already installed; ESLint; Vite for apps. Packages are consumed as TypeScript source inside the workspace, with no build step of their own yet.
- **Alternatives:** pnpm (not installed on the development machine; npm is enough at this size); Ajv as the runtime validator (adds a dependency to every player; the schema is instead checked against the hand-written validator through shared fixtures).
- **Consequence:** publishing a package to npm will need a build step, to be added when one is first published.

## D16. A faulty interaction rejects the whole manifest

- **Date:** 2026-11-28 (M1). **Status:** accepted; approved by the project owner on 2026-11-28, with the field limits in the data model.
- **Decision:** the validator skips an interaction only for an unknown trigger or action type, as FR-3 requires. Any other fault rejects the whole manifest. Field limits are listed in the data model.
- **Alternative:** skip each faulty interaction and keep the rest. More forgiving, but a video would then show some of its buttons and silently lack others.
- **Consequence:** stricter for publishers; the studio (M6) must validate before signing.

## D17. Sprint 1 planning decisions

- **Date:** 2026-11-28. **Status:** accepted; approved by the project owner.
- **Envelope without a fingerprint:** a payload may omit the fingerprint summary on the sidecar path. Recovery requires it.
- **Revision memory:** kept in IndexedDB, in the store the cache will later share.
- **Unsigned manifests:** refused unless the host sets an explicit development option, which is off by default.
- **Protocol specification:** a standalone document, `spec/rimp-0.2.md`, grows with each sprint and replaces the whitepaper at version 0.2.

## D18. Every frame is resampled to 256 by 256 before hashing

- **Date:** 2026-11-28 (sprint 2). **Status:** accepted on measurement; for the project owner's review.
- **Decision:** luminance is computed with integer weights, the content box is cut out at the video's own resolution, and the result is resampled to 256 by 256 by area averaging before PDQ runs. The browser is never asked to scale a frame.
- **Alternative tried:** averaging down in whole-pixel blocks to at most 512 on the longer side and letting PDQ reduce from there. A 360-line copy of the trailer then measured about 20 bits from its 720-line original, against a match limit of 31.
- **Why:** PDQ's own reduction uses a filter whose width depends on the input size, so copies at different resolutions are filtered differently. With a fixed input size the same copy measured 2 bits.
- **Consequence:** a reference fingerprint and a query must both follow section 10.1 of the specification exactly. Fingerprints made by other PDQ tools are not interchangeable with ours unless they prepare frames the same way.

## D19. Sprint 3 planning decisions

- **Date:** 2026-11-28. **Status:** accepted; approved by the project owner.
- **Local test database:** PGlite, Postgres running inside Node. The same SQL is confirmed on Neon before deployment.
- **Search:** an exact scan with Postgres's built-in bit operations. No pgvector index until the scan has been measured and found too slow.
- **Rate limiting:** fixed-window counters in a Postgres table, keyed by a salted hash of the client address.
- **Vercel:** two projects, one for the demo site and one for the registry.
- **Limits:** 32 descriptors per resolve request; 5 candidates and 64 anchors each per response; fingerprint block up to 1 MB; 60 resolve requests and 10 registrations a minute per client.

## D20. Sprint 4 planning decisions

- **Date:** 2026-11-28. **Status:** accepted; approved by the project owner.
- **Offset:** decided in the player against the whole signed fingerprint. A registry's anchors only select candidates.
- **Position mapping** for resized and padded copies is built in sprint 4, not sprint 5, so a recovered manifest is never shown in the wrong place.
- **Recovery is opt-in:** a host must enable it; a trust policy alone does not make the player contact a registry about a video.
- **Demo data** (the placeholder publisher `example.org` and the trailer) goes on the production registry so the public demo can use it.
- **Acceptance rule, starting values:** at least 6 matching samples and 60% of usable samples; a rival has at most half the winner's support; nearby offsets count as uncertainty and shorten hotspots; uncertainty over 1 second is refused. To be calibrated in sprint 7.
- **Amended during the sprint, for the project owner's review:** within one video, a rival offset is judged by mean distance, not by count of matching frames, because still scenes match at many offsets. The stated uncertainty has a floor of 550 ms, after errors of up to 525 ms were measured on real recordings.

## D21. Sprint 5 planning decisions

- **Date:** 2026-11-28. **Status:** accepted; approved by the project owner.
- **Order:** raising the acceptance rate on real recordings comes before the cache and fullscreen, which are "Should".
- **Second look:** after a first estimate, the player reads frames at the instants the reference was sampled and decides on those, accepting roughly twice the frame reads.
- **Target:** at least 40 of the 48 spike copies accepted with no wrong accept. A target, not a promise.
- **Thresholds** stay uncalibrated until sprint 7.

## D22. Recovery speed and fine alignment come before the studio

- **Date:** 2026-11-28. **Status:** accepted; chosen by the project owner after sprint 5.
- **Decision:** the next sprint addresses recovery time and the timing margin. The studio moves to sprint 7 and the benchmark to sprints 8 and 9.
- **Why:** sprint 5 measured 2 to 32 seconds to recover a real phone recording, against a target of 2. Recovery that slow cannot be demonstrated on real videos.

## D23. The cheap recovery steps, then the studio; the decoder path waits for the benchmark

- **Date:** 2026-11-29. **Status:** accepted; chosen by the project owner after sprint 6.
- **Decision:** make the second look cheaper and narrow the offset with what the signed fingerprint already says, then build the studio. Decoding without a seek per frame is put off until benchmark data shows whether it is needed.
- **Second look:** the player looks first where the candidate's verified fingerprint is at rest, at the offsets the first look best fits, and stops when the frames gathered are accepted. If that does not decide it, it looks through the whole video as before, also stopping when decided. The acceptance rule is untouched, so a wrong video gains nothing from being looked at in convenient places; this was checked on the 48 copies against every other recording.
- **Fine alignment:** by bounding the offset at changes of scene and intersecting the bounds (specification section 12.5). No change to the fingerprint format. It needs two agreeing changes, runs after hotspots are shown, and can only narrow.
- **Allowance of 100 ms** per bound, not 50: at 50, two copies at 15 frames per second sat exactly on the edge of their stated uncertainty.
- **Found on the way:** the "true" offsets used since sprint 4 for trimmed copies were wrong by up to 278 ms, because these recordings have gaps between frames and a trimmed copy starts at the next frame. And browsers disagree about such a copy's timeline. Both are recorded in the sprint record.

## D24. The studio is built with Vue, written as render functions

- **Date:** 2026-11-29. **Status:** Vue approved by the project owner with the sprint 7 backlog; the render-function form is the engineer's choice within it.
- **Decision:** `apps/studio` uses Vue 3. Components are plain TypeScript files that build their output with Vue's `h()` function, not single-file `.vue` components.
- **Why:** the studio handles a private key, so its page forbids script evaluation by content security policy; Vue templates compiled in the browser need that evaluation. Compiling `.vue` files at build time avoids it too, but adds a compiler plugin, a second type checker and a lint plugin to a toolchain that is otherwise one compiler and one linter. Render functions need none of these and are checked by the same `tsc` as everything else.
- **Cost:** the components read less like HTML. Acceptable for an app of this size; revisit if the studio grows.

## D25. Assisted authoring is an MCP server, not an AI service of ours

- **Date:** 2026-11-29. **Status:** accepted; chosen by the project owner ("I will just build the MCP; the user will download and use it"), who also asked for it to be built alongside sprint 8.
- **Decision:** the project ships a Model Context Protocol server, `packages/mcp`, that a publisher runs locally. Their own AI assistant looks at frames and proposes interactions through the server's tools. The project runs no model and holds no API key.
- **Why:** the publisher chooses which assistant sees their video, and the project takes on no AI service to run, pay for or secure.
- **Secrets stay out of the conversation.** The signing key and registry token are given as a file path or environment variable and read by the server at the moment of use. An assistant that never holds a secret cannot leak it or be talked out of it.
- **A person approves signing.** A signature says the publisher stands behind every link, and an assistant can misread one. The sign and register tools are marked as not read-only so that hosts ask first, and where the host supports it the server asks the person directly. The server cannot force a host to ask; the documentation says so.
- **Frames are read with FFmpeg,** since there is no browser. This is the same path the project's own tools use to fingerprint the demo trailer, which browsers then recover.
- **The draft logic is shared with the studio:** it moves from `apps/studio` to a package, `packages/authoring`, so the two cannot drift apart.
- **Not published anywhere yet.** The server is built as one file. Putting it on npm or a release page is an outward step for the project owner to order.
