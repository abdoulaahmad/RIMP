# Project documentation and SDLC process

This project follows a phased software development life cycle (SDLC) with a review gate between phases. Work inside the Implementation phase is iterative: one milestone at a time, each with its own tests.

Last updated: 2026-11-28

## Phases, documents and status

| # | Phase | Purpose | Documents | Status |
| --- | --- | --- | --- | --- |
| 1 | Planning | Agree why, what and for whom | [Project charter](01-planning/project-charter.md), [Risk register](01-planning/risk-register.md) | Approved 2026-11-28 |
| 2 | Requirements | State what the MVP must do, testably | [Software requirements specification](02-requirements/srs.md) | Approved 2026-11-28 |
| 3 | Design | Decide how it is built | [Architecture](03-design/architecture.md), [Data model](03-design/data-model.md), [API specification](03-design/api-spec.md), [Security design](03-design/security-design.md), [Decision log](03-design/decision-log.md), [Design review record](03-design/design-review-2026-11-28.md), [Spike report](03-design/spike-report-2026-11-28.md) | Approved 2026-11-28 |
| 4 | Implementation | Build it, milestone by milestone | [Development plan](04-implementation/development-plan.md), [Sprint plan](04-implementation/sprint-plan.md) | M1 to M4 built; M5 built except the cache and the 2-second speed target; M6 (studio) built, not deployed; assisted authoring by MCP built (sprint 10); sprint 8 (benchmark, part 1) in progress; sprints 1 to 7 and 10 awaiting review |
| 5 | Testing | Show the requirements are met | [Test plan](05-testing/test-plan.md) | Plan drafted; M1 tests automated |
| 6 | Deployment | Release it | [Deployment plan](06-deployment/deployment-plan.md) | Registry (empty) and demo site deployed to production on 2026-11-28 |
| 7 | Maintenance | Keep it running | Runbook and support notes | To be written before the first public release |

## Review gates

A phase is complete when its exit condition is met and the project owner has approved its documents.

| Gate | Exit condition |
| --- | --- |
| Planning → Requirements | Charter approved: goals, scope, out-of-scope list and success criteria agreed |
| Requirements → Design | SRS approved: every requirement has an ID, a priority and an acceptance check |
| Design → Implementation | Design documents approved, and the feasibility spike (development plan, M0) has reported |
| Implementation → Testing | Per milestone: code merged, unit tests passing, requirement IDs covered |
| Testing → Deployment | Test plan executed; benchmark report written; no open failure against a "Must" requirement |
| Deployment → Maintenance | Demo live; runbook written; rollback tried once |

The feasibility spike is the one deliberate exception to phase order. It is a throwaway measurement, run during Design, because its result can change the design.

## Working rules

- **Requirements have IDs.** Functional requirements are `FR-n`, non-functional are `NFR-n`. Design sections, tests and commits refer to them.
- **Decisions are recorded.** A choice that would be expensive to reverse gets an entry in the decision log, with the alternatives considered.
- **Documents change with the code.** A change that alters behaviour updates the relevant document in the same change.
- **Status is stated plainly.** Each document carries a status line: Draft, Approved, or Superseded.
- **Nothing is claimed that has not been measured.** Performance and accuracy figures are targets until the benchmark report exists.

## Document conventions

Every document starts with a title, a one-line purpose, and a table giving its status, version and date. Version numbers start at 0.1 and move to 1.0 on approval.
