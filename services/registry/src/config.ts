export interface RegistryConfig {
  /** Origins allowed to call registration and revocation from a browser (the studio). */
  studioOrigins: string[];
  /** Secret mixed into the hash of a client address for rate limiting. */
  rateSalt: string;
  /** Requests per minute, per client. */
  limits: { resolve: number; write: number; read: number };
  maxDescriptors: number;
  maxCandidates: number;
  maxAnchors: number;
  /** Match cut-off in bits. */
  maxDistance: number;
  minQuality: number;
  maxFingerprintBytes: number;
  now: () => Date;
  /** The caller's network address, as the platform reports it. */
  clientAddress: (request: Request) => string;
}

export const defaultConfig = (overrides: Partial<RegistryConfig> & Pick<RegistryConfig, "rateSalt">): RegistryConfig => ({
  studioOrigins: [],
  limits: { resolve: 60, write: 10, read: 300 },
  maxDescriptors: 32,
  maxCandidates: 5,
  maxAnchors: 64,
  maxDistance: 31,
  minQuality: 50,
  maxFingerprintBytes: 1024 * 1024,
  now: () => new Date(),
  clientAddress: (request) =>
    request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown",
  ...overrides,
});
