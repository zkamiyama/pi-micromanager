# 0038. Keep the work the owner reviewed

An owner can start two projects, switch views while Studio checks the workspaces, then return to find only one result. Studio needs to answer three questions. What did I approve? What actually ran? What can I still change?

This decision extends [owner continuity](0037-owner-continuity.md). It applies to the Studio browser, the local host and the scheduler. Existing launch, QC and Git approval rules remain in force.

## Starting and recovering work

| Owner action or interruption | Required outcome | Regression evidence |
|---|---|---|
| I press Manual twice while my request is being saved. | Reserve that project's editor before waiting. Keep one review for the same edit. A later deliberate edit can start a new review. | [Launch](../../tests/launch-regression.mjs) |
| I leave a field blank, use a reserved project ID or choose a new project when creation is disabled. | Explain the problem at the field. Keep Start unavailable until the plan is valid. Recheck on the host. | [Launch](../../tests/launch-regression.mjs) |
| A two-project launch returns one result, a different project, an unknown outcome or the wrong workflow ID. | Keep the review and batch ID. Direct me to the inbox before retrying. A full reply must account for every approved position as started, already configured or explicitly failed. | [Receipts](../../formal/launch-receipts.mjs) |
| I retry an incomplete batch or look up an automatic request after losing the response. | Check retry destinations against the inbox. Match automatic receipts to the request and batch. A replay omits the original tasks, so only the returned positions, identities and outcomes can be checked on replay. | [Home](../../tests/home-start-browser.mjs), [launch](../../tests/launch-regression.mjs) |
| I register an intervention while Start is checking a worktree. | Recheck both graph revision and scheduling generation during preparation and before enabling automation. Refuse a stale start and keep the intervention. I can start again after reviewing the new graph. | [Host](../../tests/autopilot-server.test.mjs) |
| A writer, reviewer or planner lacks completion evidence while an independent run is finishing. | Stop admitting work. Check the other run against its own durable evidence, even after restart. Never infer that the failed run succeeded. Explicit Pause and hard storage or control failures still stop transitions. A parked question alone cannot keep polling alive. | [Scheduler](../../tests/adversarial-scheduler.test.mjs) |
| I authorize one retry while another step needs my decision. | Offer a separate Start action for the eligible step. Do not grant the other step a retry. Apply the same rule to ordinary branches and alternatives. | [Parallel recovery](../../formal/parallel-recovery.mjs), [Home](../../tests/recovery-comparison.test.mjs) |

## Drafts across tabs

Changing retention can immediately delete someone’s only saved copy. A tab that last saw one draft cannot turn saving off after another tab adds a second one. Changing the text in place also invalidates the first view. Confirmation for a single deletion, disabling saving or shortening retention gives the owner a chance to cancel before losing saved work.

The Studio draft API returns a workspace-scoped `retentionVersion` from `drafts.list` and `drafts.settings`. Send it with every `drafts.put` and `drafts.settings`. A policy update also needs `reviewed`, the full list of draft version IDs the owner reviewed. The store checks both inside one SQLite transaction after expiry. Individual writes still check their own key and version. Older pages must reload before writing. Copy unsaved text first.

* Changing policy rotates its version even when the owner later returns to the same number of days. The version survives disabling saving and restarting Studio. A pending first save has no prior draft ID and still needs the correct policy.
* Closing Drafts does not cancel a submitted setting. Edits made while waiting for that write stay local. After enabling saving, use **Retry save** for an edit made during the wait. Disabling removes host copies and keeps text available on the current page.
* A failed or lost response leaves the setting unconfirmed. **Review current settings** reads the host before adopting its policy. Keep competing copies available for comparison. Do not autosave a local edit as part of that review.

See [browser races](../../tests/draft-policy.mjs), [storage tests](../../tests/workspace-drafts.test.mjs) and [the SQLite comparison](../../formal/draft-retention.mjs).

## Standalone Studio

| Situation | What the owner should see |
|---|---|
| I am waiting on an empty page while another tab creates the first workflow. | Show the arriving tasks and any approval requests. I can open Journal without reloading. |
| A workflow arrives in another tab while I am writing the first goal or editing settings. | My editor stays open. I can return to the unassigned draft after selecting a workflow. |
| I leave the page during creation or a settings save, even if I later return. | The operation can finish. Its response cannot navigate away from my later choice. Only the matching creation result can consume my description. |
| I request a Sol proposal and revisit New Task. | Track the same draft workflow and run. A mismatched observation cannot authorize acceptance. |
| Quick Start loses its reply. | The same trimmed goal and profile can reuse the pending request ID. A matching snapshot offers the recorded workflow. A changed intent requires confirmation of possible duplication. |
| I open a task from Review by keyboard. | Focus lands in the selected task inspector unless I have moved elsewhere. |

[Browser tests](../../tests/standalone-continuity.mjs) cover these cases. The unassigned editor and the last unresolved quick request live in page memory. After a reload, inspect existing goals before starting again. A manual change to the goal or profile can create a separate request.

## State inventory

We scanned syntax trees for mutable bindings, comparisons, writes, collection and storage operations, timers, listeners and asynchronous callbacks. The 148 tracked JavaScript and TypeScript files under `src`, `studio` and `packages/renderer` included 35 with callback or timer matches. We also inspected the Python embedding worker's setup, request loop and exit paths. These counts describe the scan, not the number of state machines.

The [workspace inventory](0037-owner-continuity.md#where-the-state-lives) covers the surrounding owners. This table refines the parts where a single flag, page name or workflow ID left two different states indistinguishable.

| Responsible code | State that must survive a delay | Transition that needs a guard |
|---|---|---|
| Studio workspace and draft store | Idle, checking, submitting, saving confirmed copies, with local conflicts tracked per key | Use the policy revision and reviewed set for a lifetime change. Use the draft revision for an edit. |
| Home and manual planner | Idle, preparing a review, sending, resetting | Reserve the project before awaiting a save. Compare the captured edit on return. |
| Batch submission | Editable, checking, submitted, unconfirmed, accounted for | Retire only a matching batch with a known result per destination. |
| Standalone selection and settings | Initial, unassigned, selected, navigation visit | A refresh cannot claim the effect of a later navigation event. |
| Standalone proposal and quick request | Requested, observed, inconsistent, acknowledged or explicitly replaced | Match each response to the corresponding goal or proposal. |
| Host control plane | Approved, provisioning, reconciling, enabled or stale | Check graph revision separately from the scheduler generation. |
| Engine and Durable runner | Active, collecting admitted results, stopped by operator or fault | Only a typed missing completion permits collecting sibling results. Preserve control and evidence checks. |
| Report projection | Awaiting a decision, retry authorized, eligible to resume, restarted | A stopped peer has its own budget and decision. Starting still needs consent. |

## Executable checks and limits

Run `npm run check`, `npm run test:lean`, `npm run test:ux` and `npm run test:studio`. Use the pinned Lean toolchain and sandboxed Chromium. CI also runs the isolation, four-worker and local-owner suites.

* [DraftRetention](../../formal/DraftRetention.lean) proves that an obsolete policy cannot authorize a write and that switching off and on cannot revive an old edit. The adapter compares all 2,401 four-event histories from seven actions, reopening SQLite midway. The model uses one key. Separate browser and store tests cover multiple keys, expiry, cancellation and a lost reply.
* [LaunchReceipts](../../formal/LaunchReceipts.lean) checks target order, completeness and known outcomes. Chromium exercises 112 replies for two destinations, including nine accepted combinations.
* [ParallelRecovery](../../formal/ParallelRecovery.lean) checks retry eligibility and explicit restart. The adapter checks 480 combinations of decisions, budgets, controls and branches against the workflow, scheduler and Home projection.
* [StandaloneContinuity](../../formal/StandaloneContinuity.lean) separates a navigation visit from the visible page. The browser comparison checks four selection outcomes, six navigation histories and three observations of one quick request.

The proofs apply to the models. Adapters exercise finite scenarios in the implementation. The tests use disposable repositories, simulated providers and selected delayed or malformed responses. They do not establish exhaustive state discovery, network liveness, assistive technology compatibility, actual billing or human usability.

## Design evidence

[Nielsen’s usability heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/) and [W3C feedback guidance](https://www.w3.org/WAI/WCAG2/supplemental/patterns/o4p10-status-feedback/) motivate visible pending and uncertain outcomes. [GOV.UK check answers](https://design-system.service.gov.uk/patterns/check-answers/) and [W3C error prevention](https://www.w3.org/WAI/WCAG22/Understanding/error-prevention-legal-financial-data.html) informed preserving entries and confirming destructive changes. The latter distinguishes serious data loss from everyday editing. [W3C keyboard guidance](https://www.w3.org/WAI/ARIA/apg/practices/keyboard-interface/) informed the focus checks. The version checks apply the lost-update principle in [RFC 9110, section 13.1.1](https://www.rfc-editor.org/rfc/rfc9110.html#section-13.1.1) at the application layer.
