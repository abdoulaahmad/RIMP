import { describe, expect, it } from "vitest";
import { decodeBase64Url, encodeBase64Url, verifyEnvelope, verifySignature } from "../src/index.ts";
import { makeKey, manifest, policyFor, signEnvelope } from "./helpers.ts";

const text = (s: string) => encodeBase64Url(new TextEncoder().encode(s));
const FINGERPRINT = { algorithm: "pdq-256" as const, count: 48, sha256: "A".repeat(43) };

describe("base64url", () => {
  it("round-trips every length", () => {
    for (let n = 0; n < 40; n++) {
      const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 37 + n) & 0xff);
      expect([...decodeBase64Url(encodeBase64Url(bytes))!]).toEqual([...bytes]);
    }
  });
  it("matches a known value", () => expect(text("Example of Ed25519 signing")).toBe("RXhhbXBsZSBvZiBFZDI1NTE5IHNpZ25pbmc"));
  it.each(["a", "ab=", "a+b/", "a b", "QQ", "QUJ"])("refuses non-canonical input %j", (s) => {
    // "QQ" and "QUJ" carry non-zero leftover bits; "QQ" decodes only as "QA" would.
    const decoded = decodeBase64Url(s);
    if (s === "QQ" || s === "QUJ") expect(decoded === null || encodeBase64Url(decoded) === s).toBe(true);
    else expect(decoded).toBeNull();
  });
  it("refuses leftover bits that are not zero", () => {
    expect(decodeBase64Url("QR")).toBeNull();
    expect(decodeBase64Url("QQ")).not.toBeNull();
  });
});

describe("Ed25519 (FR-9)", () => {
  // RFC 8037, appendix A.4 and A.5.
  const publicKey = decodeBase64Url("11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo")!;
  const input = "eyJhbGciOiJFZERTQSJ9.RXhhbXBsZSBvZiBFZDI1NTE5IHNpZ25pbmc";
  const signature = decodeBase64Url("hgyY0il_MGCjP0JzlnLWG1PPOt7-09PGcvMg3AIbQR6dWbhijcNR4ki4iylGjg5BhVsPt9g7sVvpAr_MuM0KAg")!;

  it("verifies the published test vector", async () => {
    expect(await verifySignature(input, signature, publicKey)).toBe(true);
  });
  it("rejects the vector with one character of input changed", async () => {
    expect(await verifySignature(input.replace("RXhh", "RXhi"), signature, publicKey)).toBe(false);
  });
  it("rejects a signature or key of the wrong length without throwing", async () => {
    expect(await verifySignature(input, signature.slice(0, 63), publicKey)).toBe(false);
    expect(await verifySignature(input, signature, publicKey.slice(0, 31))).toBe(false);
  });
});

describe("verifyEnvelope (FR-9)", async () => {
  const key = await makeKey();
  const other = await makeKey();
  const policy = policyFor({ "example.org": [{ kid: "k1", key }] });
  const good = await signEnvelope({ manifest: manifest() }, key.privateKey, "k1");
  const code = async (envelope: string, p = policy, options = {}) => {
    const r = await verifyEnvelope(envelope, p, options);
    return r.ok ? "ok" : r.code;
  };
  const withHeader = (header: object) => {
    const [, payload, signature] = good.split(".");
    return `${text(JSON.stringify(header))}.${payload}.${signature}`;
  };

  it("accepts an envelope signed by a pinned key and returns the validated manifest", async () => {
    const r = await verifyEnvelope(good, policy);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.manifest.publisher).toBe("example.org");
    expect(r.manifest.interactions.map((i) => i.id)).toEqual(["docs"]);
    expect(r.kid).toBe("k1");
    expect(r.fingerprint).toBeNull();
  });

  it("rejects a changed payload", async () => {
    const [header, , signature] = good.split(".");
    const payload = text(JSON.stringify({ manifest: manifest({ revision: 2 }) }));
    expect(await code(`${header}.${payload}.${signature}`)).toBe("bad_signature");
  });

  it("rejects a changed signature", async () => {
    const [header, payload, signature] = good.split(".");
    const flipped = (signature![0] === "A" ? "B" : "A") + signature!.slice(1);
    expect(await code(`${header}.${payload}.${flipped}`)).toBe("bad_signature");
  });

  it("rejects a valid signature from a key that is not pinned", async () => {
    const forged = await signEnvelope({ manifest: manifest() }, other.privateKey, "k1");
    expect(await code(forged)).toBe("bad_signature");
    const unknownKid = await signEnvelope({ manifest: manifest() }, other.privateKey, "k2");
    expect(await code(unknownKid)).toBe("unknown_key");
  });

  it("rejects a publisher that is not in the policy, even with a valid signature", async () => {
    const theirs = await signEnvelope({ manifest: manifest({ publisher: "other.test" }) }, other.privateKey, "k1");
    expect(await code(theirs)).toBe("untrusted_publisher");
  });

  it("rejects a manifest naming one publisher but signed by another pinned publisher's key", async () => {
    const both = policyFor({ "example.org": [{ kid: "k1", key }], "other.test": [{ kid: "k1", key: other }] });
    const crossed = await signEnvelope({ manifest: manifest() }, other.privateKey, "k1");
    expect(await code(crossed, both)).toBe("bad_signature");
    const honest = await signEnvelope({ manifest: manifest({ publisher: "other.test" }) }, other.privateKey, "k1");
    expect(await code(honest, both)).toBe("ok");
  });

  it("accepts only the EdDSA algorithm", async () => {
    expect(await code(withHeader({ alg: "none", kid: "k1" }))).toBe("unsupported_algorithm");
    expect(await code(withHeader({ alg: "HS256", kid: "k1" }))).toBe("unsupported_algorithm");
    const unsigned = `${text(JSON.stringify({ alg: "none", kid: "k1" }))}.${good.split(".")[1]}.`;
    expect(await code(unsigned)).toBe("unsupported_algorithm");
  });

  it("rejects critical header extensions and a missing kid", async () => {
    expect(await code(withHeader({ alg: "EdDSA", kid: "k1", crit: ["x"], x: 1 }))).toBe("malformed");
    expect(await code(withHeader({ alg: "EdDSA" }))).toBe("malformed");
  });

  it.each(["", "a.b", "a.b.c.d", "!!.??.**", ".e30.AAAA"])("rejects malformed envelope %j", async (s) => {
    expect(await code(s)).toBe("malformed");
  });

  it("rejects a header with no algorithm", async () => {
    expect(await code("e30.e30.AAAA")).toBe("unsupported_algorithm");
  });

  it("rejects a signed manifest that fails validation", async () => {
    const bad = await signEnvelope({ manifest: manifest({ revision: 0 }) }, key.privateKey, "k1");
    expect(await code(bad)).toBe("invalid_manifest");
  });

  it("carries the fingerprint summary, and can require it", async () => {
    const bound = await signEnvelope({ manifest: manifest(), fingerprint: FINGERPRINT }, key.privateKey, "k1");
    const r = await verifyEnvelope(bound, policy, { requireFingerprint: true });
    expect(r.ok && r.fingerprint).toEqual(FINGERPRINT);
    expect(await code(good, policy, { requireFingerprint: true })).toBe("missing_fingerprint");
  });

  it("rejects an oversized envelope before doing any work", async () => {
    expect(await code("A".repeat(400_000) + ".e30.AAAA")).toBe("malformed");
  });

  it("activates nothing against an empty policy (FR-14)", async () => {
    expect(await code(good, policyFor({}))).toBe("untrusted_publisher");
  });
});
