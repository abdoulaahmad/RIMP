# RIMP: Resilient Interactive Media Protocol

Specification, version 0.2, working draft.

| Status | Date |
| --- | --- |
| Draft. Sections 3 to 12 are implemented and tested. Thresholds in sections 10 and 12 were checked against a small tuning corpus (section 12.8) and are not yet confirmed on held-out recordings. | 2026-11-29 |

This document is written for anyone implementing a RIMP player, publishing tool or registry. It does not depend on the reference implementation in this repository. Where the two disagree, that is a defect in one of them and should be reported.

The words MUST, MUST NOT, SHOULD and MAY are used as in RFC 2119.

## 1. Scope

RIMP attaches interactions to an existing video without changing the video file. An interaction is a region of the picture, a span of time, and an action the viewer can take. Interactions are described in a manifest, signed by their publisher, and used by a player only when the host showing the video trusts that publisher.

Version 0.2 covers video. It does not cover cropped, sped-up or DRM-protected video.

## 2. Terms

| Term | Meaning |
| --- | --- |
| Publisher | The party that describes and signs the interactions. Identified by a domain name. |
| Host | The page or application that shows the video and embeds a player. |
| Player | The software that verifies manifests and presents interactions. |
| Viewer | The person watching. |
| Reference video | The publisher's original, against which times and regions are stated. |
| Manifest | The JSON description of a video's interactions (section 3). |
| Envelope | A manifest with its publisher's signature (section 5). |
| Trust policy | The host's list of publishers and keys it accepts (section 6). |

## 3. Manifest

A manifest is a JSON object, encoded as UTF-8.

```json
{
  "version": "0.2",
  "mediaId": "urn:uuid:7b1d4c52-9a3e-4f60-8c21-5e0d6a9f3b17",
  "revision": 1,
  "publisher": "example.org",
  "reference": { "width": 1280, "height": 720, "durationMs": 24000 },
  "expires": "2027-11-28T00:00:00Z",
  "interactions": [
    {
      "id": "read-docs",
      "start": 1000,
      "end": 8000,
      "region": { "x": 0.36, "y": 0.6, "w": 0.28, "h": 0.12 },
      "trigger": "paused",
      "label": "Read the docs",
      "action": { "type": "open_url", "url": "https://example.org/" }
    }
  ]
}
```

### 3.1 Fields

All fields in this table are required.

| Field | Rule |
| --- | --- |
| `version` | `major.minor`, decimal, no leading zeros. This specification defines major version 0. |
| `mediaId` | `urn:uuid:` followed by a UUID in lower-case hexadecimal. Assigned by the publisher; identifies the video across revisions. |
| `revision` | Integer from 1 to 2,147,483,647. A later manifest for the same `mediaId` has a higher revision. |
| `publisher` | The publisher's domain name: lower case, no scheme, port or path, at most 253 characters. |
| `reference.width`, `reference.height` | Integers from 1 to 16,384: the reference video's displayed size in pixels. |
| `reference.durationMs` | Integer from 1 to 86,400,000. |
| `expires` | A UTC timestamp of the form `YYYY-MM-DDThh:mm:ssZ`, optionally with up to three decimal places of seconds. It MUST be a date that exists. |
| `interactions` | A list of at most 200 interactions. It MAY be empty (section 8.3). |

Each interaction:

| Field | Rule |
| --- | --- |
| `id` | 1 to 64 characters from `A-Z a-z 0-9 . _ -`. Unique within the manifest. |
| `start`, `end` | Integer milliseconds on the reference video's timeline, with `0 <= start < end <= durationMs`. |
| `region` | `x`, `y`, `w`, `h` as fractions of the reference frame, origin at the top left. `0 <= x < 1`, `0 <= y < 1`, `w > 0`, `h > 0`, `x + w <= 1`, `y + h <= 1`. |
| `trigger` | A string of 1 to 32 characters. This version defines `paused`. |
| `label` | 1 to 80 characters. No control characters. |
| `action` | An object with a `type` of 1 to 32 characters, and the fields that type requires (section 4). |

Lengths are counted in Unicode code points. "Control characters" means U+0000 to U+001F and U+007F to U+009F.

### 3.2 Time and position

An interaction is **active** at reference time `t` when `start <= t < end`. The interval includes its start and excludes its end.

A region is a fraction of the picture, not of the element or window showing it. A player MUST place the region over the picture itself, excluding any bars the player or the file adds around it.

### 3.3 Processing a manifest

A player MUST apply these steps in order and MUST NOT use a manifest that fails any of them.

1. **Size.** Reject text longer than 262,144 bytes (256 KB).
2. **Depth.** Reject text in which objects and arrays are nested more than 8 levels deep. Steps 1 and 2 SHOULD be done before the text is given to a JSON parser.
3. **Parse** as JSON. The top level MUST be an object.
4. **Version.** Read `version` before any other field. If the major version is not 0, ignore the manifest; do not report it as malformed, since a different major version may have a different shape.
5. **Fields.** Check every field in section 3.1, for every interaction, including the fields of known action types. Any fault rejects the whole manifest.
6. **Unknown triggers and actions.** After step 5, set aside any interaction whose `trigger` or `action.type` the player does not know. The remaining interactions are used. This is the only case in which part of a manifest is used.
7. **Unknown fields** at any level are ignored and MUST NOT be passed on to code that acts on the manifest.

Step 5 before step 6 means an interaction that will be skipped must still be well-formed, and its `id` still counts for uniqueness.

*Rationale for step 5.* A manifest that half works is worse for a publisher than one that plainly fails, and harder for a viewer to trust.

Expiry is not part of processing. An expired manifest is well-formed; section 8 says when it may be used.

## 4. Actions

| `type` | Fields | Effect |
| --- | --- | --- |
| `open_url` | `url`: an absolute `https` URL of at most 2,048 characters, with no user name or password, and no spaces or control characters | Opens the address, after confirmation |
| `copy_text` | `text`: 1 to 2,000 characters; tab and newline allowed, other control characters not | Copies the text, after confirmation |
| `show_info` | `title`: 1 to 80 characters, no control characters. `body`: 1 to 2,000 characters; tab and newline allowed | Shows the title and body |
| `seek` | `to`: integer, `0 <= to < durationMs` | Moves playback to that reference time |

A manifest is data. A player MUST NOT execute anything from it, and MUST display every string from it as plain text, never as markup.

Section 7 gives the rules a player applies before carrying out an action.

## 5. Envelope

An envelope is a JSON Web Signature in compact serialisation (RFC 7515):

```
BASE64URL(header) . BASE64URL(payload) . BASE64URL(signature)
```

- **Header:** a JSON object with `"alg": "EdDSA"` and `"kid"`, a key identifier of 1 to 64 characters from `A-Z a-z 0-9 . _ -`. It MAY carry `"typ": "rimp+jws"`. It MUST NOT carry `crit` or `b64`.
- **Payload:** a JSON object with a `manifest` member (section 3) and, optionally, a `fingerprint` member (section 10).
- **Signature:** Ed25519 (RFC 8032, as used in RFC 8037) over the ASCII bytes of the first two parts joined by a full stop, exactly as transmitted.

Because the signature covers the bytes as transmitted, no canonical form of JSON is needed. A verifier MUST NOT re-serialise the payload before checking the signature.

Base64url is unpadded. A verifier MUST reject padding, characters outside the alphabet, and encodings whose unused trailing bits are not zero.

Key identifiers are unique per publisher, not globally.

## 6. Trust

### 6.1 Trust policy

The host gives the player a trust policy. Its JSON form:

```json
{
  "publishers": {
    "example.org": {
      "keys": [{ "kid": "2026-11", "publicKey": "<base64url, 32 bytes>" }],
      "registries": ["https://registry.example.org"]
    }
  },
  "allowedDomains": [],
  "cacheLifetimeHours": 24
}
```

- A player with no trust policy MUST NOT activate any manifest.
- A trust policy with any fault MUST be refused whole. A host that mistypes its policy gets no interactions, not a weaker policy.
- A trust policy comes only from the host. A player MUST NOT take any part of it from a manifest, an envelope, a registry or the video.

### 6.2 Verifying an envelope

A player MUST apply these steps in order, and MUST NOT act on or display anything from the payload until step 6 has succeeded.

1. Reject an envelope that is not three base64url parts, or is larger than the manifest limit allows.
2. Decode the header. Reject it unless `alg` is exactly `EdDSA`. Reject `crit` and `b64`. Reject a missing or malformed `kid`.
3. Decode the payload as JSON, under the limits of section 3.3 with one extra level of nesting. Read `manifest.publisher`.
4. Find that publisher in the trust policy. If absent, stop: the manifest is neither activated nor offered to the viewer in any form.
5. Find the key with the header's `kid` among that publisher's keys. If absent, stop.
6. Verify the signature with that key. If it fails, stop.
7. Process `manifest` as in section 3.3.
8. If a `fingerprint` member is present, check its form (section 10). Recovery (section 12) requires it; a manifest whose location the host supplied directly does not.

The publisher named in the unverified payload is used in step 4 only to choose which key to try. Since the signature must then verify with that publisher's own key, a manifest cannot name one publisher while being signed by another.

### 6.3 Unsigned manifests

A player MUST NOT accept a manifest without an envelope. An implementation MAY offer a development switch that does so; it MUST be off by default.

## 7. Carrying out actions

Before an action runs, and before the viewer is asked anything:

- **`open_url`.** The destination host MUST equal the manifest's `publisher`, or end with a full stop followed by it, or exactly equal an entry in the trust policy's `allowedDomains`. For publisher `example.org`: `example.org` and `docs.example.org` qualify; `example.org.evil.test`, `notexample.org` and `example.org.` do not. A link that fails is not offered for confirmation.
- **`copy_text`.** The player MUST normalise CR LF and CR to LF; remove control characters other than tab and LF; remove U+061C, U+200E, U+200F, U+202A to U+202E, U+2066 to U+2069, U+2028 and U+2029; and remove all line breaks at the end. If nothing remains, the action is not offered. The player MUST NOT append anything.

Confirmation:

- Before `open_url`, the player MUST show the full destination host name and the publisher, and wait for a deliberate confirmation. The confirming control MUST NOT be the default, so that a stray key press does not confirm.
- Before `copy_text`, the player MUST show the complete text that will be copied. The text shown and the text copied MUST be the same string.
- `show_info` and `seek` need no confirmation, since neither has an effect outside the player.

*Rationale for trailing line breaks.* A pasted command that ends in a line break runs at once in most terminals, before the viewer can read it.

## 8. Revisions, expiry and withdrawal

### 8.1 Revisions

A player MUST remember, for each publisher and `mediaId`, the highest revision it has accepted, and MUST refuse a lower one. The memory MUST survive a reload of the page or a restart of the application.

### 8.2 Expiry

A player MUST NOT use a manifest at or after its `expires` time, and MUST stop presenting interactions from a manifest that expires during a session.

### 8.3 Withdrawal

A publisher withdraws a manifest by signing a higher revision. To remove every interaction, that revision has an empty `interactions` list. Because the withdrawal is signed and has a higher revision, a registry cannot forge it and a player that has seen it never goes back.

### 8.4 Newer revisions and revocation

When the network is available, a player SHOULD ask the registry whether a newer revision exists or the manifest has been revoked.

- A newer envelope is verified as in section 6.2. It replaces the current manifest only if it is for the same publisher and `mediaId` and has a higher revision.
- A report that the held revision is revoked stops it being used, unless a valid newer revision was obtained in the same check, which is used instead. A dishonest registry can therefore suppress interactions; it cannot create or alter them.
- If the check fails or times out, the player continues with the manifest it holds.

The registry interface for this is in section 11.

## 9. Presenting interactions

- A video with no usable manifest MUST play exactly as it would without a RIMP player. A failure at any step in this specification results in ordinary playback and no error shown over the video.
- With trigger `paused`, an interaction is presented while playback is paused at a time when it is active, and not while playing or seeking.
- Each presented interaction MUST have an accessible name (its `label`), a visible focus indicator, and be operable by keyboard. A player MUST also offer the active interactions as a list reachable without a pointer.
- A player MUST NOT remove or replace the video's own controls or captions.

## 10. Fingerprint

A fingerprint describes what a video looks like, as a list of descriptors: one 256-bit perceptual hash per sampled frame. It is what lets a player recognise a copy whose bytes have all changed.

### 10.1 From a frame to a descriptor

Given a decoded frame as 8-bit RGB at the video's own size. A decoder MUST NOT be asked to scale the frame, since decoders and browsers scale differently.

1. **Luminance.** For each pixel, `Y = (77 R + 150 G + 29 B + 128) >> 8`, an integer from 0 to 255.
2. **Content box.** Remove black bars (section 10.2).
3. **Resample.** Reduce or enlarge the content box to exactly 256 by 256 values by area averaging: output value (i, j) is the mean of the source rectangle `[j W / 256, (j + 1) W / 256) x [i H / 256, (i + 1) H / 256)`, where a source pixel partly inside the rectangle counts in proportion to the part inside. The picture's shape is not preserved, and need not be.
4. **Hash.** Apply PDQ to the 256 by 256 luminance values, giving a 256-bit hash and a quality from 0 to 100. PDQ is as defined by its reference implementation (Meta, ThreatExchange `pdq/cpp`), including its 32-bit floating-point arithmetic.

The hash is written as 32 bytes in the order of PDQ's standard hexadecimal form.

*Rationale for step 3.* PDQ reduces its input to 64 by 64 with a filter whose width depends on the input size. Left to do that from each video's own resolution, a 360-line copy of a 720-line video measured about 20 bits from its original; with step 3 it measured 2.

### 10.2 Black bars

Bars are found per video, not per frame, because a dark scene is indistinguishable from a bar within one frame.

1. Over a set of frames spread through the video, record for each row and each column the highest luminance seen.
2. The content box runs from the first to the last row whose peak is above 24, and likewise for columns.
3. A bar thinner than 1% of the frame's height or width is treated as picture.
4. If no row or column is above 24, the whole frame is used.

The box SHOULD be exact to the pixel. Measured on a synthetic screen, a box wrong by 0.25% of the height cost about 10 bits, by 1% about 20, and by 3% more than the match limit.

### 10.3 Sampling

- **Reference fingerprint (publisher).** One descriptor every 500 ms from time 0, at the frame displayed at that time: the last frame whose presentation time is at or before it. A tool that instead takes the frame nearest each instant samples up to 250 ms late, which was measured to cost about a fifth of otherwise accepted matches. A publisher MAY add descriptors at other times, for example just after a scene change.
- **Query (player).** Any frames; the reference implementation takes 12 spread evenly.
- Descriptors with quality below 50 are discarded. A publishing tool SHOULD report the share of the 500 ms grid left without a descriptor.

### 10.4 Comparing

The distance between two descriptors is the number of differing bits. Two frames **match** at a distance of 31 or less. The thresholds 50 and 31 are PDQ's customary values. They were kept after tuning because the corpus did not distinguish between them and their neighbours (section 12.8).

### 10.5 Fingerprint block

A fingerprint is stored and transmitted as a binary block. Integers are little-endian.

| Offset | Size | Field |
| --- | --- | --- |
| 0 | 4 | ASCII `RFP1` |
| 4 | 1 | Algorithm: 1 = PDQ, 256 bits |
| 5 | 3 | Zero |
| 8 | 4 | Record count |
| 12 | 37 x count | Records |

Each record is a 32-byte hash, a 4-byte time in milliseconds, and a 1-byte quality from 0 to 100. Records are in strictly increasing order of time. A reader MUST reject a block whose length does not equal 12 + 37 x count, or that breaks any rule here.

### 10.6 Binding to a manifest

The envelope payload's `fingerprint` member is:

```json
{ "algorithm": "pdq-256", "count": 48, "sha256": "<base64url SHA-256 of the block, 43 characters>" }
```

The block travels beside the envelope. A verifier that uses the block MUST check that its SHA-256 digest and record count equal the signed values. The signature then covers what the video looks like, which survives re-encoding, where a digest of the video file would not.

## 11. Registry interface

A registry stores envelopes and fingerprints and answers lookups. It is operated by or for a publisher, at an address the host lists in its trust policy. It is not trusted: nothing it returns is acted on until a signature verifies (section 6.2).

All paths begin with `/v1`. Bodies are JSON in UTF-8 unless stated. Binary values in JSON are unpadded base64url. Errors are `{ "error": { "code": "...", "message": "..." } }` with a matching status. In a path, a media ID is the bare UUID; the `urn:uuid:` form is also accepted.

### 11.1 Endpoints a player calls

These MUST be callable from any web origin (`Access-Control-Allow-Origin: *`, including on the preflight and on errors) and MUST NOT use cookies.

**`POST /v1/resolve`**: candidates for a set of frame descriptors.

```json
{ "algorithm": "pdq-256", "publishers": ["example.org"], "descriptors": [{ "t": 1500, "hash": "<32 bytes>" }] }
```

- At most 32 descriptors; more is refused with 413. `t` is the time in the received video, in integer milliseconds.
- `publishers` is optional. When present, only those publishers' media is searched. A player MUST send the publishers from its trust policy and MUST discard any candidate naming another.

```json
{ "candidates": [{ "mediaId": "urn:uuid:...", "publisher": "example.org", "latestRevision": 3,
                   "anchors": [{ "t": 1500, "refT": 6500, "distance": 12 }] }] }
```

- An anchor says the received frame at `t` is within `distance` bits (31 or fewer) of the reference frame at `refT`.
- A registry returns at most 5 candidates and 64 anchors per candidate. It keeps the closest anchors for each sample in turn, so that a video of still screens, where one sample matches many reference times, does not let one sample crowd out the others.
- Media with no revision that is both unrevoked and unexpired is not returned. `latestRevision` is the highest such revision.
- No match is `200` with an empty list.
- A registry does not decide identity. Anchors are hints; the player decides, using the signed fingerprint (section 12).

**`GET /v1/manifests/{mediaId}`**: `{ "mediaId", "latestRevision", "revokedRevisions": [1] }`. Unsigned, and therefore a hint (section 8.4).

**`GET /v1/manifests/{mediaId}/{revision}`**: `{ "envelope": "<compact JWS>", "revoked": false }`. The envelope is returned exactly as registered.

**`GET /v1/media/{mediaId}/fingerprint`**: the fingerprint block (section 10.5) as `application/octet-stream`, exactly as registered. It never changes for a media ID.

**`GET /v1/publishers/{domain}/keys`**: `{ "keys": [{ "kid", "publicKey", "validFrom", "validUntil", "revokedAt" }] }`. For discovery only. A player MUST NOT trust a key because a registry lists it.

Unknown media, revisions and publishers are `404`.

### 11.2 Endpoints a publisher calls

These carry `Authorization: Bearer <token>`. A registry stores only a digest of each token. From a browser they are callable only from origins the operator lists.

**`POST /v1/media`** with `{ "envelope": "...", "fingerprint": "<block>" }`. A registry MUST check, in order, and store nothing unless all pass:

1. The token is valid (`401` if not) and belongs to the publisher named in the manifest (`403`).
2. The envelope's `kid` is a key of that publisher that is within its validity and not revoked, and the signature verifies (`400`).
3. The manifest is valid (section 3.3), is not expired, and the envelope carries a fingerprint summary (`400`).
4. The block is well-formed, its SHA-256 digest and record count equal the signed values, and no record lies beyond the video's duration (`400`).
5. If the media ID exists: it belongs to the same publisher (`403`), the block is byte-for-byte the stored one (`409`), and the revision is higher than every stored revision (`409`).

Success is `201` with `{ "mediaId", "revision" }`. An oversized envelope or block is `413`. Stored revisions are never altered or removed; a new revision is a new record.

**`POST /v1/manifests/{mediaId}/{revision}/revoke`** and **`POST /v1/publishers/{domain}/keys/{kid}/revoke`** mark a revision or a key as revoked. The token must belong to the owning publisher (`403` otherwise). A revoked key can no longer register.

### 11.3 Limits and privacy

- A registry MUST limit request rate per client and, for publisher endpoints, per token, answering `429` with `Retry-After` when exceeded. The reference implementation allows 60 resolve requests and 10 publisher requests a minute.
- A registry MUST NOT record descriptor queries against the identity of the caller. The reference implementation writes no request log, and keeps its rate counters under a salted hash of the client address, discarded after ten minutes.
- A fingerprint block is at most 1 MB.

## 12. Recovery

Recovery is how a player that has only a video, with no manifest and no reliable metadata, obtains the manifest and proves it belongs to that video.

### 12.1 When it runs

A player MUST NOT attempt recovery unless the host has enabled it. A trust policy that lists registries is not, by itself, permission to contact them about a video. A host MAY require the viewer's consent first; if it does, the player MUST NOT send anything to a registry before consent is given, and a refusal ends in ordinary playback.

### 12.2 Procedure

1. **Sample.** Compute descriptors (section 10.1) for a set of frames of the received video, with black bars found from those same frames (section 10.2). Frames and video never leave the device.
2. **Resolve.** For each registry in the trust policy, send the descriptors and the publishers that policy lists for that registry (section 11.1). A registry that fails or answers nonsense is treated as having no answer.
3. **Discard.** Drop any candidate whose publisher was not among those asked for.
4. **Verify the envelope.** Fetch the candidate's envelope and verify it as in section 6.2, requiring the fingerprint summary. The verified manifest's `mediaId` and `publisher` MUST equal the candidate's.
5. **Verify the fingerprint.** Fetch the fingerprint block and check its SHA-256 digest and record count against the signed summary.
6. **Align.** Compare the player's own descriptors with the signed fingerprint to find the offset between the two timelines (section 12.3). If no offset is supported well enough, the candidate is rejected.
7. **Choose.** If candidates for more than one media ID survive, the one with the most matching samples is used only if it has at least twice the support of the next; otherwise nothing is used.
8. **Apply** revisions and expiry as for any manifest (section 8).

A failure at any step yields no manifest and ordinary playback (section 9).

Step 6 is what makes a registry untrusted in fact. A registry, or anyone who has tampered with one, can pair a genuine signed envelope with the wrong video; the player's own frames then fail to match the signed fingerprint, and nothing is shown. A registry's anchors (section 11.1) are used only to decide which candidates to examine.

### 12.3 Alignment

Reference time equals received time plus an offset. For an assumed offset, each sample is compared with the reference record nearest in time to its expected position, if one lies within 250 ms. A sample matches at 31 bits or fewer. The cost of an offset is the mean distance in bits over all samples, with a sample that has no match counted as 64.

The estimate is taken from the offset of lowest cost. Neighbouring offsets whose cost is within 3 bits of the lowest cannot be told apart from it; the estimate is the middle of that run. The estimate's **uncertainty** is half the run's width, but never less than 300 ms, plus the spacing at which offsets were tried: 350 ms in all. The floor comes from measurement (section 12.8): where the floor governed, the estimate was as much as 225 ms from the truth. An earlier floor of 500 ms rested on a figure of 525 ms that came from mistaking where trimmed copies start.

A match is refused when:

- fewer than 6 samples match, or fewer than 60% of the samples that overlap the reference;
- the run of indistinguishable offsets is wider than 1 second, as for a video that shows one unchanging screen;
- some other place on the timeline explains the samples about as well (within 6 bits of the lowest cost), as for a video that repeats.

These numbers, other than the floor, are the values first chosen by reasoning. Tuning left them alone: see section 12.8 for what the corpus could and could not show.

### 12.4 A second look

A frame caught while the picture is moving, as during scrolling, usually matches nothing, even when taken at exactly the right instant: a copy's frames do not line up with the original's to the frame, and one frame's difference is enough. When a verified candidate matches some of the first samples but too few to be accepted, a player SHOULD take a second set of samples restricted to frames **at rest**, and repeat section 12.3 with those.

A frame is at rest when the frame 250 ms later is within 8 bits of it. Its sample time is the middle of that quarter second. The second set is compared only with fingerprints already fetched and verified; nothing more is sent to a registry. The acceptance rule is unchanged.

Where to look is the player's choice. The verified fingerprint itself says where the original is at rest: two neighbouring records within 8 bits of each other. A player MAY look there first, at the offsets the first samples best fit, and MAY stop as soon as the frames gathered are accepted. This changes which frames are read, not the rule they must pass. If looking there does not decide the matter, the player SHOULD look through the whole video before refusing.

Measured on 48 copies of eight phone recordings, reading each copy's frames as a browser shows them: the first set alone accepted 29, the second set the other 19, and no copy was accepted against another recording's fingerprint. Looking where the fingerprint pointed decided 11 of the 19 in 12 to 18 frame reads; the other 8 needed 36 to 78. An earlier measurement, which read the frame after each instant instead of the one shown at it, accepted 43 of the 48.

### 12.5 Narrowing the offset

The offset from section 12.3 is known only to about half a second, because the reference is sampled every 500 ms. After a match is accepted, a player MAY narrow it:

1. Find **changes** in the reference: two neighbouring records, at most 600 ms apart, that differ by 48 bits or more, where the record after the second matches the second. The picture changed at some moment after the first record's time and no later than the second's.
2. For each change, find the moment in the received video at which frames begin to match the second record, by halving the stretch of time in which it must lie until that stretch is 40 ms or less. The stretch must begin with a frame that does not match the second record and end with one that does; otherwise the change is not used.
3. Each located change bounds the offset: it is more than the first record's time minus the end of the located stretch, and at most the second record's time minus its start. Each bound is widened by 100 ms at both ends, for frame timing in the two videos.
4. The offset lies in every bound at once, and within the accepted estimate's uncertainty. If at least two changes were located and these have a common range, the offset becomes the middle of that range and the uncertainty half its width. If they have none, or fewer than two changes were located, the accepted estimate stands unchanged.

Narrowing never turns a refusal into an acceptance and never widens the uncertainty. A player SHOULD present interactions as soon as the match is accepted and narrow afterwards.

Measured on the tuning corpus (section 12.8): 94 of 96 copies were narrowed, to ±238 ms at the middle and ±331 ms at worst; 66 came within ±250 ms. The true offset lay within the stated uncertainty in all 94, the closest by 37 ms. With a bound of 50 ms instead of 100, copies converted to 15 frames per second sat exactly on the edge, and at 25 ms two fell outside.

**Timelines differ between browsers.** For a trimmed copy whose first frame comes some time after the trim point, Chrome and WebKit keep that delay and Firefox shows the first frame at time zero; on one recording the two timelines differ by 278 ms. An offset is therefore a property of the video as one player presents it. It MUST NOT be carried from one player to another.

### 12.6 Using a recovered manifest

- **Time.** An interaction is active when received time plus the offset lies in its interval, after the interval has been shortened at both ends by the uncertainty. An interaction whose interval shrinks to nothing is not shown. A hotspot is therefore never presented over a moment it was not authored for, at the cost of appearing slightly late and leaving slightly early.
- **Position.** Regions are fractions of the reference frame, including any black margins the original has of its own. A black border in a received frame may therefore be the copy's or the original's, and a player tells them apart by shape. If the received frame has the reference's aspect ratio, nothing was added and regions are placed over the whole frame. If it has another, the copy was padded: when the visible picture (the content box of step 1) lies within a centred frame of the reference's aspect ratio, regions are placed in that frame; otherwise in the visible picture. The last case, padding off centre or a cropped copy, is exact only when the original has no black margins. Placing it exactly in general needs the original's content box to be signed, which is not yet specified.
- **Seek.** A `seek` target is a reference time; the player moves to that time minus the offset, and not before the start of the received video.

### 12.7 Reading frames

How a player obtains frames is not part of this specification, only which frames they are (section 10.3). The reference implementation seeks hidden video elements, three at once. A frame MUST NOT be read before the seek to it has completed and its data is available; reading early yields the previous frame.

### 12.8 Where the numbers come from

The values in sections 10 and 12 were tried, one at a time, over a range on a **tuning corpus**: eight phone screen recordings and 96 copies of them (three sizes, two bit rates, two frame rates, three trims, letterboxed, and one round trip through WhatsApp each). Each copy was run against its own reference and against the other seven, 672 negative trials, 96 of them between recordings of the same application.

| Value | Section | Tried | Kept or changed | What the corpus showed |
| --- | --- | --- | --- | --- |
| Match limit, 31 bits | 10.4 | 22 to 44 | Kept | All 96 accepted and no wrong accept at every value. The wrong video never matched more than 2 frames of 12, even at 44 bits |
| Quality floor, 50 | 10.3 | 30 to 70 | Kept | No difference at all |
| Matching frames needed, 6 | 12.3 | 4 to 8 | Kept | 7 loses one copy, 8 loses nine; 4 and 5 gain nothing |
| Share needed, 60% | 12.3 | 40% to 80% | Kept | No difference in acceptance |
| At rest, 8 bits | 12.4 | 4 to 16 | Kept | 4 and 6 lose copies; 12 and 16 read fewer frames at worst (70 against 90) and change nothing else |
| Uncertainty floor | 12.3 | 100 to 500 ms | **500 to 300** | Every accepted offset stays within its uncertainty down to 150; 300 leaves 125 ms in hand |
| Change of scene | 12.5 | 40 to 96 bits | **64 to 48** | At 48, 94 copies are narrowed instead of 84 and 66 come within ±250 ms instead of 52, with none outside its uncertainty |
| Allowance when narrowing, 100 ms | 12.5 | 25 to 150 ms | Kept | 50 leaves nothing in hand; 25 puts two copies outside |

**What this does not show.** The corpus is eight recordings, all from one phone, where the test plan asks for thirty. It was also used to choose the values first reasoned out, so it is not an independent check of them. Its negatives are easy: recordings of the same application were never close to being confused, so the limits that guard against a wrong accept were not tested near their edge, and "no wrong accept in 672 trials" says less than the count suggests because the 96 copies come from eight recordings. Desktop recordings with long still screens are absent. No held-out recording has been run. These values are therefore the present best, not calibrated constants.

### 12.9 Not yet specified

Caching recovered manifests on the device is planned and not yet part of this specification. So is alignment finer than section 12.5 gives, which would need the fingerprint to record where each change falls.

## 13. Conformance

The directory `packages/spec/fixtures` holds one file per test case, each stating an input and what a conforming parser must do with it: accept it and keep or skip named interactions, or reject it with a stated code. An implementation of section 3 conforms if it gives the stated result for every fixture. `packages/spec/schema/manifest.schema.json` is a JSON Schema for the structure of section 3.1; it cannot express the rules that relate two fields, so passing the schema is necessary and not sufficient.

Fixtures for sections 5 to 8 (envelopes, policies, link and clipboard cases) do not yet exist as files. Those rules are covered by the reference implementation's own tests, listed below. Moving them into shared fixtures is planned.

| Section | Covered by |
| --- | --- |
| 3 | 56 fixtures; `packages/core/test/validate.test.ts` |
| 3.2, 4 | `packages/core/test/schedule-dispatch.test.ts`; `packages/web/test/geometry.test.ts` |
| 5, 6.2 | `packages/trust/test/envelope.test.ts`, including the RFC 8037 test vector |
| 6.1, 7, 8.1 | `packages/trust/test/policy-rules.test.ts` |
| 6.3, 8.2 to 8.4, 9 | `packages/web/test`; `apps/demo/e2e` |
| 10.1 step 4 | `packages/fingerprint/test/pdq.test.ts`: 36 images hashed bit for bit as the reference implementation does |
| 10.1 to 10.6 | `packages/fingerprint/test/frame-block.test.ts`; `apps/demo/e2e/fingerprint.spec.ts` in three browser engines |
| 11 | `services/registry/test`; `apps/demo/e2e/registry.spec.ts`, browser to registry across origins |
| 12 | `packages/recovery/test/align.test.ts`; `services/registry/test/recover.test.ts`; `apps/demo/e2e/recovery.spec.ts` in three browser engines |

## 14. Security considerations

- **The registry and the network are untrusted.** Everything a player acts on is covered by a signature from a key the host pinned. A registry can withhold or delay; it cannot forge.
- **The trust decision is the host's.** A viewer is never asked to judge a publisher they have not heard of; unlisted publishers are simply not shown.
- **A manifest is not a program.** It cannot run code, draw arbitrary content, or act without the viewer.
- **Links and copied text are the two ways out of the player**, and section 7 restricts both.
- **What signing does not prove.** A signature shows who described the interactions. It does not show that the video itself is authentic or unedited. Binding a manifest to what the video looks like is the role of the fingerprint (sections 10 and 12).

## 15. Changes

| Version | Change |
| --- | --- |
| 0.2 draft, 2026-11-28 | First standalone specification: manifest, actions, envelope, trust, action rules, revisions, presentation. Supersedes the whitepaper draft 0.1 for these topics. |
| 0.2 draft, 2026-11-28 | Section 10 added: fingerprint computation, block format and binding. |
| 0.2 draft, 2026-11-28 | Section 12 added: recovery. |
| 0.2 draft, 2026-11-28 | Section 12.4 added: a second look at frames at rest. Section 10.3 states which frame a sampling instant means. |
| 0.2 draft, 2026-11-29 | Section 12.4: where to look for frames at rest. Section 12.5 added: narrowing the offset at changes of scene. Later parts of section 12 renumbered. |
| 0.2 draft, 2026-11-29 | Section 12.8 added: where the thresholds come from. Uncertainty floor lowered from 500 to 300 ms; change of scene from 64 to 48 bits. |
| 0.2 draft, 2026-11-28 | Section 11 added: registry interface. In section 8.4, a valid newer revision now takes precedence over a report that the held one is revoked. |
