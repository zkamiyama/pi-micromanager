# ADR 0022 — Independent review and reproducible verification

Accepted for new multi-project Studio tasks. Existing workflows keep their original contracts. The hosted plugin, single-project Studio and offline demo retain their existing entry points.

## What changes for an owner

Open Home, select a project and submit a request. See [ADR 0029](0029-home-planner.md) for the default automatic start and optional review. Each step has two to six editable behavior checks and one host-added scope check. A commit still requires an explicit decision for the current attempt. The planning model has no permission tool.

New multi-project Studio plans preserve independent branches through joins. See [ADR 0025](0025-parallel-dag.md) for scheduling, Git integration and compatibility.

Use the shield on a node or maximized chat to inspect the run. Choose an attempt to see the role instructions, initial input, selected model, context, criteria, citations and host evidence. The view excludes private reasoning and credentials. The initial input does not include later steering or an SDK's internal formatting. Use refresh for an open inspector.

## Answer in Home

When you start a plan, the [Orchestrator records the return route](0023-workflow-reports.md) for each assignment under the original request. You can switch projects or reopen Studio. The Home conversation shows the project, workflow and affected step for each question. When the Supervisor pauses, check its findings here. You can also review a commit request, inspect the checks, select a verified alternative or resolve a completed diagnosis.

1. Read the original goal and the current choices. Use **Reply to Home** on that message for questions about risks or tradeoffs.
2. Choose an action or type a short reply such as `approve`, `decline` or `resume`. The main input opens a confirmation for an explicit command only when one question in the current project has choices. Use the matching card for simultaneous requests. Short answers such as `yes`, `no`, `はい` and `いいえ` are conversation. They cannot authorize work or automatically start a plan. Conversation follows the current project and model route. Questions and receipts remain visible across projects.
3. Confirm the operation and its target. Home can recommend an option. Only you can authorize it. Changes to the workflow or scheduling invalidate old confirmations. Choosing a winner also requires a reason and review of the exact DAG change.
4. Check the receipt in Home. The scheduler uses the confirmed decision and the next Supervisor consultation receives recent decisions for that workflow. An enabled workflow can continue. If scheduling was paused, choose **Resume scheduling** when ready. Resuming preserves outstanding holds and permissions.

Home reports the selected steps and their reviewed commits only after the host can verify the sealed implementation, tests and independent QC for each one. A multi-project request also gets a combined result once all its assignments have verified results. Local completion leaves Git integration and publication separate.

### Provider calls and local records

For a new model-generated plan, **Let Home** starts checked. While Studio is open, Home can send the filtered request excerpt, approved goal, recent decisions and selected evidence to the original Home provider for an explanation or recommendation. Clear the checkbox before **Start** to receive local updates only. Manual plans, restored drafts and older workflows also start with local updates only. If the original provider is unavailable, the local choices still work. Studio does not substitute another model or automatically retry a lost briefing.

The private workspace database `home.sqlite` keeps the assignment mapping, approved goal, filtered request excerpt, planner identity, automatic summaries and decision receipts. These records belong to started assignments and survive clearing drafts. Keep secrets out of requests. Follow-up questions and replies are transient. The browser reopens the current questions, latest six decisions per assignment and verified results from local state.

## Change future steps

In multi-project Studio, choose **Edit DAG** from Home or the graph. Select the workflow and check the reason beside each locked step. For example, to split `parse` into `decode` and `validate`, remove `parse`, add the two new IDs, and redirect consumers to `validate` in the same edit. Give `decode` the original prerequisites and make `validate` depend on `decode`. In parallel mode, keep independent prerequisites as separate inputs to the step that consumes them.

A reviewed replacement retains the approved Home goal. Older plans without a Home route use the existing title. A withheld goal blocks additions until the owner can supply a separate plan. To undo a comparison, pause scheduling and choose **Preview cancellation** in the DAG editor. All alternatives must be untouched, their worktrees must pass the existing edit checks and no intervention may be pending. Confirming restores the original task, retires the extra IDs and leaves scheduling paused. It selects no winner. Worktree records and prior decisions remain. Resume separately and review new permission requests.

The owner can edit manually or ask Home or the configured Supervisor for a proposal. A request may send the current plan, requirements and selected evidence to that provider. The owner reviews a preview tied to one project, workflow, graph revision and scheduling generation. It expires after ten minutes or a Studio restart. Applying the same preview twice shares one operation. If work advances, refresh and review again. A failed restart after a saved change leaves scheduling paused.

Only unstarted implementation steps can change. A pending intervention, a held task or final integration blocks edits. The host also checks reservations, active work, the Git branch and clean baseline, pending integration requests and prior integration receipts before saving. Removing a step retires its ID and keeps any worktree. The 32-worktree limit includes those retained worktrees. The graph records the latest 20 changes with their reasons and before/after specifications. New edges from previously integrated steps still require verified Git ancestry.

When an imported plan lists multiple gates on the same prerequisite, editing that edge preserves any requirement for Git integration.

### Compare implementations

Select one editable step and describe two or three approaches, one per line. Each candidate has its own branch, worktree, attempts and independent QC. They share the starting commit, requirements, criteria, models and test policy. Only the writer sees its assigned approach. Approving the comparison lets two sibling writers run concurrently when capacity permits. Other steps retain their usual role limits. Each attempt still requires commit permission.

Dependent work waits for a decision. After the reviews settle or the attempt limits are reached, the inbox opens a side-by-side comparison. It includes findings, citations, attempt and model request counts, and an estimated cost for writer and QC calls when all prices are available. A failed candidate can never win. The host requires sealed writer and QC runs, matching durable outcomes, successful verification, a current QC pass and a clean checkout at the reviewed commit. If no candidate qualifies, Home shows each candidate's remaining attempts. For a [stopped cascade](0030-cascade.md), you can authorize one retry if both the attempt and QC budgets allow it. Choose **Resume scheduling** separately to start eligible work. You can also keep the comparison paused and reconsider the approach.

Review the selected run, commit and reason before applying. Studio redirects future work to that exact winner, preserves other results for inspection and excludes them from scheduling and integration. Completed diagnoses stay linked to the candidate they examined, even when another candidate wins. Git still checks the source and destination before an approved fast-forward. Comparisons are limited to managed local workflows without publication or final integration.

An alternative at its attempt limit cannot start another implementation or reserve a future review. After selection, the other alternatives remain available for inspection. They cannot receive a new intervention, budget extension or cascade retry.

### Search across projects

**Search evidence** runs a literal search over sealed QC findings and failed host checks in mounted projects. Open an attempt to inspect it locally. The search returns up to 30 matches. **Attach search to Home** or the optional search field in a change request sends up to six matching summaries and citations to the provider. These are untrusted references. The search excludes transcripts, prompts and raw private diagnostics, and filters fields with sensitive markers. Check project confidentiality before sharing any findings. This operation gives workers and QC no access to another repository.

### Explain current permissions

For each Durable model call, the host reads the active SDK tool list and the same runtime gates used to enforce the reproduction test, report and QC requirements. It supplies the available operations, restrictions and reasons with the request. This live information stays separate from the stored initial prompt. Home and Supervisor receive the actions allowed by the current proposal or recovery rules. Only the host can apply changes, admit work and enforce approvals. No operation selects another model.

## Quality history

Open **Quality history** on Home to compare attempts within a project and saved profile version. Tests count all sealed implementation attempts. QC counts all sealed reviews including inconclusive verdicts. Each retry counts once. Unsealed sessions and diagnostic work are outside these counts. **Profile unavailable** shows writer and reviewer runs without a matching version separately, including legacy runs.

The evidence row shows how many sealed attempts have a matching outcome. If a session, receipt or decision fails to match, its attempt stays in the denominator as unknown. Studio hides the affected percentage. For example, if 205 tests include 201 passes, three failures and one missing result, Studio shows 201 confirmed passes out of 205 and one unknown.

Studio reads the full project and orchestra workspace registry on demand. It joins the frozen launches, transitions and evidence by workflow and run, using a read-only connection. The activity feed and recent run list retain their display limits. Neither limit affects these totals. The counts describe recorded attempts. They cannot measure the effect of changing a profile when the tasks, models and number of retries also vary.

## Policy ownership

Edit the six Markdown files in [studio/agents](../../studio/agents) on the trusted Studio installation and restart Studio. The planner handles routing. The implementer and independent QC worker use separate Durable sessions. Rework adds root-cause instructions and [bounded role history](0026-role-history.md) to a fresh implementation session. The architect instructions apply to diagnostic jobs. The verifier text describes the host checks. It is not a model that can waive them. Editing the target repository cannot select roles, commands or models.

Each new workflow saves a copy of its policy. The profile fingerprint includes role files, protocol revision, model choices, effort, attempt budget, test configuration and optional proof. The launch ledger separately freezes the actual prompt and worker instructions before session creation. Change the protocol revision when shared prompt semantics change. Evidence remains scoped to a specific project, workflow, run and session. Do not put secrets in role files, goals, test arguments or model IDs.

Once Studio has saved the profile, repeating the same launch for that project and workflow cannot replace it or restart scheduling. If the launch response is lost, open the workflow DAG to check its status and resume it explicitly if needed.

## Recover an incomplete launch

If Start stops partway through a batch, reopen Home with the same workspace configuration. The inbox lists the ten most recent incomplete batches. Check each destination and current workflow status. **Retry remaining** asks for confirmation and can create projects and start work. It reuses the approved task order and workflow IDs. It cannot restart a configured workflow, including one paused by the operator. Review the configured workflow in Home before resuming it.

Studio records the approved task fields in the private workspace database `batches.sqlite` before creating the first project. Keep this database with the project state. Once all projects have saved their workflow profiles, Studio clears the pending task text and retains the batch ID, request digest, profile versions and confirmation flags. A changed destination, order or workflow definition requires a new batch ID. An unfinished task cannot start under a different profile. If a crash left a directory outside the project registry, inspect it manually. Studio never adopts or overwrites it on retry.

[LangGraph pending writes](https://docs.langchain.com/oss/python/langgraph/checkpointers) preserve completed work across a sibling failure. [Lee et al., section 3](https://www.sigops.org/s/conferences/sosp/2015/current/2015-Monterey/126-lee-online.pdf) describe durable request identity and completion records. Studio checks the project ledger on retry because its writes and the batch receipt commit separately. As in [Amazon's retry guidance](https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/), reusing a request ID with different intent fails before further work begins. The workspace receipt covers new launches only.

## Configuration

Adapt [the starter profile](../../examples/workspace.json). The following fields can be added alongside the existing owner configuration. Model numbers index the owner's allowlist, starting at zero. Replace the second entry with an authorized provider/model pair before enabling distinct QC.

```json
{
  "models": [
    {"provider": "openai", "model": "gpt-6-luna"},
    {"provider": "REPLACE_PROVIDER", "model": "REPLACE_REVIEW_MODEL"}
  ],
  "defaults": {
    "roles": {
      "planner": {"model": 0, "effort": "low"},
      "implementer": {"model": 0, "effort": "medium"},
      "qc": {"model": 1, "effort": "high"},
      "architect": {"model": 0},
      "supervisor": null
    },
    "requireDistinctQc": true,
    "attempts": 3,
    "tdd": "node",
    "test": {"file": "node", "args": ["--test"], "timeoutMs": 60000}
  },
  "profiles": {
    "python-app": {
      "tdd": "python",
      "test": {"file": "python3", "args": ["-m", "unittest", "discover"]}
    },
    "formal-example": {
      "proof": {"file": "Identity.lean", "theorem": "inc_strict", "statement": "∀ n : Nat, n < n + 1"}
    }
  }
}
```

Project keys match the exact local project ID, including planned new projects. The planner uses the current selection or defaults when there is no selection. A project can replace a role entry or the entire test command. A custom command and its dependencies must exist in the read-only sandbox. Choose an effort the provider supports. The default uses the first model for the four original roles and leaves the Supervisor off. Requiring distinct QC checks provider and model IDs, which cannot establish that two services have independent training or behavior.

## Recovery advice

In Home, open **Role models**. QC and Architect can use the same model. They run in separate contexts. When you first select an Architect, Studio suggests that model for the DAG Supervisor. You can pick another Pi model or choose **Off**. Saved four-role preferences from older versions keep advice off.

In the owner configuration, set `roles.architect` to an explicit model index. If you omit `roles.supervisor`, the Architect also serves as Supervisor. Use `"supervisor": {"model": 2}` to select the third allowed model or `"supervisor": null` to disable advice. Both roles require Pi. A new workflow with advice enabled requires a reviewed profile. Check the models and attempt limit before starting. An additional model call can send task details and failure evidence to the provider.

After three consecutive verified failures, Studio can ask the Architect for guidance before another attempt. After five, the DAG Supervisor can review the problem. The Supervisor can also review a stalled handoff. To change the failure thresholds, set `architectAfter` and `supervisorAfter` in `defaults` or a project profile. Use increasing integers from 1 to 9. New workflows with advice default to six attempts and six QC rounds per step. An explicit `attempts` value sets both limits for these workflows. Leave room for a retry after each threshold. Existing workflows keep their approved limits.

Open **Review recovery** in the inbox for a paused step, or open the shield in its DAG node. The inspector shows the saved policy and up to 40 recent events for that step. Workflow outcomes count steps with interventions across the DAG. A later verified QC pass cannot establish whether an intervention helped. Pausing prevents new admissions while active sessions continue. Resuming requires confirmation in the inspector and leaves held steps in place. Use **Open live chat** to steer a running session.

## Runtime invariants

1. Each attempt has a fresh reproduction filename. Before RED the only writable file tool target is this test. Bash runs read-only, and the commit tool refuses requests. The host requires a single new file, an assertion failure from the designated Node or Python test runner and a stable SHA-256 digest. A crash or a passing test cannot unlock the writer. For Node, the host checks structured test runner events. At least one test must fail with an assertion. Any unrelated error, cancellation, skip or TODO disqualifies the run, even when an assertion also failed. Enclosing groups can report a nested assertion failure. Test output alone cannot establish RED. The focused rerun must report at least one passing test in the file. A successful file load with no registered tests does not count. For Python, the host reads the unittest result and checks the exception type of each failure, including subtests. At least one test must run. Errors, skipped tests, expected failures and unexpected successes invalidate the result. A message quoting an earlier test report does not count as an assertion failure.
2. After implementation the host checks the committed clean snapshot, configured suite, unchanged reproduction test, focused success and any required Lean obligation. QC repeats them against the same SHA. The TDD modes are `node`, `python` and explicit owner-selected `off` for projects outside those runners. Off waives only the reproduction check. A zero exit status from a custom suite alone cannot establish coverage.
3. QC must submit one accepted structured verdict, an attempted counterexample and one finding per criterion. The host checks criterion IDs, verdict consistency, and file and line ranges returned by successful reads in that session. A restart can require rereading a file. Passing profiles with a reproduction test must inspect both that test and another file. The host cannot establish that the model understood a line or that a test faithfully specifies intent.
4. Failures feed bounded findings to a fresh writer and require another commit decision. The next QC does not receive the previous reviewer's verdict as its answer. Inconclusive profiled reviews pause automation. Review the evidence before resuming. A missing report, failed host proof or uncertain session cannot be counted as a pass. Passing QC alone does not publish changes.

## Recovery after an inconclusive review

The ledger records the pause and a receipt for that QC Run in one transaction.
On restart, the scheduler checks the current attempt before admitting more work.
If the process stopped after committing the verdict, it finishes sealing the
Run and records any missing pause. An explicit restart after that pause
allows work to continue under the existing policy. The attempt and QC round
stay spent. The inconclusive review ends the streak of consecutive failures
used to request advice. A missing or mismatched receipt still stops recovery.

Older versions did not record this receipt. If the current attempt ended
in an inconclusive review and rework has not started, upgrading may require
one more explicit restart after reviewing the evidence.

## Lean boundaries

The gate in [Studio.lean](../../formal/Studio.lean) requires all four admitted Boolean inputs. The executable conformance check covers all 16 combinations and 28 UI cases, including missing workflow selections. These theorems address the decision rule, not the operating system, database or entire scheduler.

To require a project theorem, set `MM_LEAN_ROOT` to a dedicated trusted Lean distribution directory containing `bin/lean` and `lib/lean`. Studio mounts it read-only for the proof checker. Configure a single standalone source file with an exact name and a closed type in the project profile. Every step of that project must meet the obligation. Lean 4.19.0 checks an additional typed example and the printed dependencies. Only propext, Classical.choice and Quot.sound are allowed. Keep the file simple. Source screening rejects directives, additional axioms, proof holes, native evaluation and several metaprogramming constructs, even in comments. There is no project Lake environment. This check does not implement a separate trusted kernel or prove a correspondence between Lean and arbitrary production code.

## Validation

Run `npm run check`, `npm run test:studio` and `npm run test:lean` with Lean on PATH. On a Linux owner host with Bubblewrap namespaces available and MM_LEAN_ROOT set, run `npm run test:quality`. It exercises the write restriction, crash handling, test tampering, restart, and invalid proofs. The explicit paid test `node tests/quality-luna.mjs --use-luna` creates a temporary project, grants one fixture commit, checks structured QC, metrics and restart, and removes the fixture. Set MM_LEAN_ROOT to include the proof case.

## Research behind the decision

- [SWE-bench reporting](https://github.com/SWE-bench/SWE-bench/blob/02e7a74ffd0b707aab73d203fe87bdc7c76afc8e/swebench/harness/reporting.py#L34-L91) tracks incomplete results and errors against the full evaluation set. [Issue 666](https://github.com/SWE-bench/SWE-bench/issues/666) illustrates how scope differences can change counts. [On Randomness in Agentic Evals](https://arxiv.org/abs/2602.07150) explains why small differences in pass rates require repeated trials.
- [MAST](https://arxiv.org/abs/2503.13657) separates design errors, agent misalignment and verification failures. Each handoff here includes a scoped contract, role and evidence.
- [TDFlow](https://arxiv.org/abs/2510.23761) decomposes repair into specialized activities. Its human-test setting differs from generating our own reproduction tests.
- [SWT-Bench](https://arxiv.org/abs/2406.12952) and its [evaluation harness](https://github.com/logic-star-ai/swt-bench) motivated checking both sides of a fix. [Agentless](https://github.com/OpenAutoCoder/Agentless) also separates reproduction from regression checks.
- [Lean Comparator](https://github.com/leanprover/comparator) illustrates statement and axiom checks. Our smaller sandboxed elaboration check has a different trust boundary.

No benchmark result from these systems is attributed to Studio.

### Supervisor-first evidence review for managed Durable workflows

Exception to the immediate inconclusive stop above: a managed workflow reporting to Home with recovery enabled and no publication, pending owner decision, hold, contest or exhausted limit can route one proved evidence gap per task to its configured Supervisor. Require both completed, sealed, applied automatic runs, the matching frozen contract, revision, SHA, attempt, structured inconclusive checks and passing host verification receipts. A failed assertion is not this route. A durable digest selects the same review across restart. Recover from a crash before routing by checking the same proofs again. An existing pause receipt is not an invitation to auto-resume. A second inconclusive result retains the ordinary stop.

The normal rework scheduler requests a bounded consultation before the next writer, not in place of QC. Independent work can proceed without changing the generation. The existing recovery call claim, capacity, history, rate limits and stale-control fences apply. Missing or invalid advice cannot start a writer. Advice reaches only the next writer, does not contribute to a failure streak, never counts as human input, and cannot skip permissions, issue a retry permit, replay a tool, reset budgets, change the original verdict or satisfy future QC. Pause for real owner decisions. Both the original attempt and round are spent. The Boolean admission model in `formal/Clarification.lean` does not prove evidence authenticity, model behavior or database atomicity.

### Check proposed Stage C regressions before freezing them

A local CPU writer once froze a reproduction that expected new checks inside a byte-pinned pixel test. An earlier assertion failed first and masked that dependency. Satisfying the last assertion then required changing a protected file. The writer could no longer move its new checks to a separate test and keep the reproduction unchanged.

For writers offered the trusted CPU tool, the read-only sandbox checks the proposed reproduction at the first fingerprint, **before** witnessing RED or coverage-only success. A literal basename of any of the three pinned C++ test inputs (case insensitive, including in comments) returns the filename and guidance to the writer. The proposal is still editable, all other writes remain locked, and no question, receipt or Windows request is created by that check. Target behavior or an independent regression instead. Additional read-only harness checks belong in separate tests after RED. The staging and preflight checks share the same names; no hash changed.

This is a conservative authoring check, not analysis of dynamic paths, and does not replace Windows source verification. Other projects and all previously frozen receipts retain the original checks. A supervisor cannot change a frozen test, including a path literal. A conflict already frozen against a protected input remains a real decision, not missing evidence.

### Distinguish settled verification errors from proved regression failures

A settled session has not necessarily passed host verification. Do not ask a person to infer the reason from a worker's last line. Classify the host exception using finite, fixed findings (including which prior reproduction mismatched) and pass that diagnosis to the existing Supervisor consultation and its recorded explanation. Never include exception text, file contents, private paths or test output. The diagnosis is not part of the claim ID: reconnecting cannot authorize another consultation. After a restart, revalidate a prepared snapshot without repeating the suite, worker or consultation. The same finite diagnostics apply to these Git failures, diagnosis and reviewer handoff. Unknown verification, tampering and interrupted execution still require a stop. There is no free-form model action for accepting a changed digest.

Two technical cases need no new owner answer:

* Reject changes to the current RED or to tracked prior reproductions before the broker commits. Return the error to the current writer. This is preventive feedback, not the authoritative verification. The host still checks all committed reproduction hashes and actual tests after the session ends.
* When a matching frozen reproduction instead **runs and fails an assertion**, freeze its classification, executed digest and inspected HEAD together in one immutable verification. A moved input retains its supplemental proof even on a failed focused run and is not an unchanged reproduction. Only after an automatic writer's failed action, session, host evidence, quality receipt, failure digest and workflow application agree, a managed reporting workflow can consult its Supervisor before the next writer. Offer the verified rework actions, advise or pause. No advice for a crash, changed input, missing proof or unclear result through this route. Select this early route at most once on a task. Freeze its request digest before consultation and recover that exact choice when launching the admitted writer. A transient owner barrier on another branch must not select or drop advice after admission. The normal configured thresholds, cascades and more restrictive holds take precedence. No budget credit, QC approval, owner answer, rerun or generation change is implied.

### Supplemental proof for an already approved Stage C input move

An older Node reproduction named a protected pixel test. A real owner answered a conflict about moving the read-only reference, preserving all checks and revalidating. The writer restored the pinned file and changed one literal. Its failed host check was correctly sealed. An unchanged next attempt would then stop on a historical digest mismatch forever. **Do not edit or replace the original RED, the failure, a consumed answer or the earlier verdict.** An owner answer is not a hash, and a Supervisor cannot sign off on a substitute test.

For this narrow legacy case, a local operator can inspect `inspectMove` in `src/runtime/reference-move.ts` against read-only evidence. Compare both original and moved reproductions on the pristine baseline (each must fail an assertion), prove the moved check on the corrected commit, and remove the guarded call in a disposable negative control to confirm the test still fails. Inspect the complete C++ change and the exact owner question and decision. Never install a candidate mechanically or interpret a refusal or technical proxy as consent. With explicit direction to reconcile and a positive review only, set `MM_STAGE_C_REFERENCE_REVIEW` on the local host to the original `<generation>:<conflict UUID>:<moveScope digest>:<review digest>`. Not a repository setting, a new trust switch, an approval RPC or an agent tool. Retain the scoped review while that task's later writers and QC still need to verify the moved input; removal leaves the original immutable check in force. Upgrading does not start a paused graph.

The host independently requires a completed consumed owner conflict (including input identity), a sealed and applied failed automatic writer, frozen launch and verification, the same task and managed branch, the exact prior [preclaim refusal](0050-local-windows-trust.md), a single literal replacement and all restored CPU pins. Bind the refusal ticket, historical commits, question and reply, launch, failure, original and corrected test and destination hashes. Verify the unchanged function and nonzero guard in the new file; this lexical check is not proof of C++ equivalence. Only this one reviewed mismatch may reach the normal focused runner. Check the actual destination bytes too. The changed historical test must pass and the current RED, GREEN, suite, proof and independent QC gates remain mandatory. Store a supplemental proof in the **new** verification only. The original attempt remains failed. No auto-approval of Q&A, graph edit, budget reset or replay of a session or Windows job.

`formal/Clarification.lean` checks the conjunctive recheck predicate, not the reality of a prior decision, operator diligence, byte equivalence, Git history, the host implementation or test quality.
