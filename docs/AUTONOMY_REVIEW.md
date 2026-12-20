# Autonomy review

This review covers [`dcdce63`](https://github.com/zkamiyama/pi-micromanager/tree/dcdce6383575d006f5dba56664ed698573e6bdb5). **Preserve operator decisions and verification evidence before extending autonomous execution.** On resume, check what completed, what failed and who can authorize another attempt.

On Node.js 24.24.0, the baseline `npm run check` passed 451 tests and skipped two because the host denied Linux namespaces. The findings below come from code review and additional local tests with temporary repositories, SQLite and simulated model responses. See [follow-up implementation and review order](#follow-up-implementation-and-review-order) for the changes prompted by the rollout questions. The linked pull requests are proposed changes. Check each pull request for its current status.

## Review order

1. Check operator control and evidence first. A paused workflow must stay paused, and a writer must pass the agreed checks.
2. Check capacity and recovery under concurrent work. Include the last available slot and a restart at each recorded decision.
3. Review the three autonomy changes below. Compare outcome quality on matched tasks before enabling stricter limits.

## Priority fixes and acceptance criteria

| Area | Failure at the reviewed revision | Acceptance scenario | PR |
| --- | --- | --- | --- |
| [Studio launch](../studio/workspace.mjs) | Replaying a launch after restart can reconfigure and restart a paused workflow. | Pause, change the default profile, restart and resend the batch. Preserve the saved profile and pause until an explicit resume. | [#121](https://github.com/zkamiyama/pi-micromanager/pull/121) |
| [Workflow identity](../src/core/store.ts) | After diagnosis adds tasks, replaying the original create request conflicts with the expanded graph. | Reopen storage. An exact replay returns the expanded workflow unchanged. Reject a different original specification. | [#138](https://github.com/zkamiyama/pi-micromanager/pull/138) |
| [Commit approvals](../src/automation/permissions.ts) | A stale request can remain pending and prevent cleanup. | Advance the revision. Retire the stale request, preserve historical decisions and ask again for the new attempt. | [#126](https://github.com/zkamiyama/pi-micromanager/pull/126) |
| [QC recovery](../src/automation/engine.ts) | A crash after recording inconclusive QC under a quality profile can lose the required pause. | Restart just before and just after sealing. Restore the pause without rerunning tests or admitting another writer. Honor a subsequent resume once. | [#130](https://github.com/zkamiyama/pi-micromanager/pull/130) |
| [Review evidence](../src/runtime/production-tools.ts) | A read can credit lines beyond the delivered output. | Clip a long multibyte line and request a range beyond EOF. Neither earns a citation. | [#125](https://github.com/zkamiyama/pi-micromanager/pull/125) |
| [Studio diff](../studio/host.mjs) | A historical diff can show a later commit. | After a second review, the first diff must still use its own sealed commit. | [#133](https://github.com/zkamiyama/pi-micromanager/pull/133) |
| [Node tests](../src/runtime/quality-checks.ts) | An assertion failure can mask a simultaneous setup error. | Mix a failed assertion with a crashing fixture and keep writes locked. Reject zero registered tests. | [#127](https://github.com/zkamiyama/pi-micromanager/pull/127) |
| [Python tests](../src/runtime/quality-checks.ts) | A crash quoting a prior assertion report can unlock writes. A real assertion subclass can be rejected. | Inspect the actual unittest result. Accept a genuine assertion subclass and reject a combined error and failure. | [#141](https://github.com/zkamiyama/pi-micromanager/pull/141), after [#127](https://github.com/zkamiyama/pi-micromanager/pull/127) |
| [File edits](../src/security/sandbox.ts) | JavaScript replacement tokens can change inserted text. | Insert literal `$&` and `$$` and compare the resulting bytes. | [#122](https://github.com/zkamiyama/pi-micromanager/pull/122) |
| [Cancellation](../src/automation/engine.ts) | Cancelling an intervention can strand a running planner after the last QC. | Let the planner finish late. Seal verified evidence once, keep the cancellation and discard the proposal. | [#134](https://github.com/zkamiyama/pi-micromanager/pull/134) |
| [Scheduling](../src/automation/engine.ts) | A planner and a worker can both claim the last slot. | At concurrency one, interleave a planner between reservation and launch. Count each run once. | [#123](https://github.com/zkamiyama/pi-micromanager/pull/123) |
| [Graph capacity](../src/core/workflow.ts) | Pending interventions can promise the same remaining graph capacity. | Near 512 tasks, reserve room for all pending investigators and synthesis tasks. Reject colliding run identities. | [#124](https://github.com/zkamiyama/pi-micromanager/pull/124) |
| [Final task capacity](../src/automation/admission.ts) | Reservations can consume the last slot even when final integration needs it. | Try two five-node investigations on a 502-node workflow. Keep one slot for final integration. | [#132](https://github.com/zkamiyama/pi-micromanager/pull/132) |
| [Project limits](../studio/workspace.mjs) | Multi-project Studio omits owner-supplied run limits when creating each host. | Set a one-request limit and check it on both new and reopened projects. Reject invalid limits before creating directories. | [#136](https://github.com/zkamiyama/pi-micromanager/pull/136) |
| [Dependency admission](../src/automation/admission.ts) | Studio previews independent steps 1 and 2 feeding step 3. Fast-forward validation rejects the join after project creation. | Show the added 1 → 2 dependency before Start. Keep valid branches independent. Reject an unsupported direct submission before creating any project in the batch. | [#131](https://github.com/zkamiyama/pi-micromanager/pull/131) |
| [Final integration](../src/automation/engine.ts) | Following a completed diagnosis, the merge check expects a QC-approved commit from a read-only task. | Keep the hold until the owner resumes. Wait for all required work, then allow only approved implementation commits as merge inputs. | [#128](https://github.com/zkamiyama/pi-micromanager/pull/128) |

A separate display issue affects the workflow list ([#135](https://github.com/zkamiyama/pi-micromanager/pull/135)) and the Autopilot list ([#129](https://github.com/zkamiyama/pi-micromanager/pull/129)). Freeze time and insert 101 workflows or 206 configurations. Prefer the latest insert when timestamps tie at the 100- and 200-row limits. Keep the scheduler inventory independent of both limits.

## What to borrow from other harnesses

The proposed regression tests check specific behavior. The cited systems use different models, tools and workloads, so their results cannot predict success rates here.

### Detect repeated failures within a run

[OpenHands](https://github.com/OpenHands/software-agent-sdk/blob/63e73d8d4e7512a898eae1ade6e19fb66251e717/openhands-sdk/openhands/sdk/conversation/stuck_detector.py#L366-L417) gives a corrective hint before stopping a repeated error. [Wink](https://arxiv.org/abs/2602.17037v2) studied targeted intervention in a coding IDE. In our [Durable runner](../src/runtime/durable-runner.ts), four consecutive reads of the same missing file produced four errors without a change-of-approach hint.

[#137](https://github.com/zkamiyama/pi-micromanager/pull/137) gives one hint on the third consecutive failure with the same tool, arguments and error across distinct model requests. Duplicate calls within one response count once. A success, different failure, accepted user input or restart clears the streak. Only a digest is retained for comparison. An owner can set `limits.maxRepeatedToolErrors` to 4–64. At the limit, the host records failure before another request so a provisional PASS cannot advance the workflow after restart. Forced stopping defaults to off.

In [one CLI study](https://arxiv.org/abs/2607.09510v2), 433 of 610 successful runs included an error. [TokenEconomizer](https://arxiv.org/abs/2610.22732) also distinguishes useful repetition from waste. The three-failure threshold is a local design choice. Test [legitimate polling](https://github.com/OpenHands/software-agent-sdk/issues/762) and [progressive corrections](https://github.com/OpenHands/software-agent-sdk/issues/6277) as counterexamples.

### Pass useful findings to a fresh writer

[Aider](https://github.com/Aider-AI/aider/blob/5dc9490bb35f9729ef2c95d00a19ccd30c26339c/aider/coders/base_coder.py#L1616-L1623) can feed test errors back into repair. [Fail-Fast, Restart-Smart](https://arxiv.org/abs/2608.03222v1) evaluated carrying a candidate diff into a fresh attempt. Our [rework prompt](../src/automation/engine.ts) includes recent implementation and QC evidence but omits the synthesis report.

Following the feedback approach in [Reflexion](https://arxiv.org/abs/2303.11366), [#139](https://github.com/zkamiyama/pi-micromanager/pull/139) passes a bounded excerpt of the sealed synthesis to the first writer after explicit rework approval. The excerpt must match the task and the preceding review. The writer receives it as untrusted advice. Raw transcripts and private reasoning stay out. The next reviewer and later writers receive no excerpt.

[PatchDiff](https://arxiv.org/abs/2503.15223v2) found behavioral differences among patches that passed existing tests. Retain independent checks and ask for a counterexample to the proposed repair.

### Count requests across sessions

[mini-SWE-agent](https://github.com/SWE-agent/mini-swe-agent/blob/eea7bc9f9c5eed05a176203c4eb8734c95d26e1e/src/minisweagent/agents/default.py#L100-L155) tracks calls, cost and time. Our [Durable limits](../src/security/run-safety.ts) default to 120 model requests, 500 tool calls and one hour per run. A new attempt starts another allowance.

[#140](https://github.com/zkamiyama/pi-micromanager/pull/140) builds on [#137](https://github.com/zkamiyama/pi-micromanager/pull/137). Set `limits.maxWorkflowModelRequests` to share a request ceiling across Durable writers, retries, QC and diagnostics. The default is zero, which disables this ceiling. Multi-project Studio needs [#136](https://github.com/zkamiyama/pi-micromanager/pull/136) to forward the settings. With one request left, admit a single caller across two ledger connections. After restart, include earlier failed attempts and leave an unrelated workflow unaffected.

The counter excludes native PI WEB, Studio routing and provider-internal retries. It cannot bound money spent or elapsed time. Measure the per-request inventory scan on long histories before making this a default.

## Initial integration results

All 21 code changes applied together to the reviewed revision without conflicts. These results describe that local combination.

| Check | Result |
| --- | --- |
| `npm run check` on Node.js 22.19.0 and 24.24.0 | 511 passed, 0 failed and 2 skipped on each version. The host denied the Linux namespaces needed for positive filesystem and network isolation tests. |
| `npm run test:e2e:faux` on both versions | Pi Durable returned a typed report, committed the input and reopened the session without replay. The provider was simulated. |
| `npm run test:studio` and `npm run test:preview` | Three Studio scenarios and the preview passed with an alternative Chromium 158 binary. The standard Playwright download was unavailable locally. |

Local Lean and authenticated model checks remain outstanding. The individual pull requests have separate CI results.

## Follow-up implementation and review order

The following pull requests address the rollout questions and failure drills below. Review the base of each stacked change first. After a squash merge, rebase the dependent change before retargeting it to main.

| Area | Review sequence | What to verify |
| --- | --- | --- |
| Hosted acceptance | [#143](https://github.com/zkamiyama/pi-micromanager/pull/143) | Interleave two revisions in the browser. A retry must still target the original pending QC attempt, source and criteria. |
| Publication | [#144](https://github.com/zkamiyama/pi-micromanager/pull/144) → [#147](https://github.com/zkamiyama/pi-micromanager/pull/147) | Only one caller dispatches a write. After acknowledgement loss, match the original operation, repository, PR, branch and SHA or require inspection. |
| Studio batch recovery | [#121](https://github.com/zkamiyama/pi-micromanager/pull/121) → [#145](https://github.com/zkamiyama/pi-micromanager/pull/145) | Stop after the first project, reload Home and explicitly retry the remaining work. Keep existing workflows paused and reject a changed destination. |
| Host isolation | [#146](https://github.com/zkamiyama/pi-micromanager/pull/146) | Both first-input recovery and work already in flight must pass the current host's sandbox check before execution resumes. |
| History | [#131](https://github.com/zkamiyama/pi-micromanager/pull/131) → [#151](https://github.com/zkamiyama/pi-micromanager/pull/151) | Show all sealed attempts and missing evidence. Suppress percentages when the corresponding outcome count is incomplete. |
| Model progress | [#137](https://github.com/zkamiyama/pi-micromanager/pull/137) → [#150](https://github.com/zkamiyama/pi-micromanager/pull/150) and [#140](https://github.com/zkamiyama/pi-micromanager/pull/140) → [#152](https://github.com/zkamiyama/pi-micromanager/pull/152) | Give one hint for a repeating cycle. Optional idle warnings exclude tool execution and work awaiting admission. Neither mechanism retries an external effect. |
| Usage | [#140](https://github.com/zkamiyama/pi-micromanager/pull/140) → [#148](https://github.com/zkamiyama/pi-micromanager/pull/148) → [#149](https://github.com/zkamiyama/pi-micromanager/pull/149) → [#153](https://github.com/zkamiyama/pi-micromanager/pull/153) | Count workflow requests and Studio routing separately. Show missing prices when a provider selects a different model. |
| Evaluation | [#154](https://github.com/zkamiyama/pi-micromanager/pull/154) → [#155](https://github.com/zkamiyama/pi-micromanager/pull/155) | Predeclare matched trials. Keep missing and incomplete trials in the denominator. Compare token use and USD estimates only where both sides have the relevant data. |

### How to inspect the results

- Run `node dist/commands/usage.js /absolute/path/to/host-state` for Durable. Run `node dist/commands/usage.js --planner /absolute/path/to/workspace-state` for Studio routing. Model estimates cannot certify a billing limit. Native PI WEB is outside both sums.
- Compare privately captured snapshots with `node scripts/evaluate-recovery.mjs plan.json receipts.json`. See the [evaluation protocol](https://github.com/zkamiyama/pi-micromanager/blob/codex/recovery-evaluation/docs/RECOVERY_EVALUATION.md). Check the planned, terminal, measured and priced pair counts before comparing results. No live provider study is claimed here.
- Keep [#136](https://github.com/zkamiyama/pi-micromanager/pull/136) in the multi-project deployment when forwarding owner limits. A stalled provider warning is advisory. Use the existing intervention controls after checking the activity and current approval state.

### Verification of the combined changes

The original 22 proposals and all 13 follow-up code changes applied together without conflicts on the reviewed revision. On Node.js 22.19.0 and 24.24.0, `npm run check` passed 554 tests and skipped the same two positive isolation tests per version. The local kernel refused the required namespace setup. Both versions passed the credential-free Durable smoke test. Three Studio browser scenarios and the preview passed using an alternative Chromium 158 binary. The timestamp tie regression passed 12 consecutive runs with [#129](https://github.com/zkamiyama/pi-micromanager/pull/129) included.

[The required isolation job for #146](https://github.com/zkamiyama/pi-micromanager/actions/runs/50693851405/job/156427027901) passed 57 tests on a compatible GitHub runner. It confirmed the original input ran once in a new isolated worker, the worker could not read the host marker and the network namespace differed. This result applies to that revision and host. Recheck isolation on the actual deployment host before relying on it.

## Rollout checks to repeat on the target environment

| Priority | Gap | Decision before expanding autonomy |
| --- | --- | --- |
| First | Successful process isolation and recovery on the target host | Run the required namespace tests on a compatible host. Check that a refused sandbox never falls back to host execution. |
| First | Confirmation of an external write is lost | Crash directly after a sandboxed test transport accepts the write. Match the receipt to the destination and revision, or pause for inspection. |
| Next | The operator sees only a recent activity window | Compare a long workflow against its full ledger. Display the denominator and identify missing history before estimating completion or failure rates. |
| Next | Usage outside the Durable request counter | Measure model-specific input, output and cached tokens across all roles. Show missing pricing data as unknown. |
| Before wider rollout | Impact of recovery hints and diagnostic handoff | Use fresh worktrees and matched tasks. Keep the model, limits and evaluation suite fixed. Compare completion, total calls, elapsed time, operator interventions and premature stops. Include incomplete trials. |

## Failure drills

- **What if a batch starts only some projects?** The [launch loop](../studio/workspace.mjs) records an outcome per project. Stop after the first start, lose the response, and retry the batch. Show the status of each project and preserve any pause. Never infer that the whole batch failed.
- **How should the host detect more complex stalls?** Compare an alternating error cycle with a healthy long-running command and a worker waiting for approval. Measure idle time separately from total elapsed time. Exclude legitimate waits before suggesting a recovery action.
- **Can a checkpoint account for an external write?** [LangGraph](https://github.com/langchain-ai/docs/blob/43e52eefd92eecd5dce3ac61f3e4a3b9dfcc5875/src/oss/langgraph/fault-tolerance.mdx#L277-L377) distinguishes checkpoint recovery from external side effects. Use a stable operation identifier across restart. Check the outcome when the destination has no deduplication support. Never repeat an uncertain write on a timer.

Operator approval and hold requirements remain in force. Live provider performance, isolation on a deployment host and unattended operation across multiple hosts still require local evidence.
