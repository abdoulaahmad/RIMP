# Data model

Purpose: define the manifest, the signed envelope, the fingerprint format and the registry database.

| Status | Version | Date |
| --- | --- | --- |
| Approved | 1.0 | 2026-11-28 |

All formats here are proposals. Field names and sizes are fixed at design review, then recorded as fixtures in `packages/spec`.

## 1. Manifest

JSON. Times are integer milliseconds; intervals are half-open; coordinates are fractions of the reference frame from the top left.

```json
{
  "version": "0.2",
  "mediaId": "urn:uuid:3f6c1c1e-0000-4000-8000-000000000000",
  "revision": 1,
  "publisher": "example.org",
  "reference": { "width": 1920, "height": 1080, "durationMs": 28000 },
  "expires": "2027-11-28T00:00:00Z",
  "interactions": [
    {
      "id": "download-sdk",
      "start": 12000,
      "end": 18000,
      "region": { "x": 0.35, "y": 0.70, "w": 0.30, "h": 0.10 },
      "trigger": "paused",
      "label": "Download SDK",
      "action": { "type": "open_url", "url": "https://example.org/download" }
    }
  ]
}
```

| Field | Rule |
| --- | --- |
| `version` | `major.minor`. Unknown major: ignore the manifest. Unknown minor: accept and ignore unknown fields. |
| `mediaId` | A UUID URN, assigned by the publisher. The registry stores the bare UUID. |
| `revision` | Integer, increasing. A player never accepts a lower one than it has seen. |
| `publisher` | The publisher's domain. Must match the key's publisher in the trust policy. |
| `expires` | Required. After this time the manifest is not used. The studio defaults to one year from signing. |
| `interactions` | May be empty. A revision with no interactions withdraws every earlier revision (see below). |
| `interactions[].id` | Unique within the manifest. |
| `start`, `end` | `0 <= start < end <= durationMs`. |
| `region` | All values between 0 and 1; `x + w` and `y + h` at most 1. |
| `trigger` | `paused` in the MVP. Unknown values: skip the interaction. |
| `label` | Plain text, at most 80 characters. |

### Withdrawing a manifest

A publisher withdraws a manifest by signing and registering a higher revision. To remove interactions altogether, that revision has an empty `interactions` list. Because the withdrawal is itself signed and has a higher revision, a registry cannot forge one, and a player that has seen it never goes back.

### Link destinations

A destination is on the publisher's own domain when its host equals the manifest's `publisher` value or ends with a dot followed by that value. For `publisher: "example.org"`, `example.org` and `docs.example.org` qualify; `example.org.evil.test` and `notexample.org` do not.

### Actions

| Type | Fields | Notes |
| --- | --- | --- |
| `open_url` | `url` | `https` only; domain restricted by the trust policy |
| `copy_text` | `text` | Shown in full before copying; sanitised |
| `show_info` | `title`, `body` | Plain text |
| `seek` | `to` | Milliseconds on the reference timeline |

## 2. Signed envelope

A JWS in compact form, signed with Ed25519 (`alg: EdDSA`). The header carries `kid`, the key identifier. The signature covers the exact payload bytes, so no canonical JSON form is needed.

Payload:

```json
{
  "manifest": { "...": "as in section 1" },
  "fingerprint": {
    "algorithm": "pdq-256",
    "count": 56,
    "sha256": "base64url digest of the fingerprint block"
  }
}
```

The fingerprint block travels beside the envelope, not inside it. A verifier checks the signature, then checks that the block it received has the signed digest. This binds the manifest to what the video looks like, which survives transcoding, rather than to the file's bytes, which do not.

## 3. Fingerprint block

Binary, little-endian.

| Offset | Size | Field |
| --- | --- | --- |
| 0 | 4 | Magic: ASCII `RFP1` |
| 4 | 1 | Algorithm: 1 = PDQ, 256 bits |
| 5 | 3 | Reserved, zero |
| 8 | 4 | Record count |
| 12 | 37 × count | Records |

Each record:

| Size | Field |
| --- | --- |
| 32 | PDQ hash |
| 4 | Timestamp in milliseconds |
| 1 | Quality, 0 to 100 |

Records are ordered by timestamp. Reference samples are taken on a fixed grid from the start of the video, every 500 ms at the default rate, plus any scene-change samples. At two samples per second a five-minute video is about 22 KB before static frames are dropped.

## 4. Registry database (Neon Postgres)

Draft schema. The `bit(256)` column works with a plain Hamming scan and, later, with a pgvector HNSW index.

```sql
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE publishers (
  id          text PRIMARY KEY,
  domain      text NOT NULL UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE publisher_keys (
  publisher_id text NOT NULL REFERENCES publishers(id),
  kid          text NOT NULL,
  public_key   bytea NOT NULL,
  valid_from   timestamptz NOT NULL DEFAULT now(),
  valid_until  timestamptz,
  revoked_at   timestamptz,
  PRIMARY KEY (publisher_id, kid)
);

CREATE TABLE media (
  id           uuid PRIMARY KEY,
  publisher_id text NOT NULL REFERENCES publishers(id),
  duration_ms  integer NOT NULL,
  ref_width    integer NOT NULL,
  ref_height   integer NOT NULL,
  fingerprint  bytea NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE manifests (
  media_id    uuid NOT NULL REFERENCES media(id),
  revision    integer NOT NULL,
  kid         text NOT NULL,
  envelope    text NOT NULL,
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (media_id, revision)
);

CREATE TABLE descriptors (
  media_id uuid NOT NULL REFERENCES media(id),
  t_ms     integer NOT NULL,
  quality  smallint NOT NULL,
  hash     bit(256) NOT NULL,
  PRIMARY KEY (media_id, t_ms)
);
```

Rules:

- `manifests` is insert-only apart from `revoked_at`. A new revision is a new row.
- A key identifier is unique per publisher, not globally. The registry checks a manifest's `kid` against the keys of the publisher that owns the media.
- `manifests.revoked_at` is the operator's own takedown switch. Publishers withdraw by signing a higher revision, as described in section 1.
- `media.fingerprint` is the block from section 3, served to players unchanged. `descriptors` is the same data, one row per record, for searching.
- A fingerprint is fixed for a media ID. A re-recorded video is a new media ID.

### Search

- **Small corpus:** exact scan, ordering by the number of differing bits between the stored and query hash, with a distance cut-off.
- **Larger corpus:** a pgvector HNSW index on `hash` using Hamming distance. Adopt it only after measuring the exact scan.

The query shape and the pgvector index definition are to be confirmed against the pgvector documentation during M4.

## 5. Player-side storage

IndexedDB, one record per media ID: the envelope, the fingerprint block, the time it was verified, and the highest revision accepted. Records are dropped at manifest expiry or the host's cache lifetime.

## 6. Trust policy

Supplied by the host when the player is created.

```json
{
  "publishers": {
    "example.org": { "keys": ["base64url public key"], "registries": ["https://registry.example.org"] }
  },
  "allowedDomains": [],
  "cacheLifetimeHours": 24
}
```
