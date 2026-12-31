# 0030. Bounded review of failed advice

## Decision

New Studio workflows with recovery and sufficient attempts default to a single auditor using the configured Supervisor in an isolated session. An explicit list overrides this choice. Set cascade to false to opt out. Previously reviewed batches retain their routing. Each configured model can receive task requirements and public evidence and incur charges. The owner selects every model. Legacy recovery and single-episode automatic diagnosis keep their separate policies.

The host counts consecutive sealed failed attempts on an immutable started task. A failed implementation check and a rejected QC count at most once per attempt. Missing evidence stops consultation. A restart cannot replay a claimed call. Each reviewer can only advise or pause. Host tests and an independent current QC pass remain mandatory.

The host keeps separate counts for spending and advice. A sealed inconclusive QC result consumes one attempt and one QC round. It ends the failure streak, as does a sealed pass that the owner sends back for rework. The review must match the writer, commit and criteria. For example, an inconclusive review followed by two failures spends three attempts and counts as two consecutive failures. If a receipt is missing at a consultation check, Home identifies the task and attempt and asks the owner to recover the records before starting again.

At the configured threshold the Architect advises. After another failure, the returning reviewer revisits its advice. A fresh auditor first diagnoses from the evidence without the earlier recommendations, then compares its conclusion with both recommendations. A pause from either participant forces a stop. For managed local YOLO rework, the protocol below distinguishes an objection from a pause. Each additional configured tier repeats this protocol. A tier can use at most three consultations per task, each subject to host request, time and workflow limits. Native Pi conversations are scoped by workflow, task, tier, policy and model. Never share the audit context with ordinary QC.

After an owner resumes a recorded reviewer pause, the next tier receives a host notice that identifies that decision. It cannot attribute advice to the reviewer that paused. A missing or ambiguous receipt still blocks the next tier. Adding an unrelated checkout does not invalidate the earlier consultation. Refusal or exhaustion stops new dispatch while allowing already admitted siblings to record their outcomes.

The automatic stop uses the total attempts spent, even when an inconclusive review resets the streak. At that stop, Home offers a single retry with the remaining lifetime budget, a fresh QC session, a fresh writer and QC pair, or continued suspension for a new approach. Start remains explicit. Each retry spends one attempt and returns to the same stop on failure. Review records, prior tests and charges survive resets. No additional paid audits run after exhaustion. Rethinking leaves the task paused. Changing the goal requires an owner decision and a new plan. No semantic deduplication is claimed across independently created workflows.

### Repair before asking the owner

A technical disagreement used to stop scheduling for the entire workflow.
That also changed the admission generation of unrelated writers, including
a writer about to submit its first check. Treating every pause as advice
instead would discard real owner decisions and unsafe execution warnings.

For **new Architect consultations** on proved failures in a managed local
YOLO workflow, require a structured response. The host checks local-owner
policy, Studio reporting scope, the exact local-only delegation (not an
implicit default), managed Durable worktrees, sandbox checks, a quality
profile and no publication, finalization or automatic diagnosis. It chooses
the stage. This applies to the initial Architect as well as cascade tiers.
Other profiles, Supervisor incidents, missing-proof stops and clarification
screening retain their protocols.

| Reply | Returning or independent participant | Final Architect decision |
| --- | --- | --- |
| `repair` with a change or investigation and a discriminating check | Pass the proposal to comparison | Advise the next eligible writer |
| `impasse` with an obstacle and the minimum missing input | Pass a technical objection to comparison, not a veto | Stop and ask the owner if no safe approach survives |
| `block` with a specific owner choice, authority, uncertain execution or safety reason, obstacle and required intervention | Mandatory stop, even if comparison proposes a repair | Mandatory stop |

The model judges the technical meaning. The host validates the closed reply
shape, field lengths and stage, not the wording. Wrong or unavailable
responses cannot launch rework. The existing review key includes the phase.
Participant advice is only for the comparison. A blind request receives no
earlier proposals. Only a final repair without a veto goes into the fresh
writer's prompt, as untrusted advice. The engine does not pause or advance
the control generation for that advice. Every attempt still consumes its
ordinary budget, requires its own admission and verification, and needs
independent QC to pass. No new call, retry permit, approval, external job,
answer or exception to a hold is granted.

Keep the existing incident identity, claim and decision records. Never
relabel an old pause by reading its prose or interpreting a restart as an
owner decision. Existing participant pauses remain vetoes. The ordinary
explicit resume rule above still applies. A recovery card identifies the
stopped Architect and shows the public finding even if settlement appended
another diagnostic. It does not gain new controls.

`tests/recovery-counsel-integration.test.mjs` exercises parallel writers,
restarts, old decisions, mandatory stops and independent QC with scripted
model and worker ports. `tests/recovery-plan.test.mjs` checks scope and
invalid replies. These tests do not certify model judgment or a real
project's evidence. The core cascade arithmetic does not change.

### Comparisons without an eligible winner

Home offers selection only for verified, unblocked candidates. If none qualifies, Home shows each candidate's remaining attempts and any recovery choices. The comparison limit, the task ceiling and the remaining QC rounds all constrain retries. A retry permit applies to one candidate and one attempt. The owner starts scheduling separately. Other stopped candidates stay paused, and downstream work still requires a verified selection. Owners may leave the comparison paused or reconsider the approach when no retries remain.

### Review identity after a stop

A retry keeps the previous review for diagnosis. Starting the retry closes any pending `qc_finalized` dependency until the new attempt receives its own verdict. If a host check fails before QC, an exhausted task has no current review to diagnose. A PASS that the owner sent back for rework cannot be restored by requesting and then cancelling another intervention. Cancelling a stale hold from an older installation returns the task to owner review.

Admission, dependent Git integration, finalization and publication check that the passing verdict belongs to the current attempt. A second intervention after a completed diagnosis on the same passing review also invalidates an older cascade result. A saved workflow with a stale PASS requires reconciliation before restarting. The host preserves its history.

## Evidence and limits

[EvilGenie](https://arxiv.org/abs/2511.21654) studies test editing and hardcoded answers. [SpecBench](https://arxiv.org/abs/2605.21384) distinguishes visible checks from the intended specification. [Self-Preference Bias](https://arxiv.org/abs/2410.21819) motivates separating reviewers. We pin and rerun earlier host-recorded RED and coverage tests on each later verification for the same task. These protections do not detect every hardcoded answer, freeze arbitrary repository tests or prove that a model is impartial.

Cascade.lean covers streak thresholds, incomplete history, the lifetime stop, retry and comparison budgets, permits and the two-input pass condition. Conformance tests compare the scheduling arithmetic. Database durability, session isolation, provider responses and sandbox checks require integration tests.

### Resolving the last unsuccessful review in Pi Roam

A writer can spend several attempts on failing host checks before reaching QC.
The owner may request an investigation while the final attempt is running.
After the investigators and the synthesis finish, Home must offer a decision
even when the writer has no further attempts.

| Current review and evidence | Owner decision | Result |
|---|---|---|
| Missing report, stale attempt, wrong run or unfinished investigation | No decision about the result | Keep the hold |
| PASS at the attempt limit | Accept the pass | Apply ordinary dependency checks |
| Failure or inconclusive verdict at the attempt limit | Close without retry | Keep the step in `needs_human`. Preserve the verdict and all counters. Allow edits to unstarted work once all interventions are resolved. |
| Attempts remaining | Use existing rework and QC budget rules | A cascade stop still requires its own retry permit |

The workflow records the decision and exact QC run with the amendment.
Closing the investigation never selects a winner, approves work or opens
a dependent, including one gated on `qc_finalized`. A failed host check
on the last attempt has no upcoming QC to reserve. The inspector and
the command handler both check the limit. For ordinary tasks without a
pinned cascade or comparison, the host supplies its configured attempt
limit separately from the owner's command. If the owner lowers the limit
while paused, previously spent attempts still count. A simulation without that
context cannot infer a limit from the number of QC rounds.

[CoreDiagnosis.lean](../../formal/CoreDiagnosis.lean) checks the decision
rules. Its [adapter](../../formal/core-diagnosis.mjs) exercises 192 states
with a pinned limit and 288 with a host limit, including 96 after a reduction. [Core tests](../../tests/core-diagnosis.test.mjs)
exercise all four dependency gates and both orders of planning and review.
The [Roam restart test](../../tests/roam-node.test.mjs) checks the inspector,
host, Home receipt and SQLite state with simulated agent reports. The proof
assumes the evidence flags and the limit are accurate.

### Sealed exhaustion after a rebuild

A completed Supervisor rebuild can consume the last implementation and QC
slots and still return a non-pass. This is a stopped, **unverified** plan,
not a request for a retry that cannot be admitted. Report `exhausted` only
when both ceilings are spent, the rebuild and its prior rework are resolved,
all runs are sealed, the last writer and independent review match their
committed evidence, and every unstarted step is blocked by this non-pass.
A `qc_finalized` edge from that step is not by itself a blocker. Manual
pauses, reviews awaiting a decision, missing evidence, queued work, contests,
publication and other runnable branches keep their ordinary handling.

The host derives this outcome on report refresh and restart. Home replaces
the superseded question with an informational result at the same workflow
revision and scheduling generation. It is not a completion report or an
owner reply. Studio retains its optional paused replanning marker. A no-op
Start is rejected before preparing worktrees. No dependency opens, no
hold is released and no run, permission, verdict, budget or source record
is rewritten. The underlying task remains `needs_human`; the exhausted
status describes the current plan, not a new way to pass QC. A changed
plan must be checked again. No automatic summary or lesson is generated.

### Reviewing an exhausted step after sibling settlement

A sealed non-pass can release the review gate without spending an attempt or starting another run (see [ADR 0054](0054-owner-project-checks.md)). Keep the live intervention and its separate Start. The public text filter also masks opaque strings such as full Git object IDs and long paths. For a single eligible paused retry, Home may show grouped digits and file breadcrumbs only for the exact current HEAD and regular blobs verified in this workflow's pinned repository. Read the immutable tree, not working files or another project's current settings. Recheck these references on every read and decision, screen the complete rendered terms, and require the full criteria. A hidden field, missing file, changed HEAD or unverifiable repository cannot grant a retry. This presentation does not apply to Git permissions, review of a hold, ordinary Start, model advice or automatic decisions.

### Resuming after the last retry decision

After the last retry decision, an ordinary step may be ready with no comparison or stopped sibling left. For that case, project a task-bound **paused** post only for the exact original host cascade stop, a ready step at its automatic limit with the next-attempt permit and remaining implementation and QC budgets, and settled, resumable scheduling. The stop record alone grants nothing. A different stop, including an appended settlement fault, must not be recast as this pause. Restore derives the post from the same durable state; it neither grants nor spends the permit.

[Plain resume](0055-structured-order-intent.md#existing-graph-interventions) remains a separate explicit scheduler operation, even when a private title suppresses the Home buttons. A recovery post is still not a Coding control. The original chat cannot submit a retry decision through that operation.

### Explaining retry choices in Coding

The automatic notice and the original owner's explicit status read share one read-only projection. Use the actual ordered Home labels, attempt and QC counts from the same paused revision and generation, the budget advice and a bounded public review excerpt. Neither an earlier report nor the counters imply which choices are available. Never manufacture options for a hidden or unsettled decision. The Coding model, not a fixed rule or another model call, weighs the available evidence and explains its own recommendation in the owner's language. This is not a control, approval, promise of success or request to start. The live card and separate Start remain mandatory for a retry.

A blocked intervention and its later actionable version can share Home's draft key. For new notices reserve a separate waiting identity for the empty, non-rebuild intervention on a step needing a human. Recheck it before sending. Keep the original delivery key for the offer and Supervisor review, and do not replay already recorded deliveries on upgrade. An explicit status read can show a current offer even if a legacy notification was consumed or automatic chat updates are off.

### Live retry buttons in the original chat

Dashboard v13 adds optional retry references to the existing owner return link, not to model output. Bind the post ID, question key, task and event digest to the original receipt, project, workflow, session and conversation. The original notification and composer resolve fresh Home data. One current offer gets a vertical list of numbered rows above the input. If several are available, open the list rather than guessing a target. Only actual, ordered options on an eligible paused intervention become buttons. The assistant's text, its recommendation and a typed number cannot select one.

Roam 1.11 exposes a composer part below the input but has no header slot for plugins. From that part, use the public web portal in the adjacent Elanor composer header only after checking the named composer container and the field immediately after the header. No global pane lookup, editor replacement, CSS offsets, or relocation of host nodes. If the layout does not match, explicitly direct the owner to Goals. Keep the run meter, Goals and other controls below the input. Start the list in Japanese, with a per-offer English switch in an English UI. No account preference, source evidence or choice ID changes.

One deliberate press on a live retry option is the owner's confirmation. State this before the buttons. Keep the scope, requirements, criteria, advice, budget and review available before selection: inline on the Home card, expandable in the notification and composer. Reading them is not itself a decision. No second modal. This rule is specific to retry choices, not to permissions, holds or resuming the graph.

Claim the shared submission slot synchronously, then re-read the frame. Withdraw a changed or disconnected decision. All views on a page share one attempt per instance, scope and post; an uncertain reply is not resent. Only Studio's existing versioned Home reply can record the selection. This is not a Supervisor approval, an extra attempt beyond the configured limit, or a combined decision and Start.

## Shared local YOLO controls

For Studio-owned Durable workflows in local-owner mode, require the exact persisted local allowlist (commit and integration only), sandbox, managed worktrees, quality and recovery. Exclude publication, finalization, automatic diagnosis, unconfirmed retirement, pending or declined authority and live owner intent. Neither the current project toggle nor a notification grants rights. No provider calls are added.

* In parallel mode, when the remaining stop is an exhausted cascade and all unsealed work belongs to other current workers, retain the running generation. The normal capacity and input checks still consume each queued reply once. When no such work remains, stop normally. Owner Pause, holds, unsettled or unknown work, pending plan changes and other stop classes are not restart instructions. A legacy pause may expose Start for queued workers or an already authorized retry only at the exact host cascade stop. This never releases the stopped sibling.
* The last funded Architect decision may include an optional typed contingency on a technical repair: keep sessions, reset QC, or reset both. Store it with the recovery event. This is not a standing retry. Reconstruct the exact incident, profile and failure series. Only a subsequent definite host non-pass at the limit in that same enabled generation, with all runs sealed, unchanged authority, no overrides, no interrupted or unissued job and room for both implementation and QC, can record one cascade decision. The next tick still needs normal admission. An objection, veto, absent choice or manual pause cannot produce this authority. The permit is consumed by attempt number. The original ceiling remains hard.
* An already-funded Supervisor proposal for a proven QC failure streak may explicitly select local application using a configured profile. Stage the validated proposal first. Recheck authority and model overrides before applying. The parent stays held for the existing read-only investigation and synthesis. A pending decision on restart is never automatically approved. The explicit operator rebuild setting remains separate.
* Manual mode and strict production keep their old authority. Neither technical decisions nor GUI or chat selection constitute QC, safety attestation or publication authority. Lean checks the sibling predicate against the shipped implementation, not the platform, model judgement or live resource safety.
