# 0045. Keep Pi Roam actions tied to the work the owner reviewed

This extends [the Pi Roam workflow inventory](0043-roam-owner-continuity.md) and [draft recovery](0044-roam-draft-reload.md). Pi Roam owns the interaction. The Studio service owns the execution record. The legacy Studio web UI stays unchanged.

## What happens when operations overlap

| Owner's task | State and required transition | Implementation and regression test |
| --- | --- | --- |
| Ask Coding to run a graph | Coding must identify an immediate graph order and quote the request in the current owner's message. A deferred decision, a different target or a missing quote leaves the manual goal form available. | `order-intent.ts`, `order.test.ts`, `inspector.browser.mjs` |
| Use an answer with no unique conversation | Keep it separate from the workspace's project choice, attachments, manual review and reporting preferences. Moving a draft is explicit. Leaving the destination ends the transfer. | `chat-goal.tsx`, `chat.test.tsx` |
| Send a goal and return during planning | A local submit or start owns the request until the write settles. Only then can the tracker poll. A reload reads the stored ID. An unknown outcome allows another lookup without replaying the write. | `launch.tsx`, `draft-state.ts`, `reload.test.tsx` |
| Revise a goal or cancel a plan | Keep the manual review requirement and any opt-out from automatic Home reports when restoring the original words. Leave newer text alone. Approval tickets never return from local storage. | `goal.tsx`, `reload.test.tsx` |
| Disconnect while starting a reviewed graph | Retire stored fields before sending. If Studio still offers the same ticket for the same request and destinations, show the edits and reporting choice on the open page. Explain that the changes are temporary. Only a new edit writes a draft. Running again requires a new click. | `drafts.ts`, `goal.tsx`, `launch.tsx`, `reload.test.tsx` |
| Start two goals in different conversations | Allow planning to overlap. Serialize the actual launches per workspace. Verify the current route, preferences and project profile at admission. An earlier launch failure cannot discard a later valid request. A direct Studio command still reports busy when the slot is occupied. | `application/workspace.mjs`, `roam-goals.test.mjs` |
| Lose a launch acknowledgement | Identical command fields in a different order still identify the same submit. A failed receipt write can leave a running graph. Report uncertainty and check the same request and destinations. | `studio/roam-goals.mjs`, `roam-goals.test.mjs` |
| Follow a step during a concurrent investigation | Match automatic runs to the current attempt and amendment. A planner may run alongside the writer or reviewer. Changing the order of their log entries must not change the primary role. Cancelling the investigation removes its planner from the card even while it finishes in the background. | `studio/roam.mjs`, `roam-activity.mjs`, `roam.test.mjs` |
| Drag, swipe or type | A small movement can be a tap. A cancelled gesture or drag cannot open an inspector. A horizontal swipe changes focus. Ignore navigation keys during IME composition, including key code 229. | `graph-view.tsx`, `focus.test.tsx` |
| Stop a long-running agent | Keep current targets in the 24-run history window even after many other runs finish. If the later inspection sees settlement, withdraw controls. Dispatch still checks the original run and session again. | `studio/roam-node.mjs`, `roam-node.test.mjs` |
| Send an instruction as a step changes | A confirmed stale rejection before dispatch can restore the original unsent draft. A retry after uncertain delivery cannot establish that the first instruction was unsent. Never restore a confirmation or send the draft to a replacement. | `inspector.tsx`, `inspector.test.tsx` |
| Wait for a missing QC report | Check settled siblings before requesting another review. An interruption can close admission. A full host must still record independently completed work. A missing report alone does not establish a new reviewer accepted the job. | `engine.ts`, `report-recovery.ts`, `report-recovery.test.mjs` |
| Recover after a supervisor stops the graph | Preserve permission to collect independent results in the same write that stops scheduling. An original QC and its replacement count as one verdict. Preserve the reason for stopping across restart. | `recovery-supervisor.ts`, `report-recovery.test.mjs` |
| Decide whether to resume | During automatic settlement, finish admitted work without admitting new work. Withhold Resume in Home and on the graph. The graph also respects missing evidence, manual reconciliation and completion. An explicit pause fences further scheduler transitions. | `report-projection.ts`, `roam.test.mjs`, `report-projection.test.mjs` |

The original inventory still covers connection and owner changes, project selection, partial snapshots, return links, Inbox, Home advice and clarification, Git confirmation, DAG revision, comparisons, memory, role selection, and evidence transfer. Those flows keep their existing checks. Querying a receipt cannot grant approval. This change adds no persistent queue or new publication capability. The in-memory launch queue cannot survive a service restart. Recovery depends on durable claims and receipts.

## Verification boundary

[RoamTransitions.lean](../../formal/RoamTransitions.lean) models structured dispatch decisions, launch ownership, retry identity, revision choices, eligibility for a new review, independent settlement, resume and live worker counts. [Its adapter](../../formal/roam-transitions.mjs) compares 1,028 rows against production functions, including both registry orders, dispatch boundaries, the dashboard and the activity feed. Run `npm run check` and `npm run test:lean` with the pinned Lean toolchain and the [Roam checks](../../roam/README.md#development).

The theorems are about the model. The finite comparisons and integration tests check the mapping to code. They do not prove natural-language intent, every possible asynchronous interleaving, browser behavior on every device, or third-party model behavior. The browser suites use scripted model replies.

## Design references

- [Nielsen’s heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/) and [Shneiderman’s rules](https://www.cs.umd.edu/users/ben/goldenrules.html) informed progress feedback, explicit cancellation and restoring work after errors.
- W3C guidance on [pointer cancellation](https://www.w3.org/WAI/WCAG22/Understanding/pointer-cancellation.html), [keyboard access](https://www.w3.org/WAI/WCAG22/Understanding/keyboard.html), [status messages](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html) and [review before submission](https://www.w3.org/WAI/WCAG22/Techniques/general/G98) informed the interaction tests. This is not a WCAG conformance assessment.
- [Idempotent retries](https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/) and [React state identity](https://react.dev/learn/preserving-and-resetting-state) informed receipt handling and draft boundaries.

## Per-role reasoning effort

The owner can pin a Pi thinking level alongside each selected role model. Pi supplies the supported levels for each provider and model. The host validates the complete selection against that catalog on check and save. A null level uses the runtime default. Explicit `off` is distinct from a default and from a disabled role. A linked Home inherits Planner. Existing runs retain their frozen profiles.

The editor clears a draft effort on model changes. The confirmation shows the level that will be saved. The settings revision covers the catalog capabilities and saved levels, so an older editor must reload after an effort-only edit.

The Lean model checks admission and exact selection against an assumed capability list. Provider mapping and remote inference remain outside the proof. The browser test checks the value supplied to the planner, and the host tests cover persistence, scope isolation and all six profile assignments.
