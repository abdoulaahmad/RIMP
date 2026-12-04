<div align="center">

# RIMP

**Resilient Interactive Media Protocol**

Turn buttons, links, and commands drawn inside a video into real clickable actions — and **automatically put them back** after the video has been downloaded, re-encoded, trimmed, padded, and sent through a messaging app.

[**▶ Live Player Demo**](https://rimp-demo.vercel.app) · [**⟳ Stripped-Copy Recovery Demo**](https://rimp-demo.vercel.app/recover.html) · [**✎ Authoring Studio**](https://rimp-studio.vercel.app) · [**Specification (v0.2)**](spec/rimp-0.2.md) · [**MCP Server**](packages/mcp/README.md)

</div>

<br />

![Animated walkthrough of RIMP: 1. Pause a video to click verified buttons and copy commands; 2. Share through chat apps where metadata is stripped and frames are trimmed, shrunk, and letterboxed; 3. Recover clickable buttons from 12 local frame fingerprints alone.](docs/images/hero.gif)

---

## What is RIMP?

A tutorial video shows a command to run, a documentation button, or a chapter jump. To the viewer, it is only pixels — they pause, squint, and retype it by hand.

Attaching custom metadata *inside* an MP4 file does not survive the real world: the moment someone forwards the video through WhatsApp, Telegram, Slack, or a social feed, every custom track is stripped, the picture is re-encoded or letterboxed, and clips are trimmed. **The video arrives; the interactivity does not.**

**RIMP keeps interactivity *beside* the video instead of inside it, and recovers it from what the frames look like:**

| Approach | Clickable in player? | Survives re-encoding & chat apps? | Survives trimming & black bars? | Cryptographically verified? |
| :--- | :---: | :---: | :---: | :---: |
| **Ordinary MP4 video** | No (pixels only) | — | — | — |
| **Custom MP4 tracks / player embeds** | Yes | **No** (metadata stripped) | **No** | Rarely |
| **RIMP** | **Yes** | **Yes** (matched by frame hashes) | **Yes** (time + geometry aligned) | **Yes** (Ed25519 + host trust policy) |

---

## Try it live in 30 seconds

No installation needed — everything runs in your browser:

| Interactive Sandbox | What to try |
| :--- | :--- |
| **[1. Watch & click the trailer ↗](https://rimp-demo.vercel.app)** | Play the ordinary MP4 trailer and press **Pause** during any scene: click to open a verified link, copy `npm install @rimp/web`, read an info card, or jump back to `0:00`. |
| **[2. Watch stripped copies recover ↗](https://rimp-demo.vercel.app/recover.html)** | Four bare video files with **no manifest attached**: one shrunk to `426×240` and missing its first `3.3 s`, one padded into `640×640` black bars, and an unrelated video that is rightly left alone — plus a file picker to test a video from your own device. |
| **[3. Author your own video ↗](https://rimp-studio.vercel.app)** | Open a local video (never uploaded), drag rectangles over paused frames, test with the real player, fingerprint, sign, and export. |

---

## How it works

1. **A publisher marks what is clickable** — normalized frame coordinates (`x`, `y`, `w`, `h`), start/end times, a label, and a declarative action. That JSON file is the *manifest*.
2. **The publisher signs it** with an Ed25519 key alongside perceptual PDQ fingerprints of the video's frames.
3. **A registry indexes it** by frame fingerprint so stripped copies can find it again.
4. **A viewer's player receiving a bare MP4** computes 12 frame fingerprints locally (`32 bytes` each — the video never leaves the device, and nothing is sent without consent), queries the registry, verifies the publisher's signature, aligns the trimmed timeline and letterbox bars, and places the buttons back where they belong.

```mermaid
flowchart LR
    subgraph Publisher
        V[Original Video] --> F[PDQ Frame Fingerprints]
        M[Manifest: regions, times, actions] --> S[Ed25519 Sign]
        F --> S
    end
    S --> R[(Untrusted Registry)]
    V -. shared, re-encoded, trimmed, padded .-> C[Bare MP4 Copy]
    subgraph Viewer ["Viewer (in browser)"]
        C --> P[RIMP Player]
        P -- "12 × 32-byte hashes (after consent)" --> R
        R -- "signed envelope + reference hashes" --> P
        P --> VFY{Verify sig, match frames & align offset}
        VFY -- verified --> B[Clickable buttons restored]
        VFY -- anything fails --> N[Plays as ordinary video]
    end
```

<details>
<summary><strong>🔌 Embed the player in 6 lines of TypeScript (<code>@rimp/web</code>)</strong> — click to expand</summary>

Attach RIMP to any standard `<video>` element. Give it a signed sidecar directly, or enable perceptual recovery for bare copies:

```ts
import { attachRimp } from "@rimp/web";
import trustPolicy from "./trust-policy.json";

const video = document.querySelector("video")!;

// Option A: Sidecar manifest sits beside the video
const player = attachRimp(video, {
  trustPolicy,
  envelopeUrl: "/trailer.rimp.jws",
});

// Option B: Bare MP4 copy — recover manifest from local frame fingerprints
const recoveredPlayer = attachRimp(video, {
  trustPolicy,
  recover: {
    consent: (registryHost) => askViewerPermission(registryHost),
  },
});

const status = await recoveredPlayer.ready;
// status.state === "active" -> buttons are live when paused!
```

The **host page** controls `trustPolicy` — pinning which publisher domains, Ed25519 public keys, and lookup registries it accepts:

```json
{
  "publishers": {
    "example.org": {
      "keys": [{ "kid": "2026-main", "publicKey": "..." }],
      "registries": ["https://rimp-registry.vercel.app"]
    }
  }
}
```

</details>

<details>
<summary><strong>📄 Inspect a real RIMP manifest (plain JSON — data, never code)</strong> — click to expand</summary>

A manifest contains zero executable scripts or HTML. Every string is rendered via `textContent`, coordinates are fractions of the reference frame (`0..1`), and times are milliseconds:

```json
{
  "version": "0.2",
  "mediaId": "urn:uuid:27301263-55e9-4646-abae-ee3b9e444cee",
  "revision": 1,
  "publisher": "example.org",
  "reference": { "width": 1280, "height": 720, "durationMs": 24000 },
  "expires": "2027-11-28T00:00:00Z",
  "interactions": [
    {
      "id": "copy-install",
      "start": 8000,
      "end": 16000,
      "region": { "x": 0.36, "y": 0.60, "w": 0.28, "h": 0.12 },
      "trigger": "paused",
      "label": "Copy the install command",
      "action": { "type": "copy_text", "text": "npm install @rimp/web" }
    },
    {
      "id": "read-docs",
      "start": 1000,
      "end": 8000,
      "region": { "x": 0.36, "y": 0.60, "w": 0.28, "h": 0.12 },
      "trigger": "paused",
      "label": "Read the docs",
      "action": { "type": "open_url", "url": "https://example.org/" }
    }
  ]
}
```

</details>

<details>
<summary><strong>🔍 Under the hood: How perceptual recovery survives trimming, WhatsApp & black bars</strong> — click to expand</summary>

1. **Black-bar detection & PDQ hashing (`@rimp/fingerprint`)**: Before hashing a frame, RIMP strips added letterbox/pillarbox bars and computes a 256-bit (32-byte) PDQ perceptual hash — bit-exact with Meta's reference implementation.
2. **Coarse candidate lookup (`@rimp/recovery`)**: After viewer consent, 12 frame hashes are sent to the host's configured registry. No video bytes, frames, or filenames ever leave the device.
3. **Cryptographic & geometric proof**: The player verifies the publisher's Ed25519 signature over both the manifest and the full reference fingerprint stream, then aligns the copy's timestamps against the signed reference. If motion caused sparse first-pass matches, a guided second look samples frames where the reference picture is at rest.
4. **Conservative uncertainty & scene-cut refinement**: Hotspots are withheld inside the timing uncertainty margin near cuts so a button never appears on the wrong screen, then narrowed in the background using matching scene boundaries.
5. **Reference-aware placement**: By comparing the received aspect ratio with the signed `reference` dimensions, the player maps hotspots accurately onto padded copies without squeezing originals that already had dark margins of their own.

</details>

---

## What a button can do

| Action | What happens when clicked | Safety guarantee |
| :--- | :--- | :--- |
| `open_url` | Opens an `https://` link | Restricted to the publisher's own domain unless the host allows others; viewer confirms the destination host before opening. |
| `copy_text` | Copies a command, snippet, or code to clipboard | Full text and verified publisher are shown in a confirmation dialog before copying. |
| `show_info` | Displays a plain-text note card | Rendered strictly as plain text (`textContent`), never HTML. |
| `seek` | Jumps to another timestamp in the video | Clamped to the video's timeline (adjusted for any recovered trim offset). |

 Every hotspot is also exposed as a keyboard-navigable button list beneath the video when paused.

---

## Three ways to make a video interactive

### 1. Visual Studio (in the browser)

Open any video in **[RIMP Studio](https://rimp-studio.vercel.app)**, pause where a button appears, drag a rectangle over it, preview with the real `@rimp/web` player, then fingerprint, sign with a local key file, and publish or export. Neither your video nor your private key ever leaves your device.

![The RIMP Studio, with a region drawn over a paused video button and its action settings beside it](docs/images/studio.png)

### 2. Your AI assistant (`@rimp/mcp`)

RIMP ships a local [Model Context Protocol server](packages/mcp/README.md). Point Claude Code or any vision-capable MCP client at a video file — it inspects scene changes, reads frames with coordinate grids, drafts the hotspots, visually checks its own placement, and asks your approval before signing.

```bash
npm run build -w @rimp/mcp
claude mcp add rimp -- node /full/path/to/packages/mcp/dist/rimp-mcp.mjs
```

> *"Make `~/Videos/tutorial.mp4` interactive. I publish as `example.org`. Show me the draft before signing anything."*

Your private key and registry token are passed as file paths; the assistant never sees their secret contents.

### 3. Plain JSON by hand

Write or generate a `.rimp.json` file directly against the [v0.2 specification](spec/rimp-0.2.md) and [conformance fixtures](packages/spec/fixtures).

---

## Trust model: trust nobody by default

A cryptographic signature proves *who* signed a manifest — not that they own the video. RIMP fails closed at every layer:

- **The embedding site decides whom to trust.** A manifest signed by any key not pinned in the host's `trustPolicy` is ignored, however valid its signature.
- **The registry is an untrusted lookup index.** Nothing the registry says is believed on faith; every returned manifest must verify against the publisher's pinned Ed25519 key *and* match the video's own frames at one consistent time offset.
- **Links stay on the publisher's domain** unless the embedding site explicitly widens its policy, and every external action requires viewer confirmation.
- **Safe fallback.** Whenever anything fails — unknown video, stripped CORS headers, ambiguous match, revoked revision, or declined consent — the video simply plays as an ordinary video.

<details>
<summary><strong>🛡️ Threat model Q&A — What if a registry lies, or someone signs another creator's video?</strong> — click to expand</summary>

- **What if the registry swaps in a phishing manifest?**
  Rejected. The player checks the Ed25519 signature over both the manifest and the reference fingerprint stream against the public key pinned by the embedding site.
- **What if a trusted publisher signs their manifest onto a *different* video?**
  Rejected unless the video's actual frames match the signed fingerprint stream (`≥6` matching samples, `≥60%` of usable samples, `>2×` any rival video's support, and offset uncertainty `≤1 s`).
- **What if someone clicks `Enter` by accident when a confirmation dialog opens?**
  `Cancel` always receives initial focus by design, so an accidental keypress never opens a link or overwrites the clipboard.

</details>

---

## How well does it work?

Measured on **96 degraded copies** of eight phone screen recordings across three resolutions (`1080p`, `720p`, `360p`), two bit rates, two frame rates (`15` and `30 fps`), three trim offsets, black-bar padding, and real round-trips through WhatsApp:

| Metric | Measured Result |
| :--- | :--- |
| **Altered copies recognised** | **96 of 96** (100%) |
| **Wrong video accepted** | **0 in 672** negative trials (including 96 between recordings of the same app) |
| **Cross-decoder compatibility** | **60 of 60** recovered across Chrome, Firefox, WebKit & FFmpeg (including all 45 cross-engine pairs) |
| **Timeline accuracy** | Within `±350 ms` immediately; narrowed in background to `±250 ms` median on 66 of 96 copies |
| **Browser recovery speed** | **0.9 – 1.7 s** median on WhatsApp copies; **1.7 – 6.5 s** median on full-size trimmed copies |

<details>
<summary><strong>⏱️ Per-browser speed breakdown (Chrome, Firefox, WebKit)</strong> — click to expand</summary>

Median (and worst) time until hotspots are active, measured one browser at a time on a 2019 13-inch MacBook Pro (quad-core Intel i7) on battery:

| Copy type | Chrome | Firefox | WebKit |
| :--- | :---: | :---: | :---: |
| **Little motion, WhatsApp copy** | `0.9 s` (`1.0`) | `1.0 s` (`1.1`) | `1.1 s` (`1.4`) |
| **Scrolling throughout, WhatsApp copy** | `1.7 s` (`1.7`) | `1.3 s` (`2.4`) | `1.0 s` (`1.2`) |
| **Little motion, trimmed full-size copy** | `1.7 s` (`1.7`) | `2.4 s` (`2.6`) | `4.5 s` (`4.7`) |
| **Scrolling throughout, trimmed full-size copy** | `4.2 s` (`4.2`) | `4.8 s` (`16.6`) | `6.5 s` (`6.5`) |

Scene-boundary fine alignment runs in the background after hotspots are already ready (`1.6 – 9 s` median).

</details>

> [!IMPORTANT]
> **Read these numbers with care.** They come from eight recordings made on one phone, and those same eight recordings were used to choose the thresholds — no unseen held-out set has been run yet. Desktop tutorials with long still screens and ordinary filmed video remain untested, and none of the negative pairs came close to acceptance, so the safety margins have not yet been stressed near their edge. Full provenance for every threshold is documented in [section 12.8 of the specification](spec/rimp-0.2.md).

### Known limits

- **Full-size recovery speed:** Large un-shrunk copies exceed the 2-second target because seeking hidden `<video>` decoders is expensive at high resolution.
- **Closed public registry enrolment:** Publishers on the hosted demo registry are currently added by hand; domain-proof self-enrolment is designed but not yet built.
- **Duplicate registrations:** Registering the same video twice under two separate `mediaId`s causes players to refuse the ambiguous match — publish a new `revision` instead.
- **Unusual crops/off-centre pads:** A cropped or off-centre-padded copy of an original that already contained black margins will place regions inexactly.
- **Not built yet:** On-device caching of recovered manifests, and native browser `<video>` fullscreen overlays (container fullscreen works, as used in `apps/player`).
- **Decoder start-time differences:** Browsers disagree by up to ~280 ms on where some trimmed MP4s begin; each engine recovers accurately for its own timeline, so offsets must not be shared across players.

---

## Run it yourself

Requires **Node.js 22+**.

```bash
npm install

npm run dev           # Demo player & recovery sandbox -> http://localhost:5173
npm run dev:studio    # Visual authoring studio        -> http://localhost:5174
npm run dev:player    # Local video player (PWA)       -> http://localhost:5175
npm run check         # TypeScript, ESLint, and 441 unit tests
npm run test:e2e      # Playwright browser suite (Chrome, Firefox, WebKit)
```

To run a local registry pre-seeded with the demo publisher for end-to-end authoring and recovery:

```bash
REGISTRY_SEED_DEMO=1 REGISTRY_DEV_TOKEN=rimp_local_development_token_only_0000 \
STUDIO_ORIGINS=http://localhost:5174 npm run dev -w @rimp/registry
```

---

## Repository map

| Path | Description |
| :--- | :--- |
| [`spec/rimp-0.2.md`](spec/rimp-0.2.md) | Protocol specification (draft v0.2) |
| [`packages/spec`](packages/spec) | JSON Schema, TypeScript types, and conformance fixtures |
| [`packages/core`](packages/core) | Manifest validation, time scheduling, and action dispatch (zero DOM/network dependencies) |
| [`packages/trust`](packages/trust) | Ed25519 JWS envelopes, host trust policy, URL & clipboard rules |
| [`packages/fingerprint`](packages/fingerprint) | Bit-exact PDQ perceptual frame hashing, letterbox removal, `.rfp` binary format |
| [`packages/recovery`](packages/recovery) | Registry client, coarse & rest-frame alignment, scene-cut refinement, safety checks |
| [`packages/web`](packages/web) | Drop-in HTML `<video>` player overlay, keyboard action bar, and confirmation dialogs |
| [`packages/authoring`](packages/authoring) | Shared draft model & validator used by both Studio and MCP server |
| [`packages/mcp`](packages/mcp) | Model Context Protocol server for AI-assisted video authoring |
| [`services/registry`](services/registry) | Fingerprint lookup & envelope registry over Postgres |
| [`apps/demo`](apps/demo) | Live trailer & stripped-copy recovery demo site |
| [`apps/studio`](apps/studio) | Browser-based visual authoring studio (Vue 3) |
| [`apps/player`](apps/player) | Installable local PWA video player with hotspot timeline, container fullscreen & viewer trust manager |
| [`tools/benchmark`](tools/benchmark) | Variant generator, threshold sweeps, and cross-browser decoder checks |
| [`docs/`](docs/README.md) | Charter, requirements, architecture, [decision log](docs/03-design/decision-log.md), and [sprint records](docs/04-implementation/sprint-plan.md) |

Built with TypeScript, Vue 3 (Studio), Postgres on Neon, and Vercel. Verified by **425 unit tests** and **141 end-to-end browser tests** across Chrome, Firefox, and WebKit.

---

## How the project is run & Status

Documentation precedes code in reviewed phases — planning, requirements, architecture, then sprint-by-sprint implementation — with every design trade-off recorded in [`docs/03-design/decision-log.md`](docs/03-design/decision-log.md) and honest sprint outcomes (including misses and corrections) in [`docs/04-implementation/sprint-plan.md`](docs/04-implementation/sprint-plan.md).

**Status:** Working MVP; draft specification `0.2`. Next milestone: benchmark evaluation on held-out recordings not used during threshold tuning.

## Licence

[MIT](LICENSE). Use it, change it, build on it.
