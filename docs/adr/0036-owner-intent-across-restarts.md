# 0036. Preserve the owner's intent across delays and restarts

## Decision

The owner can leave Studio while it prepares a worktree, answer a question in another tab, then come back after a restart. An action still belongs to the work, evidence and destination the owner reviewed. A late answer cannot reopen a cancelled launch. A failed refresh cannot undo an accepted command.

This extends [owner expectations](0034-owner-expectations.md) and [actions in flight](0035-owner-actions-in-flight.md). Keep each decision with the component that owns it. Share the rules for admitting a review and identifying a live run across the screens that offer those actions. Use the host to check again before acting.

## What the owner can rely on

### Start, interrupt and return

| Situation | Required outcome | Regression test in `tests/` |
|---|---|---|
| I turn automatic launch off and back on while Home is thinking. | The old request loses authority. Check the saved preference revision at the next paid handoff and before launch. | `home-admission.test.mjs` |
| I edit or delete the saved plan in another tab, let it expire, or create the destination project first. | Refuse a stale first Start before creating any workflow. A replay of an admitted batch returns its original result. | `home-admission.test.mjs` |
| I start a new conversation during a pending request. | A late result cannot restore the old conversation or launch from the retired route, even after restart. | `home-admission.test.mjs` |
| I open the DAG before Git finishes preparing it. | Show **Starting workflow**. Withhold Resume in Home, the inspector and the toolbar. Bind the start to the saved configuration generation. | `home-admission.test.mjs`, `owner-outcomes.mjs` |
| Recovery fails during host startup, or provisioning saves a generation and then fails. | An unavailable scheduler refuses Start. A failed start refreshes Home against the latest generation. Replaying the receipt cannot start a second attempt. | `home-admission.test.mjs` |
| I cancel a goal or stop its planner just before the proposal arrives. | A cancelled request stays closed. Require durable completion evidence and check for a stop before starting work. | `quick-launch.test.mjs`, `autopilot-server.test.mjs` |
| One branch needs human review while another is running. | An automatic stop may finish recording work already underway. It cannot start new work. An explicit Pause keeps the owner's scheduling fence in place. | `recovery-counsel-integration.test.mjs` |
| I answer a question while all worker slots are occupied. | Show the answer as queued until admitted. Count a waiting, queued or stopping run separately from active work. Refuse Now and Next after a stop, including on reconnect. | `parked-status.test.mjs`, `durable-runtime.test.mjs`, `views-regression.mjs` |

### Decide what can proceed

| Situation | Required outcome | Regression test in `tests/` |
|---|---|---|
| An old investigation is complete but the current review is on hold. | Match the attempt, QC run, intervention, investigator children and completed synthesis. Home also requires the sealed report. Use the latest applicable synthesis when retrying. | `diagnosis-integrity.test.mjs`, `owner-standalone.mjs`, `recovery-counsel-integration.test.mjs` |
| I accept a pass, retry, or close an unsuccessful comparison. | Accept only a pass. A retry needs another attempt and QC capacity. Closing an exhausted unsuccessful candidate cannot release dependents. Reject a second decision. | `diagnosis-integrity.test.mjs`, `owner-dag-browser.mjs` |
| I plan two comparisons and edit other steps before either starts. | Reserve space for retiring both sets of unused IDs under the 512-ID limit. Keep cancellation possible while the comparison is untouched. | `comparison-reservations.test.mjs` |
| I approve integration and someone switches branches at the same commit. | Display the destination branch, step, workspace and both commits. Bind approval to the source run and commit and that exact destination. Ask again after a change. | `yolo-convergence.test.mjs`, `dag-revisit.mjs` |
| I answer the same question in chat and the inbox. | Both share one pending decision. A saved answer survives projection failure. Repair the view without asking the owner to resubmit. | `decision-delivery.test.mjs`, `dag-revisit.mjs` |

### Keep edits and receipts

| Situation | Required outcome | Regression test in `tests/` |
|---|---|---|
| I edit settings while another tab saves, or move to Journal while a save finishes. | Compare the base captured at edit time. Preserve a conflicting draft and expose the saved values. Stay on the current page. | `standalone-settings.mjs` |
| A note fails to save, or I hit Cancel or Escape with edits. | Restore the editable draft after failure. Confirm before discarding an edit or closing during a write. Only the matching sent question consumes a reviewed memory selection. | `owner-outcomes.mjs` |
| Saving a login, opening a new chat or pausing succeeds, then the next read fails. | Identify the completed action and the refresh problem separately. Hide stale account actions, retire the old transcript and block duplicate scheduling changes until reconciled. | `owner-outcomes.mjs` |
| I close an inspector during a paid request and reopen it after another run arrives. | Keep one pending request for that workflow. Deliver a late result to Home. Keep the selected run by ID or say it is unavailable. | `dag-revisit.mjs` |

## Executable rules and limits

Run `npm run check` first. Use the pinned Lean toolchain for `npm run test:lean` and `npm run test:ux`. Run `npm run test:studio` with Chromium. The scripts exercise local projects and simulated providers. Live billing, assistive technology and actual user performance need separate validation.

* [HeldEvidence](../../formal/HeldEvidence.lean) proves that an offered action needs complete evidence and that an exhausted comparison has one exit given complete evidence and a report. [The adapter](../../formal/held-evidence.mjs) varies three verdicts, three comparison conditions and eight binary factors. It checks all three decisions, their effects and Home options in 2,304 states.
* [OwnerSettings](../../formal/OwnerSettings.lean) proves that stale saves preserve stored values and fresh saves apply. [The HTTP check](../../formal/owner-settings.mjs) compares 49 short histories and prefixes for each of two scopes. Project settings use normalized content identity. Workflow settings use a generation, so changing a value back still invalidates the earlier edit.
* [OwnerMessages](../../formal/OwnerMessages.lean) defines when input is safe and when a receipt can clear text. [The adapter](../../formal/owner-messages.mjs) includes 256 combinations of live target conditions.
* [Quick launch](../../src/automation/quick-launch.ts) records reservation, planning, starting, running, pause and three terminal outcomes. Recovery may go directly from reserved to starting with a completed proposal. [The SQLite test](../../tests/quick-launch.test.mjs) checks all 64 ordered pairs across reopen and whether the next reservation is allowed.

These proofs cover their stated models. The adapters compare finite examples with production code. The browser tests cover specific event orders. We assume distinct content fingerprints and exclusive host control of managed worktrees during the final Git operation.

## State inventory

We traced persistent writes, flags, timers, callbacks and UI events by the component that decides what can happen next. The table also records surrounding mechanisms reviewed for interactions. The scenarios above identify the changes and new checks.

| Owner | State and transition to inspect |
|---|---|
| Core workflow, store and future plan | Dependency readiness, attempts, QC, holds, rework, comparisons and winner selection. Revision checks and command receipts protect edits and replay. |
| Diagnosis, cascade and supervision | Failure streaks, consent, investigation, synthesis, escalation, retry limits and manual intervention. A stale review loses authority. |
| Studio drafts, batches, sessions and profiles | Clean, edited, saving, conflict, expired or submitted. Routing, inherited model settings, preference revisions, claims, partial launch and replay have separate lifetimes. |
| Host, quick launch, scheduler and capacity | Restore, reserve, start, admit, pause, settle and finish. Occupied slots, parked input and reserved work affect admission differently. |
| Runtime registry, companion and durable runner | Bind, connect, configure, execute, wait for input, reconnect, stop, settle and seal. Progress, idle nudges and escalation depend on observed activity. |
| Recovery log, counsel, supervision and reports | Claim, consult, reconcile, pause or retire a stale claim. Missing reports, QC acknowledgement, projection, delivery and repair are separate steps. |
| Permissions, worktrees, convergence and publication | Provision, ask, grant or decline, validate the destination, integrate, publish and reconcile uncertain remote outcomes. |
| Security and local storage | State ownership, host lifetime, configuration admission, session limits, sandbox capability and offline backup govern when writes are safe. |
| Journal, artifacts and maintenance | Preview, reserve, write, verify, expire, reclaim and reconcile uncertain evidence, screenshots, ADRs and owned worktrees. |
| Studio workspace, standalone and renderer | Project, page, selected run, graph, search, focus and dialog state. Coalesced reads, pending commands, media grants, object URLs and live or demo mode have distinct owners. |
| Accounts, memory, evidence and usage | Login prompt, polling, cancellation and receipt. Note activation, indexing, fallback, reviewed selection, attachment delivery and usage recording follow their own scopes. |

## Compatibility and design evidence

Earlier Git integration approvals lack a destination branch and require review again. Earlier matching denials still block the action. Standalone HTTP clients must send the saved version for updates. A versionless first save remains possible.

[Nielsen's heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/) informed the status and recovery checks. [Amershi and colleagues](https://www.microsoft.com/en-us/research/wp-content/uploads/2019/01/Guidelines-for-Human-AI-Interaction-camera-ready.pdf) informed cancellation, correction and consequences of AI actions. [Altmann and Trafton](https://www.interruptions.net/literature/Altmann-CogSci04.pdf) motivated testing what identifies the interrupted task on return.

We used [W3C status guidance](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html), [GOV.UK validation guidance](https://design-system.service.gov.uk/patterns/validation/) and [Digital Agency dialog guidance](https://design.digital.go.jp/dads/components/modal-dialog/) for feedback and edit recovery. [AWS guidance on retries](https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/) informed the distinction between replaying the same intent and submitting changed input. The specific rules and thresholds are project decisions.
