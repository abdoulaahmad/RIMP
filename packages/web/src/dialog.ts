/**
 * Confirmation and information dialogs (FR-6). Every piece of manifest text
 * is set with textContent, never as HTML (FR-8).
 */
import type { ConfirmRequest } from "@rimp/core";

interface DialogSpec {
  heading: string;
  /** Label and value pairs; `emphasis` marks the value to make most prominent. */
  facts: { term: string; value: string; emphasis?: boolean }[];
  /** A block of text shown in full. */
  block?: { text: string; code: boolean };
  /** The confirming button. Omitted for a dialog that can only be closed. */
  confirmLabel?: string;
  closeLabel: string;
}

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string, text?: string) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

let counter = 0;

function show(host: HTMLElement, spec: DialogSpec): Promise<boolean> {
  const doc = host.ownerDocument;
  const dialog = el(doc, "dialog", "rimp-dialog");
  const headingId = `rimp-dialog-${++counter}`;
  dialog.setAttribute("aria-labelledby", headingId);

  const heading = el(doc, "h2", undefined, spec.heading);
  heading.id = headingId;
  dialog.append(heading);

  if (spec.block) dialog.append(el(doc, spec.block.code ? "pre" : "p", "rimp-text", spec.block.text));

  if (spec.facts.length > 0) {
    const list = el(doc, "dl");
    for (const fact of spec.facts) {
      list.append(el(doc, "dt", undefined, fact.term), el(doc, "dd", fact.emphasis ? "rimp-host" : undefined, fact.value));
    }
    dialog.append(list);
  }

  const buttons = el(doc, "div", "rimp-buttons");
  const close = el(doc, "button", undefined, spec.closeLabel);
  close.type = "button";
  // The safe choice comes first and takes focus, so a stray Enter never confirms.
  close.autofocus = true;
  buttons.append(close);
  let confirm: HTMLButtonElement | undefined;
  if (spec.confirmLabel) {
    confirm = el(doc, "button", "rimp-primary", spec.confirmLabel);
    confirm.type = "button";
    buttons.append(confirm);
  }
  dialog.append(buttons);
  host.append(dialog);

  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (value: boolean) => {
      if (settled) return;
      settled = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve(value);
    };
    close.addEventListener("click", () => finish(false));
    confirm?.addEventListener("click", () => finish(true));
    dialog.addEventListener("close", () => finish(false)); // Escape, or closed by the page
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
    close.focus();
  });
}

export function confirmDialog(host: HTMLElement, request: ConfirmRequest): Promise<boolean> {
  if (request.kind === "open_url") {
    return show(host, {
      heading: "Open this link?",
      facts: [
        { term: "Destination", value: request.host, emphasis: true },
        { term: "Full address", value: request.url },
        { term: "Added to this video by", value: request.publisher },
      ],
      confirmLabel: "Open link",
      closeLabel: "Cancel",
    });
  }
  return show(host, {
    heading: "Copy this text?",
    block: { text: request.text, code: true },
    facts: [{ term: "Added to this video by", value: request.publisher }],
    confirmLabel: "Copy",
    closeLabel: "Cancel",
  });
}

export async function infoDialog(host: HTMLElement, title: string, body: string, publisher: string): Promise<void> {
  await show(host, {
    heading: title,
    block: { text: body, code: false },
    facts: [{ term: "Added to this video by", value: publisher }],
    closeLabel: "Close",
  });
}
