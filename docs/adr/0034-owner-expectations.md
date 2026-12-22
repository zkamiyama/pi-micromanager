# 0034. Check the promises owners rely on across Studio

## Decision

Start with a person's goal, the last decision they could see and the effects they authorized. Keep an independent, executable rule in Lean 4. Compare that rule with observations from the production boundary where the promise can fail. Keep known incidents as regressions even if the screen changes.

An owner starts work in one tab, pauses in another and returns after a network failure. For each transition distinguish the confirmation, arrival, admission, dispatch and settlement. A click can precede a later pause yet arrive after it. A server can commit a launch even when the browser never receives the response. A finished worker can still need its result recorded when the owner has already declined another step.

### What the owner can depend on

The numbers identify the original v1.0.1 review cases. Each row also applies to new variants of the same journey. The final column names executable models or regression programs. Browser-only observations, such as whether a button fits, remain explicit test cases.

| Owner's goal | Rule and observable outcome | Executable checks |
| --- | --- | --- |
| Authorize a particular configuration (01) | Show effective decisions including defaults. Require the version seen at confirmation. A replay refers to its original receipt. Changing the destination or enabling merge requires another review. | [Consent](../../formal/UserConsent.lean), [live observations](../../formal/Intent.lean) |
| Decline one operation while another finishes (02, 11) | Close admission for the DAG. Keep the refusal through unrelated workflow progress. Finish recording previously admitted work without starting another worker, review or Git operation. | [Control](../../formal/UserControl.lean), [Home race](../../tests/home-refusal.test.mjs), [integration race](../../tests/yolo-convergence.test.mjs) |
| Pause a running plan from another tab (03) | Replaying any number of older resume requests leaves the new pause intact. A current, otherwise admissible request still resumes. Confirm against the same workflow. | [Intent](../../formal/Intent.lean), [standalone](../../tests/intent/resume.mjs), [workspace](../../tests/intent/workspace.mjs) |
| Review what an agent will change (04, 06) | Surface the approach, acceptance tests, exclusions and trailing constraints before consent. Preserve the approved goal during replacement. Refuse additions if that goal was withheld. | [Scope observation](../../tests/intent/scope.mjs), [plan checks](../../tests/workspace-supervision.test.mjs) |
| Paste a condition or answer (05) | Preserve over-limit input for correction. Block submission and indicate the excess. Count UTF-16 units consistently with the host. Validate criteria individually and as a list. | [Views](../../formal/UserViews.lean), [browser](../../tests/views-regression.mjs) |
| Diagnose a problem or return to a chat (07, 16) | Keep diagnostic excerpts separate from Home even before creating a project. Identify native history after reload. Start a new thread without erasing project notes or changing the destinations of existing reports. | [Memory](../../formal/UserMemory.lean), [conversation](../../tests/ux-conversation.mjs) |
| Recover a launch after losing the response (08, 17, 18) | A saved revision has one outstanding planning claim. Reject a distinct request that tries to claim it again. Reuse an available receipt. Retire only the submitted revision, including a manually launched plan. | [Drafts](../../formal/UserDraft.lean), [request identity](../../formal/HomeLaunch.lean), [browser](../../tests/draft-regression.mjs) |
| Resume after a failed review (09, 12) | Acknowledge a recorded pause as an owner decision. Keep the reviewer attribution intact. A missing record still blocks. Reuse an existing consultation when only an unrelated checkout changed. | [Control](../../formal/UserControl.lean), [recovery](../../tests/recovery-counsel-integration.test.mjs) |
| Withdraw an unstarted comparison (10) | Preserve the original task and dependencies. Retire extra identities. Keep scheduling paused. Require new consent before edits. No early adoption, cancellation of started work or removal of an intervention. | [Comparison](../../formal/UserComparison.lean), [restart and cancellation](../../tests/comparison-cancel.mjs) |
| Receive simultaneous updates (13) | Serialize turns on one native session, keep independent sessions separate and let the next turn proceed after a rejection. | [Session tests](../../tests/home-sessions.test.mjs), [browser](../../tests/ux-conversation.mjs) |
| Inspect the evidence and notes to be shared (14, 15) | Prioritize matching public fields. Bind reviewed excerpts and matching memory previews to the send. A preview containing zero notes is still a preview. Stop if the reviewed content changes. | [Memory](../../formal/UserMemory.lean), [evidence](../../tests/workspace-supervision.test.mjs) |
| Keep edits and work in the right project (19–21) | A conflict preserves the local copy for review. Reopening a saved plan selects its project. A project without a current DAG cannot default to editing another project. | [Drafts](../../tests/draft-regression.mjs), [views](../../tests/views-regression.mjs) |
| Triage a stalled task (22–24) | A run waiting for an answer cannot simultaneously count as running. Keep errors visible in Important even after a later status change. Preserve access to the conversation in a short viewport. | [Views](../../formal/UserViews.lean), [browser](../../tests/views-regression.mjs) |
| Share an image once | Selecting a local preview alone grants nothing. Each attachment permits one submission attempt. A lost response cannot authorize another upload. Check payloads at both the browser and provider boundary. | [Media](../../formal/UserMedia.lean), [browser](../../formal/user-media.mjs) |

### How to reproduce a violation

Run these checks from a Linux checkout after installing dependencies. Use the Lean version pinned in [lean-toolchain](../../formal/lean-toolchain).

```sh
npm run check
npm run test:lean
npx --no-install playwright install --with-deps --only-shell chromium
npm run test:ux
npm run test:studio
```

* **test:lean** runs the kernel-checked models and compares generated cases with the reducer, scheduler, permission and recovery ledgers, draft database and renderer. The [comparison runner](../../formal/user-comparison.mjs) enumerates nine actions through depth seven, including the first refused action after each valid prefix. It replays the shortest traces first for four task ID lengths. A 59-character task exposed a generated alternative ID longer than the protocol limit.
* **test:ux** records DOM text, scheduling generations and receipt fields from disposable local projects. Lean decides whether these observations are consistent. A missing field fails the harness. The image test replays Lean journeys including response loss and inspects the provider inputs. The browser uses scripted models. Publication stops before dispatch.
* **test:studio** covers user-facing paths and fault injection outside the small models. **check** covers the actual transition, persistence and receipt implementations. A broken probe, failed assertion or failed Lean elaboration must fail CI.

### Scope of the guarantee

Theorems quantify over the states and assumptions in their modules. Implementation checks cover the generated traces and the observations captured by the harness. For example, checking a distinctive clause in a test prompt cannot certify the meaning of every paraphrase. A delivery record cannot prove the owner read it. Timing tests use controlled interleavings. They do not enumerate every possible network, filesystem, model or browser failure.

One request ID, one saved draft version, one edited copy and one human intention can differ. The database guarantees apply to the recorded identifiers. Identical prose deliberately submitted as a fresh request can legitimately start new work. The system cannot infer that two independent unsaved requests have the same intent. It assumes one active workspace owner, durable local storage and intact identifiers.

When a mismatch appears, preserve the failing action sequence, confirm the intended outcome and add a positive control. Update the contract only when the user-facing promise changes. A test that rejects every resume or every attachment is insufficient.
