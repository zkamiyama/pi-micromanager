# 0040. Preserve the owner's choices across delays and retries

A person can pause a workflow, answer a question, switch projects and come back later. The answer should be waiting. Scheduling should still be paused. Resuming should deliver the answer once, even when another branch is waiting for a winner.

## What the owner can do

- **Check a message before retrying.** If delivery is uncertain, check the conversation. Retrying the same saved instruction in the same session reuses its request ID. A change to the text or delivery timing can create a second instruction. Acceptance only means the command was admitted.
- **Compare conflicting drafts.** If another tab changed a saved message, Studio stops before dispatch. Compare the text, timing and run in Drafts. Choosing the saved copy updates the editor. It cannot send the message.
- **Check who receives evidence.** Home can pass a work request to a separate Planner. Review both recipients. Once the browser attempts the request, attaching the evidence again requires another review. Already shared information may remain in conversation history.
- **Resume deliberately.** A saved answer can remain queued. Resume allows all eligible steps to run and may incur charges. A held step still needs its own decision.

## Observable contracts

The following scenarios extend [the state inventory](0037-owner-continuity.md#where-the-state-lives), [draft recovery](0038-owner-recovery.md) and [single-project restart](0039-standalone-restart.md). Each row states what to observe after the event.

| Starting point and event | Required outcome | Checks |
|---|---|---|
| I open a saved plan, then close or reopen Drafts, delete the plan, edit it or choose another row while the read is pending. | Only the current visit, latest selection and unchanged edit can move focus or replace the editor. Ignore late failures too. | [DraftVisit](../../formal/DraftVisit.lean), [browser](../../tests/draft-visit.mjs) |
| I type an incomplete plan, cancel a review or fail to delete a draft. | Preserve indentation and empty lines. Normalize at launch. Ask before discarding edits. Keep the editor usable after a failed deletion. | [Draft scenarios](../../tests/draft-visit.mjs) |
| I edit future work by hand. | Identify missing fields, reserved, duplicate or retired IDs and invalid worktree counts before preview. Prevent empty changes. Declining discard keeps the edit. | [Manual changes](../../tests/owner-review.mjs) |
| I retry after a lost reply or turn on draft saving after the first send. | Keep one delivery ID for the same edit. Recheck the run after saving. Reject a changed, deleted or expired saved revision before dispatch. Show a definite rejection separately from lost delivery. | [Saved messages](../../formal/draft-visit.mjs), [browser](../../tests/owner-messages.mjs) |
| I reopen single-project Studio, use a stale tab or change timing after an uncertain send. | Restore the selected workflow. Reserve the instruction and ID together before sending. Block stale writes. Ask before replacing pending intent. Reopening alone sends nothing. | [StandaloneRestart](../../formal/StandaloneRestart.lean), [restart](../../tests/standalone-restart.mjs), [SQLite](../../tests/standalone-recovery.test.mjs) |
| I edit large drafts in quick succession. | Keep simultaneous saves within the browser's shared keepalive budget. Use an ordinary request for overflow. Wait for a save receipt before relying on a reload. | [Single project](../../tests/standalone-resume.mjs), [multiple projects](../../tests/draft-visit.mjs) |
| I attach a search, then change project, conversation or provider, remove the attachment or lose the reply. | Clear that grant. A failed save before dispatch preserves the attachment and text. Manual launch cannot silently bypass the choice. | [OwnerEvidence](../../formal/OwnerEvidence.lean), [browser](../../tests/owner-evidence.mjs) |
| A comparison has a winner available while a different branch stops. | Offer the independent branch's eligible recovery actions. Do not offer a candidate retry and selection for the same comparison. Preserve approval and budget limits. | [RecoveryChoices](../../formal/RecoveryChoices.lean), [report](../../formal/recovery-choices.mjs) |
| I answer a worker or QC while paused and reopen the database. | Stop asking the answered question. Offer Resume when allowed. On resume consume the queued answer once. Ignore superseded attempts, held steps and obsolete QC requests. | [Engine and SQLite](../../tests/recovery-choices.test.mjs), [Durable replay](../../tests/durable-runtime.test.mjs) |

## Where transitions belong

We scanned the syntax trees of 150 tracked JavaScript and TypeScript files in the v1.0.7 source, Studio and renderer directories. We traced mutable fields, guards, assignments, collection and storage updates, callbacks and timers against the twelve decision families in ADR 0037. We also inspected the Python memory worker's setup, offline and serving paths. The main gaps occurred where two features interpreted the same event differently.

| Decision | State owner and rule |
|---|---|
| May a response change the current view? | The workspace tracks the dialog visit, latest action and exact draft object. Closing the dialog ends that visit. A new visit cannot revive a previous request. |
| Is this the same instruction? | Multi-project Studio uses the saved revision or the ID that predates retention. The host checks project, workflow, task, text, timing, revision and ID. Single-project Studio saves pending identity with the edit under revision control. The command target also checks run and session. |
| May this request share the search? | The Home editor binds the selection to its current recipients and conversation. The browser consumes it at dispatch. Host validation still checks the reviewed evidence. |
| Is the agent waiting for input? | The engine and supervision view share a test for the current input run. The report separates unanswered and queued input. Comparison eligibility restricts only that comparison's candidates. |

## Verification and limits

Run `npm run check`, then `npm run test:lean`, `npm run test:ux` and `npm run test:studio`. The new comparisons include 80 scheduling cases, 256 saved-message combinations, four draft visits, twelve evidence observations and nine single-project instruction observations. The Chromium cases inject delays, failed requests and lost replies. The Durable replay test uses simulated model responses.

The Lean proofs apply to the specified state models. Source scans and finite comparisons cannot establish complete coverage of user behavior, external services or assistive technology. Retry protection requires an intact request record and the same session. With draft saving off, a multi-project message's ID lives in the page. Closing a tab before a save completes can lose the edit. These checks cannot guarantee provider billing outcomes.

## Design grounds

[Nielsen's heuristics](https://media.nngroup.com/media/articles/attachments/Heuristic_Summary1_A4_compressed.pdf) motivate visible status and recovery. [W3C error prevention](https://www.w3.org/WAI/WCAG22/Understanding/error-prevention-legal-financial-data) and [Japan's Digital Agency](https://design.digital.go.jp/dads/components/modal-dialog/) informed the choice to ask at a potential loss of work. Routine typing needs no prompt.

[Dialog focus](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/), [status messages](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html) and [error identification](https://www.w3.org/WAI/WCAG22/Understanding/error-identification.html) informed the browser checks. [React's guidance on stale effects](https://react.dev/learn/synchronizing-with-effects) and [AWS's guidance on idempotent requests](https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/) informed response ownership and retry identity. The admission rules are product decisions.
