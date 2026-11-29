/** Everything the studio holds while a publisher works. Nothing here is saved between visits. */
import { markRaw, reactive, watch } from "vue";
import type { FingerprintResult } from "@rimp/fingerprint";
import { check, newDraft, type Checked, type Draft, type VideoInfo } from "@rimp/authoring";

export interface LoadedVideo extends VideoInfo {
  /** A local address for the chosen file. The file itself goes nowhere. */
  url: string;
  name: string;
}

export const store = reactive({
  draft: newDraft() as Draft,
  video: null as LoadedVideo | null,
  /** Where the editing video is, in milliseconds. */
  timeMs: 0,
  selected: null as number | null,
  tab: "edit" as "edit" | "preview",
  message: "",

  fingerprint: null as FingerprintResult | null,
  fingerprinting: null as { done: number; total: number } | null,
  /** The chosen key file. Its contents are read only at the moment of signing. */
  keyFile: null as File | null,
  kid: "",
  publicKey: "",
  envelope: "",
  /** The manifest that was signed, as text, to tell when the draft has moved on. */
  signedFrom: "",
  registry: "",
  /** Held in memory only, and cleared when the page closes. */
  token: "",
  registered: "",
  busy: "",
});

export function checked(): Checked {
  return check(store.draft, store.video);
}

export function setVideo(video: LoadedVideo | null): void {
  if (store.video) URL.revokeObjectURL(store.video.url);
  store.video = video;
  store.timeMs = 0;
  store.fingerprint = null;
  clearSigned();
}

export function setFingerprint(result: FingerprintResult): void {
  store.fingerprint = markRaw(result);
  clearSigned();
}

export function clearSigned(): void {
  store.envelope = "";
  store.signedFrom = "";
  store.registered = "";
}

// A signature covers one exact manifest. Any change to the draft makes the envelope stale.
watch(
  () => store.draft,
  () => {
    if (store.envelope) clearSigned();
  },
  { deep: true },
);
