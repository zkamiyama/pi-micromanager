# 0048. Require a destination for chat orders

Global chat used to pick the only registered project. Adding a repository to a fresh workspace could therefore turn an unrelated chat order into work in that repository.

The editor keeps the owner's choice with the conversation and host instance. A successful creation selects the returned ID only if it matches the requested ID. The host must list that ID before the editor enables submission. A plain chat order cannot borrow the editor's selection. Coding can submit a registered ID named by the same owner in the current conversation. The worker checks the ID against the current message or, for a reference, up to six earlier owner turns in the latest 32 entries. A supplied ID that fails validation stops the order. With no ID on a direct order, the server requires a unique registered root for the local conversation folder. An inferred ID not grounded in owner words can only serve as an assertion of that exact verified folder match. Scratch conversations have no folder binding.

The owner can request local YOLO for one graph. For a direct order this requires a structured decision and a matching YOLO quote in the current order. The launch profile incorporates the permission choice without changing project preferences. Direct orders omit unreviewed memory hints. The ordinary goal editor retains its preview checks.

The plugin contributes its dispatch instructions to ordinary Coding turns too. An unqualified publication ban therefore affected unrelated Git requests. Scope the ban to Micromanager dispatch. A separate Git request from the owner is not a DAG launch, a continuation of a failed dispatch or an acceptance of a pending launch proposal. The host and repository still decide whether that action is permitted. This adds no publication tool or permission. Dispatch, completion events and YOLO cannot authorize a push.

The host checks every proposed task against the destination and checks reviewed tasks again at launch. Workspace-wide routing remains available from the separate workspace editor.

The Lean model assumes verified folder matches and faithful choice IDs. It proves destination isolation for arbitrary task lists. The conformance test compares 72 examples with the host predicates. Chromium tests exercise the boundary where Pi supplies the conversation location and the owner selects or creates a project.


## Project chat and contextual acceptance

The ordinary composer keeps a project-labelled switch beside DAG. It uses the owner's existing versioned `goal.yolo` operation, never a second preference or global grant. The settings of the conversation and local device determine the folder. The first activity report may not yet exist. A move, new connection, project-list change or different conversation invalidates the lookup. The ordinary switch rechecks the binding before a write, including when a repository is rebound without changing its ID. Unknown or scratch locations require a visible choice. Losing a response never asserts the requested mode. The default Coding path reads the saved profile at the host; a one-graph review request is still more restrictive than an enabled preference.

Coding may propose one named project instead of requiring the owner to retype it. [ADR 0055](0055-structured-order-intent.md) replaces the former English/Japanese reply grammar. Coding identifies an immediate order or an unchanged acceptance in the owner's language. The worker and server check independently:

- Latest typed person input, one matching live submission, no intervening reset or pending input. Never treat a queued reply placed by a generation task as consent to the answer that placed it.
- On acceptance, the immediately preceding committed final assistant answer to that same person in this conversation. At dispatch the answer must be at most 60 minutes old and the reply at most 30 minutes old. The reply must not predate the answer or be in the future. No tool output, thoughts, widget, digest or other people's messages as confirmation evidence.
- The entire owner reply, a verbatim anchor in the visible proposal, a project ID in that anchor, and evidence there for a one-off mode. A mismatched or stale approval cannot become a folder order.
- Reconstruct the goal from the reply and the complete visible answer. Never replace it with model context. Resolve a unique registered destination, reject conflicting explicit destinations, and never fall back to another folder. The same owner/session/conversation/entry request ID fences duplicates, including conflicting requests. Automatic-start consent and independent QC still apply. There is no retrospective processing of old answers.

`order-turn.test.ts` exercises provenance and freshness. `inspector.browser.mjs` uses scripted language decisions with real Roam, Chromium, owner storage and Planner admission. The Lean adapter checks 256 combinations of abstract acceptance predicates. It does not prove natural language classification, message visibility on a particular client or absence of all timing races.


### A proposal after a long investigation or worker restart

A long investigation can move the original input outside the 32-entry transcript window. An idle worker can exit while the owner reads the answer. Previously a fresh reply could then lose its delivery evidence, and an answer more than 30 minutes old failed even without a restart. Both produced `missing_offer`. Allow an hour for the verified proposal while bounding the age of the actual approval separately. Neither reloading nor restarting resets either clock. This does not extend Studio plan tickets.

On the main conversation's `onYield`, replace one row in the session worker's `latest-answer` table with the conversation ID, generation task ID and at most 32 opaque submission IDs. An ineligible yield records no input IDs. Do not copy any text, recipient, project, mode or consent. This write precedes settlement and is **not** delivery evidence by itself. Only a new owner turn can initiate a check; opening the session does nothing.

At dispatch, require the recorded submissions to have settled as inputs, in order, to the exact same committed answer. Read only those entries' authors from the same conversation. The first must be a person and every person must be the current owner. Same-session subagent messages co-delivered in the run add no authority and no text. Missing records, mixed people, other sessions, plugin inputs and report-only runs fail this check. A compaction during the investigation may precede the fresh offer, but never separate it from its acceptance. Never infer delivery from adjacent transcript entries alone, even for short runs. Missing observations (including answers predating installation), storage errors, uncommitted answers, mismatches and expiry stop acceptance before Home. Do not backfill or scan for older proposals. Direct orders do not consult this table.

The Roam test harness exercises 17 tool rounds, a 40-minute-old Markdown proposal, a reload and a fresh worker on the same store. A scripted acceptance reaches a stub Studio exactly once. A subsequent reply cannot reuse the old proposal and a 61-minute-old proposal is rejected. This exercises the public SDK and simulated message times, not a real provider or production dispatch.

### Recognize an explicit continuation without a magic noun

An owner may refer to a concrete multi-agent job by its handoff rather than name a graph. The classifier must judge the whole request, not an isolated quotation. References carry earlier work, not permission. The host does not require a particular task noun, concurrency phrase, script, punctuation or proposal format. Direct orders and acceptances are distinct structured decisions. No failed acceptance is retried or reinterpreted.
