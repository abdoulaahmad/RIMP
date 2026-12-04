/**
 * Trust-on-First-Sight prompt and Trusted Publishers manager dialogs.
 * All manifest, publisher, and key strings are rendered via textContent only (FR-8).
 */
import { formatKeyFingerprint, type DiscoveredCandidate } from "@rimp/recovery";
import type { Manifest } from "@rimp/spec";
import type { TrustStore } from "./trust-store.ts";

export type TrustDecision = "ignore" | "session" | "always";

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function summarizeManifestActions(manifest: Manifest): string {
  const counts: Record<string, number> = { open_url: 0, copy_text: 0, show_info: 0, seek: 0 };
  const hosts = new Set<string>();
  for (const item of manifest.interactions) {
    counts[item.action.type] = (counts[item.action.type] ?? 0) + 1;
    if (item.action.type === "open_url") {
      try {
        hosts.add(new URL(item.action.url).host);
      } catch {
        // ignore invalid URL; action policy enforces before opening
      }
    }
  }
  const parts: string[] = [];
  if (counts.open_url) {
    const hostList = hosts.size > 0 ? ` (${[...hosts].slice(0, 3).join(", ")})` : "";
    parts.push(`${counts.open_url} ${counts.open_url === 1 ? "link" : "links"}${hostList}`);
  }
  if (counts.copy_text) parts.push(`${counts.copy_text} copy ${counts.copy_text === 1 ? "snippet" : "snippets"}`);
  if (counts.show_info) parts.push(`${counts.show_info} info ${counts.show_info === 1 ? "card" : "cards"}`);
  if (counts.seek) parts.push(`${counts.seek} ${counts.seek === 1 ? "jump" : "jumps"}`);
  if (parts.length === 0) return "0 interactions (withdrawn revision)";
  return `${manifest.interactions.length} ${manifest.interactions.length === 1 ? "interaction" : "interactions"}: ${parts.join(", ")}`;
}

/**
 * Prompts the viewer when an unpinned, self-consistent publisher matches this video.
 * Focus starts on "Ignore" so a stray Enter never grants trust.
 */
export function askTrustOnFirstSight(host: HTMLElement, candidate: DiscoveredCandidate): Promise<TrustDecision> {
  const dialog = el("dialog", "player-dialog");
  dialog.dataset.test = "tofu-dialog";

  const heading = el("h2", undefined, "Trust this publisher?");
  const registryHost = (() => {
    try {
      return new URL(candidate.registry).host;
    } catch {
      return candidate.registry;
    }
  })();

  const warning = el(
    "p",
    "dialog-warning",
    `Interactions for this video were offered by ${registryHost}. A registry is an untrusted directory — only trust this publisher if you recognise the domain below.`,
  );

  const facts = el("dl", "fact-list");
  const addFact = (term: string, value: string, cls?: string) => {
    facts.append(el("dt", undefined, term), el("dd", cls, value));
  };
  addFact("Publisher domain", candidate.publisher, "domain-emph");
  addFact("Key ID", candidate.kid, "mono");
  addFact("SHA-256 key fingerprint", candidate.keyFingerprint, "mono");
  addFact("Contains", summarizeManifestActions(candidate.manifest));
  if (candidate.samples > 0) {
    addFact("Frame match", `${candidate.support} of ${candidate.samples} frames matched this video`);
  } else {
    addFact("Source", "Attached .rimp.jws sidecar file (signature verified against advertised key)");
  }

  const buttons = el("div", "dialog-buttons");
  const ignoreBtn = el("button", "btn", "Ignore");
  ignoreBtn.type = "button";
  ignoreBtn.dataset.test = "tofu-ignore";
  ignoreBtn.autofocus = true;

  const sessionBtn = el("button", "btn", "Allow once");
  sessionBtn.type = "button";
  sessionBtn.dataset.test = "tofu-session";

  const alwaysBtn = el("button", "btn primary", `Always trust ${candidate.publisher}`);
  alwaysBtn.type = "button";
  alwaysBtn.dataset.test = "tofu-always";

  buttons.append(ignoreBtn, sessionBtn, alwaysBtn);
  dialog.append(heading, warning, facts, buttons);
  host.append(dialog);

  return new Promise<TrustDecision>((resolve) => {
    let settled = false;
    const finish = (decision: TrustDecision) => {
      if (settled) return;
      settled = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve(decision);
    };
    ignoreBtn.addEventListener("click", () => finish("ignore"));
    sessionBtn.addEventListener("click", () => finish("session"));
    alwaysBtn.addEventListener("click", () => finish("always"));
    dialog.addEventListener("close", () => finish("ignore"));
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
    ignoreBtn.focus();
  });
}

/** Opens the viewer's Trusted Publishers & Discovery Registries manager. */
export function openTrustManager(host: HTMLElement, store: TrustStore, onMutate: () => void): void {
  const dialog = el("dialog", "player-dialog");
  dialog.dataset.test = "trust-manager";

  const heading = el("h2", undefined, "Trusted publishers & registries");
  const intro = el(
    "p",
    undefined,
    "RIMP activates interactions only when signed by a publisher key listed here. Keys are stored only in this browser.",
  );

  const pubHeading = el("h3", undefined, "Trusted publishers");
  const pubList = el("ul", "trust-list");
  pubList.dataset.test = "trusted-list";

  const importHeading = el("h3", undefined, "Import a trust policy snippet (from RIMP Studio)");
  const policyArea = el("textarea", "policy-input");
  policyArea.placeholder = '{ "publishers": { "example.org": { "keys": [{ "kid": "...", "publicKey": "..." }], "registries": [] } } }';
  policyArea.dataset.test = "import-policy-input";
  const importRow = el("div", "inline-form");
  const importBtn = el("button", "btn primary", "Import publisher keys");
  importBtn.type = "button";
  importBtn.dataset.test = "import-policy-btn";
  importRow.append(importBtn);
  const importFeedback = el("p", "feedback");

  const regHeading = el("h3", undefined, "Lookup registries (used only after consent)");
  const regList = el("ul", "trust-list");
  regList.dataset.test = "registry-list";
  const regForm = el("div", "inline-form");
  const regInput = el("input", "registry-input");
  regInput.type = "url";
  regInput.placeholder = "https://rimp-registry.vercel.app";
  regInput.dataset.test = "registry-input";
  const regAddBtn = el("button", "btn", "Add registry");
  regAddBtn.type = "button";
  regAddBtn.dataset.test = "registry-add-btn";
  regForm.append(regInput, regAddBtn);
  const regFeedback = el("p", "feedback");

  const renderLists = () => {
    pubList.replaceChildren();
    const publishers = store.listPublishers();
    if (publishers.length === 0) {
      pubList.append(el("li", "trust-sub", "No trusted publishers yet. Import a key below, or open a video to discover one."));
    } else {
      for (const pub of publishers) {
        const item = el("li", "trust-item");
        const meta = el("div", "trust-item-meta");
        const title = el("div", "trust-domain");
        title.append(el("span", undefined, pub.domain));
        const pill = el("span", pub.scope === "session" ? "scope-pill session" : "scope-pill", pub.scope === "session" ? "Session only" : "Always trusted");
        title.append(pill);
        meta.append(title);

        for (const k of pub.keys) {
          const line = el("span", "trust-sub", `kid: ${k.kid} · computing fingerprint…`);
          meta.append(line);
          void formatKeyFingerprint(k.publicKey)
            .then((fp) => {
              line.textContent = `kid: ${k.kid} · ${fp}`;
            })
            .catch(() => {
              line.textContent = `kid: ${k.kid}`;
            });
        }
        if (pub.registries.length > 0) {
          meta.append(el("span", "trust-sub", `registries: ${pub.registries.join(", ")}`));
        }

        const actions = el("div", "banner-actions");
        if (pub.scope === "session" && pub.keys[0]) {
          const pinBtn = el("button", "btn small", "Pin always");
          pinBtn.type = "button";
          pinBtn.addEventListener("click", () => {
            for (const k of pub.keys) {
              store.trustPublisherKey(pub.domain, k.kid, k.publicKey, pub.registries[0] ?? null, "always");
            }
            renderLists();
            onMutate();
          });
          actions.append(pinBtn);
        }
        const rmBtn = el("button", "btn small danger", "Remove");
        rmBtn.type = "button";
        rmBtn.dataset.test = `remove-publisher-${pub.domain}`;
        rmBtn.addEventListener("click", () => {
          store.removePublisher(pub.domain);
          renderLists();
          onMutate();
        });
        actions.append(rmBtn);

        item.append(meta, actions);
        pubList.append(item);
      }
    }

    regList.replaceChildren();
    const regs = store.getDiscoveryRegistries();
    if (regs.length === 0) {
      regList.append(el("li", "trust-sub", "No lookup registries configured (offline / sidecar mode only)."));
    } else {
      for (const r of regs) {
        const item = el("li", "trust-item");
        item.append(el("span", "trust-sub", r));
        const rmBtn = el("button", "btn small danger", "Remove");
        rmBtn.type = "button";
        rmBtn.addEventListener("click", () => {
          store.removeDiscoveryRegistry(r);
          renderLists();
          onMutate();
        });
        item.append(rmBtn);
        regList.append(item);
      }
    }
  };

  importBtn.addEventListener("click", () => {
    const res = store.importPolicyJson(policyArea.value);
    if (!res.ok) {
      importFeedback.className = "feedback error";
      importFeedback.textContent = res.message;
      return;
    }
    policyArea.value = "";
    importFeedback.className = "feedback ok";
    importFeedback.textContent = `Trusted: ${res.added.join(", ")}.`;
    renderLists();
    onMutate();
  });

  regAddBtn.addEventListener("click", () => {
    const res = store.addDiscoveryRegistry(regInput.value);
    if (!res.ok) {
      regFeedback.className = "feedback error";
      regFeedback.textContent = res.message;
      return;
    }
    regInput.value = "";
    regFeedback.className = "feedback ok";
    regFeedback.textContent = `Added ${res.url}.`;
    renderLists();
    onMutate();
  });

  const footer = el("div", "dialog-buttons");
  const closeBtn = el("button", "btn primary", "Done");
  closeBtn.type = "button";
  closeBtn.dataset.test = "trust-manager-close";
  closeBtn.addEventListener("click", () => {
    if (dialog.open) dialog.close();
    dialog.remove();
  });
  dialog.addEventListener("close", () => dialog.remove());
  footer.append(closeBtn);

  renderLists();
  dialog.append(heading, intro, pubHeading, pubList, importHeading, policyArea, importRow, importFeedback, regHeading, regList, regForm, regFeedback, footer);
  host.append(dialog);
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "");
}
