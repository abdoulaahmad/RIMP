/** The studio's interface. Components are render functions; see decision D24. */
import { defineComponent, h, onBeforeUnmount, onMounted, ref, watch, type VNode } from "vue";
import { LIMITS } from "@rimp/spec";
import { attachRimp, type RimpPlayer } from "@rimp/web";
import {
  ACTION_NAMES,
  ACTION_TYPES,
  buildManifest,
  clock,
  draftFromManifest,
  fileStem,
  formatSeconds,
  inTimeOrder,
  manifestInEnvelope,
  newDraft,
  parseSeconds,
  setLabel,
  trustPolicyEntry,
  type DraftInteraction,
  type Fault,
} from "@rimp/authoring";
import { Cancelled, fingerprint, generateKeyFile, publicKeyOf, register, sign } from "./publish.ts";
import { Stage } from "./stage.ts";
import { checked, clearSigned, setFingerprint, setVideo, store } from "./store.ts";

const value = (e: Event) => (e.target as HTMLInputElement).value;

/** A labelled field, with the fault for it shown underneath when there is one. */
function field(label: string, control: VNode, fault?: string | null, note?: string): VNode {
  return h("label", { class: ["field", { bad: !!fault }] }, [
    h("span", { class: "field-label" }, label),
    control,
    note ? h("span", { class: "field-note" }, note) : null,
    fault ? h("span", { class: "field-fault", role: "alert" }, fault) : null,
  ]);
}

function save(name: string, content: BlobPart, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function openVideo(file: File): void {
  const url = URL.createObjectURL(file);
  const probe = document.createElement("video");
  probe.preload = "metadata";
  probe.onloadedmetadata = () => {
    if (!(probe.videoWidth > 0) || !Number.isFinite(probe.duration)) {
      URL.revokeObjectURL(url);
      store.message = "That file has no picture this browser can play.";
      return;
    }
    setVideo({ url, name: file.name, width: probe.videoWidth, height: probe.videoHeight, durationMs: Math.round(probe.duration * 1000) });
    store.message = "";
  };
  probe.onerror = () => {
    URL.revokeObjectURL(url);
    store.message = "That file could not be opened as a video.";
  };
  probe.src = url;
}

async function openManifest(file: File): Promise<void> {
  const text = await file.text();
  let source: unknown;
  let fromEnvelope = false;
  try {
    source = JSON.parse(text);
  } catch {
    source = manifestInEnvelope(text);
    fromEnvelope = true;
  }
  const draft = draftFromManifest(source);
  if (!draft) {
    store.message = "That file is not a manifest or an envelope this studio can read.";
    return;
  }
  // An envelope is already published under its revision; what is edited now is the next one.
  if (fromEnvelope) draft.revision = Math.min(draft.revision + 1, LIMITS.maxRevision);
  store.draft = draft;
  store.selected = null;
  clearSigned();
  store.message = fromEnvelope ? `Opened revision ${draft.revision - 1}. Changes will be published as revision ${draft.revision}.` : "Manifest opened.";
}

const faultFor = (fault: Fault | null, key: number | null, name: string): string | null => (fault && fault.key === key && fault.field === name ? fault.message : null);

const InteractionForm = defineComponent({
  name: "InteractionForm",
  props: { interaction: { type: Object as () => DraftInteraction, required: true } },
  setup(props) {
    return () => {
      const i = props.interaction;
      const result = checked();
      const fault = result.ok ? null : result.fault;
      const f = (name: string) => faultFor(fault, i.key, name);
      // A fault on a part of the form with no field of its own is shown at the top.
      const known = ["label", "id", "start", "end", "action.url", "action.text", "action.title", "action.body", "action.to"];
      const other = fault && fault.key === i.key && !known.includes(fault.field) ? fault.message : null;
      const time = (name: "start" | "end", label: string) =>
        h("div", { class: "time-row" }, [
          field(
            label,
            h("input", {
              type: "text",
              inputmode: "decimal",
              "data-test": `${name}`,
              value: formatSeconds(i[name]),
              onChange: (e: Event) => {
                const ms = parseSeconds(value(e));
                if (ms !== null) i[name] = ms;
                else (e.target as HTMLInputElement).value = formatSeconds(i[name]);
              },
            }),
            f(name),
            "seconds",
          ),
          h("button", { type: "button", "data-test": `${name}-here`, onClick: () => (i[name] = store.timeMs) }, name === "start" ? "Starts here" : "Ends here"),
        ]);
      const action: VNode[] =
        i.type === "open_url"
          ? [field("Link", h("input", { type: "url", "data-test": "url", placeholder: "https://", value: i.url, maxlength: LIMITS.urlLength, onInput: (e: Event) => (i.url = value(e)) }), f("action.url"), "Must be https, on the publisher's own domain unless the host allows others.")]
          : i.type === "copy_text"
            ? [field("Text to copy", h("textarea", { rows: 3, "data-test": "text", value: i.text, maxlength: LIMITS.textLength, onInput: (e: Event) => (i.text = value(e)) }), f("action.text"), `Up to ${LIMITS.textLength} characters.`)]
            : i.type === "show_info"
              ? [
                  field("Title", h("input", { type: "text", "data-test": "title", value: i.title, maxlength: LIMITS.titleLength, onInput: (e: Event) => (i.title = value(e)) }), f("action.title"), `Up to ${LIMITS.titleLength} characters.`),
                  field("Text", h("textarea", { rows: 4, "data-test": "body", value: i.body, maxlength: LIMITS.bodyLength, onInput: (e: Event) => (i.body = value(e)) }), f("action.body"), `Up to ${LIMITS.bodyLength} characters. Shown as plain text.`),
                ]
              : [
                  h("div", { class: "time-row" }, [
                    field(
                      "Jump to",
                      h("input", {
                        type: "text",
                        inputmode: "decimal",
                        "data-test": "to",
                        value: formatSeconds(i.to),
                        onChange: (e: Event) => {
                          const ms = parseSeconds(value(e));
                          if (ms !== null) i.to = ms;
                          else (e.target as HTMLInputElement).value = formatSeconds(i.to);
                        },
                      }),
                      f("action.to"),
                      "seconds",
                    ),
                    h("button", { type: "button", onClick: () => (i.to = store.timeMs) }, "To here"),
                  ]),
                ];
      return h("form", { class: "panel interaction-form", "data-test": "interaction-form", onSubmit: (e: Event) => e.preventDefault() }, [
        h("h2", "Selected button"),
        other ? h("p", { class: "field-fault", role: "alert" }, other) : null,
        field("Label", h("input", { type: "text", "data-test": "label", value: i.label, maxlength: LIMITS.labelLength, onInput: (e: Event) => setLabel(store.draft, i, value(e)) }), f("label"), `What the viewer sees and hears. Up to ${LIMITS.labelLength} characters.`),
        time("start", "Appears at"),
        time("end", "Gone at"),
        field(
          "When clicked",
          h(
            "select",
            { "data-test": "type", value: i.type, onChange: (e: Event) => (i.type = value(e) as DraftInteraction["type"]) },
            ACTION_TYPES.map((t) => h("option", { value: t, selected: t === i.type }, ACTION_NAMES[t])),
          ),
        ),
        ...action,
        h("details", [
          h("summary", "More"),
          field(
            "ID",
            h("input", {
              type: "text",
              "data-test": "id",
              value: i.id,
              maxlength: LIMITS.idLength,
              onInput: (e: Event) => {
                i.id = value(e);
                i.idFollowsLabel = false;
              },
            }),
            f("id"),
            "Names this button inside the manifest. Made from the label unless you type one.",
          ),
          h("p", { class: "field-note" }, `Region: left ${(i.region.x * 100).toFixed(1)}%, top ${(i.region.y * 100).toFixed(1)}%, ${(i.region.w * 100).toFixed(1)}% wide, ${(i.region.h * 100).toFixed(1)}% tall.`),
        ]),
        h(
          "button",
          {
            type: "button",
            class: "danger",
            "data-test": "delete",
            onClick: () => {
              store.draft.interactions = store.draft.interactions.filter((x) => x !== i);
              store.selected = null;
            },
          },
          "Delete this button",
        ),
      ]);
    };
  },
});

function interactionList(): VNode {
  const result = checked();
  const faultKey = result.ok ? null : result.fault.key;
  const items = inTimeOrder(store.draft.interactions);
  return h("section", { class: "panel" }, [
    h("h2", `Buttons (${items.length} of ${LIMITS.interactions})`),
    items.length === 0
      ? h("p", { class: "field-note" }, "None yet.")
      : h(
          "ol",
          { class: "interaction-list", "data-test": "interaction-list" },
          items.map((i) =>
            h("li", { key: i.key }, [
              h(
                "button",
                { type: "button", class: { current: i.key === store.selected, bad: i.key === faultKey }, "aria-pressed": i.key === store.selected, onClick: () => (store.selected = i.key) },
                [h("span", { class: "when" }, `${clock(i.start)} to ${clock(i.end)}`), h("span", i.label || "(no label)"), i.key === faultKey ? h("span", { class: "flag" }, "needs attention") : null],
              ),
            ]),
          ),
        ),
  ]);
}

function settings(): VNode {
  const d = store.draft;
  const result = checked();
  const fault = result.ok ? null : result.fault;
  const f = (name: string) => faultFor(fault, null, name);
  return h("section", { class: "panel" }, [
    h("h2", "Manifest"),
    field("Publisher's domain", h("input", { type: "text", "data-test": "publisher", placeholder: "example.org", value: d.publisher, maxlength: LIMITS.publisherLength, spellcheck: false, onInput: (e: Event) => (d.publisher = value(e)) }), f("publisher"), "The domain you sign as. Links to it need no extra permission."),
    field("Expires on", h("input", { type: "date", "data-test": "expires", value: d.expires, onInput: (e: Event) => (d.expires = value(e)) }), f("expires"), "After this day players stop showing these buttons."),
    field(
      "Revision",
      h("input", { type: "number", "data-test": "revision", min: 1, max: LIMITS.maxRevision, step: 1, value: d.revision, onChange: (e: Event) => (d.revision = Math.round(Number(value(e))) || 1) }),
      f("revision"),
      "Players never go back to a lower revision of the same video.",
    ),
    h("p", { class: "field-note", "data-test": "media-id" }, `Media ID: ${d.mediaId}`),
    fault && fault.key === null && !["publisher", "expires", "revision", "video"].includes(fault.field) ? h("p", { class: "field-fault", role: "alert" }, fault.message) : null,
  ]);
}

/** The real player on the draft, so a preview is what a viewer gets. */
const Preview = defineComponent({
  name: "Preview",
  setup() {
    const video = ref<HTMLVideoElement | null>(null);
    const state = ref("");
    let player: RimpPlayer | null = null;
    const attach = () => {
      player?.destroy();
      player = null;
      const result = checked();
      if (!video.value) return;
      if (!result.ok) {
        state.value = `Nothing to preview yet: ${result.fault.message}`;
        return;
      }
      // Unsigned on purpose: this is the author's own draft, on the author's own device.
      player = attachRimp(video.value, { allowUnsigned: true, manifest: buildManifest(store.draft, store.video) });
      void player.ready.then((s) => (state.value = s.state === "active" ? "Pause the video to see the buttons, as a viewer would." : `The player shows nothing: ${s.reason}.`));
    };
    onMounted(attach);
    watch(() => [store.draft, store.video], attach, { deep: true });
    onBeforeUnmount(() => player?.destroy());
    return () =>
      h("div", { class: "stage" }, [
        h("div", { class: "screen preview" }, [h("video", { ref: video, src: store.video?.url, controls: true, playsinline: true, "data-test": "preview-video" })]),
        h("p", { class: "hint", "data-test": "preview-state" }, state.value),
      ]);
  },
});

let cancelFingerprint = false;

async function runFingerprint(): Promise<void> {
  if (!store.video) return;
  cancelFingerprint = false;
  store.fingerprinting = { done: 0, total: 1 };
  try {
    setFingerprint(await fingerprint(store.video.url, (done, total) => (store.fingerprinting = { done, total }), () => cancelFingerprint));
    store.message = "";
  } catch (e) {
    if (!(e instanceof Cancelled)) store.message = `The video could not be fingerprinted: ${e instanceof Error ? e.message : "unknown error"}`;
  } finally {
    store.fingerprinting = null;
  }
}

async function chooseKey(file: File | undefined): Promise<void> {
  store.keyFile = null;
  store.publicKey = "";
  clearSigned();
  if (!file) return;
  try {
    store.publicKey = await publicKeyOf(file);
    store.keyFile = file;
    store.message = "";
  } catch (e) {
    store.message = e instanceof Error ? e.message : "The key file could not be read.";
  }
}

async function runSign(): Promise<void> {
  const result = checked();
  if (!result.ok || !store.fingerprint || !store.keyFile) return;
  store.busy = "sign";
  try {
    // The key file is read now, used, and let go.
    const signed = await sign(result.manifest, store.fingerprint.block, store.keyFile, store.kid.trim());
    store.envelope = signed.envelope;
    store.publicKey = signed.publicKey;
    store.signedFrom = JSON.stringify(result.manifest);
    store.registered = "";
    store.message = "";
  } catch (e) {
    store.message = e instanceof Error ? e.message : "Signing failed.";
  } finally {
    store.busy = "";
  }
}

async function runRegister(): Promise<void> {
  if (!store.envelope || !store.fingerprint) return;
  store.busy = "register";
  store.registered = "";
  try {
    const result = await register(store.registry, store.token, store.envelope, store.fingerprint.block);
    if (result.ok) {
      store.registered = `Registered revision ${store.draft.revision} with ${store.registry.trim().replace(/\/+$/, "")}.`;
      store.message = "";
    } else store.message = result.message;
  } finally {
    store.busy = "";
  }
}

async function makeKey(): Promise<void> {
  try {
    const made = await generateKeyFile();
    save("rimp-private-key.jwk", made.privateJwk, "application/json");
    store.message = `A new key was saved to your downloads as rimp-private-key.jwk. Keep it private and backed up; the studio has not kept a copy. Choose that file below to sign with it. Its public key is ${made.publicKey}`;
  } catch {
    store.message = "This browser cannot make an Ed25519 key.";
  }
}

function step(n: number, title: string, done: boolean, body: (VNode | null)[]): VNode {
  return h("li", { class: ["step", { done }] }, [h("h3", [h("span", { class: "step-n" }, done ? "✓" : String(n)), title]), ...body]);
}

function publish(): VNode {
  const result = checked();
  const fp = store.fingerprint;
  const progress = store.fingerprinting;
  const stem = store.video ? fileStem(store.video.name) : "video";
  const canSign = result.ok && !!fp && !!store.keyFile && /^[A-Za-z0-9._-]{1,64}$/.test(store.kid.trim());
  const whySign = !result.ok ? result.fault.message : !fp ? "Fingerprint the video first." : !store.keyFile ? "Choose your key file." : !canSign ? "Give the key's ID: letters, digits, dots, hyphens or underscores." : "";
  return h("section", { class: "panel publish" }, [
    h("h2", "Publish"),
    h("ol", { class: "steps" }, [
      step(1, "Fingerprint the video", !!fp, [
        h("p", { class: "field-note" }, "Lets a player recognise a copy of this video that arrives without its manifest. Worked out here in your browser; the video is not uploaded."),
        progress
          ? h("div", { class: "row" }, [
              h("progress", { max: progress.total, value: progress.done, "aria-label": "Fingerprinting" }),
              h("span", `${progress.done} of ${progress.total} frames`),
              h("button", { type: "button", onClick: () => (cancelFingerprint = true) }, "Cancel"),
            ])
          : h("button", { type: "button", "data-test": "fingerprint", disabled: !store.video, onClick: () => void runFingerprint() }, fp ? "Fingerprint again" : "Fingerprint"),
        fp
          ? h(
              "p",
              { class: "result", "data-test": "fingerprint-result" },
              `${fp.records.length} frames described in ${(fp.timing.totalMs / 1000).toFixed(1)} s. ` +
                `${Math.round((1 - fp.coverage.uncovered) * 100)}% of the video is covered` +
                (fp.discarded > 0 ? `; ${fp.discarded} frames were too plain to use (blank or nearly blank).` : "."),
            )
          : null,
      ]),
      step(2, "Sign", !!store.envelope, [
        h("p", { class: "field-note" }, "Your private key is read from the file at the moment of signing. It is not stored and is not sent anywhere."),
        field("Private key file", h("input", { type: "file", accept: ".jwk,.json,application/json", "data-test": "key-file", onChange: (e: Event) => void chooseKey((e.target as HTMLInputElement).files?.[0]) })),
        field("Key ID", h("input", { type: "text", "data-test": "kid", placeholder: "for example main-2026", value: store.kid, spellcheck: false, onInput: (e: Event) => ((store.kid = value(e)), clearSigned()) }), null, "The name hosts and the registry know this key by."),
        h("div", { class: "row" }, [
          h("button", { type: "button", class: "primary", "data-test": "sign", disabled: !canSign || store.busy !== "", onClick: () => void runSign() }, "Sign"),
          h("button", { type: "button", onClick: () => void makeKey() }, "Make a new key…"),
        ]),
        !canSign ? h("p", { class: "field-note", "data-test": "sign-why" }, whySign) : null,
        store.envelope ? h("p", { class: "result", "data-test": "signed" }, `Signed revision ${store.draft.revision} as ${store.draft.publisher.trim().toLowerCase()} with key ${store.kid.trim()}, and checked.`) : null,
      ]),
      step(3, "Register", !!store.registered, [
        h("p", { class: "field-note" }, "A registry lets players find this manifest from the video alone. Your token is used for this request and is forgotten when you close the page."),
        field("Registry address", h("input", { type: "url", "data-test": "registry", placeholder: "https://", value: store.registry, spellcheck: false, onInput: (e: Event) => (store.registry = value(e)) })),
        field("Publisher token", h("input", { type: "password", "data-test": "token", autocomplete: "off", value: store.token, onInput: (e: Event) => (store.token = value(e)) })),
        h("button", { type: "button", class: "primary", "data-test": "register", disabled: !store.envelope || !store.registry.trim() || !store.token.trim() || store.busy !== "", onClick: () => void runRegister() }, "Register"),
        store.registered ? h("p", { class: "result", "data-test": "registered" }, store.registered) : null,
      ]),
      step(4, "Files and trust", false, [
        h("p", { class: "field-note" }, "For hosting the manifest yourself beside the video, and for telling a site that embeds your video to trust your key."),
        h("div", { class: "row" }, [
          h("button", { type: "button", "data-test": "save-manifest", disabled: !result.ok, onClick: () => result.ok && save(`${stem}.rimp.json`, JSON.stringify(result.manifest, null, 2) + "\n", "application/json") }, "Save manifest"),
          h("button", { type: "button", "data-test": "save-envelope", disabled: !store.envelope, onClick: () => save(`${stem}.rimp.jws`, store.envelope + "\n", "application/jose") }, "Save envelope"),
          h("button", { type: "button", "data-test": "save-fingerprint", disabled: !fp, onClick: () => fp && save(`${stem}.rfp`, fp.block, "application/octet-stream") }, "Save fingerprint"),
        ]),
        store.envelope && store.publicKey
          ? h("div", [
              h("p", { class: "field-note" }, "Trust policy entry for a host:"),
              h("pre", { class: "policy", "data-test": "policy" }, trustPolicyEntry(store.draft.publisher.trim().toLowerCase(), store.kid.trim(), store.publicKey, store.registered ? store.registry.trim().replace(/\/+$/, "") : "")),
            ])
          : null,
      ]),
    ]),
  ]);
}

export const App = defineComponent({
  name: "App",
  setup() {
    const leaving = (e: BeforeUnloadEvent) => {
      if (store.draft.interactions.length > 0) e.preventDefault();
    };
    onMounted(() => window.addEventListener("beforeunload", leaving));
    onBeforeUnmount(() => window.removeEventListener("beforeunload", leaving));
    return () => {
      const selected = store.draft.interactions.find((i) => i.key === store.selected);
      return h("div", { class: "studio" }, [
        h("header", { class: "top" }, [
          h("h1", "RIMP Studio"),
          h("label", { class: "file-button" }, [
            "Open video…",
            h("input", { type: "file", accept: "video/*", "data-test": "video-file", onChange: (e: Event) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) openVideo(f); } }),
          ]),
          h("label", { class: "file-button" }, [
            "Open manifest or envelope…",
            h("input", { type: "file", accept: ".json,.jws,application/json", "data-test": "manifest-file", onChange: (e: Event) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) void openManifest(f); } }),
          ]),
          h(
            "button",
            {
              type: "button",
              onClick: () => {
                if (store.draft.interactions.length === 0 || window.confirm("Start a new manifest? The buttons you have drawn will be lost.")) {
                  store.draft = newDraft();
                  store.selected = null;
                  clearSigned();
                }
              },
            },
            "New manifest",
          ),
          store.video ? h("span", { class: "video-name", "data-test": "video-name" }, `${store.video.name}, ${store.video.width} × ${store.video.height}, ${clock(store.video.durationMs)}`) : null,
        ]),
        store.message ? h("p", { class: "message", role: "status", "data-test": "message" }, store.message) : null,
        h("main", { class: "work" }, [
          h("div", { class: "left" }, [
            h("div", { class: "tabs", role: "tablist" }, [
              h("button", { type: "button", role: "tab", "aria-selected": store.tab === "edit", "data-test": "tab-edit", onClick: () => (store.tab = "edit") }, "Edit"),
              h("button", { type: "button", role: "tab", "aria-selected": store.tab === "preview", "data-test": "tab-preview", disabled: !store.video, onClick: () => (store.tab = "preview") }, "Preview as a viewer"),
            ]),
            store.tab === "edit" || !store.video ? h(Stage) : h(Preview),
            publish(),
          ]),
          h("div", { class: "right" }, [interactionList(), selected ? h(InteractionForm, { key: selected.key, interaction: selected }) : null, settings()]),
        ]),
      ]);
    };
  },
});
