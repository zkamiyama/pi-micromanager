# 0043. Keep the owner's work and the current permission separate in Pi Roam

Pi Roam is the primary interface. Studio runs the tasks, records decisions and checks permissions. This extends [the workspace design](0042-roam-workspace.md) and [task interventions](0005-task-scoped-interventions.md). The legacy Studio web UI is unchanged.

## Decisions

A person can leave a view before a request finishes. Keep the text they wrote, the request they sent and the permission to act as separate state. In particular, restoring text must never restore an approval, repeat a send or redirect a reply. A partially delivered list cannot establish that a task has ended.

The table describes the owner-visible state machines. Each row identifies the event that could invalidate a user's expectation and the check that should catch a regression. The Roam tests below live in `roam/test`. The host tests live in `tests`.

| Work and state | Required behavior | Verification |
| --- | --- | --- |
| Open, disconnect, reconnect, lose owner access | Withdraw controls and owner data on loss of access. Reconnection alone issues no command. A replacement Studio invalidates old selections. | hook, server, dashboard |
| Choose project and graph | A disappearing selection requires a new choice. A partial list with zero visible workflows must not invite the owner to create the first goal. Partial counts refer to visible rows only. | dashboard, RoamOwner |
| Start a goal from chat or an answer | Bind the draft and offered answer to the originating conversation. Opening a different conversation in the same project must not reveal them. Only an explicit transfer keeps that return address in the workspace. | chat, goal |
| Compose in Japanese | Composition, key code 229, a held Enter key and Shift+Enter must not launch a goal. A deliberate Enter in the inline editor can submit once. | chat |
| Submit, plan, revise, review, start | Restore a planless request in its original project. During a manual start, retire the review, wait for the write to settle, then look up the same receipt. No second start on return. | goal, chat, workspace.browser, launch-receipts |
| Return to chat and Inbox | Bind delivery to owner, receipt and conversation. Dismissing a reminder leaves the request open. Distinguish a missing card in a partial list from a closed request. | return-server, return-entry, inbox-view |
| Ask Home and decide | A discussion may be pending, answered or unavailable. Polling must never send a second question or accept advice. A reply targets a current post and one choice. | chat-cards, roam-home |
| Approve or decline a Git operation | Check the title, approach, requirements, criteria, run, target, revision, generation and both choices. Withdraw authority during reconciliation and after scope changes. Keep publication outside Roam. | roam-home, roam, dashboard, RoamOwner |
| Pause, resume, observe work | Count live workers independently of scheduling. A paused graph can still have active QC and pending approvals. Zero workers overrides a lingering running label. A queued answer needs no second reply. | dashboard, focus, inspector, workspace.browser, RoamOwner |
| Follow a branch or inspect another step | Follow only an active eligible step. A new activity frame can precede the dashboard. In simulation, a running step has no real worker. Fit and Escape end tracking. A handoff leaves dialogs alone. | dependencies, focus, studio.browser |
| Edit a future graph | Save a draft per workflow and keep its original revision. After a stale preview or uncertain apply, provide a read-only copy. Discard requires confirmation. A one-use preview never survives submission. | dag, roam-dag |
| Steer or interrupt | Recheck controls when the worker parks even at the same revision. Retrying an uncertain instruction with the same run, mode and text reuses its ID even after another message succeeds. | inspector, roam-node, inspector.browser |
| Recheck missing QC | Only the replacement bound to the current attempt and Durable session accepts live instructions. It cannot inherit the previous reviewer's question. Interruption leaves the verdict unresolved while other admitted jobs may finish. | report-recovery, roam-node, RoamIntervention |
| Request an investigation before QC | A planner finishing on either side of an exhausted host check leaves the same investigation armed. The owner controls retry. A held task blocks dependent work until the investigation and decision finish. | adversarial-scheduler, RoamIntervention, HeldEvidence |
| Resolve alternatives, retry and complete | Only eligible results count. Keep comparison and release decisions with their authorized owner. A pause or a full QC counter alone cannot announce completion. | UserComparison, RecoveryChoices, ReportRouting, roam-home |
| Change models or notes | A visit that finds another visit saving the same resource waits for settlement before reading. An unrelated project stays usable. The host still checks revisions. A stale edit requires fresh review. | roles, knowledge, RoamOwner |
| Search and attach evidence | Show exactly what will go to Home and any separate Planner. A change of destination or route invalidates consent. Conversation entry must not inherit the workspace's attachment. | knowledge, chat, roam-knowledge, OwnerEvidence |

## What the checks establish

Run `npm run test:lean` after the root build, using the version in `formal/lean-toolchain`. The two new models emit 6,679 comparisons with production functions.

- [RoamOwner](../../formal/RoamOwner.lean) covers 2,304 pairs of step states and run counts, six list states, nine writer and visit combinations, and 2,048 combinations of review conditions. The [comparison](../../formal/roam-owner.mjs) checks both Home and the graph against the same case.
- [RoamIntervention](../../formal/RoamIntervention.lean) covers 2,304 run identities and eight planner and check orderings. Its [comparison](../../formal/roam-intervention.mjs) calls the engine's run predicates and workflow reducer.

The Lean proofs establish properties of the models. The comparisons cover the enumerated inputs. The SDK page tests exercise actual React controls, simulated key events and delayed replies. The Linux browser suites run the Roam server, Chromium and Studio with scripted models. See [development](../../roam/README.md#development) for the commands.

[ADR 0044](0044-roam-draft-reload.md) supersedes the original page-only draft policy. A reload can recover unsent edits and query the last launch ID. Unresolved instruction retries stay on the open page. Separate devices rely on the host's revision and identity checks. These tests do not measure usability with participants, exercise every OS input method or verify a paid provider.

## Design references

- [Nielsen Norman Group's usability heuristics](https://media.nngroup.com/media/articles/attachments/Heuristic_Summary1_A4_compressed.pdf) inform progress reporting and recovery.
- [Microsoft's guidance on correcting AI output](https://www.microsoft.com/en-us/haxtoolkit/guideline/support-efficient-correction/) informs the revision and copy paths.
- W3C describes [review before submission](https://www.w3.org/WAI/WCAG22/Techniques/general/G98), [status announcements](https://www.w3.org/WAI/WCAG22/Techniques/aria/ARIA22) and [dialog focus](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/). This audit does not establish WCAG conformance.
- React documents [state identity across conversations](https://react.dev/learn/preserving-and-resetting-state) and [late responses](https://react.dev/learn/synchronizing-with-effects).
