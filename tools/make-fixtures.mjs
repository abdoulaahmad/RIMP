// Writes the conformance fixtures in packages/spec/fixtures.
// Run: node tools/make-fixtures.mjs
// Each fixture states what a conforming parser must do with it.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";

const root = new URL("../packages/spec/fixtures/", import.meta.url);

const base = () => ({
  version: "0.2",
  mediaId: "urn:uuid:3f6c1c1e-0000-4000-8000-000000000000",
  revision: 1,
  publisher: "example.org",
  reference: { width: 1920, height: 1080, durationMs: 28000 },
  expires: "2099-01-01T00:00:00Z",
  interactions: [
    {
      id: "download-sdk",
      start: 12000,
      end: 18000,
      region: { x: 0.35, y: 0.7, w: 0.3, h: 0.1 },
      trigger: "paused",
      label: "Download SDK",
      action: { type: "open_url", url: "https://example.org/download" },
    },
  ],
});

const edit = (fn) => {
  const m = base();
  fn(m);
  return m;
};
const first = (fn) => edit((m) => fn(m.interactions[0]));

const valid = {
  "minimal": ["One open_url interaction", base(), ["download-sdk"], []],
  "empty-interactions": [
    "An empty list is valid; it is how a publisher withdraws earlier revisions",
    edit((m) => (m.interactions = [])), [], []],
  "all-actions": [
    "All four action types",
    edit((m) => {
      const i = m.interactions[0];
      m.interactions = [
        i,
        { ...i, id: "copy", action: { type: "copy_text", text: "npm install example\n" } },
        { ...i, id: "info", action: { type: "show_info", title: "About", body: "Line one\nLine two" } },
        { ...i, id: "restart", action: { type: "seek", to: 0 } },
      ];
    }), ["download-sdk", "copy", "info", "restart"], []],
  "unknown-minor-and-fields": [
    "A later minor version with fields this version does not know: accepted, unknown fields ignored",
    edit((m) => {
      m.version = "0.9";
      m.future = { anything: true };
      m.interactions[0].style = "pulse";
      m.interactions[0].action.target = "new-window";
    }), ["download-sdk"], []],
  "unknown-action-skipped": [
    "An interaction with an unknown action type is skipped; the rest are kept",
    edit((m) => m.interactions.push({ ...m.interactions[0], id: "buy", action: { type: "purchase", sku: "A1" } })),
    ["download-sdk"], ["buy"]],
  "unknown-trigger-skipped": [
    "An interaction with an unknown trigger is skipped; the rest are kept",
    edit((m) => m.interactions.push({ ...m.interactions[0], id: "hover", trigger: "hover" })),
    ["download-sdk"], ["hover"]],
  "region-full-frame": [
    "A region covering the whole frame",
    first((i) => (i.region = { x: 0, y: 0, w: 1, h: 1 })), ["download-sdk"], []],
  "interval-whole-video": [
    "An interval from 0 to the full duration",
    first((i) => { i.start = 0; i.end = 28000; }), ["download-sdk"], []],
  "label-80-characters": [
    "A label of exactly 80 characters",
    first((i) => (i.label = "L".repeat(80))), ["download-sdk"], []],
  "expired": [
    "An expiry in the past is structurally valid. Whether a manifest is used is decided at playback, not at parsing",
    edit((m) => (m.expires = "2001-01-01T00:00:00Z")), ["download-sdk"], []],
};

const invalid = {
  "unknown-major": ["Unknown major version: the manifest is ignored", edit((m) => (m.version = "1.0")), "unsupported_version"],
  "unknown-major-other-shape": [
    "Unknown major version with a different shape is still reported as unsupported, not as invalid",
    { version: "2.0", items: [] }, "unsupported_version"],
  "version-malformed": ["Version is not major.minor", edit((m) => (m.version = "0.2.1")), "invalid"],
  "not-an-object": ["Top level is an array", [], "invalid"],
  "missing-expires": ["expires is required", edit((m) => delete m.expires), "invalid"],
  "expires-not-utc": ["expires must be UTC with a Z suffix", edit((m) => (m.expires = "2099-01-01T00:00:00+01:00")), "invalid"],
  "expires-impossible-date": ["expires must be a real date", edit((m) => (m.expires = "2099-02-30T00:00:00Z")), "invalid"],
  "media-id-not-urn": ["mediaId must be a UUID URN", edit((m) => (m.mediaId = "3f6c1c1e-0000-4000-8000-000000000000")), "invalid"],
  "revision-zero": ["revision starts at 1", edit((m) => (m.revision = 0)), "invalid"],
  "revision-fraction": ["revision must be an integer", edit((m) => (m.revision = 1.5)), "invalid"],
  "publisher-with-scheme": ["publisher is a bare domain", edit((m) => (m.publisher = "https://example.org")), "invalid"],
  "publisher-uppercase": ["publisher is lower case", edit((m) => (m.publisher = "Example.org")), "invalid"],
  "duration-zero": ["durationMs must be positive", edit((m) => (m.reference.durationMs = 0)), "invalid"],
  "interactions-not-array": ["interactions must be a list", edit((m) => (m.interactions = {})), "invalid"],
  "too-many-interactions": [
    "More than 200 interactions",
    edit((m) => {
      const i = m.interactions[0];
      m.interactions = Array.from({ length: 201 }, (_, n) => ({ ...i, id: `i${n}` }));
    }), "too_many_interactions"],
  "duplicate-id": ["Interaction ids must be unique", edit((m) => m.interactions.push({ ...m.interactions[0] })), "duplicate_id"],
  "duplicate-id-with-skipped": [
    "Ids must be unique even when one of the pair would be skipped",
    edit((m) => m.interactions.push({ ...m.interactions[0], trigger: "hover" })), "duplicate_id"],
  "id-with-space": ["id uses a restricted character set", first((i) => (i.id = "download sdk")), "invalid"],
  "start-equals-end": ["An interval must not be empty", first((i) => (i.end = i.start)), "invalid"],
  "start-after-end": ["start must be before end", first((i) => { i.start = 18000; i.end = 12000; }), "invalid"],
  "start-negative": ["start must not be negative", first((i) => (i.start = -1)), "invalid"],
  "start-fraction": ["Times are integer milliseconds", first((i) => (i.start = 12000.5)), "invalid"],
  "end-after-duration": ["end must not pass the end of the video", first((i) => (i.end = 28001)), "invalid"],
  "region-outside-right": ["x + w must not exceed 1", first((i) => (i.region = { x: 0.8, y: 0.7, w: 0.3, h: 0.1 })), "invalid"],
  "region-outside-bottom": ["y + h must not exceed 1", first((i) => (i.region = { x: 0.1, y: 0.95, w: 0.3, h: 0.1 })), "invalid"],
  "region-zero-width": ["A region must have area", first((i) => (i.region.w = 0)), "invalid"],
  "region-negative": ["Region values must not be negative", first((i) => (i.region.x = -0.1)), "invalid"],
  "region-string": ["Region values are numbers", first((i) => (i.region.x = "0.35")), "invalid"],
  "label-too-long": ["label is at most 80 characters", first((i) => (i.label = "L".repeat(81))), "invalid"],
  "label-empty": ["label must not be empty", first((i) => (i.label = "")), "invalid"],
  "label-control-character": ["label must not contain control characters", first((i) => (i.label = "Down\u0007load")), "invalid"],
  "label-not-string": ["label must be a string", first((i) => (i.label = 5)), "invalid"],
  "action-missing": ["action is required", first((i) => delete i.action), "invalid"],
  "url-http": ["open_url must be https", first((i) => (i.action.url = "http://example.org/download")), "invalid"],
  "url-javascript": ["open_url must be https", first((i) => (i.action.url = "javascript:alert(1)")), "invalid"],
  "url-relative": ["open_url must be absolute", first((i) => (i.action.url = "/download")), "invalid"],
  "url-with-credentials": [
    "open_url must not carry a user name or password, which can disguise the destination",
    first((i) => (i.action.url = "https://example.org@evil.test/")), "invalid"],
  "url-missing": ["open_url needs a url", first((i) => (i.action = { type: "open_url" })), "invalid"],
  "copy-text-empty": ["copy_text needs text", first((i) => (i.action = { type: "copy_text", text: "" })), "invalid"],
  "copy-text-control-character": [
    "copy_text must not contain control characters other than tab and newline",
    first((i) => (i.action = { type: "copy_text", text: "ls\u001b[2K" })), "invalid"],
  "show-info-missing-body": ["show_info needs a body", first((i) => (i.action = { type: "show_info", title: "About" })), "invalid"],
  "seek-past-end": ["seek must land inside the video", first((i) => (i.action = { type: "seek", to: 28000 })), "invalid"],
  "seek-negative": ["seek must not be negative", first((i) => (i.action = { type: "seek", to: -1 })), "invalid"],
};

const texts = {
  "not-json": ["The text is not JSON", "{ version: 0.2 }", "not_json"],
  "too-deep": ["Nesting deeper than 8 levels", `{"a":`.repeat(9) + "1" + "}".repeat(9), "too_deep"],
  "too-large": ["Larger than 256 KB", JSON.stringify({ ...base(), padding: "x".repeat(256 * 1024) }), "too_large"],
};

for (const dir of ["valid", "invalid"]) {
  rmSync(new URL(dir, root), { recursive: true, force: true });
  mkdirSync(new URL(dir, root), { recursive: true });
}
const write = (dir, name, obj) =>
  writeFileSync(new URL(`${dir}/${name}.json`, root), JSON.stringify(obj, null, 2) + "\n");

for (const [name, [description, manifest, interactions, skipped]] of Object.entries(valid))
  write("valid", name, { description, manifest, expect: { accepted: true, interactions, skipped } });
for (const [name, [description, manifest, code]] of Object.entries(invalid))
  write("invalid", name, { description, manifest, expect: { accepted: false, code } });
for (const [name, [description, text, code]] of Object.entries(texts))
  write("invalid", name, { description, text, expect: { accepted: false, code } });

console.log(Object.keys(valid).length, "valid,", Object.keys(invalid).length + Object.keys(texts).length, "invalid");
