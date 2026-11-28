/** Styles for the overlay, action list and dialogs. No animation is used (NFR-7). */
export const STYLE_ID = "rimp-styles";

export const CSS = `
.rimp-overlay { position: absolute; pointer-events: none; overflow: hidden; }
.rimp-hotspot {
  position: absolute; box-sizing: border-box; margin: 0; padding: 0;
  pointer-events: auto; cursor: pointer;
  background: rgba(255, 255, 255, 0.12);
  border: 2px solid #ffffff; border-radius: 6px;
  box-shadow: 0 0 0 2px #0b3d91;
  font: inherit;
}
.rimp-hotspot:hover { background: rgba(255, 255, 255, 0.25); }
.rimp-hotspot:focus-visible, .rimp-actions button:focus-visible, .rimp-dialog button:focus-visible {
  outline: 3px solid #ffbf00; outline-offset: 2px;
}
.rimp-hotspot-label {
  position: absolute; left: 0; top: 100%; margin-top: 4px; max-width: 240px;
  padding: 2px 8px; border-radius: 4px;
  background: #0b3d91; color: #ffffff;
  font: 600 13px/1.4 system-ui, sans-serif; white-space: nowrap;
  overflow: hidden; text-overflow: ellipsis;
}
.rimp-hotspot-label.rimp-above { top: auto; bottom: 100%; margin: 0 0 4px; }
.rimp-actions { font: 14px/1.4 system-ui, sans-serif; margin: 8px 0 0; }
.rimp-actions[hidden] { display: none; }
.rimp-status { margin: 0 0 6px; }
.rimp-actions ul { list-style: none; display: flex; flex-wrap: wrap; gap: 8px; margin: 0; padding: 0; }
.rimp-actions button, .rimp-dialog button {
  font: 600 14px/1.2 system-ui, sans-serif; padding: 8px 14px; border-radius: 6px;
  border: 1px solid #0b3d91; background: #ffffff; color: #0b3d91; cursor: pointer;
}
.rimp-dialog button.rimp-primary { background: #0b3d91; color: #ffffff; }
.rimp-dialog {
  max-width: min(520px, calc(100vw - 32px)); box-sizing: border-box;
  border: 1px solid #5a6472; border-radius: 10px; padding: 20px;
  background: #ffffff; color: #111827; font: 15px/1.5 system-ui, sans-serif;
}
.rimp-dialog::backdrop { background: rgba(0, 0, 0, 0.5); }
.rimp-dialog h2 { margin: 0 0 12px; font-size: 18px; }
.rimp-dialog dl { margin: 0 0 12px; }
.rimp-dialog dt { font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; color: #4b5563; }
.rimp-dialog dd { margin: 0 0 10px; overflow-wrap: anywhere; }
.rimp-dialog dd.rimp-host { font-size: 20px; font-weight: 700; }
.rimp-dialog .rimp-text {
  margin: 0 0 12px; padding: 10px; max-height: 40vh; overflow: auto;
  background: #f3f4f6; border-radius: 6px; white-space: pre-wrap; overflow-wrap: anywhere;
}
.rimp-dialog pre.rimp-text { font: 13px/1.5 ui-monospace, Menlo, monospace; }
.rimp-dialog .rimp-buttons { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; }
`;

export function ensureStyles(doc: Document): void {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement("style");
  style.id = STYLE_ID;
  style.textContent = CSS;
  doc.head.appendChild(style);
}
