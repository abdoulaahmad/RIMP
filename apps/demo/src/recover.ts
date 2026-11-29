import { attachRimp, type RimpStatus } from "@rimp/web";
import pinned from "./trust-policy.json";

// The registry is part of the host's trust policy: this page decides which one may be asked.
const registry: string = import.meta.env.VITE_REGISTRY ?? (import.meta.env.DEV ? "http://localhost:8787" : "https://rimp-registry.vercel.app");
const trustPolicy = {
  ...pinned,
  publishers: Object.fromEntries(Object.entries(pinned.publishers).map(([domain, entry]) => [domain, { ...entry, registries: [registry] }])),
};

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function report(id: string, status: RimpStatus) {
  const el = $(`${id}-status`);
  el.dataset.state = status.state;
  if (status.state === "inactive") {
    el.textContent = `No interactions: ${status.reason}. The video plays as usual.`;
  } else if (status.recovered) {
    const r = status.recovered;
    const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
    el.textContent =
      `Recovered ${status.manifest.interactions.length} interactions, signed by ${status.manifest.publisher}. ` +
      `This copy starts ${seconds(r.offsetMs)} into the original (known to within ±${seconds(r.uncertaintyMs)}); ` +
      `${r.support} of ${r.samples} frames matched; took ${seconds(r.timing.totalMs)}.`;
  } else {
    el.textContent = `Interactions loaded: ${status.manifest.interactions.length}, signed by ${status.manifest.publisher}.`;
  }
}

// One answer covers every video on the page, and is remembered for the visit.
let answer: Promise<boolean> | undefined;
function consent(asked: string): Promise<boolean> {
  answer ??= new Promise<boolean>((resolve) => {
    const saved = sessionStorage.getItem("rimp-demo-consent");
    if (saved) return resolve(saved === "yes");
    $("consent-registry").textContent = new URL(asked).host;
    const box = $("consent");
    box.hidden = false;
    const settle = (ok: boolean) => {
      sessionStorage.setItem("rimp-demo-consent", ok ? "yes" : "no");
      box.hidden = true;
      resolve(ok);
    };
    $("consent-yes").addEventListener("click", () => settle(true), { once: true });
    $("consent-no").addEventListener("click", () => settle(false), { once: true });
  });
  return answer;
}

void attachRimp($<HTMLVideoElement>("original"), { trustPolicy, envelopeUrl: "/trailer.rimp.jws" }).ready.then((s) => report("original", s));

for (const id of ["clip-a", "clip-b", "clip-c"]) {
  const video = $<HTMLVideoElement>(id);
  const start = () => {
    const player = attachRimp(video, { trustPolicy, recover: { consent } });
    // Reported twice: when hotspots are in place, and again once the timing has been narrowed.
    void player.ready.then((s) => (report(id, s), player.refined)).then((s) => report(id, s));
  };
  if (video.readyState >= 1) start();
  else video.addEventListener("loadedmetadata", start, { once: true });
}
