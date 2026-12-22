# 0037. Keep the owner's decisions intact across callbacks and tabs

When a person returns to Studio, they should find the same work, the edits they left and an accurate account of what ran. Reopening a panel must never repeat a paid operation. A request to cancel can race with a saved result. Report the outcome that actually committed.

This extends [owner expectations](0034-owner-expectations.md), [actions in flight](0035-owner-actions-in-flight.md) and [restarts](0036-owner-intent-across-restarts.md). The tables below describe observable behavior. Each scenario names a way to check it.

## Home and reviews

| What happens | What Studio must do | Evidence |
|---|---|---|
| I start a new conversation and close History before it finishes. | Keep the send and reset controls unavailable for that project. A different project can still send. Restore controls after either outcome. | [OwnerChat](../../formal/OwnerChat.lean), [browser](../../tests/owner-chat.mjs) |
| I lose the response, change threads and check the same request again. | Wait for a pending request. Return its launch facts with the matching ID. Keep old replies, proposals and receipt text out of the new model context. Only a matching full request may share an in-flight result. | [HomeLaunch](../../formal/HomeLaunch.lean), [SQLite](../../formal/home-launch.mjs), [browser](../../tests/launch-regression.mjs) |
| A reply is incomplete or a receipt belongs to another request. | Keep the unresolved ID. Check before retrying. Do not present unverified work as started. | [Launch regression](../../tests/launch-regression.mjs) |
| I send a message, remove an attachment or close a reply by keyboard. | Give focus to the composer or the opening control. A late response must leave focus where I moved it. Expose chat updates as a log. | [Chat](../../tests/owner-chat.mjs), [media](../../tests/media-regression.mjs) |
| Several steps ask the same question. I have drafted a different answer on one. | Show each recipient and conflicting draft before replacement. Recheck every question and draft before sending anything. Reserve the entire group in this tab. | [ReviewContinuity](../../formal/ReviewContinuity.lean), [browser](../../tests/review-continuity.mjs) |
| A question changes after I confirm a group reply. | Recheck each identity at dispatch. Stop at the first uncertain recipient. Distinguish confirmed answers from the one to check and those never sent. Keep unsent drafts editable. | [Shared answer observations](../../formal/review-continuity.mjs) |
| I edit a DAG and then switch, refresh, dismiss or submit another change. | Ask before discarding other edits. A declined prompt leaves the workflow, fields and focus usable. Going back from review returns to the preview button. | [Review tests](../../tests/review-continuity.mjs) |
| A new run arrives while I inspect the initial selection. | Remember the selected run ID even if I never used the menu. Never silently switch evidence on refresh. | [Inspector tests](../../tests/review-continuity.mjs) |
| I press Escape as a node finishes expanding, or reopen it during a refresh. | Close the intended view and return focus to its opener. Ignore old animation and close events after reopening. Keep the new view live. | [Node messages](../../tests/owner-messages.mjs) |

A group reply consists of independent writes. If two out of three are recorded, the first two may already have resumed real work. Studio must preserve their receipts. It cannot promise rollback across projects.

## Models, accounts and diagnostics

| What happens | What Studio must do | Evidence |
|---|---|---|
| I change a role or a shared default. | Identify the affected project and invalid role pair before Save. Respect project overrides, distinct QC and required supervision. Setting only the Architect’s effort does not select a model for supervision. Compare provider and model even when two menu entries differ in effort. The host still validates the entire configuration. | [RoleSelection](../../formal/RoleSelection.lean), [host and editor](../../formal/role-selection.mjs), [browser](../../tests/role-continuity.mjs) |
| I close settings while a model or credential write is pending. | Explain that closing cannot cancel the write. Keep the dialog open if I decline. A refresh from an earlier visit must not replace current feedback. | [Settings](../../tests/role-continuity.mjs) |
| I cancel sign-in before the session ID arrives or while Pi is saving. | Remember the request, retire the prompt and wait for the actual result. A slow mutation keeps its slot and remains pollable. Show a completed save even if cancellation lost the race. Treat a lost cancellation response as unconfirmed. | [Pi host](../../tests/studio-pi-auth.test.mjs), [browser](../../tests/account-continuity.mjs) |
| I decline to replace a key or a fallback answer arrives after OAuth completed. | Leave the declined input editable until I leave the form. Clear transient secrets on close. Return the existing receipt for a late answer to the same session. | [Account regression](../../tests/account-continuity.mjs) |
| I review different diagnostic excerpts in two tabs. | Keep a single current preview per page. Require fresh consent for each exact excerpt and model. Consume its ticket before the call, including when the call fails. No concurrent consultations. | [DiagnosticConsent](../../formal/DiagnosticConsent.lean), [adapter](../../formal/diagnostic-consent.mjs), [host](../../tests/diagnostics.test.mjs) |
| I close Diagnostics while waiting, then return. | Retain the pending or finished consultation in that page. Refreshing the excerpt is explicit after a call. Draft a repair only into an empty Home composer without an attached image or evidence. Never submit it automatically. | [Browser](../../tests/diagnostic-continuity.mjs) |

The server retains up to eight preview tickets for five minutes each, in memory. Refresh replaces the previous ticket for that view. Older clients share one view. On eviction or expiry, review a fresh excerpt. A page reload loses the local diagnostic answer. See [incident evidence](0024-diagnostics.md).

## Scheduling and evidence

* When an owner cancels during preflight, recheck the exact intervention before reserving a planner and before recovering a session with no input. Once admitted, seal a late cancelled proposal as evidence only. An automatic stop may collect admitted results. An explicit Pause prevents scheduler transitions. Save valid results even if a sibling planner fails. Finish pending results before competing for more host slots. See [planner lifecycle](0005-task-scoped-interventions.md#planner-results-after-a-stop), [Lean](../../formal/PlannerSettlement.lean) and [scheduler races](../../tests/adversarial-scheduler.test.mjs).
* Only an unassigned, unaborted reservation can take a session. Repeating an assignment cannot revive an interrupted, running or sealed run. See [registry](0006-ephemeral-execution-runs.md#duplicate-attachment) and [SQLite tests](../../tests/runtime-registry.test.mjs).
* A retry needs the latest applicable QC report even when clocks tie, move backwards or long dependency summaries exhaust the excerpt budget. Match the task, role, run, session and evidence. Keep cancelled planning output out of QC feedback. See [source selection](../../src/automation/launch-feedback.ts) and [writer tests](../../tests/autopilot-engine.test.mjs).

## Where the state lives

We inspected the syntax trees of 147 JavaScript and TypeScript files under `src`, `studio` and `packages/renderer`. We followed mutable fields, branch conditions, collections, persistent writes, event handlers and timers to their owners. The inventory groups related mechanisms by the decision they govern. It includes existing mechanisms that did not need code changes. A source scan cannot prove that every implicit state has been found.

| Decision | State and transitions | Owning modules |
|---|---|---|
| Start or resume work | Preference revision, draft revision, request claim, proposal, batch, partial launch, replay and recovery | Studio workspace, drafts, batches, quick launch, host control plane |
| Dispatch or wait | Dependency and worktree readiness, capacity, parked input, occupied slots, workflow generation, automatic stop and explicit pause | Core workflow, parallel capacity, scheduler, ledger, host port |
| Investigate or release | QC verdict, intervention, planner reservation, active investigation, synthesis, cascade budget, owner decision | Core diagnosis and cascade, intervention planner, recovery log, counsel, supervision |
| Change future work | Retired IDs, candidate reservations, winner, edits, preview, review, apply and stale revision | Future plan, DAG linearization, supervision UI, host review tickets |
| Keep a session alive | Assignment, probe, configure, start, input wait, command receipt, abort, settlement, seal and restart | Registry, session bridge, companion, Durable runner, idle watch, liveness |
| Integrate or publish | Worktree receipt, permission target, commit identities, convergence, publication request, uncertain outcome and reconciliation | Permissions, Git integration, convergence, publication service, runtime guard |
| Present a result | Capture, seal, recover, project, deliver, acknowledge or repair | Journal, report recovery, workflow reports, Home, evidence, renderer overview |
| Keep the correct conversation | Thread, route, queued turn, pending send or reset, local images, permission to attach, preview disposal, transcript and reply | Home session, batches, workspace, Home UI, media renderer |
| Preserve navigation and local input | Snapshot refresh, selected project and run, focus, dialog visit, DAG edits, settings, conflicts, online and demo state | Studio workspace, standalone app, offline simulator, renderer workspace state |
| Choose future providers | Workspace inheritance, project pins, validation, save, OAuth start, answer, poll, cancel and outcome | Model choices, profiles, Pi auth, settings dialog |
| Recall or disclose context | Note revision, activation, index worker, timeout and fallback, preview identity, search attachment, one-use diagnostic consent and export | Project memory, memory encoder, evidence, diagnostic Home, diagnostic UI and server |
| Shut down or reclaim | State ownership, live requests, process shutdown, artifacts, retention, backup and worktree cleanup | Secure control, state owner, sandbox, local maintenance, retention and offline backup |

## Check the contracts

Run `npm run check` first. Run `npm run test:lean`, `npm run test:ux` and `npm run test:studio` with the repository's pinned Lean toolchain and Playwright Chromium. Use the isolation jobs on a compatible Linux host.

The new adapters compare 66 planner combinations, 3,584 editor and host role selections and all 2,401 length-four diagnostic histories over seven events. The latter cover refresh in either tab, model changes, two time advances and requests with or without confirmation. Browser comparisons include five observations of a group reply and the Home reset cases. Lean theorems quantify over their declared models. Adapters test selected implementations and histories. They do not establish liveness, model quality, actual billing or usability with assistive technology.

## Design evidence

[Nielsen's heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/) and [Amershi et al., guidelines 8, 9 and 16](https://www.microsoft.com/en-us/research/wp-content/uploads/2019/01/Guidelines-for-Human-AI-Interaction-camera-ready.pdf) motivate visible consequences, correction and dismissal. [Microsoft's cancellation guidance](https://learn.microsoft.com/en-us/dotnet/standard/asynchronous-programming-patterns/task-based-asynchronous-pattern-tap#cancellation-optional) distinguishes a request to cancel from the completed outcome.

[W3C keyboard practices](https://www.w3.org/WAI/ARIA/apg/practices/keyboard-interface/), [chat logs](https://www.w3.org/WAI/WCAG22/Techniques/aria/ARIA23), [error suggestions](https://www.w3.org/WAI/WCAG22/Understanding/error-suggestion.html) and [GOV.UK error messages](https://design-system.service.gov.uk/components/error-message/) informed the browser checks. [W3C data minimization](https://www.w3.org/TR/privacy-principles/#data-minimization) informed the decision to keep launch status separate from conversation content. Limits, role policies and admission boundaries are project decisions.
