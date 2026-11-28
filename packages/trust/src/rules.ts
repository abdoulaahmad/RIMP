/** Rules applied to an action before the viewer is asked anything (FR-10, FR-11). */
import type { Action, ActionPolicy, Manifest } from "@rimp/core";
import type { TrustPolicy } from "./policy.ts";

/**
 * True when `host` is the publisher's domain or a subdomain of it.
 * `docs.example.org` qualifies for `example.org`; `example.org.evil.test`
 * and `notexample.org` do not.
 */
export function isOwnDomain(host: string, publisher: string): boolean {
  return host === publisher || host.endsWith(`.${publisher}`);
}

/** FR-10: https only, on the publisher's own domain or a domain the host lists (exact match). */
export function isAllowedLink(url: string, publisher: string, allowedDomains: readonly string[]): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" || parsed.username !== "" || parsed.password !== "") return false;
  // The parser lower-cases the host. A trailing dot or an IP address simply fails to match.
  const host = parsed.hostname;
  return isOwnDomain(host, publisher) || allowedDomains.includes(host);
}

// Control characters except tab and newline; bidirectional marks, embeddings,
// overrides and isolates; and the Unicode line and paragraph separators.
// eslint-disable-next-line no-control-regex
const UNSAFE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\u2028\u2029]/g;

/**
 * FR-11: make text safe to paste. Characters that hide or reorder what is
 * displayed are removed, and so are line breaks at the end, because a
 * trailing newline makes a terminal run the pasted command at once.
 */
export function sanitizeClipboardText(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(UNSAFE, "").replace(/\n+$/, "");
}

/** The action policy a player uses for manifests accepted under `policy`. */
export function createActionPolicy(policy: Pick<TrustPolicy, "allowedDomains">): ActionPolicy {
  return (action: Action, manifest: Manifest) => {
    if (action.type === "open_url") {
      return isAllowedLink(action.url, manifest.publisher, policy.allowedDomains)
        ? { allowed: true }
        : { allowed: false, reason: "the link leaves the publisher's domain" };
    }
    if (action.type === "copy_text") {
      const text = sanitizeClipboardText(action.text);
      if (text === "") return { allowed: false, reason: "there is no text to copy" };
      return { allowed: true, action: { type: "copy_text", text } };
    }
    return { allowed: true };
  };
}
