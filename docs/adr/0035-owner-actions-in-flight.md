# 0035. Preserve the owner's decision while Studio updates

## Decision

An owner can start a plan, change projects, investigate a failure and come back while earlier requests are still in flight. Bind each action to the version, destination and editor that the owner saw. Keep the result of the action separate from the next attempt to refresh the screen. This extends [ADR 0034](0034-owner-expectations.md).

For example, a person presses **Start** for project alpha. While Studio checks the configuration, they change the destination to bravo. Previously Studio could launch bravo under the earlier click. Now the edit invalidates the click. Even if the person changes it back to alpha, they must review the current plan and press **Start** again. This protects changes that may start paid work.

## How we chose the rules

* [Nielsen's usability heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/) and [Rosala on user control](https://www.nngroup.com/articles/user-control-and-freedom/) motivate separate checks for feedback, cancellation, error prevention and recovery. We check the destination and the effect of a click in addition to the label.
* [Amershi et al., CHI 2019, Table 1](https://www.microsoft.com/en-us/research/publication/guidelines-for-human-ai-interaction/) describe correction, dismissal, context and consequences in human–AI interaction. We apply these principles to the cost of a retry, the information sent to another model and the distinction between ending a diagnosis and approving work.
* The GOV.UK Design System explains how to [retain input on error](https://design-system.service.gov.uk/components/error-message/) and [prevent double submissions](https://design-system.service.gov.uk/components/button/). We test response loss, overlapping requests and rejected input.
* [W3C status messages](https://www.w3.org/WAI/WCAG22/Understanding/status-messages), the [ARIA dialog pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) and the [Digital Agency dialog guidance](https://design.digital.go.jp/dads/components/modal-dialog/) inform the keyboard and focus checks. Closing nested search first is a Studio interaction choice.

These are design sources. The operational rules, limits and test scenarios below are specific to Studio.

## Rules and observations

Each row states the observable effect under its stated conditions. The letters link to the checks below. A browser assertion covers the named trace. Only the propositions in the Lean files have machine-checked proofs.

| ID | Owner's action or interruption | Required result | Checks |
|---|---|---|---|
| 01 | Start a valid, unchanged plan | Send exactly one launch for the reviewed destination. | L |
| 02 | Edit the target or instructions during a preflight read | Dispatch nothing. Keep the new text available for a fresh Start. A collapsed step shows its edited title. | L |
| 03 | Change a target and then change it back | The first Start remains invalid. | L |
| 04 | Change the reporting option during preflight | Require another Start before a change in potential charges. | L |
| 05 | Cancel before dispatch or fail to save the plan | No launch. Allow correction after a failed save. | L |
| 06 | Submit in one project and open another | Lock only the pending project's composer. Keep shared launch preferences fixed during outstanding sends. | H |
| 07 | Reopen a pending chat or retry after a refusal | No duplicate send while pending. Keep the refused request available. | H |
| 08 | Confirm an IME choice, hold Enter, or type Shift+Enter | None submits a message. Plain Enter on eligible text submits once. | H, M |
| 09 | Reopen history before the first read completes | Only the latest visit may populate the view. | H |
| 10 | Starting a fresh thread fails | Surface the error and allow another attempt. | H |
| 11 | Review an earlier answer while drafting a clarification | Keep the draft until the owner chooses to replace it. | H |
| 12 | Retype an identical reply or switch projects before acknowledgement | Consume only the submitted edit in its own project. | H |
| 13 | A paid answer arrives while an editor is temporarily detached | Keep it with the same editor during report reconciliation. | H |
| 14 | Reopen a retained step draft or maximize a node | Restore the selected Now/Next mode and exact text including indentation. Legacy drafts default to Now. | M |
| 15 | Paste more than 16,000 UTF-16 units | Keep the full input visible for correction and block dispatch. | M, S |
| 16 | A run is waiting for an answer, retired, ambiguous, or missing a session | Do not guess a live target. Direct an outstanding clarification to Home. | M |
| 17 | Switch between the compact and full views while sending | Both show the pending state and prevent duplicate commands. | M |
| 18 | Receive a failed, uncertain, empty or unrelated reply | Retain the draft. Distinguish failure from unconfirmed delivery. Check the conversation before retrying. | M, S |
| 19 | Receive a matching success, then lose the next overview | Clear the submitted draft and keep the acknowledgement visible on refresh failure. | M |
| 20 | Search a live conversation during an update | Recount hits and preserve the selected event if it survives. Escape closes search first. Exiting the conversation restores focus to the opener. | M |
| 21 | Ask Home or Supervisor to use evidence from other projects | Require a reviewed excerpt for a nonempty query. If it changed, including a change from zero results, refuse before sending. | M, E |
| 22 | Try to attach evidence to an in-flight request | Leave the result available for later review. | E |
| 23 | Paste multiline constraints, duplicate criteria or overlong text into the DAG editor | Preserve line breaks, report the invalid field and allow a corrected preview. | E |
| 24 | Apply a DAG change, then lose the refresh | Disable discard during submission. Keep the committed result visible and offer a refresh. | E |
| 25 | Compare a step with a dependent that cannot be redirected | Reject before spending attempts. A diagnostic child created during a hold retains its original parent. | D |
| 26 | A stored ready flag outlives its prerequisite | Recheck the gate for implementation, diagnosis and synthesis. Only the hold's own investigators may inspect the held QC through its dedicated edge. | D |
| 27 | A comparison candidate fails its last attempt or QC is inconclusive | After the matching diagnosis and synthesis, Home may offer **Close this diagnosis without retrying**. Keep the failure, spend no new attempt and grant no pass. | D |
| 28 | Adopt another candidate after closing that diagnosis | Require separate selection with a current pass. Preserve each dependent's gate, including integration. | D |
| 29 | Replay a diagnosis decision or use a stale report | Do not apply it to a newer run. A spare QC round alone cannot extend the comparison's implementation limit. | D |
| 30 | Investigate a task or start the suggested task in standalone Studio | Keep selection stable and respect the role's concurrency limit. | S |
| 31 | Leave and reopen an investigation, a live run or New Task | Keep unsent fields scoped to their workflow, task or session in page memory. Clear only the submitted field on success. | S |
| 32 | Finish a standalone investigation after exhausting the QC budget | Require an explicit budget change before rework. Increasing the limit preserves the hold. | S |
| 33 | Inspect a second diff or journal item and the lookup fails | Clear the previous evidence. Identify the source task, run and revision for a loaded diff. | S |

## Executable checks

| Key | Reference model and observations |
|---|---|
| L | [Launch](../../formal/OwnerLaunch.lean) and [browser preflight](../../tests/owner-launch.mjs) |
| H | [Chat](../../formal/OwnerChat.lean) and [project switches, replies and keyboard input](../../tests/owner-chat.mjs) |
| M | [Messages](../../formal/OwnerMessages.lean), [renderer and evidence checks](../../formal/owner-messages.mjs) and [live conversation](../../tests/owner-messages.mjs) |
| E | [Editor](../../tests/owner-review.mjs) and [host](../../tests/workspace-supervision.test.mjs) |
| D | [Decision](../../formal/OwnerDecision.lean), [transition checks](../../formal/owner-decision.mjs), [adoption and replay](../../tests/owner-dag.test.mjs) and [confirmation](../../tests/owner-dag-browser.mjs) |
| S | [Standalone Studio](../../tests/owner-standalone.mjs) |

Run the [verification commands in ADR 0034](0034-owner-expectations.md#how-to-reproduce-a-violation). CI runs the new checks through the existing scripts. The UI checks use Chromium, disposable repositories and scripted model outputs. They intercept selected requests to force delays, failures and specific states. The standalone drafts last for the page lifetime. Workspace persistence remains opt-in.

The models assume distinct request IDs, stable task identities and faithful observations. Evidence equality concerns the shared excerpt, under the digest assumption. A receipt records admission to a run. It cannot prove that an agent understood an instruction. These checks neither certify accessibility compliance nor replace studies with people, physical IMEs, screen readers or live paid accounts.
