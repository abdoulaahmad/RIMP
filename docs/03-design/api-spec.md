# Registry API specification

Purpose: define the registry's HTTP interface.

| Status | Version | Date |
| --- | --- | --- |
| Approved | 1.1 | 2026-11-28 |

These endpoints are implemented in `services/registry` and tested; they are not yet deployed. The normative statement is [the specification](../../spec/rimp-0.2.md), section 11. All requests and responses are JSON over HTTPS unless stated. Binary values are base64url strings. Formats are in the [data model](data-model.md).

## Common behaviour

- **Versioning:** every path starts with `/v1`.
- **CORS:** every endpoint a player calls, including `POST /v1/resolve` and its preflight request, allows any origin. Registration and revocation are called from the studio and allow the studio's origin. No endpoint uses cookies.
- **Errors:** `{ "error": { "code": "string", "message": "string" } }` with a matching HTTP status.
- **Rate limits:** per client address, and per publisher token for registration. Over the limit returns 429 with a `Retry-After` header. Per minute: 60 resolve requests, 10 publisher requests, 300 other reads (decision D19).
- **Logging:** descriptor queries are not logged against client identity (NFR-6).

## POST /v1/media

Registers an envelope and its fingerprint. Requirement: FR-27.

Authentication: `Authorization: Bearer <publisher token>`.

Request:

```json
{
  "envelope": "compact JWS",
  "fingerprint": "base64url fingerprint block"
}
```

The registry checks, in order:

1. The token belongs to the publisher named in the manifest.
2. The envelope's `kid` is a current, unrevoked key of that publisher, and the signature verifies.
3. The manifest is valid against the schema.
4. The fingerprint block's SHA-256 digest and record count match the signed values.
5. For an existing media ID: the publisher is the same, the fingerprint is unchanged, and the revision is higher than the latest stored.

Responses:

| Status | Meaning |
| --- | --- |
| 201 | Stored. Body: `{ "mediaId": "...", "revision": 1 }` |
| 400 | Invalid envelope, manifest or fingerprint |
| 401 / 403 | Missing token, or token not for this publisher |
| 409 | Revision not higher than the latest, or fingerprint differs for an existing media ID |
| 413 | Envelope or fingerprint over the size limit |

## POST /v1/resolve

Finds candidate media for a set of descriptors. Requirement: FR-28.

Request:

```json
{
  "algorithm": "pdq-256",
  "publishers": ["example.org"],
  "descriptors": [
    { "t": 1500, "hash": "base64url 32 bytes" }
  ]
}
```

At most 32 descriptors per request (proposed). `publishers` is optional; when present, only media from those publishers is searched. The player sends the publishers from its trust policy, which saves work and keeps other publishers' matches out of the response.

Response, 200:

```json
{
  "candidates": [
    {
      "mediaId": "urn:uuid:...",
      "publisher": "example.org",
      "latestRevision": 3,
      "anchors": [
        { "t": 1500, "refT": 6500, "distance": 12 }
      ]
    }
  ]
}
```

- `anchors` pairs a received timestamp with a reference timestamp and the Hamming distance between the two hashes.
- The registry returns matches under a distance cut-off, with a capped number of candidates. It does not decide identity; the player does, by voting and then by verifying.
- No candidates is a 200 with an empty list.

## GET /v1/manifests/{mediaId}

Reports the current state for a media ID. Requirements: FR-13, FR-29.

Response, 200:

```json
{ "mediaId": "urn:uuid:...", "latestRevision": 3, "revokedRevisions": [1] }
```

Short cache lifetime, so changes are seen promptly.

This response is not signed, so the player treats it as a hint. It fetches the latest revision named here and verifies that envelope as usual. A registry that lies can at worst hide a newer revision, which the manifest's required expiry bounds, or point to one that fails verification.

## GET /v1/manifests/{mediaId}/{revision}

Returns one stored revision, unchanged. Requirement: FR-29.

Response, 200:

```json
{ "envelope": "compact JWS", "revoked": false }
```

404 if the revision does not exist. The envelope never changes, but the `revoked` flag can, so the response is not cached indefinitely.

## GET /v1/media/{mediaId}/fingerprint

Returns the fingerprint block as `application/octet-stream`. Requirement: FR-22. The block is fixed for a media ID, so the response can be cached for a long time.

## GET /v1/publishers/{publisherId}/keys

Lists a publisher's keys. Requirement: FR-30.

```json
{
  "keys": [
    { "kid": "2026-11", "publicKey": "base64url", "validFrom": "...", "validUntil": null, "revokedAt": null }
  ]
}
```

This endpoint is for discovery and for learning of revocations. A player never trusts a key because the registry returned it; only keys pinned in the trust policy count.

## POST /v1/manifests/{mediaId}/{revision}/revoke

Marks a revision as revoked. Authenticated as for registration. Requirement: FR-32.

## POST /v1/publishers/{publisherId}/keys/{kid}/revoke

Marks one of the publisher's own keys as revoked. Authenticated as for registration. Requirement: FR-32. Added in sprint 3: the requirement covered keys, but no endpoint had been specified.

## Settled in sprint 3

- A publisher's identifier in a path is its domain.
- A media ID in a path is the bare UUID; the URN form is also accepted.
- Resolve keeps the closest anchors per sample, up to 64 per candidate and 5 candidates.
- Resolve leaves out media with no unrevoked, unexpired revision.
- A manifest already expired, or a fingerprint record beyond the video's duration, is refused at registration with 400.
- Another publisher's token used on an existing media ID is 403, not 409.

## Not in the MVP

Publisher sign-up, token issuance and key upload are done by the registry operator directly in the database. An administration interface is deferred.
