# RIMP: Resilient Interactive Media Protocol

RIMP is a proposed open interaction layer for existing video and image formats. It attaches clickable regions and time intervals to media, and aims to recover those interactions, signed by their publisher, after a platform strips the file's metadata.

**Status:** implementation started. Planning, Requirements and Design were approved on 2026-11-28, and the feasibility spike has reported. Milestones M1 to M4 and the first part of M5 are built: a player that shows a manifest's hotspots over a paused video, only when the manifest is signed by a publisher key the page trusts; and fingerprinting of video frames in the browser. A registry that stores and finds them is deployed at https://rimp-registry.vercel.app (holding nothing yet), and the demo page is at https://rimp-demo.vercel.app. Recovery of a stripped video's manifest works end to end and can be tried at https://rimp-demo.vercel.app/recover.html. On eight real phone recordings it accepts 43 of 48 copies and has never accepted a wrong one, but it is slow on recordings that scroll: 4 to 25 seconds, against a target of 2; recordings with little motion take 1 to 5 seconds.

## Running it

Needs Node.js 22 or later.

```
npm install
npm run dev        # the demo, at http://localhost:5173
npm run check      # type check, lint and unit tests
npm run test:e2e   # browser tests; uses the installed Chrome
```

| Path | Contents |
| --- | --- |
| `packages/spec` | Manifest schema, types and conformance fixtures |
| `packages/core` | Validation, scheduling and action dispatch; no DOM or network |
| `packages/trust` | Signed envelopes, the trust policy, link and clipboard rules, revision memory |
| `packages/fingerprint` | PDQ, black-bar removal, the fingerprint block, frame sampling in the browser |
| `packages/web` | The player for an HTML video element |
| `spec` | The protocol specification |
| `packages/recovery` | The player's registry client |
| `services/registry` | The registry: HTTP interface over Postgres |
| `apps/demo` | Demo page with a generated trailer |
| `tools` | Scripts that generate the fixtures and the trailer, register it, and resolve a video file |
| `neon.ts` | Neon project configuration |
| `spike` | The throwaway feasibility measurement (M0) |

## Where to start

| If you want to know | Read |
| --- | --- |
| How the project is run and what phase it is in | [docs/README.md](docs/README.md) |
| Why the project exists and what the MVP covers | [docs/01-planning/project-charter.md](docs/01-planning/project-charter.md) |
| What the protocol requires of any implementation | [spec/rimp-0.2.md](spec/rimp-0.2.md) |
| Exactly what the MVP must do | [docs/02-requirements/srs.md](docs/02-requirements/srs.md) |
| How it is put together | [docs/03-design/architecture.md](docs/03-design/architecture.md) |
| Why each major choice was made | [docs/03-design/decision-log.md](docs/03-design/decision-log.md) |
| What gets built, in what order | [docs/04-implementation/development-plan.md](docs/04-implementation/development-plan.md) |

The source whitepaper (draft 0.1) and its marked-up revision (0.2) are kept outside this repository; the documents here supersede them for the MVP.
