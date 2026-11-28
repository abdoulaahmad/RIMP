-- Registry schema, version 1. See docs/03-design/data-model.md, section 4.
-- Additive only: later migrations add, and never change or drop, what is here.

CREATE TABLE publishers (
  id          text PRIMARY KEY,           -- the publisher's domain
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE publisher_keys (
  publisher_id text NOT NULL REFERENCES publishers(id),
  kid          text NOT NULL,
  public_key   bytea NOT NULL,            -- raw Ed25519, 32 bytes
  valid_from   timestamptz NOT NULL DEFAULT now(),
  valid_until  timestamptz,
  revoked_at   timestamptz,
  PRIMARY KEY (publisher_id, kid)
);

-- Registration tokens. Only the SHA-256 of a token is stored.
CREATE TABLE publisher_tokens (
  token_hash   bytea PRIMARY KEY,
  publisher_id text NOT NULL REFERENCES publishers(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  revoked_at   timestamptz
);

CREATE TABLE media (
  id           uuid PRIMARY KEY,
  publisher_id text NOT NULL REFERENCES publishers(id),
  duration_ms  integer NOT NULL,
  ref_width    integer NOT NULL,
  ref_height   integer NOT NULL,
  fingerprint  bytea NOT NULL,            -- the block, served unchanged
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- Insert-only apart from revoked_at. A new revision is a new row.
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

-- The fingerprint again, one row per record, for searching.
CREATE TABLE descriptors (
  media_id uuid NOT NULL REFERENCES media(id),
  t_ms     integer NOT NULL,
  quality  smallint NOT NULL,
  hash     bit(256) NOT NULL,
  PRIMARY KEY (media_id, t_ms)
);

-- Fixed-window request counters. `bucket` holds a salted hash, never an address.
CREATE TABLE rate_limits (
  bucket       text NOT NULL,
  window_start timestamptz NOT NULL,
  count        integer NOT NULL,
  PRIMARY KEY (bucket, window_start)
);
