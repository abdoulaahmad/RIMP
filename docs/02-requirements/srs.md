# Software requirements specification (MVP)

Purpose: state what the MVP must do in a form that can be tested.

| Status | Version | Date |
| --- | --- | --- |
| Approved by the project owner | 1.0 | 2026-11-28 |

Priorities: **Must** is required for the MVP; **Should** is expected but can slip; **Could** is optional. Each requirement is checked by the tests named in the [test plan](../05-testing/test-plan.md).

## 1. Terms

| Term | Meaning |
| --- | --- |
| Manifest | The signed list of interactions for one video: regions, time intervals and actions |
| Interaction | One region, one time interval and one action |
| Hotspot | An interaction as shown on screen |
| Descriptor | A PDQ hash of one sampled frame, with its timestamp and quality score |
| Fingerprint | All descriptors for one video |
| Envelope | The signed container holding a manifest and the digest of its fingerprint |
| Publisher | Whoever signs a manifest |
| Host | Whoever deploys the player and sets its trust policy |
| Trust policy | The publisher keys, registries and extra link domains the host allows |
| Registry | A service storing envelopes and fingerprints, searchable by descriptor |
| Recovery | Finding and verifying the manifest for a file that arrived without one |

## 2. Users

| User | Goal |
| --- | --- |
| Viewer | Use the interactions in a video safely |
| Publisher | Author, sign and register interactions for their videos |
| Host | Embed the player and decide whom it trusts |

## 3. Functional requirements

### 3.1 Playback and interaction

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-1 | The player plays any supported MP4 normally whether or not interactions are available. | Must |
| FR-2 | Given a media ID and manifest location by the host, the player loads the manifest directly (sidecar path). | Must |
| FR-3 | The player validates every manifest against the schema. It ignores a manifest with an unknown major version, and skips any single interaction whose action type or trigger it does not recognise. | Must |
| FR-4 | When playback is paused at a time inside an interaction's half-open interval (start included, end excluded), the player shows that hotspot over the correct region of the displayed video. | Must |
| FR-5 | The player supports four actions: `open_url`, `copy_text`, `show_info` and `seek`. | Must |
| FR-6 | Before `open_url` the player shows the full destination domain and the publisher, and waits for a deliberate confirmation. Before `copy_text` it shows the complete text and waits for confirmation. | Must |
| FR-7 | The player offers a list of the currently active actions that can be operated by keyboard alone. | Must |
| FR-8 | Text from a manifest is always rendered as plain text, never as HTML. | Must |

### 3.2 Trust

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-9 | The player activates a manifest only if its envelope signature verifies against a publisher key pinned in the host's trust policy. Manifests from any other publisher are neither activated nor offered to the viewer. | Must |
| FR-10 | `open_url` accepts `https` destinations only, and only on the publisher's own domain or a domain the trust policy lists. | Must |
| FR-11 | `copy_text` removes control and bidirectional-override characters and never appends a newline. The text copied is exactly the text shown. | Must |
| FR-12 | The player rejects a manifest whose revision is lower than one it has already accepted for the same media ID. | Must |
| FR-13 | The player rejects an expired or revoked manifest, and checks for a newer revision or a revocation whenever the network is available. | Must |
| FR-14 | A player created without a trust policy plays media and activates nothing. | Must |

### 3.3 Fingerprinting

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-15 | The fingerprint component computes PDQ descriptors from video frames in the browser at a configurable sampling rate. | Must |
| FR-16 | Letterbox bars are detected and removed before hashing. | Must |
| FR-17 | Descriptors below a quality threshold are discarded, and the share of the timeline left without a usable descriptor is reported. | Must |
| FR-18 | A fingerprint is serialised in the binary format defined in the data model, and its SHA-256 digest can be computed. | Must |
| FR-19 | Extra frames are sampled at detected scene changes. | Should |

### 3.4 Recovery

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-20 | When no manifest is supplied, the player computes descriptors locally and queries only the registries named in the trust policy. | Must |
| FR-21 | The player estimates the time offset between the received and reference video by voting over matched descriptors, and accepts a candidate only when the winning offset clears a minimum count and a margin over the runner-up. | Must |
| FR-22 | Before activating a recovered manifest, the player confirms that the received video matches the descriptors covered by the publisher's signature. | Must |
| FR-23 | Hotspot regions are mapped correctly when the received video is resized or letterboxed. | Must |
| FR-24 | If discovery, verification or alignment fails or is ambiguous, the player activates nothing and may show a neutral message that interactions are unavailable. | Must |
| FR-25 | Verified manifests are cached on the device and reused offline until their expiry or the host's cache lifetime, whichever comes first. | Should |
| FR-26 | The player asks for consent once per registry before the first lookup, stating what is sent. | Should |

### 3.5 Registry

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-27 | An authenticated publisher can register an envelope and its fingerprint. The registry verifies the signature and the fingerprint digest before storing them. | Must |
| FR-28 | The registry answers a bounded descriptor query with candidate media IDs and the matching time anchors. | Must |
| FR-29 | The registry serves any stored manifest revision unchanged, and reports the latest revision number and any revocation for a media ID. | Must |
| FR-30 | The registry lists a publisher's keys with their validity and revocation status. | Must |
| FR-31 | The registry limits request rate and query size per client. | Must |
| FR-32 | A publisher can revoke a manifest revision or a key. | Should |

### 3.6 Authoring studio

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-33 | A publisher can load a video, draw a hotspot region, set its time interval, label and action, and preview it. | Must |
| FR-34 | The studio computes the fingerprint, signs the envelope and registers both. The private key is read from the publisher's device and is never sent anywhere. | Must |
| FR-35 | The studio exports the envelope and fingerprint as files for static hosting. | Should |

### 3.7 Assisted authoring

Added 2026-11-29 at the project owner's request. A publisher's own AI assistant drafts the manifest; the project supplies the tools it works with, as a Model Context Protocol (MCP) server the publisher downloads and runs on their own machine.

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-36 | An MCP server lets an assistant open a local video, see still frames from it, and learn where the picture holds still and where it changes. | Must |
| FR-37 | The assistant can add, change and remove interactions and set the manifest's settings. Every draft is checked by the validator the player uses, and faults are reported in words the assistant can act on. | Must |
| FR-38 | The assistant can see its own work: a frame with the drafted regions drawn on it. | Must |
| FR-39 | The server fingerprints, signs, registers and exports, producing the same files the studio does. | Must |
| FR-40 | The private key and the registry token never enter the conversation. They are named by file path or environment variable; their contents are never returned, logged or included in an error. | Must |
| FR-41 | Signing states in plain words what is about to be signed, every link and action included, and is marked to the assistant's host as an action needing the person's approval. Nothing is signed or registered as a side effect of another tool. | Must |
| FR-42 | The server runs offline except for registration, sends nothing anywhere but the registry it is told to, and needs only Node and FFmpeg. | Must |
| FR-43 | A draft can be saved and reopened, and an existing manifest or envelope opened for a new revision. | Should |
| FR-44 | Publishing offers two destinations: the project's public registry, by default, and a registry the publisher hosts, by its address. | Must |
| FR-45 | The server can make a new key pair, writing the private key to a file only its owner can read and returning only the public key. It never overwrites a file. | Should |

## 4. Non-functional requirements

Figures marked *target* are goals to be measured, not achieved results.

| ID | Requirement | Priority |
| --- | --- | --- |
| NFR-1 | Recognition: 95% or more correct on controlled resize and compression variants (*target*). | Must |
| NFR-2 | Safety: zero false activations in the negative test set, including the hard negatives (*target*). | Must |
| NFR-3 | Speed: median time from first decoded frame to recovered manifest under 2 seconds on a declared test device (*target*). | Should |
| NFR-4 | Timing: error at hotspot start and end boundaries 250 ms or less (*target*). | Must |
| NFR-5 | Placement: hotspot intersection over union 0.85 or more on resize and letterbox variants (*target*). | Must |
| NFR-6 | Privacy: raw video and frames never leave the device. Only descriptors are sent, and only to registries in the trust policy. Registries do not log descriptor queries against client identity. | Must |
| NFR-7 | Accessibility: hotspots have accessible names, visible focus and full keyboard operation; captions, native controls and reduced-motion preferences are preserved. | Must |
| NFR-8 | Robustness: the manifest parser enforces limits on size (256 KB), number of interactions (200) and nesting depth. The limits are proposals to confirm in design review. | Must |
| NFR-9 | Compatibility: current desktop versions of Chrome, Firefox and Safari. | Must |
| NFR-10 | Portability: the registry holds no state outside Postgres, so it can move off Vercel without redesign. | Should |
| NFR-11 | Maintainability: every package has unit tests; the manifest schema has conformance fixtures usable by other implementations. | Must |

## 5. Constraints and assumptions

- Media must be readable by the page: same origin, or served with CORS headers.
- Protected (DRM) playback is unsupported.
- The MVP assumes received video plays at the original speed, so only a time offset is estimated.
- Cropped video is unsupported; see the charter's out-of-scope list.

## 6. Out of scope

See the [project charter](../01-planning/project-charter.md), section 4.

## 7. Open questions

| Question | Blocks |
| --- | --- |
| Minimum match count and margin for FR-21 | Set from spike data and calibrated in the benchmark |
| Quality threshold for FR-17 | Set from spike data |
| Default cache lifetime for FR-25 | Answered in the design review: 24 hours (decision log, D14) |
| Whether `seek` needs any confirmation | Answered in the design review: no (decision log, D14) |
