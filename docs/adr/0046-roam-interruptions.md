# 0046. Keep unfinished work and decisions separate in Pi Roam

An owner can leave a goal to check another project, switch from a writer to a planner, or answer a question from both Inbox and Coding. Each action must still refer to what that person reviewed. Studio runs the backend. This decision changes Pi Roam and shared workflow logic only.

## State and ownership

The inventory builds on [owner actions](0043-roam-owner-continuity.md), [storage](0044-roam-draft-reload.md) and [concurrent execution](0045-roam-execution-and-recovery.md). Each row describes a transition that can change the user's next action. The test names are relative to `roam/test` unless another path is given.

| Activity | State transition and invariant | Checks |
| --- | --- | --- |
| Reconnect or change user | Disconnected → admitted. Display controls only for a live owner. A new instance invalidates earlier drafts and confirmations. | hook, server, reload |
| Find a workflow | Loading → partial, empty or listed. A missing selection requires another choice. A partial list cannot prove that work is finished. | dashboard, inbox-view |
| Ask Coding for help | Coding distinguishes conditions on starting work from dependencies within it. The plugin accepts only a current, quoted `task_graph` / `run_now` decision. The DAG picker remains available. | order, order.eval, inspector.browser |
| Move a draft from chat | The selected project and original conversation identify the text. An unbound answer has a temporary editor. A transfer cannot borrow a workspace attachment or its permission. | chat, reload |
| Check notes while composing | A failed preview stays recoverable if whitespace changes but the normalized query does not. After Reload only a new preview can enable submission. | goal |
| Attach search results | No selection → checking → matching or mismatched. Leaving the workspace editor revokes sharing. After loss, the editor requires a new attachment or an explicit choice to continue without one. Only the reminder persists. | dashboard, chat, knowledge, RoamContinuity |
| Submit, start and revisit | Only the owner action sends a command. A new visit reads the same receipt after the pending write. A late response cannot clear a new draft. | goal, reload, workspace.browser |
| Review a plan | No changes → edited → discard confirmation or run. Back keeps edits. Confirming discard requires the same live receipt, stored fields and retry copy. Cancellation keeps the earlier review requirement and reporting opt-out. | goal, reload |
| Check a Home card | A completed read for a different revision or scheduling generation offers Reload and no decisions. A superseded confirmation cannot reappear when the previous version returns. | chat-cards |
| Review a Supervisor rebuild | Dashboard v9 binds the live post to its original event digest. Only the explicit combined owner action may resume after a verified `node.rebuild` receipt. | chat-cards, rebuild-server, rebuild.browser, tests/recovery-counsel-integration.test.mjs |
| Answer from Inbox or chat | A question has at most one active reply on this page. Only a confirmed pre-dispatch rejection can return the words for correction. A response for another attempt leaves the active one untouched. | inbox-view, RoamContinuity |
| Ask Home for advice | Pending → answer or unavailable. Poll by request ID. Neither a poll nor advice can decide a question. | reload, tests/roam-home.test.mjs |
| Approve a Git action | Ready → reviewing → submitted or invalidated. Check subject, revision, scope and token again. A missing acknowledgement never grants permission. | dashboard, tests/roam-home.test.mjs |
| Pause or resume | Scheduling and active work have distinct states. Pausing blocks admission. Active siblings may still finish, and a queued reply needs no second answer. | dashboard, tests/core-diagnosis.test.mjs |
| Tap, swipe or drag | A pointer that left the tap radius and returned must not open the inspector. Cancellation ends the gesture. Keyboard navigation yields to editors and composition. | focus |
| Follow a branch | Tracking → next active step or overview. Automatic fit must preserve the scroll position when focus is elsewhere. | focus, dependencies |
| Edit a future graph | Undoing the final edit clears both draft layers. A preview or discard from a prior snapshot cannot overwrite new edits or an apply in progress in another pane. | dag |
| Send an instruction | A transient inspection failure keeps the same-generation editor mounted while withholding commands. Choosing another run shows its activity and stop control. The draft stays bound to the original target and timing. | inspector, inspector.browser |
| Resolve a QC investigation | A current unsuccessful verdict at or above the current implementation limit can close after verified synthesis. Closing leaves the step unverified and all dependent gates closed. A later cancellation cannot grant another attempt. | [ADR 0030](0030-cascade.md), CoreDiagnosis |
| Select an alternative or publish | A failed investigation never selects a winner. An unverified step cannot enter final integration or publication. | tests/core-diagnosis.test.mjs, ParallelBaseline, PublicationSource |
| Change a role or note | An earlier writer owns its resource until settlement. Returning to the editor reads the new revision. Other projects stay usable. | roles, knowledge |

## Reply and evidence checks

The question key identifies a draft across updates. Only the current post ID can receive an answer. On confirmation, Roam compares the displayed text to the editor, retires the stored draft, and takes a page-local claim. The following cases assume the response owns that claim.

| Host result | Action on this page | After reload |
| --- | --- | --- |
| Accepted | Release the claim and refresh the question | No draft |
| Stale before dispatch | Offer a temporary correction if there is no newer text. Require review again. | No rejected text unless the owner edited it |
| Withheld before dispatch | Explain the refusal beside this answer without echoing the match. Keep the rejected text on this page only. Require an edit before a new review. | No rejected text unless the owner edited it |
| Delivery uncertain | Show the uncertainty and refresh. Never repeat the command. | No automatic retry |

[RoamContinuity.lean](../../formal/RoamContinuity.lean) proves that a pending reply cannot be claimed twice, an old reply cannot release a different attempt, and an accepted or uncertain receipt cannot revive input. It also proves that a withheld response alone cannot authorize another send, and that a matching destination and route are necessary for attachment. Its [adapter](../../formal/roam-continuity.mjs) compares 63 claims, 168 settlements and 32 attachment states to the production helpers. [CoreDiagnosis.lean](../../formal/CoreDiagnosis.lean) checks the independent gates for closure, rework and acceptance. The [second adapter](../../formal/core-diagnosis.mjs) compares 480 cases with the reducer and the Home projection.

Run `npm run check` and `npm run test:lean` at the root with the pinned Lean version. For the SDK, page and Chromium suites follow the [Roam development instructions](../../roam/README.md#development). The proofs apply to the models. Tests check concrete schedules and a finite set of phrases. Independent tabs do not share a lock. Scripted model responses and simulated phone viewports cannot establish behavior for every model, language, device or assistive technology.

## Design references

- [Nielsen's usability heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/) and [Shneiderman's interface rules](https://www.cs.umd.edu/users/ben/goldenrules.html) inform visible recovery, error prevention and control over destructive actions.
- W3C guidance on [status messages](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html), [pointer cancellation](https://www.w3.org/WAI/WCAG22/Understanding/pointer-cancellation.html) and [keyboard interaction](https://www.w3.org/WAI/ARIA/apg/practices/keyboard-interface/) informs feedback and focus behavior.
- [React effect cleanup](https://react.dev/learn/synchronizing-with-effects) and [HTTP retry semantics](https://www.rfc-editor.org/rfc/rfc9110.html#section-9.2.2) inform stale read handling and the distinction between a confirmed refusal and a lost receipt.

## Supervisor review in the originating chat

A rebuild is not a Git permission, a free-text reply or an ordinary retry. Home's intervention with no choices identifies where to look. The signed-in owner's return link binds the post, task and existing event digest to the verified launch. This also works for a notification delivered before the plugin update. No notification replay or model-generated answer is necessary. The original Home card, composer shortcut and Inbox work even if the event row is off screen.

Read the plan from `node.info`, not the transcript. A missing or withheld proposal field, mismatched failing QC, partial report or changed delivery cannot authorize a chat decision. The task's original description may be withheld separately: mark this explicitly and require the full public decision and matching criteria. This does not make any previously hidden Home choices available. Recheck the post and node before sending and share a page-local send guard with the inspector. An unknown receipt never means success. Studio still validates the instance, scope, revision, generation, paused state, writer policy and reserved budget. The visible proposal is the review. One explicit owner click on **Approve and resume** authorizes two ordered operations on that graph. Do not repeat the review in a modal. Declining still requires confirmation and never starts scheduling.

The owner-only Roam server first checks the paused scope and records the normal Studio decision. Only after a positive acknowledgement may it verify the next revision, unchanged generation and failing QC, held target and activated `supervisor-rebuild` amendment. It submits one normal Resume at that exact scope. Other eligible tasks may run. An intervening pause or edit invalidates the start rather than authorizing a newer generation. A lost receipt, closed connection or restart never triggers a replay. Keep a confirmed approval separate from a failed or unconfirmed Resume. A legacy `node.rebuild` on its own still leaves scheduling paused.

While these investigations run, the empty hold on the matching parent indicates progress, not another request. Keep the actual hold visible in Task Graph. A paused flow, different intervention, report or choice remains visible as a request. Only the existing scheduler may release the hold after synthesis. No additional permissions, attempt budget, Git decision or QC pass are implied.
