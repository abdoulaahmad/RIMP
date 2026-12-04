/**
 * Viewer-managed trust store for the local RIMP player.
 *
 * Because there is no host website pinning publisher keys, the viewer acts as
 * their own host: keys are added only by explicit viewer action (importing a
 * trust policy snippet, or confirming a Trust-on-First-Sight prompt).
 */
import { parseJsonText } from "@rimp/core";
import { ENVELOPE_MAX_CHARS, decodeBase64Url, parseTrustPolicy } from "@rimp/trust";

export const STORAGE_KEY = "rimp-player-trust-v1";
export const DEFAULT_REGISTRY = "https://rimp-registry.vercel.app";

export interface StoredKey {
  kid: string;
  publicKey: string;
}

export interface StoredPublisher {
  keys: StoredKey[];
  registries: string[];
}

export interface StoredTrustData {
  publishers: Record<string, StoredPublisher>;
  /** Registries the viewer allows for untrusted candidate discovery (only after consent). */
  registries: string[];
  allowedDomains: string[];
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface TrustEntryView {
  domain: string;
  keys: StoredKey[];
  registries: string[];
  scope: "always" | "session";
}

export interface UnverifiedEnvelopePeek {
  publisher: string;
  kid: string;
  mediaId: string | null;
  interactionCount: number;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const DOMAIN = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/;
const KID = /^[A-Za-z0-9._-]{1,64}$/;

export function normalizeRegistryUrl(input: string): string | null {
  const trimmed = input.trim().replace(/\/+$/, "");
  if (!trimmed || !URL.canParse(trimmed)) return null;
  const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(trimmed);
  if (!/^https:\/\//.test(trimmed) && !local) return null;
  return trimmed;
}

function emptyData(defaultRegistry: string): StoredTrustData {
  const norm = normalizeRegistryUrl(defaultRegistry);
  return {
    publishers: {},
    registries: norm ? [norm] : [],
    allowedDomains: [],
  };
}

function clonePublishers(source: Record<string, StoredPublisher>): Record<string, StoredPublisher> {
  const out: Record<string, StoredPublisher> = {};
  for (const [domain, entry] of Object.entries(source)) {
    out[domain] = {
      keys: entry.keys.map((k) => ({ ...k })),
      registries: [...entry.registries],
    };
  }
  return out;
}

function mergePublisherEntry(
  target: Record<string, StoredPublisher>,
  domain: string,
  keys: readonly StoredKey[],
  registries: readonly string[],
): void {
  const existing = target[domain];
  if (!existing) {
    target[domain] = { keys: keys.map((k) => ({ ...k })), registries: [...new Set(registries)] };
    return;
  }
  const byKid = new Map(existing.keys.map((k) => [k.kid, k.publicKey]));
  for (const k of keys) byKid.set(k.kid, k.publicKey);
  existing.keys = [...byKid.entries()].map(([kid, publicKey]) => ({ kid, publicKey }));
  existing.registries = [...new Set([...existing.registries, ...registries])];
}

export class TrustStore {
  private readonly storage: StorageLike | null;
  private persisted: StoredTrustData;
  private sessionPublishers: Record<string, StoredPublisher> = {};
  private readonly listeners = new Set<() => void>();

  constructor(storage: StorageLike | null, defaultRegistry: string = DEFAULT_REGISTRY) {
    this.storage = storage;
    this.persisted = this.load(defaultRegistry);
  }

  private load(defaultRegistry: string): StoredTrustData {
    const fallback = emptyData(defaultRegistry);
    if (!this.storage) return fallback;
    try {
      const raw = this.storage.getItem(STORAGE_KEY);
      if (!raw) return fallback;
      const parsed: unknown = JSON.parse(raw);
      if (!isObject(parsed)) return fallback;
      const checked = parseTrustPolicy({
        publishers: isObject(parsed.publishers) ? parsed.publishers : {},
        allowedDomains: Array.isArray(parsed.allowedDomains) ? parsed.allowedDomains : [],
      });
      if (!checked.ok) return fallback;

      const publishers: Record<string, StoredPublisher> = {};
      if (isObject(parsed.publishers)) {
        for (const [domain, entry] of Object.entries(parsed.publishers)) {
          if (!isObject(entry) || !Array.isArray(entry.keys)) continue;
          const keys = entry.keys
            .filter((k): k is StoredKey => isObject(k) && typeof k.kid === "string" && typeof k.publicKey === "string")
            .map((k) => ({ kid: k.kid, publicKey: k.publicKey }));
          const regs = Array.isArray(entry.registries)
            ? entry.registries.map((r) => (typeof r === "string" ? normalizeRegistryUrl(r) : null)).filter((r): r is string => r !== null)
            : [];
          publishers[domain] = { keys, registries: [...new Set(regs)] };
        }
      }

      const registries = Array.isArray(parsed.registries)
        ? [...new Set(parsed.registries.map((r) => (typeof r === "string" ? normalizeRegistryUrl(r) : null)).filter((r): r is string => r !== null))]
        : fallback.registries;

      return {
        publishers,
        registries,
        allowedDomains: checked.policy.allowedDomains,
      };
    } catch {
      return fallback;
    }
  }

  private save(): void {
    if (this.storage) {
      try {
        this.storage.setItem(STORAGE_KEY, JSON.stringify(this.persisted));
      } catch {
        // Storage full or blocked; keep working in memory for this visit.
      }
    }
    for (const fn of this.listeners) fn();
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  getDiscoveryRegistries(): string[] {
    return [...this.persisted.registries];
  }

  addDiscoveryRegistry(url: string): { ok: true; url: string } | { ok: false; message: string } {
    const norm = normalizeRegistryUrl(url);
    if (!norm) return { ok: false, message: "Enter a valid https:// registry address (or http://localhost for local testing)." };
    if (!this.persisted.registries.includes(norm)) {
      this.persisted.registries.push(norm);
      this.save();
    }
    return { ok: true, url: norm };
  }

  removeDiscoveryRegistry(url: string): void {
    const next = this.persisted.registries.filter((r) => r !== url);
    if (next.length !== this.persisted.registries.length) {
      this.persisted.registries = next;
      this.save();
    }
  }

  /** Lists all currently trusted publishers (persisted and session-only). */
  listPublishers(): TrustEntryView[] {
    const entries: TrustEntryView[] = [];
    const seen = new Set<string>();
    for (const [domain, entry] of Object.entries(this.persisted.publishers)) {
      seen.add(domain);
      const sess = this.sessionPublishers[domain];
      const mergedKeys = new Map(entry.keys.map((k) => [k.kid, k.publicKey]));
      if (sess) for (const k of sess.keys) mergedKeys.set(k.kid, k.publicKey);
      const mergedRegs = [...new Set([...entry.registries, ...(sess?.registries ?? [])])];
      entries.push({
        domain,
        keys: [...mergedKeys.entries()].map(([kid, publicKey]) => ({ kid, publicKey })),
        registries: mergedRegs,
        scope: "always",
      });
    }
    for (const [domain, entry] of Object.entries(this.sessionPublishers)) {
      if (seen.has(domain)) continue;
      entries.push({
        domain,
        keys: entry.keys.map((k) => ({ ...k })),
        registries: [...entry.registries],
        scope: "session",
      });
    }
    return entries.sort((a, b) => a.domain.localeCompare(b.domain));
  }

  pinnedDomains(): Set<string> {
    return new Set([...Object.keys(this.persisted.publishers), ...Object.keys(this.sessionPublishers)]);
  }

  hasAnyTrustedPublisher(): boolean {
    return Object.keys(this.persisted.publishers).length > 0 || Object.keys(this.sessionPublishers).length > 0;
  }

  /** Produces a valid RIMP trust policy JSON object for `@rimp/web` and `@rimp/recovery`. */
  toTrustPolicyJson(options: { includeDiscoveryRegistries?: boolean } = {}): {
    publishers: Record<string, StoredPublisher>;
    allowedDomains: string[];
    cacheLifetimeHours: number;
  } {
    const publishers = clonePublishers(this.persisted.publishers);
    for (const [domain, entry] of Object.entries(this.sessionPublishers)) {
      mergePublisherEntry(publishers, domain, entry.keys, entry.registries);
    }
    if (options.includeDiscoveryRegistries) {
      for (const entry of Object.values(publishers)) {
        if (entry.registries.length === 0 && this.persisted.registries.length > 0) {
          entry.registries = [...this.persisted.registries];
        }
      }
    }
    return {
      publishers,
      allowedDomains: [...this.persisted.allowedDomains],
      cacheLifetimeHours: 24,
    };
  }

  trustPublisherKey(
    domain: string,
    kid: string,
    publicKey: string,
    registry: string | null,
    mode: "always" | "session",
  ): { ok: true } | { ok: false; message: string } {
    const normDomain = domain.trim().toLowerCase();
    const normReg = registry ? normalizeRegistryUrl(registry) : null;
    const regs = normReg ? [normReg] : [];
    const check = parseTrustPolicy({
      publishers: { [normDomain]: { keys: [{ kid: kid.trim(), publicKey: publicKey.trim() }], registries: regs } },
    });
    if (!check.ok) return { ok: false, message: check.message };

    const target = mode === "always" ? this.persisted.publishers : this.sessionPublishers;
    mergePublisherEntry(target, normDomain, [{ kid: kid.trim(), publicKey: publicKey.trim() }], regs);
    if (mode === "always") {
      // Remove redundant session copy once promoted to always trusted.
      delete this.sessionPublishers[normDomain];
      this.save();
    } else {
      for (const fn of this.listeners) fn();
    }
    return { ok: true };
  }

  removePublisher(domain: string): void {
    const hadPersisted = domain in this.persisted.publishers;
    const hadSession = domain in this.sessionPublishers;
    delete this.persisted.publishers[domain];
    delete this.sessionPublishers[domain];
    if (hadPersisted) this.save();
    else if (hadSession) for (const fn of this.listeners) fn();
  }

  /**
   * Imports a RIMP trust policy JSON (either `{ "publishers": { ... } }` as exported
   * by RIMP Studio, or a bare `{ "example.org": { "keys": [...] } }` map).
   */
  importPolicyJson(text: string): { ok: true; added: string[] } | { ok: false; message: string } {
    const parsed = parseJsonText(text, 64 * 1024, 16);
    if (!parsed.ok) {
      const reason = parsed.code === "too_large" ? "JSON is too large" : parsed.code === "too_deep" ? "JSON is nested too deeply" : "not valid JSON";
      return { ok: false, message: `Invalid JSON: ${reason}.` };
    }
    if (!isObject(parsed.value)) return { ok: false, message: "Trust policy must be a JSON object." };

    const candidate = isObject(parsed.value.publishers) ? parsed.value : { publishers: parsed.value };
    const checked = parseTrustPolicy(candidate);
    if (!checked.ok) return { ok: false, message: checked.message };

    const rawPublishers = (candidate as { publishers: Record<string, unknown> }).publishers;
    const added: string[] = [];
    for (const [domain, entry] of Object.entries(rawPublishers)) {
      if (!isObject(entry) || !Array.isArray(entry.keys)) continue;
      const keys = entry.keys
        .filter((k): k is StoredKey => isObject(k) && typeof k.kid === "string" && typeof k.publicKey === "string")
        .map((k) => ({ kid: k.kid, publicKey: k.publicKey }));
      const regs = Array.isArray(entry.registries)
        ? entry.registries.map((r) => (typeof r === "string" ? normalizeRegistryUrl(r) : null)).filter((r): r is string => r !== null)
        : [];
      if (keys.length === 0) continue;
      mergePublisherEntry(this.persisted.publishers, domain, keys, regs);
      for (const r of regs) {
        if (!this.persisted.registries.includes(r)) this.persisted.registries.push(r);
      }
      added.push(domain);
    }
    if (added.length === 0) return { ok: false, message: "No publisher keys were found in that JSON." };

    for (const d of checked.policy.allowedDomains) {
      if (!this.persisted.allowedDomains.includes(d)) this.persisted.allowedDomains.push(d);
    }
    this.save();
    return { ok: true, added };
  }
}

/**
 * Safely reads unverified header/publisher metadata from a dropped `.rimp.jws`
 * sidecar solely to explain who claims to have signed it when not yet pinned.
 * Never activates or trusts any data returned here.
 */
export function peekUnverifiedEnvelope(envelope: string): UnverifiedEnvelopePeek | null {
  const trimmed = envelope.trim();
  if (!trimmed || trimmed.length > ENVELOPE_MAX_CHARS) return null;
  const parts = trimmed.split(".");
  if (parts.length !== 3) return null;
  const headerBytes = decodeBase64Url(parts[0]!);
  const payloadBytes = decodeBase64Url(parts[1]!);
  if (!headerBytes || !payloadBytes) return null;
  const td = new TextDecoder();
  const h = parseJsonText(td.decode(headerBytes), 4096, 8);
  const p = parseJsonText(td.decode(payloadBytes), 128 * 1024, 16);
  if (!h.ok || !p.ok || !isObject(h.value) || !isObject(p.value)) return null;
  if (h.value.alg !== "EdDSA" || typeof h.value.kid !== "string" || !KID.test(h.value.kid)) return null;
  const manifest = p.value.manifest;
  if (!isObject(manifest) || typeof manifest.publisher !== "string" || !DOMAIN.test(manifest.publisher)) return null;
  const mediaId = typeof manifest.mediaId === "string" ? manifest.mediaId : null;
  const interactionCount = Array.isArray(manifest.interactions) ? manifest.interactions.length : 0;
  return { publisher: manifest.publisher, kid: h.value.kid, mediaId, interactionCount };
}
