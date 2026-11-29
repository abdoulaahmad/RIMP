# Risk register

Purpose: list what could stop the MVP from meeting its goals, and what is done about each.

| Status | Version | Date |
| --- | --- | --- |
| Draft | 0.1 | 2026-11-28 |

Likelihood and impact are judgements, not measurements. Review this register at every phase gate.

| ID | Risk | Likelihood | Impact | Response | Trigger to act |
| --- | --- | --- | --- | --- | --- |
| R1 | Frame fingerprints cannot tell apart different screen recordings of the same application | Medium | High | Feasibility spike (M0) before design is frozen; audio fingerprints held as the fallback | Spike shows similar clips matching each other |
| R2 | Long static screens leave too few distinct frames to recognise a clip | Medium | Medium | Quality filter, extra samples at scene changes, fail closed | Spike shows low timeline coverage |
| R3 | The browser cannot read frames of the video (no CORS headers, or protected playback) | Medium | High | MVP demo controls its own media host; document the limit; extension considered later | A target host lacks CORS headers |
| R4 | Our PDQ implementation differs from the reference, so hashes do not match | Medium | High | Verify against the reference test vectors before any other fingerprint work. **Closed in sprint 2:** 36 images match the reference bit for bit, and the test stays in the suite | Any vector mismatch |
| R5 | Browser decoding differs between browsers, so the same video hashes differently | Low | Medium | Cross-browser check in the spike; thresholds calibrated across browsers. **Sprint 2:** on the trailer, Chrome, Firefox and WebKit are each a median of 6 bits from the reference, worst 14. Real recordings not yet compared across browsers | Hash distance between browsers near the match threshold |
| R6 | A patent covers part of the approach | Unknown | High | No clearance done; treat the MVP as a research demo; seek advice before wider release | Before public release beyond a demo |
| R7 | C2PA already covers the recovery mechanism, weakening the case for a separate format | High | Medium | State RIMP's contribution narrowly; evaluate a C2PA assertion after the MVP | Reviewer or partner raises it |
| R8 | Vercel or Neon limits or costs do not fit the registry | Low | Medium | Stateless functions and standard Postgres keep the service portable | A limit is hit in load testing |
| R9 | A publisher's private key is lost or stolen | Low | High | Key stays on the author's machine; key rotation and revocation in the registry | Any suspected exposure |
| R10 | The schedule slips; one developer, uncertain research | High | Medium | Milestones are independently demonstrable; scope is cut before quality | A milestone overruns by more than half its estimate |
| R12 | Sampling frames by seeking a hidden video element is too slow to recover within 2 seconds | Medium | Medium | Measure in the spike; reduce sample count; move to a WebCodecs decoder path if needed. **Sprint 2:** 12 samples took 0.3 to 1.1 seconds on the trailer. **Sprint 5: the risk has materialised.** On real phone recordings recovery took 2 to 7 seconds, and 4 to 32 seconds when a second look was needed | Median recovery over 2 seconds in M5 |
| R11 | Copied text is used to trick a viewer into running a command | Low | High | Full text shown before copying; control characters removed; trusted publishers only | Any report of abuse |
