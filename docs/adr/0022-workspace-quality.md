# ADR 0022 — Independent review and reproducible verification

Accepted for new multi-project Studio tasks. Existing workflows keep their original contracts. The hosted plugin, single-project Studio and offline demo retain their existing entry points.

## What changes for an owner

Open Home, select a project and submit a request. Check the target, scope, exclusions, constraints, dependencies and criteria before starting. Each step has two to six editable behavior checks and one host-added scope check. A commit still requires an explicit decision for the current attempt. The planning model has no permission tool.

Use the shield on a node or maximized chat to inspect the run. Choose an attempt to see the role instructions, initial input, selected model, context, criteria, citations and host evidence. The view excludes private reasoning and credentials. The initial input does not include later steering or an SDK's internal formatting. Use refresh for an open inspector. The activity icon on Home groups sealed runs by project and profile version within the 200 most recently updated runs per project. The test denominator is sealed implementation attempts. The QC denominator is sealed review attempts including inconclusive results. These are descriptive counts. Different tasks or models can change the rates.

## Policy ownership

Edit the six Markdown files in [studio/agents](../../studio/agents) on the trusted Studio installation and restart Studio. The planner handles routing. The implementer and independent QC worker use separate Durable sessions. Rework adds root-cause instructions to a fresh implementation session. The architect instructions apply to diagnostic jobs. The verifier text describes the host checks. It is not a model that can waive them. Editing the target repository cannot select roles, commands or models.

Each new workflow saves a copy of its policy. The profile fingerprint includes role files, protocol revision, model choices, effort, attempt budget, test configuration and optional proof. The launch ledger separately freezes the actual prompt and worker instructions before session creation. Change the protocol revision when shared prompt semantics change. Evidence remains scoped to a specific project, workflow, run and session. Do not put secrets in role files, goals, test arguments or model IDs.

Once Studio has saved the profile, repeating the same launch for that project and workflow cannot replace it or restart scheduling. If the launch response is lost, open the workflow DAG to check its status and resume it explicitly if needed.

## Recover an incomplete launch

If Start stops partway through a batch, reopen Home with the same workspace configuration. The inbox lists the ten most recent incomplete batches. Check each destination and current workflow status. **Retry remaining** asks for confirmation and can create projects and start paid work. It reuses the approved task order and workflow IDs. It cannot restart a configured workflow, including one paused by the operator. Use the DAG to decide whether to start a configured workflow.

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
      "architect": {"model": 0}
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

Project keys match the exact local project ID, including planned new projects. The planner uses the current selection or defaults when there is no selection. A project can replace a role entry or the entire test command. A custom command and its dependencies must exist in the read-only sandbox. Choose an effort the provider supports. The default uses the first model for all roles. Requiring distinct QC checks provider and model IDs, which cannot establish that two services have independent training or behavior.

## Runtime invariants

1. Each attempt has a fresh reproduction filename. Before RED the only writable file tool target is this test. Bash runs read-only, and the commit tool refuses requests. The host requires a single new file, an assertion failure from the designated Node or Python test runner and a stable SHA-256 digest. A crash or a passing test cannot unlock the writer.
2. After implementation the host checks the committed clean snapshot, configured suite, unchanged reproduction test, focused success and any required Lean obligation. QC repeats them against the same SHA. The TDD modes are `node`, `python` and explicit owner-selected `off` for projects outside those runners. Off waives only the reproduction check. A zero exit status from a custom suite alone cannot establish coverage.
3. QC must submit one accepted structured verdict, an attempted counterexample and one finding per criterion. The host checks criterion IDs, verdict consistency, and file and line ranges returned by successful reads in that session. A restart can require rereading a file. Passing profiles with a reproduction test must inspect both that test and another file. The host cannot establish that the model understood a line or that a test faithfully specifies intent.
4. Failures feed bounded findings to a fresh writer and require another commit decision. The next QC does not receive the previous reviewer's verdict as its answer. Inconclusive profiled reviews pause automation. Review the evidence before resuming. A missing report, failed host proof or uncertain session cannot be counted as a pass. Passing QC alone does not publish changes.

## Lean boundaries

The gate in [Studio.lean](../../formal/Studio.lean) requires all four admitted Boolean inputs. The executable conformance check covers all 16 combinations and the previous 18 UI cases. These theorems address the decision rule, not the operating system, database or entire scheduler.

To require a project theorem, set `MM_LEAN_ROOT` to a dedicated trusted Lean distribution directory containing `bin/lean` and `lib/lean`. Studio mounts it read-only for the proof checker. Configure a single standalone source file with an exact name and a closed type in the project profile. Every step of that project must meet the obligation. Lean 4.19.0 checks an additional typed example and the printed dependencies. Only propext, Classical.choice and Quot.sound are allowed. Keep the file simple. Source screening rejects directives, additional axioms, proof holes, native evaluation and several metaprogramming constructs, even in comments. There is no project Lake environment. This check does not implement a separate trusted kernel or prove a correspondence between Lean and arbitrary production code.

## Validation

Run `npm run check`, `npm run test:studio` and `npm run test:lean` with Lean on PATH. On a Linux owner host with Bubblewrap namespaces available and MM_LEAN_ROOT set, run `npm run test:quality`. It exercises the write restriction, crash handling, test tampering, restart, and invalid proofs. The explicit paid test `node tests/quality-luna.mjs --use-luna` creates a temporary project, grants one fixture commit, checks structured QC, metrics and restart, and removes the fixture. Set MM_LEAN_ROOT to include the proof case.

## Research behind the decision

- [MAST](https://arxiv.org/abs/2503.13657) separates design errors, agent misalignment and verification failures. Each handoff here includes a scoped contract, role and evidence.
- [TDFlow](https://arxiv.org/abs/2510.23761) decomposes repair into specialized activities. Its human-test setting differs from generating our own reproduction tests.
- [SWT-Bench](https://arxiv.org/abs/2406.12952) and its [evaluation harness](https://github.com/logic-star-ai/swt-bench) motivated checking both sides of a fix. [Agentless](https://github.com/OpenAutoCoder/Agentless) also separates reproduction from regression checks.
- [Lean Comparator](https://github.com/leanprover/comparator) illustrates statement and axiom checks. Our smaller sandboxed elaboration check has a different trust boundary.

No benchmark result from these systems is attributed to Studio.
