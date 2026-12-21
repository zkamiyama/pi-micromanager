# ADR 0024 — Separate incident evidence from workflow control

Studio records bounded operational metadata locally. The Orchestrator remains the authority for transitions, permissions and report delivery. Opening Diagnostics never runs a scheduler tick or retries a job.

## Collection

The recorder accepts fixed event types, numeric measurements, known source locations and hashed references. It projects records again when reading rotated files. Write failures increment a counter and leave workflow control alone. The crash monitor observes uncaught exceptions without suppressing process termination.

A worker opens existing SQLite files read-only and projects recent records into a versioned snapshot. It skips unsafe links and reports unreadable sources. Independent database reads can straddle a transition. A pending delivery, an approval on disabled automation or a ready task on an old revision is a lead for investigation. None proves a fault.

## Disclosure and repair

The owner can save a local ZIP or inspect a smaller excerpt. Only an explicit confirmation can consume the current, short-lived server preview. The server binds the planner and payload, ignores client replacement data and consumes the ticket before calling the provider. A failed call requires a new preview.

The planner has a single structured response format. Studio renders its diagnosis as text. Drafting a repair copies suggestions into an empty composer for review. The existing planning, launch and approval boundaries still apply. No provider fallback, remote telemetry service or automatic repair is introduced.
