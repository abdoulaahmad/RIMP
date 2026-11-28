import { attachRimp } from "@rimp/web";
import trustPolicy from "./trust-policy.json";

const video = document.querySelector<HTMLVideoElement>("#trailer")!;
const status = document.querySelector<HTMLElement>("#status")!;

// The host decides whom to trust. This page trusts one publisher key, and the
// player ignores any manifest that key did not sign.
const player = attachRimp(video, { trustPolicy, envelopeUrl: "/trailer.rimp.jws" });

void player.ready.then((result) => {
  status.dataset.state = result.state;
  status.textContent =
    result.state === "active"
      ? `Interactions loaded: ${result.manifest.interactions.length}, signed by ${result.manifest.publisher}.`
      : `No interactions for this video (${result.reason}). It plays as usual.`;
});
