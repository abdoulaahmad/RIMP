# Design review record, 2026-11-28

Purpose: record what the design review found, what was changed, and what remains open before the Design gate.

| Status | Version | Date |
| --- | --- | --- |
| Complete; decisions D11 to D14 approved by the project owner | 1.1 | 2026-11-28 |

## Scope

Reviewed against the approved SRS (version 1.0): architecture, data model, API specification, security design and decision log. The review was done by the same author who wrote the design, so it is not an independent review.

## Outcome

Ten findings. All were resolved by changes to the design documents. Four of the changes are new decisions that need the project owner's approval (D11 to D14). No change to the approved requirements was needed; two open questions in the SRS were answered.

## Findings

| # | Finding | Severity | Resolution | Where |
| --- | --- | --- | --- | --- |
| 1 | The design did not say how the browser obtains video frames. | High | Hidden second video element with seeks; studio uses the same sampler; own scaling filter. Decision D13. | Architecture 5.1 |
| 2 | The player's samples do not fall on the reference sampling grid, so a single offset vote cannot meet the 250 ms timing target. | High | Two-stage estimation: coarse vote in 500 ms bins, fine alignment at scene changes. Where no scene change is near a boundary, the hotspot interval is shortened by the uncertainty. | Architecture 5.2 |
| 3 | Revocation was an unsigned flag from the registry, which the design treats as untrusted. It could be forged or withheld. | High | Publishers withdraw by signing a higher revision. Decision D12. | Data model 1; security design |
| 4 | A device that has never seen a newer revision can be served an old one indefinitely if the manifest has no expiry. | Medium | `expires` is required. Decision D11. The remaining exposure is listed under "not defended". | Data model 1; security design 5 |
| 5 | Key identifiers were globally unique in the schema, so two publishers could not both use the same identifier. | Medium | Primary key is publisher plus key identifier. | Data model 4 |
| 6 | "The publisher's own domain" (FR-10) was not defined. | Medium | Exact domain or a subdomain of it, with examples. | Data model 1 |
| 7 | Candidates from untrusted publishers were returned and only rejected at signature check. | Low | Optional `publishers` filter on resolve; the player also discards untrusted candidates first. | API specification; architecture 4.3 |
| 8 | CORS was specified for read endpoints only, but resolve is a POST called from any page. | Low | Stated for every player-facing endpoint including the preflight. | API specification |
| 9 | The status endpoint's trust level was unstated. | Low | Documented as an unsigned hint; the player verifies whatever it points to. | API specification |
| 10 | Browser support for Ed25519 signing was assumed, not checked. | Low | Decision deferred to M2 with a library fallback. | Security design 4 |

## SRS open questions answered

| Question | Answer |
| --- | --- |
| Default cache lifetime (FR-25) | 24 hours |
| Whether `seek` needs confirmation | No |

The two threshold questions (FR-17, FR-21) remain open until the feasibility spike.

## Requirements coverage

Every functional requirement group in the SRS maps to a package in the architecture (section 3) and to at least one test in the test plan. No requirement was found without a home.

## Still open before the Design gate

| Item | Owner | Closes when |
| --- | --- | --- |
| Approval of decisions D11 to D14 | Project owner | Closed: approved 2026-11-28 |
| Feasibility spike result (M0) | Developer, with clips from the owner | Spike report written |
| Recognition method (D4) and sampling method (D13) confirmed or changed | Developer | After the spike |
| Database search query and pgvector index definition | Developer | Checked against documentation in M4; does not block the gate |

## Not reviewed

- Authoring studio interface design. It will be designed at the start of M6.
- Platform limits for Vercel and Neon. To be checked when the projects are created.
