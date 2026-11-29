// Brings the corpus list up to date with the recordings on disk, and assigns
// any new recording to a part (S8-1, S8-2).   node tools/benchmark/corpus.mjs
//
// The list is benchmark/corpus.json: names and labels only, no video.
// A recording, once assigned, is never moved.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { probe } from "../lib/video.mjs";
import { groupOf, motionOf, originalFiles, path, readCorpus, referenceOf, writeCorpus } from "./lib.mjs";

const RULE = [
  "The split is by group, never by copy. A group is one application: recordings named <application>__<what> share a group, since they are each other's hard negatives. A recording with no such name is a group of its own. Every copy of a recording goes where the recording goes.",
  "The eight recordings in hand before the split was made (2026-11-28) are all in the tuning part: they had been looked at many times and helped choose the starting values.",
  "A new group goes to the held-out part if that keeps the held-out share of its kind (device and motion of its first recording) at or below one third, counting it; otherwise to tuning. New groups are taken in the order of the SHA-256 of their names, so the order they arrive in or are listed in does not matter within a batch.",
  "A new recording that belongs to a group already assigned joins that group's part.",
  "Assignments are never changed afterwards.",
].join(" ");

const corpus = readCorpus();
corpus.rule = RULE;
const known = new Map(corpus.recordings.map((r) => [r.id, r]));
const idOf = (file) => file.replace(/\.[^.]+$/, "");
const hash = (s) => createHash("sha256").update(s).digest("hex");

// Platform copies are paired with originals by length, as in the spike.
const pairs = existsSync(path("out/platform-results.json")) ? JSON.parse(readFileSync(path("out/platform-results.json"), "utf8")) : [];

const fresh = [];
for (const file of originalFiles()) {
  const id = idOf(file);
  if (known.has(id)) continue;
  const info = probe(path(`clips/originals/${file}`));
  const motion = motionOf((await referenceOf(id, file)).filter((r) => r.quality >= 50));
  fresh.push({ id, file, group: groupOf(id), device: info.height > info.width ? "phone" : "desktop", width: info.width, height: info.height, durationMs: info.durationMs, ...motion });
}

const kindOf = (r) => `${r.device}/${r.motion}`;
const groups = new Map();
for (const r of fresh) groups.set(r.group, [...(groups.get(r.group) ?? []), r]);
const partOfGroup = new Map(corpus.recordings.map((r) => [r.group, r.part]));
const first = corpus.recordings.length === 0;

for (const group of [...groups.keys()].sort((a, b) => hash(a).localeCompare(hash(b)))) {
  const members = groups.get(group);
  let part = partOfGroup.get(group);
  if (!part) {
    if (first) part = "tuning";
    else {
      const kind = kindOf(members[0]);
      const ofKind = corpus.recordings.filter((r) => kindOf(r) === kind);
      const held = ofKind.filter((r) => r.part === "held-out").length;
      part = (held + members.length) * 3 <= ofKind.length + members.length ? "held-out" : "tuning";
    }
    partOfGroup.set(group, part);
  }
  for (const r of members) {
    corpus.recordings.push({ ...r, part, added: new Date().toISOString().slice(0, 10), platformCopies: {} });
    console.log(`added ${r.id}: ${kindOf(r)}, group ${group}, ${part}`);
  }
}

// Platform copies named by the spike's pairing, for recordings that have none listed yet.
for (const r of corpus.recordings) {
  for (const p of pairs) if (p.by_duration === r.id && !r.platformCopies[p.platform]) r.platformCopies[p.platform] = p.file;
}

corpus.recordings.sort((a, b) => a.id.localeCompare(b.id));
writeCorpus(corpus);
const count = (part) => corpus.recordings.filter((r) => r.part === part).length;
console.log(`${corpus.recordings.length} recordings: ${count("tuning")} tuning, ${count("held-out")} held out`);
