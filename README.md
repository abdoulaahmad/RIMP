# RIMP

**Resilient Interactive Media Protocol.** Make the buttons in a video clickable, and keep them clickable after the video has been downloaded, re-encoded, trimmed and passed around.

[Live demo](https://rimp-demo.vercel.app) · [Recovery demo](https://rimp-demo.vercel.app/recover.html) · [Studio](https://rimp-studio.vercel.app) · [Specification](spec/rimp-0.2.md)

![A paused video with two clickable buttons drawn over it](docs/images/player.png)

## The problem

A tutorial video shows a button, a link, a command to type. To the viewer it is only pixels: they pause, squint, and retype it by hand.

You can attach metadata to a video to say "this rectangle is a link". But the moment the file goes through a messaging app or a social platform, that metadata is stripped. The video arrives; the interactivity does not.

## What RIMP does

RIMP keeps the interactivity **beside** the video instead of inside it, and finds it again from what the video *looks like*.

1. **A publisher marks what is clickable**: a rectangle, a time interval, a label and an action. That is the *manifest*.
2. **The publisher signs it**, together with a fingerprint of the video's frames.
3. **A registry stores it**, indexed by fingerprint.
4. **A player that receives a bare copy** of the video computes a few fingerprints, asks the registry what it is, checks the signature, lines the copy up against the original, and puts the buttons back in the right place at the right time.

```mermaid
flowchart LR
    subgraph Publisher
        V[Video] --> F[Fingerprint]
        M[Manifest: regions, times, actions] --> S[Sign]
        F --> S
    end
    S --> R[(Registry)]
    V -. shared, re-encoded, trimmed .-> C[A copy with no metadata]
    subgraph Viewer
        C --> P[Player]
        P -- a few fingerprints --> R
        R -- signed manifest --> P
        P --> B[Buttons, in place]
    end
```

The video file never leaves the viewer's device. Only fingerprints are sent, 32 bytes each, and only after the viewer agrees.

## Try it

| | |
| --- | --- |
| **[Watch the demo](https://rimp-demo.vercel.app)** | Pause the trailer and the buttons appear |
| **[See recovery work](https://rimp-demo.vercel.app/recover.html)** | Four copies of one video: trimmed, shrunk, padded with black bars, and an unrelated one that is correctly left alone. Or choose a video of your own |
| **[Author your own](https://rimp-studio.vercel.app)** | Open a video, draw the buttons, sign and publish, in the browser |

## What a button can do

| Action | What happens |
| --- | --- |
| `open_url` | Opens a link, after the viewer confirms it |
| `copy_text` | Copies text to the clipboard: a command, a code, an address |
| `show_info` | Shows a title and a few sentences |
| `seek` | Jumps to another moment in the video |

A manifest is data, never code. A player runs nothing from it and shows every string as plain text.

## Three ways to make a video interactive

### 1. The studio

Draw rectangles over the paused picture, set when each one is active, preview with the real player, then fingerprint, sign and publish. The video and your private key stay on your device.

![The studio, with a region drawn over a button and its settings beside it](docs/images/studio.png)

### 2. Your AI assistant

RIMP ships a [Model Context Protocol server](packages/mcp). Your own assistant looks at frames of your video, proposes the buttons, checks its own placement, and shows you a draft. You approve what gets signed.

```
npm run build -w @rimp/mcp
claude mcp add rimp -- node /full/path/to/packages/mcp/dist/rimp-mcp.mjs
```

> *"Make ~/Videos/tutorial.mp4 interactive. I publish as example.org. Show me the draft before signing anything."*

Your key and your registry token are given as file paths. The assistant never sees their contents.

### 3. By hand

A manifest is a small JSON file. See the [specification](spec/rimp-0.2.md) and the [fixtures](packages/spec/fixtures).

## Trust

A signature shows *who* signed a manifest. It does not show that they have any right to the video. So RIMP trusts nobody by default:

- **The site embedding the video decides** whose keys it accepts. A manifest signed by anyone else is ignored, however valid its signature.
- **The registry is a lookup service, not an authority.** Nothing it says is believed; every answer is checked against the publisher's signature and against the video itself.
- **Links are held to the publisher's own domain** unless the embedding site allows others, and the viewer confirms before any link opens.
- **A recovered manifest must prove it belongs to this video**: enough of the copy's frames have to match the signed fingerprint, at one consistent position, or nothing is shown.

When anything fails, the video simply plays as an ordinary video.

## How well does it work?

Measured on 96 copies of eight phone screen recordings: three sizes, two bit rates, two frame rates, three trims, black bars, and a round trip through WhatsApp.

| | Result |
| --- | --- |
| Copies recognised | 96 of 96 |
| Wrong video accepted | 0 in 672 attempts, 96 of them between recordings of the same app |
| Timing | Within ±350 ms at once; narrowed to ±250 ms or better on 66 of 96 |
| Time to recover, real recordings in a browser | About 1 to 2 s for small copies; 2 to 12 s for full-size ones |

**Read these with care.** They come from eight recordings made on one phone, and the same recordings were used to choose the thresholds. No recording has yet been held back as an unseen test. Desktop recordings with long still screens are untested, and so is ordinary filmed video. The wrong videos tried were never close to being accepted, so the safety limits have not been tested near their edge. [Where each number comes from](spec/rimp-0.2.md) is written into the specification, section 12.8.

## Known limits

- **Speed.** Full-size copies miss the 2-second target.
- **The public registry is not open.** A publisher is added by hand; there is no sign-up yet. A design for joining by proving control of a domain is drafted, not built.
- **The same video registered twice** under two manifests cannot be recovered: a player will not choose between them. Publish a new revision instead.
- **Placement on unusual copies.** A copy that is cropped, or padded off-centre, of an original with black margins is placed inexactly.
- **Not built yet:** remembering recovered manifests on the device, and fullscreen.
- **Browsers disagree** about where some trimmed copies start, by up to a few hundred milliseconds. Each recovers correctly for itself.

## Run it yourself

Needs Node.js 22 or later.

```
npm install
npm run dev           # the demo, at http://localhost:5173
npm run dev:studio    # the studio, at http://localhost:5174
npm run check         # type check, lint and unit tests
npm run test:e2e      # browser tests, in the installed Chrome
```

A local registry, with a demo publisher, for trying the whole flow:

```
REGISTRY_SEED_DEMO=1 REGISTRY_DEV_TOKEN=rimp_local_development_token_only_0000 \
STUDIO_ORIGINS=http://localhost:5174 npm run dev -w @rimp/registry
```

## What is in the repository

| Path | Contents |
| --- | --- |
| [`spec`](spec/rimp-0.2.md) | The protocol specification |
| `packages/spec` | Manifest schema, types and conformance fixtures |
| `packages/core` | Validation, scheduling and action dispatch; no DOM, no network |
| `packages/trust` | Signed envelopes, the trust policy, link and clipboard rules |
| `packages/fingerprint` | PDQ frame hashing, bit-exact with Meta's reference; black-bar removal; the fingerprint format |
| `packages/recovery` | Registry client, alignment, and the checks a recovered manifest must pass |
| `packages/web` | The player, for an HTML video element |
| `packages/authoring` | Draft logic shared by the studio and the MCP server |
| [`packages/mcp`](packages/mcp) | The MCP server for authoring with an AI assistant |
| `services/registry` | The registry: an HTTP interface over Postgres |
| `apps/demo` | The demo site |
| `apps/studio` | The authoring studio |
| `tools/benchmark` | The benchmark: corpus, variants, and threshold sweeps |
| [`docs`](docs/README.md) | Charter, requirements, design, decisions, sprint records, test and deployment plans |

Built with TypeScript, Vue for the studio, Postgres on Neon, and Vercel. 425 unit tests and 135 browser tests run in Chrome, Firefox and WebKit.

## How the project is run

Documentation comes before code, in phases with a review at each: planning, requirements, design, then implementation in sprints. Every sprint has a backlog approved before work starts and a record afterwards that says what was not done as plainly as what was. Decisions are logged with their reasons in [`docs/03-design/decision-log.md`](docs/03-design/decision-log.md); the sprint records are in [`docs/04-implementation/sprint-plan.md`](docs/04-implementation/sprint-plan.md).

## Status

A working MVP, not a finished standard. The specification is a draft, version 0.2, and will change. The remaining milestone is the benchmark report on recordings held back from tuning.

No licence has been chosen yet. Until one is added, the code is published for reading and evaluation, and all rights are reserved.
