import { attachRimp } from "@rimp/web";

const video = document.querySelector<HTMLVideoElement>("#trailer")!;
const status = document.querySelector<HTMLElement>("#status")!;

const player = attachRimp(video, { manifestUrl: "/trailer.rimp.json" });

void player.ready.then((result) => {
  status.dataset.state = result.state;
  status.textContent =
    result.state === "active"
      ? `Interactions loaded: ${result.manifest.interactions.length}, published by ${result.manifest.publisher}.`
      : `No interactions for this video (${result.reason}). It plays as usual.`;
});
