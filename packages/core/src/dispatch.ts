/**
 * Action dispatch (FR-5, FR-6). This module decides what must be confirmed
 * and in what order things happen; the host supplies the handlers that touch
 * the screen, the clipboard and the video.
 */
import type { Action, Interaction, Manifest } from "@rimp/spec";

export type ConfirmRequest =
  | { kind: "open_url"; url: string; host: string; publisher: string }
  | { kind: "copy_text"; text: string; publisher: string };

export interface ActionHandlers {
  /** Show the request in full and resolve true only on a deliberate confirmation. */
  confirm(request: ConfirmRequest): Promise<boolean>;
  openUrl(url: string): void | Promise<void>;
  copyText(text: string): void | Promise<void>;
  showInfo(title: string, body: string, publisher: string): void | Promise<void>;
  seek(timeMs: number): void | Promise<void>;
}

/**
 * A policy may replace the action with a safer form of it, for example text
 * with unsafe characters removed. What the viewer is shown and what is then
 * done both use the replacement, so the two cannot differ.
 */
export type PolicyDecision = { allowed: true; action?: Action } | { allowed: false; reason: string };

/**
 * A rule applied before any action runs. The trust package supplies the real
 * one (link domains, clipboard rules). The default allows everything the
 * validator already accepted.
 */
export type ActionPolicy = (action: Action, manifest: Manifest) => PolicyDecision;

export const allowAll: ActionPolicy = () => ({ allowed: true });

export type DispatchResult =
  | { outcome: "done" }
  | { outcome: "cancelled" }
  | { outcome: "blocked"; reason: string };

export async function dispatchAction(
  manifest: Manifest,
  interaction: Interaction,
  handlers: ActionHandlers,
  policy: ActionPolicy = allowAll,
): Promise<DispatchResult> {
  const decision = policy(interaction.action, manifest);
  if (!decision.allowed) return { outcome: "blocked", reason: decision.reason };
  const action = decision.action ?? interaction.action;

  switch (action.type) {
    case "open_url": {
      const host = new URL(action.url).hostname;
      const ok = await handlers.confirm({ kind: "open_url", url: action.url, host, publisher: manifest.publisher });
      if (!ok) return { outcome: "cancelled" };
      await handlers.openUrl(action.url);
      return { outcome: "done" };
    }
    case "copy_text": {
      const ok = await handlers.confirm({ kind: "copy_text", text: action.text, publisher: manifest.publisher });
      if (!ok) return { outcome: "cancelled" };
      await handlers.copyText(action.text);
      return { outcome: "done" };
    }
    case "show_info":
      await handlers.showInfo(action.title, action.body, manifest.publisher);
      return { outcome: "done" };
    case "seek":
      // No confirmation: a seek has no effect outside the player (decision D14).
      await handlers.seek(action.to);
      return { outcome: "done" };
  }
}
