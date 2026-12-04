# Security design

Purpose: state what the system defends against, how, and what it does not defend against.

| Status | Version | Date |
| --- | --- | --- |
| Approved (updated for viewer-hosted local player TOFU) | 1.1 | 2026-12-04 |

## 1. What is protected

- **The viewer:** from being sent to a destination, or handed clipboard text, that the publisher they trust did not sign.
- **The publisher:** from having their video's interactions replaced by someone else's.
- **The viewer's privacy:** from disclosure of what they watch.

## 2. Trust model

Trust comes from the host, not from the media, and not from the registry.

- The host gives the player a trust policy: publisher keys, registries, and any extra link domains.
- A signature shows who signed a manifest. It does not show that the signer has any right to the video. So a valid signature from an unpinned key counts for nothing.
- The registry is an untrusted lookup service. Everything it returns is verified in the player.

## 3. Threats and controls

| ID | Threat | Control | Requirement |
| --- | --- | --- | --- |
| T1 | Substitution: an attacker registers the same video with their own validly signed manifest and a malicious link | Only pinned publisher keys are accepted; other candidates are never shown | FR-9 |
| T2 | Transplant: a genuine envelope is paired with a different video | The signature covers the fingerprint digest, and the player checks its own frames against that fingerprint | FR-22 |
| T3 | Rollback: an old, validly signed revision with a withdrawn link is served | Monotonic revision; required expiry; withdrawal by a signed higher revision; check for a newer revision when online | FR-12, FR-13 |
| T4 | False match: a similar-looking video activates the wrong interactions | Offset voting with a minimum count and margin; descriptor check; fail closed | FR-21, FR-22, FR-24 |
| T5 | Malicious link | `https` only; publisher's own domain or host-listed domains; full domain shown; deliberate confirmation | FR-6, FR-10 |
| T6 | Clipboard abuse: harmful command, hidden characters, trailing newline | Full text shown first; control and bidirectional characters removed; no newline appended | FR-6, FR-11 |
| T7 | Deceptive label: the hotspot says one thing and does another | The confirmation states the real action and destination regardless of the label | FR-6 |
| T8 | Script or markup injection through manifest text | Declarative actions only; all text rendered as plain text | FR-5, FR-8 |
| T9 | Parser abuse: oversized or deeply nested manifest | Size, count and depth limits before parsing proceeds | NFR-8 |
| T10 | Privacy leakage through lookups | Descriptors only; configured registries only; consent per registry; no query logging against identity | FR-20, FR-26, NFR-6 |
| T11 | Registry abuse: bulk probing or false registration | Rate limits; authenticated registration; signature and digest checked on registration | FR-27, FR-31 |
| T12 | Stolen publisher key | Key stays on the publisher's device; revocation in the registry; hosts re-pin | FR-32, FR-34 |
| T13 | Lookalike publisher domain | Not relevant to activation, since only pinned keys count; the full domain is shown at confirmation | FR-6, FR-9 |

## 4. Keys

- **Algorithm:** Ed25519. Whether to use the browser's built-in implementation or a small audited library is decided in M2, after checking support in the three target browsers.
- **Private key:** generated and kept by the publisher. The studio reads it from a local file for each signing and does not store or transmit it.
- **Rotation:** a publisher adds a new key, hosts pin it alongside the old one, then the old key is given an end date.
- **Revocation:** the registry marks a key revoked. Players learn of it from the keys endpoint when online. A host can also simply remove the key from its policy, which takes effect immediately and does not depend on the registry.

## 5. What is not defended

- **A compromised host page.** The page sets the trust policy; whoever controls it controls the player.
- **A trusted publisher acting badly.** The system verifies origin, not intent. The link and clipboard rules limit the damage.
- **A stolen key before revocation is seen,** particularly on an offline device using cached manifests. The cache lifetime bounds this.
- **A registry that hides a newer revision.** The registry is untrusted, so it can keep serving an older, validly signed revision to a device that has never seen the newer one. The required expiry bounds how long that works. Shorter expiry means less exposure and more frequent re-signing.
- **Lookup privacy against the registry operator.** The operator can see which descriptors are queried. Owner-hosted registries and local matching reduce who learns what.
- **Denial of interaction.** Anyone who can alter the video enough can stop recognition. The result is ordinary playback.

## 6. Viewer-hosted local player (Trust-on-First-Sight)

When a viewer opens a local video file directly in `apps/player`, there is no embedding website to supply a fixed trust policy — the viewer acts as their own host.

- **Default rule unchanged for libraries:** `@rimp/web` and `@rimp/recovery` (`recover()`) remain strictly fail-closed on pinned keys. Embedded web hosts never accept unpinned publishers.
- **Explicit viewer trust:** In `apps/player`, keys are stored locally in the viewer's browser (`Trusted publishers`) and can be imported offline from RIMP Studio snippets or pinned via an explicit Trust-on-First-Sight prompt.
- **Discovery self-consistency check (`discoverCandidates`):** Before prompting a viewer, the player verifies that the candidate's envelope signature verifies under a non-revoked key advertised by the registry, that the fingerprint block matches the signed digest, and that the local video's frames align with the signed fingerprint. Unrelated videos and tampered candidates never trigger prompts.
- **Residual risk & mitigations:** A malicious or compromised lookup registry can lie about which public key belongs to an unpinned domain on first sight. To mitigate this, the prompt explicitly warns that the key came from an untrusted directory, shows the domain, `kid`, SHA-256 key fingerprint, and plain-text action summary, defaults focus to **Ignore**, and pins the key upon acceptance so subsequent visits detect silent key swaps.

## 7. Security testing

Each threat above has at least one test in the [test plan](../05-testing/test-plan.md), section 4. The substitution case (T1) is also part of the public demo. Trust-on-First-Sight discovery, safe Ignore default, and offline sidecar isolation are covered in `packages/recovery/test/discover.test.ts` and `apps/player/e2e/player.spec.ts`.
