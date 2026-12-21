# pi-micromanager

Manage Pi agents across Git repositories, follow their work in a live graph and review changes before approving commits.

**[Installation and first task](docs/INSTALL.md)** · [Download the alpha](https://github.com/zkamiyama/pi-micromanager/releases/tag/v0.1.0-alpha.3) · [Troubleshooting](docs/INSTALL.md#stop-restart-and-troubleshoot)

| Goal | Start here |
| --- | --- |
| Explore without installing anything | [Offline demo](docs/INSTALL.md#open-the-offline-demo) in the built ZIP |
| Run the simulation locally | [Local Studio](docs/INSTALL.md#run-studio-locally) on Linux or WSL |
| Use Home, project routing and live agents | [First workspace](docs/INSTALL.md#start-a-live-workspace) with a practice repository |
| Connect existing repositories | [Workspace configuration](docs/INSTALL.md#use-your-own-repositories) |
| Use the PI WEB plugin | [Plugin installation](#development) |

## Antigravity CLI workers (experimental)

In a multi-project workspace, authenticate a trusted `agy` interactively first. Set `agyWorker` to its canonical absolute executable path outside Studio, repositories and state. Append `{"provider":"agy","model":"default"}` to the existing `models` array. If this is entry 1 (the second model), the following workspace fragment selects it for implementation and keeps review on the first Pi model. Reverse the indexes for Antigravity QC. Leave planner and architect on Pi.

```json
{
  "agyWorker": "/home/owner/.local/bin/agy",
  "defaults": {
    "requireDistinctQc": true,
    "roles": { "implementer": { "model": 1 }, "qc": { "model": 0 } }
  }
}
```

The trusted CLI runs as the local owner outside the sandbox. Each turn starts a separate tool-free agent and sends system instructions, messages, tool definitions and results, potentially including source code, to Antigravity. Its account, default model, retention and billing apply. Pi reasoning settings do not select the CLI model. Numeric SDK rate placeholders do not measure CLI charges. Distinct profiles cannot guarantee different underlying models.

The [CLI](https://antigravity.google/docs/cli/headless/) must emit an initial request-review event with an empty tool list before receiving input. Native tools and unsupported versions fail closed. Pi Durable validates each proposed action, applies the existing sandbox and approval policy, and gives review sessions read-only tools. Test the account on a disposable repository before regular use.

## Multi-project Studio

On Linux or WSL, install Node.js 22.19+, Git, Bubblewrap and Pi. Run `npm ci` and `npm run build`. Sign in with Pi and adapt [workspace.json](examples/workspace.json) to your own absolute paths. Start with `npm run studio -- /absolute/path/to/workspace.json` and open the private URL printed in the terminal. Keep the fragment secret.

- Open the model name in Home to choose **Role models** or **Pi accounts**. Only entries from the owner's `models` list appear. Choose defaults or a specific project. Saving a project pins its role choices for future tasks. Existing workflows retain their profiles. Editing the model list, initial defaults or project profiles resets saved choices at the next start.
- **Home** answers questions, delegates work and explains results. **Planner** builds new DAGs. Home defaults to **Same as Planner** and creates DAGs in its own persistent Pi session. Home history is saved locally even when draft saving is off. With separate models, work requests and attached evidence go to both providers and may incur two charges. [Routing and approval details](docs/adr/0029-home-planner.md).
- For [recovery advice](docs/adr/0022-workspace-quality.md#recovery-advice), select an Architect you trust for harder problems than QC and confirm the DAG Supervisor. Both require Pi models. Check the two models and retry limit before sending work. Extra calls can incur charges. In the DAG, open a step's shield to inspect its recovery history or pause scheduling.
- For sign-in, set `modelAuthFile` to an existing, private Pi credential file outside the project, state and Studio directories. Use a separate owner-only file containing `{}` for a fresh account. A saved credential indicates storage only. Check your provider's third-party billing before starting work. Replacing a credential can affect active work using the same file. Use Pi directly for providers with multi-field setup.
- The house opens the workspace chat and inbox. Select a project and send a request. **Approve and start new DAGs automatically** is on by default. Turn it off before sending to review the destinations and dependencies first. **Manual** prepares a single task without calling the planner.
- Return to [the Home conversation](docs/adr/0022-workspace-quality.md#answer-in-home) for Supervisor questions, permissions, comparisons and verified results. Use **Reply to Home** to discuss a decision. Confirm the exact action before work continues. Clear **Home updates** before sending or **Let Home** in manual review to keep reports local and avoid additional explanation charges.
- Choose **Edit DAG** from Home or an open graph to [change future steps](docs/adr/0022-workspace-quality.md#change-future-steps). Edit by hand, ask Home, or ask the workflow's configured Supervisor. Check the workflow, dependencies and reason before **Apply changes**. An active workflow can start new paid work under its existing settings. A paused workflow stays paused.
- Use **Search evidence** to find a sealed QC finding or failed check across mounted projects and open the exact attempt. Attaching a search to a request shares up to six matching summaries and citations with the selected provider.
- In multi-project Studio, describe the outcome and review the dependencies in the preview. Independent steps can run together. A step that needs both results waits for their QC and approved Git integrations. [How Studio schedules work](docs/adr/0025-parallel-dag.md).
- To compare implementations, open **Start parallel alternatives** in the DAG editor. Enter two or three approaches for one unstarted step. Review the additional work before applying it. Return to **Compare results** in the inbox to choose a verified commit, give a reason and review the new dependencies. Resume the DAG when ready. Each Git integration still needs its own approval.
- The planner sends the request, recent chat context, project IDs and task summaries to the selected planner model. Starting tasks may incur further charges. The planner cannot grant permissions. Review each commit request individually. Git integration and publication are separate from task completion.
- Optional [Antigravity CLI](https://antigravity.google/docs/cli/headless) for Home previews and follow-up advice. Sign in interactively with `agy`, then set the top-level `"agyPlanner": "/absolute/path/to/agy"` in your private workspace JSON. Use a trusted CLI and account. Studio sends the same planning context to Antigravity, which may retain history and incur charges. The CLI runs in a temporary folder under your account, outside the worker sandbox. It must report an empty tool list and request-review mode before receiving context. Unsupported versions or extra tools stop the request. Remove the setting to restore Pi planning. Pi still runs the actual tasks and QC.
- For existing repositories set `projects` to a map such as `{"alpha":"/home/owner/code/alpha"}`. Omit `newProjectRoot` to forbid creation. Use disjoint directories for existing repositories, Studio, private state and new projects. State and creation directories must be owner-only (0700). Use a separate state directory per configuration. Keep the Pi auth file private and outside these roots.
- Drag a node, scroll to zoom and double-click to maximize. Use **Now** to steer a running session or **Next** to queue a follow-up. Project and task records survive restart. Draft retention is off by default. **Drafts** can save unsent messages and unstarted plans for 1, 7 or 30 days in plaintext in the private Studio state directory. Activity shows recent records (up to 60 per session). A task may have a separate QC run. The default Node profile requires a witnessed failing test, green rerun, sandboxed `node --test` and independent cited QC. See [quality profiles, Python, Lean and evidence](docs/adr/0022-workspace-quality.md) for role and project configuration.
- Run `npm run test:studio` for browser tests. With explicit account authorization, `node tests/workspace-browser.mjs --use-luna` uses the signed-in owner's model to plan two temporary repositories, checks the UI and rejects one pending request. It removes the temporary repositories after the test.

## Standalone Studio

Try the Japanese UI on Linux or WSL with Node.js 22.19+ and npm. No running PI WEB server or model credentials are needed for the demo.

```sh
npm ci
npm run build
npm run studio
```

Open the private loopback URL printed in the terminal. Start a task in Orchestra, simulate tests and QC, then inspect dependencies in Workflow and events in Journal. For a portable simulation, run `npm run demo:html` and open `dist/micromanager-demo.html`. Reloading the file clears its state.

For real local work, follow [Studio setup and verification](docs/adr/0021-standalone-studio.md) and adapt [the example configuration](examples/studio.json). Run `npm run studio -- /absolute/path/to/config.json`. This mode can change files and start paid model runs. Keep the printed URL private.

> **Local-owner product scope:** [ADR-0020](docs/adr/0020-local-owner-durable-product.md) selects single-owner Windows/WSL, Durable-only supported automation, local artifacts and Git ADR links. The explicit `local-owner` profile provides the [local Journal and owned-resource lifecycle](docs/LOCAL_OWNER_OPERATION.md), tested by [CI-first acceptance](docs/LOCAL_OWNER_CI_ACCEPTANCE.md). Qualification of the owner's particular WSL installation remains a separate post-merge check; no blanket production-safety guarantee is implied.

> **Current execution contract (ADR-0016):** host verification defaults to Linux Bubblewrap (`test.execution:"sandbox"`); there is no automatic privileged fallback. Final PR merges use synchronous exact-SHA REST requests rather than new deferred `--auto` reservations. `autoMerge:false` still observes a human merge. See [R01–R23 remediation](docs/AUDIT_REMEDIATION_R01_R23.md) for recovery, limits and migration.


## PI WEB and Autopilot

**Optional integration guides** [One-command natural-language launch](docs/ONE_COMMAND.md) or
[Quickstart — disposable Pi / PI WEB → GitHub merge trial](docs/QUICKSTART.md).
The trial is explicitly opt-in and does not touch production repositories.

**New Autopilot and one-command Workflows default to [Pi Durable](docs/PI_DURABLE.md)**
(`@earendil-works/pi-durable` 1.2.0): SQLite-backed agent turns,
restart recovery and streamed monitoring in the PI WEB Orchestra. Existing
saved Workflows/profiles remain on the original `pi-web` backend; select
`"runtime": "pi-web"` explicitly for new native PI WEB sessions. Durable
uses the daemon **OS user's Pi profile** via the official
`ModelRuntime`: existing `~/.pi/agent/auth.json` OAuth (including
ChatGPT subscription login) or environment API keys are supported.
Verify with `pi auth check --provider openai` as that daemon user.
A browser-only ChatGPT login or another OS user's Pi credentials will
not grant access.


`pi-micromanager` is an experimental, intentionally small control plane built on [Pi](https://github.com/earendil-works/pi) and [PI WEB](https://github.com/jmfederico/pi-web). It aims to preserve Multi-Agent-Shogun's **flat, simultaneous observation and direct human intervention** without requiring every agent to read long organizational `AGENTS.md` role prompts.

The orchestration layer is code, not another personality prompt: a validated Task DAG, explicit QC gates, bounded retries, versioned human amendments, and durable workflow state.

## Implementation status (v0.1 alpha)

**Implemented and testable now:**

- Pure deterministic, cycle-checked DAG engine with `completed`, `qc_passed`, `integrated`, and `qc_finalized` dependency gates.
- Per-role concurrency validation, implementation attempts, QC verdicts bound to the matching commit SHA / criteria revision / attempt, and a configurable QC budget.
- A one-shot human barrier that pauses the next post-QC action, inserts independent parallel diagnosis tasks, waits for synthesis, and requires an explicit resume decision.
- **Task-scoped intervention requests:** reserve a durable QC barrier immediately, even while Sol is still planning; accept a typed Sol plan before or after QC, and reject downstream work until the hold is resolved.
- SQLite-backed workspace-scoped workflow state, revision compare-and-swap, durable command-idempotency receipts, bounded event history.
- **PI WEB Browser API v4 / Server API v3 plugin** with a **simulation-only** four-view panel: Cockpit, DAG, Kanban, Journal. The demo never launches an agent; all visible actions are explicitly labeled simulation. A Task Lens is accessible from Cockpit, DAG and Kanban. It persists a selected-Task intervention and shows a simulated Sol plan; native direct-agent steer is deliberately disabled.
- Native `node:test` coverage for state-machine safety and persistence.

**Runtime adapter implemented experimentally (not authenticated E2E-verified):** Public PI WEB session creation in an existing resolved workspace, Pi companion model/effort handshake, direct steer/abort, bounded activity streams, immutable per-Run registry and Orchestra Live Runs/History.

**New opt-in Autopilot (PR #7):** A real Sol goal-proposal Session can first turn a natural-language objective into a strictly validated DAG for **explicit human approval**. After approval and Worktree/model configuration, the server-side scheduler runs **validated, saved** DAGs in role-scoped Pi Sessions. It admits ready implementation Tasks, checks Git commits and real test exit codes, starts independent read-only QC, honors QC retry budgets and human holds, dispatches Sol's typed intervention plan and parallel frozen-snapshot diagnosis/synthesis, and persists bounded evidence receipts. An unknown/aborted Run **pauses safely**; server restart reconciles existing Sessions from durable Pi turn markers before resuming. Safe dependent fast-forwards are automated; an explicitly configured final Pi integration Run can resolve divergent leaf branches, pass independent final QC and request GitHub auto-merge subject to the Workflow policy. New Workflows with an explicit `publication` destination can autonomously push QC-sealed commits and create Draft PRs under the Workflow permission policy.

**One-command natural-language launch:** After a one-time, explicit project setup (Pi
models, host tests, publication target and permission policy), enter a development
goal and choose **Plan & run**. Sol creates a typed, schema-validated DAG in a
read-only Pi Session; the host assigns unique Workflow IDs and applies the
**snapshotted operator policy, never the model's policy**, then automatically
creates Worktrees and starts implementation/QC/final integration. Durable request
receipts and status polling support browser reload and daemon recovery.
The older preview-before-approval Sol workflow remains available. See
[ADR-0015](docs/adr/0015-one-command-goal-launch.md) and the
[one-command guide](docs/ONE_COMMAND.md). Authenticated real-host E2E is still pending.

**Evidence Journal & confirmed retention (PR #7):** The Journal tab can read a finite, evidence-linked projection of Task status, QC SHA/verdict, one-shot Pi Runs and durable evidence references. The operator may preview and confirm pruning public activity projections over 30 days old **only when** their Runs are sealed and entire Workflows are complete; no native Pi JSONL, QC evidence, command receipt, Workflow state or Git Worktree is removed. Test outputs are retained as bounded exit/size/SHA-256 fingerprints rather than potentially sensitive stdout/stderr.

**Immutable QC screenshots and reviewed ADR drafts (PR #7):** An operator may import an existing PNG/JPEG screenshot from a sealed QC Run's clean, exact Git commit into a private SHA-256-addressed artifact store, then explicitly verify/view it from Journal. When all Tasks are complete/integrated, an evidence-linked ADR proposal can be previewed and staged as an exact new Markdown file in a separate non-main Git Worktree after human confirmation. No screenshot is fabricated, and no ADR is automatically committed, pushed or published.

**Orchestra canvas (new):** The Live Runs panel has become a floating, connected PI WEB-styled canvas. Each node represents a **real active or pending Pi Run**, not a permanent/fictional role. Dotted links show orchestra membership; solid accent links only appear for explicit Task DAG dependencies between currently visible Runs. The Orchestrator dock reports actual Run activity; its chat input is enabled **only when a live, connected planner Pi Session exists**. The planner window represents a real Session only when Sol is actually running.

**Still not implemented/verified:** A stable public server-plugin Workspace list/ID API (managed IDs are host-verified against the PI WEB v1.202610.1 Git provider), unattended execution without a previously reviewed project profile and explicit per-goal authorization, independent provider-authenticated multi-Agent E2E, automatic browser screenshot capture and broader artifact types, full Pi JSONL replay, safe Pi Session/Worktree garbage collection, general unattended dependency conflict reconciliation and policy-bypassing protected-branch operations, ADR Git commit/PR publication, Android-specific UI or TTS. Sol now supports both **read-only initial goal-to-DAG proposals** and Task-scoped intervention planning; proposed DAGs still need explicit acceptance and real run configuration. Existing demo transition buttons remain a simulator.

## Architecture and ADRs

[Report delivery and owner decisions](docs/adr/0023-workflow-reports.md) describes how the Orchestrator routes confirmations and verified results to Home. Keep the local Studio server running while the browser is closed. Report delivery uses no model calls. Opening the workspace can request paid explanations if enabled at launch.

[Autonomy review and regression scenarios](docs/AUTONOMY_REVIEW.md)

Product/runtime/deployment ownership and the #36–#38 work split: [ADR-0018](docs/adr/0018-runtime-deployment-and-evidence-ownership.md).

Issue-by-issue product-layer decisions, alternatives, ownership and acceptance gates for #2/#3/#4/#5/#36/#37/#86/#89: [ADR-0019](docs/adr/0019-bounded-product-capabilities-and-issue-disposition.md). Design adoption is not implementation or deployment completion.

- [ADR-0001 — Control plane and product boundaries](docs/adr/0001-control-plane-and-product-boundaries.md)
- [ADR-0002 — Deterministic DAG, QC barriers, and Workflow Amendments](docs/adr/0002-deterministic-dag-and-live-interventions.md)
- [ADR-0003 — Evidence, Live Journal, retention, knowledge promotion](docs/adr/0003-evidence-journal-retention-and-knowledge.md)
- [ADR-0004 — Cockpit, provider adapters, implementation order](docs/adr/0004-cockpit-provider-adapters-and-delivery-order.md)
- [ADR-0005 — Task-scoped interventions and Sol planner boundary](docs/adr/0005-task-scoped-interventions.md)
- [ADR-0006 — Ephemeral execution runs and dynamic live grid](docs/adr/0006-ephemeral-execution-runs.md)
- [ADR-0007 — Opt-in durable Autopilot and fail-closed Pi execution](docs/adr/0007-opt-in-autopilot.md)
- [ADR-0008 — Managed Worktree provisioning and verified Git integration](docs/adr/0008-git-worktree-provisioning-and-integration.md)
- [ADR-0009 — Evidence-linked Journal and conservative activity retention](docs/adr/0009-journal-and-conservative-retention.md)
- [ADR-0010 — Immutable QC screenshots and reviewed ADR staging](docs/adr/0010-screenshot-artifacts-and-reviewed-adr-staging.md)
- [ADR-0011 — YOLO Workflow permissions and QC-gated Draft PR publication](docs/adr/0011-yolo-workflow-permissions-and-publication.md)
- [ADR-0012 — Safe automatic dependent Worktree Git convergence](docs/adr/0012-safe-automatic-git-convergence.md)
- [ADR-0013 — Final Pi integration, independent QC and GitHub auto-merge](docs/adr/0013-final-integration-and-github-automerge.md)
- [ADR-0014 — Automatic managed Git Worktrees and PI WEB identity discovery](docs/adr/0014-automatic-worktree-discovery.md)
- [ADR-0015 — Durable one-command natural-language DAG launch](docs/adr/0015-one-command-goal-launch.md)

## Adversarial concurrency and intervention verification

Run `npm run test:adversarial` to exercise exhaustive QC/human-barrier
permutations, simultaneous Sol planning, reviewer/QC and
synthesis/planner shared capacity, 32-way worker saturation, randomized
turn completion/retry, and reentrant scheduler admission. See the
[test matrix and limitations](docs/ADVERSARIAL_TESTING.md).
These are deterministic mocked-Pi and core SQLite tests; the existing CI
also exercises disposable real Git Worktrees and GitHub publication
mocks. They do **not** replace authenticated PI WEB host soak tests.

For [matched recovery evaluations](docs/RECOVERY_EVALUATION.md), compare verified offline snapshots of the same tasks and retain missing or incomplete trials in the report.

## Development

**Local real-host E2E accepted (2026-10-15):** [actual Pi OAuth/Luna Low + QC Max, hosted PI WEB and GitHub test-branch lost-response recovery](docs/HOSTED_E2E_LIVE_ACCEPTANCE_2026-10-15.md) passed. Deployment quotas, TLS, native owner GC and broader product epics remain separate.


Hosted PI WEB/browser, parallel Run/QC and exact-branch publication/recovery acceptance: [owner-operated hosted test](docs/HOSTED_E2E_ACCEPTANCE.md). Credential-free rehearsal and actual local OAuth/GitHub execution are separately labeled.

Actual hosted browser/Workflow lifecycle: [HOSTED_ACCEPTANCE.md](docs/HOSTED_ACCEPTANCE.md). Production source discovery, capacity admission, disclosure policy and proof-pinned retention: [residual acceptance map](docs/RESIDUAL_ACCEPTANCE.md).

Owner-approved local ChatGPT OAuth / Luna Low or Max smoke: [manual test and result-sharing guide](docs/LOCAL_LUNA_MANUAL_TEST.md). The opt-in script sends no GitHub writes and exposes no coding tools.

For the supported E2E tiers, test-only authentication, exact-commit receipts
and the remaining hosted/browser acceptance work, see
[E2E acceptance](docs/E2E_ACCEPTANCE.md). The old unconfined authenticated
Autopilot smoke is blocked pending a qualified replacement (#92).

Requires Node.js 22.19+ (PI WEB version constraint). Runtime plugin compatibility should be tested against the installed PI WEB version; source APIs are versioned and may evolve.

```bash
npm install
npm run check
```

For the shortest everyday workflow after initial setup, open **Micromanager →
Tell Sol what to build**, write a goal and click **Plan & run**. The default
saved profile requires human approval for the GitHub PR merge
(`github.pr.merge: ask`); change that to `allow` deliberately if you want
fully unattended merge after QC and CI. This is real code execution,
not the simulation/demo. See [ONE_COMMAND.md](docs/ONE_COMMAND.md).

For integration testing, install the built package locally through **PI WEB → Settings → Pi packages**, enable `pi-micromanager` under **PI WEB plugins**, then restart the relevant PI WEB Session Daemon **only when no important agents are running** and reload the browser. Open a workspace and select the **Micromanager** tab. **Create/load demo DAG** and its simulation transition buttons do not edit code or launch Pi Sessions. The separate **Import a real Workflow DAG** and **Autopilot** controls are not a simulation: starting Autopilot can execute and modify code inside the configured linked Worktrees. Enable only for a repository and provider you intend to use.

The package's PI WEB plugin declaration is in `package.json`; `src/pi-web/browser.ts` implements Browser API v4 and `src/pi-web/server.ts` owns one SQLite database under PI WEB's plugin-provided `dataDirectory`. The plain orchestration engine in `src/core/` has **no Pi imports** so future runtime adapters can be swapped.

The example DAG is at [`examples/auth.workflow.json`](examples/auth.workflow.json). It is **our schema**, not a built-in PI WEB configuration format.

## Opt-in Autopilot (real Pi execution)

The **initial Sol proposal is read-only**. It is a fresh Pi Session using the
`mm_workflow_proposal` tool, limited to 16 implementation Tasks with bounded
requirements, valid acyclic dependencies and explicit acceptance criteria.
The proposed definition is retained as a typed report in the scoped SQLite
ledger and native Pi Session. A human must review/accept the exact proposal
before a real Workflow is created. If desired, copy the proposal into the
editable JSON importer to revise it before saving; proposal text alone
cannot launch a modifying Agent.

1. In PI WEB, select a registered **Git project** with a clean exact checkout. PI WEB discovers `git worktree` checkouts automatically; newly created linked Worktrees do **not** need GUI registration. Existing manual Worktree IDs can still be used.
2. Under **Micromanager → Ask Sol to plan a new goal**, enter a precise natural-language goal and exact authenticated Pi planner provider/model. Check the real Pi Session proposal, inspect its DAG and choose **Approve and save exact proposal**. Alternatively import a reviewed JSON DAG through **Import a real Workflow DAG**. In either case, give each Task a concrete `description` and `acceptanceCriteria` lines. Implementation and QC Runs receive **the same** contract. Verify Task IDs, dependency gates and requested changes before starting.
3. Under **Autopilot → configuration (JSON)**, choose **Auto-provision DAG Worktrees + final GitHub auto-merge (opt in)** or provide existing linked Worktree IDs. Set **all four** exact Pi provider/model profiles and a bounded executable test argv. For YOLO publication, verify `publication.remote`, `publication.baseBranch`, and host Git/`gh` authentication. Save configuration, then explicitly **Start Autopilot**. Only at Start does managed mode create missing Task Worktrees and the separate final Worktree, verify their actual PI WEB identities and persist the resolved IDs **before** launching any Pi Session. Legacy configs without `publication` never push.
4. Watch actual one-shot Pi Runs in the **Orchestra** tab. The scheduler makes distinct Runs for implementation/QC/rework and can publish QC-passed Draft PRs. It fast-forwards clean unstarted dependent Worktrees. With explicit finalization config, it then creates a dedicated final integration Pi Run and final QC, and can safely request GitHub PR auto-merge without bypassing branch protection. Use **Pause admission** to stop *new* work; current running Pi turns continue unless directly interrupted.
5. For a human QC intervention, use **Task Lens** to register the after-next-QC barrier. Sol produces a typed plan, the investigations and synthesis run read-only, and a **human explicit resume** remains required.

Example configuration (replace IDs and all provider/model values with your real installed PI WEB/Pi settings):

```json
{
  "workspaces": {
    "api": "existing-linked-worktree-workspace-id-api",
    "ui": "existing-linked-worktree-workspace-id-ui"
  },
  "models": {
    "implementer": { "provider": "your-provider", "model": "your-implementer-model" },
    "qc": { "provider": "your-provider", "model": "your-qc-model" },
    "planner": { "provider": "your-provider", "model": "your-planner-model" },
    "architect": { "provider": "your-provider", "model": "your-architect-model" }
  },
  "test": { "file": "npm", "args": ["test"], "timeoutMs": 60000 },
  "maxAttempts": 5
}
```

For **fully managed** opt-in DAG execution, use `"managedWorktrees": true`,
`"workspaces": {}`, `"finalization": {"workspaceId":"auto","autoMerge":true}`,
and `"publication": {"remote":"origin","baseBranch":"main","draft":true}`
alongside the same required `models`, `test` and `maxAttempts` fields.
The `"auto"` value is only an explicit pre-start request, **not** a PI WEB
Workspace ID; Start replaces it with a host-verified real ID. If a Task already
has a configured real ID, the provisioner keeps it and creates only missing
Worktrees. Finalization/auto-merge is never enabled implicitly by
`managedWorktrees` alone.

Models may optionally specify a supported `effort`. Use actual **Task IDs** from the imported DAG, not the placeholders above. A QC reviewer defaults to the implementation Worktree as a read-only snapshot unless `reviewWorkspaces` provides a separately linked workspace whose HEAD already matches the implementation SHA. Independent diagnoses run against that same frozen snapshot. Worktrees must remain clean; a dirty checkout or unsupported exact model causes a safe stop.

**Important:** A dependency gate such as `qc_passed` does not itself move
Git commits. After a Task's QC PASS is sealed, the host propagates the exact
QC-approved SHA to each **unstarted, clean, distinct, linked dependent Worktree**
using `git merge --ff-only` when Git proves the target HEAD is an ancestor.
The Workflow becomes `integrated` only when *every* direct dependent Worktree
contains that passing SHA. The scheduler rechecks real Git ancestry **before**
admitting a dependent Pi Session. It never automatically rewrites history,
cherry-picks or resolves divergent branches. A conflict/divergence leaves the
Workflow paused for manual Git reconciliation. Terminal Tasks with no
dependents remain QC-`passed` until the separately configured full-DAG final integration and GitHub merge have been verified.
See [ADR-0012](docs/adr/0012-safe-automatic-git-convergence.md).

The scheduler runs in the PI WEB server-plugin lifetime (not as a separate operating-system service). It restores active Run identity on restart from persisted companion turn entries where possible. If a settled Pi Session's typed QC/plan report notification is lost, the host reconnects to **that same Session read-only** to recover the durable report; wrong-Run reports and unknown turn states cause a safe pause, not a retry. Uncertain command delivery remains blocked until reconciled. Public-host-capability mock integration tests cover actual Session launch, bounded host tests, QC transitions, typed Sol proposal approval and lost report replay. Host shutdown now drains in-flight scheduler verification and fences new Pi Session sends when its lifetime ends, before closing SQLite. This paragraph describes the original compatibility path; later scoped Durable real-provider/GUI acceptance is recorded in [the live evidence](docs/HOSTED_E2E_LIVE_ACCEPTANCE_2026-10-15.md). It does not qualify the new local-owner WSL profile. See [ADR-0007](docs/adr/0007-opt-in-autopilot.md) for recovery and trust boundaries.

## YOLO default and Workflow permission gates

**YOLO is the default**: after you explicitly start an automated Workflow,
Pi implementation Runs may edit, test and commit code, and Micromanager's
host-side publisher can Push the QC-passed commit and create a **Draft**
GitHub Pull Request automatically. The built-in review/QC gates still apply.

The optional `permissions` section belongs in the **Workflow definition**
(imported DAG JSON), not in a model chat prompt:

```json
{
  "permissions": {
    "default": "allow",
    "actions": {
      "git.commit": "allow",
      "git.integrate": "allow",
      "git.push": "ask",
      "github.pr.create": "allow",
      "github.pr.merge": "allow",
      "deploy.production": "ask"
    }
  }
}
```

`allow` runs without human interaction, `ask` creates a durable approval
request, and `deny` prevents the corresponding **host-managed operation**.
`git.commit: ask` holds admission before the modifying Pi Session begins,
bound to the exact Task attempt and Workflow revision. `git.push` and
`github.pr.create` approvals bind the exact sealed QC Run, Git SHA and
publication remote/base. Open **Autopilot → Load publication & approvals**
to inspect and approve or deny these specific requests. Changing a commit,
target or source revision cannot reuse a previous approval.

`github.pr.merge` defaults to `allow` (YOLO), but is executable **only** on a configured full-DAG finalization run after final independent QC and an exact GitHub PR. `deploy.production` still defaults to `ask`, and no production deployment executor exists. Publication is enabled only if the separately
saved Autopilot configuration contains:

```json
"publication": {
  "remote": "origin",
  "baseBranch": "main",
  "draft": true
}
```

The UI prepopulates this for new configurations. Verify the actual base
branch before saving. Historical configs without this field remain local
only, avoiding surprising outward effects. The host invokes `git` and
`gh` as bounded argv processes, verifies QC SHA and repository ownership,
and uses no-force Push and Draft PR creation. Lost responses are reconciled
against Git remote SHA / GitHub PR state, not blindly retried.

**Security limitation:** Pi's `tool_call` hook blocks common direct shell
publish commands, but an arbitrary model-controlled shell can bypass
text-pattern guards via scripts or network clients. The permission model
enforces **Micromanager's own executor**, not a universal OS capability
boundary. Do not expose write-enabled GitHub/deployment credentials to
untrusted Pi processes when a real denial guarantee is required. Use an
isolated Pi OS/container identity and narrowly scoped host-side credentials.
PI WEB's current public Session API has no supported per-Run sandbox
configuration, so this integration cannot itself promise host enforcement.
See [ADR-0011](docs/adr/0011-yolo-workflow-permissions-and-publication.md).

## Full-DAG final integration → independent QC → GitHub auto-merge

After **every original Task** is complete and all implementation QC verdicts
are sealed PASS, Micromanager can automatically create the managed
`mm-final-integration` Task. This is a **fresh real Pi coding Session**
in a dedicated clean, non-main, linked Git Worktree, not a pretend merge.
Pi is instructed to merge **every** QC-approved source SHA, resolve
divergent branch conflicts in its isolated checkout when possible, commit
the combined code, and run the configured tests. The host then proves that
every original QC source commit is in the final HEAD, re-runs tests, and
launches a **different read-only Pi Session for independent final QC**.
Failed QC triggers bounded new implementation attempts, not auto-acceptance.

To enable this, choose one of two explicit paths in **Autopilot**: enter a
pre-existing linked final Workspace ID, or choose **Auto-provision DAG Worktrees
+ final integration (opt in)**. The latter stages
`managedWorktrees: true` and `finalization.workspaceId: "auto"` in the
configuration. Save it, then explicitly Start Autopilot: Git Worktrees are
created and PI WEB IDs verified *before* any Run. For an already linked final
Worktree, the corresponding legacy configuration remains valid:

```json
{
  "finalization": {
    "workspaceId": "YOUR_EXISTING_PI_WEB_FINAL_WORKTREE_ID",
    "autoMerge": true
  },
  "publication": {
    "remote": "origin",
    "baseBranch": "main",
    "draft": true
  }
}
```

Other required configuration keys (`models`, `workspaces`, `test`,
`maxAttempts`) remain unchanged. Managed mode may start with an empty
`workspaces` map; the host fills it before admitting an Agent.
Worktree creation is opt-in, never deletes existing Worktrees and never
directly modifies the main checkout. The current PI WEB Git provider's ID
derivation is version-specific and verified by public `workspaces.resolve`;
a mismatch pauses safely. See [ADR-0014](docs/adr/0014-automatic-worktree-discovery.md). When `finalization` is enabled, Task
branches are **not** published individually. Only the final QC-approved SHA
is pushed; the host creates a Draft GitHub PR. With
`finalization.autoMerge=true`, Workflow `github.pr.merge` permission
determines whether the host may mark the PR Ready and execute
`gh pr merge --auto --merge`:

- `allow` (YOLO default): GitHub's branch protection, required tests and
  reviews determine whether auto-merge completes.
- `ask`: save an exact final QC SHA/target-bound approval and await a human
  decision **before** Ready or merge.
- `deny`: leave the Draft PR unchanged for operator review.

A GitHub auto-merge **request** is only a scheduled receipt, not success.
Only a GitHub API-confirmed `MERGED` state permits a single atomic
Workflow transition to mark every original and final Task `integrated`.
Interrupted or uncertain Git/gh operations are inspected rather than
blindly replayed. If final integration cannot resolve conflicts or tests
within the configured budgets, Autopilot pauses for human intervention.

**No real user's repository has been auto-merged by this project yet.**
CI uses disposable Git conflict fixtures and mocked PI WEB/GitHub processes;
actual authenticated provider and host integration testing remains deferred.
Existing Autopilot configurations without the `finalization` field
retain their previous Task-per-PR behavior and do **not** unexpectedly
begin automatic GitHub merges.

See [ADR-0013](docs/adr/0013-final-integration-and-github-automerge.md).

## YOLO Git integration into dependent Worktrees

YOLO also propagates a sealed QC commit into its direct dependent Task branches
when Git permits a **fast-forward without a conflict**. This uses the existing
linked Git Worktrees; there is no Worktree registration or checkout creation
during propagation. The Worktree must be unstarted, clean, non-main,
without an active Pi Run and on a non-protected branch.

Set `permissions.actions["git.integrate"]` to `ask` for a durable approval
bound to the original QC Run/SHA, the child Task/Workspace and its exact
baseline HEAD. `deny` pauses autonomous propagation. `allow` (YOLO default)
uses the host's `git merge --ff-only` and persists a reservation before the
non-idempotent Git action. A lost Git response is reconciled by exact target
SHA rather than blindly running merge again. Completed receipts are visible
alongside publication approvals in the Autopilot control panel.

**No automatic conflict resolution:** when two upstream branches diverge or
a dependent Task has already started, the Worktree is left untouched and the
Workflow safely pauses. You can review/integrate the branches manually in
Git, then restart Autopilot; it will verify actual ancestor relationships
rather than assuming Git has been updated.

## Managed Worktrees and Git integration proof

**Worktree creation (explicit or managed opt-in; no automatic deletion):** For the
legacy preview/confirm route, select an unstarted implementation Task in the
**Manage isolated Git Worktree** section. Preview
the repository's clean base SHA, a task-scoped branch and a location inside
Micromanager's private data directory. Click **Create reviewed Git Worktree**
only when you intend to add that Git branch and checkout. If the response is
uncertain, use **Inspect reserved Worktree**; never issue another blind create.
PI WEB's Git provider discovers linked Worktrees on demand without any
registration step. For manual configuration, copy the Workspace ID from PI WEB.
With `managedWorktrees: true`, Autopilot creates missing Worktrees on explicit
Start, calculates candidate IDs according to the PI WEB v1.202610.1 Git provider,
and **validates each candidate via PI WEB's public `workspaces.resolve`**
before saving the mapping. The browser HTTP route
`GET /api/projects/:projectId/workspaces` also lists current Worktrees,
but the server-plugin host capability exposes only `resolve`, not `list`;
the host plugin does not assume an internal authenticated loopback HTTP URL.
If PI WEB changes its ID algorithm, no Pi Session is started and the operator
can still manually configure existing IDs. See ADR-0014.

**QC-to-Git integration (verified, not performed):** QC PASS is intentionally
not a Git merge. Perform the actual Git integration yourself, following your
repo's review policy. For the passed Task, open **Task Lens → Verify completed
Git integration**, enter the *distinct target* PI WEB Git Workspace ID,
and select **Preview verified Git state**. The host verifies that the target
is clean, not being written by an Agent, and contains the exact QC-approved
commit as an ancestor of target HEAD. The short-lived preview displays the
source/target commits. **Confirm integration and unblock DAG** then repeats
all checks and marks the Task `integrated` via durable CAS; it never executes
Git merge/cherry-pick/push. Existing dependent worktrees must also contain
the upstream commit before automatic downstream execution.

Review [ADR-0008](docs/adr/0008-git-worktree-provisioning-and-integration.md)
for reservation/reconciliation details and the remaining PI WEB API limitation.

## Evidence Journal and safe manual retention

Open **Micromanager → Journal → Load evidence-linked journal** to inspect the
authoritative Task lifecycle, QC verdict/commit SHA, native one-shot Run
identities and matching immutable evidence references without copying the Pi
transcript. The evidence summaries are finite local projections; raw host test
stdout/stderr are not duplicated. The Workflow and native Pi Sessions remain
the source of truth for their respective state.

Within Journal, **Review old public activity retention** offers a read-only
preview for activity older than **30–365 days**. Only activity rows from
durably **sealed** Runs whose entire Workflows are integrated/completed are
eligible. Pending human decisions, unmerged QC passes, unsealed or uncertain
Runs and missing evidence prevent pruning. A second confirmation rechecks the
exact cohort under a transaction; lost or stale previews fail closed. At most
200 rows are selected per preview. The native Pi Session, Git Workspace,
Task/QC history, evidence receipts and command idempotency receipts are
**never** deleted by this operation.

**Native Pi Session archival/deletion and Worktree GC are still deliberately
not automatic.** The currently published PI WEB host capabilities do not
provide session cleanup or workspace deletion APIs to paired plugins, and
directly removing PI JSONL/worktrees would bypass host-owned lifecycle safety.

The normal build CI additionally exercises **real Git commands** in a
disposable test repository (Worktree creation, feature commit and verified
fast-forward integration). This is neither a user's real PI WEB host nor an
authenticated Pi provider test. For design/security boundaries, see
[ADR-0009](docs/adr/0009-journal-and-conservative-retention.md).

## QC screenshot artifacts and reviewed ADR draft staging

**Capture an actual screenshot:** After a fresh read-only QC Pi Run is sealed
with evidence and the Task's Git checkout is still clean at the exact
QC-reviewed SHA, place or commit a PNG/JPEG file in that linked Worktree under
`screenshots/<name>.png` (or `.jpg/.jpeg`). In **Micromanager → Journal → Actual
QC screenshot evidence**, choose the sealed QC Run and relative file path,
then use **Capture verified screenshot bytes**. The host checks the Run,
sealed evidence, workspace authority, Git HEAD, file type and path. It also
proves that the screenshot is **tracked in the exact QC-reviewed Git commit**
and that the current on-disk blob matches it. An ignored/untracked image is
not accepted even if ordinary Git status reports the checkout as clean. It stores
up to 1 MiB of original bytes in a private, SHA-256 content-addressed store,
with quotas and strict scope isolation.

Images **can contain secrets**: inspect/redact before explicit capture. The
image is stored on the PI WEB host, not sent to the model. Click
**Verify / view image** to recheck saved bytes and lazily display images of
up to 512 KiB; larger images retain metadata but are not sent inline by this
API. A screenshot does **not** independently certify QC or change a verdict.
This is not automatic screenshot generation.

**Stage an ADR based on source evidence:** Once all Workflow Tasks are
integrated or completed, open **Journal → Propose a verified architecture
decision (ADR)**. Enter a **separate** non-main linked Git review Workspace ID (never one of
the Workflow's current or historical Agent Worktrees) and a
four-digit filename such as `0012-token-rotation.md`, then author Context,
Considered Options, Decision, and Consequences. The read-only preview embeds
the exact durable QC Run / Git SHA / evidence references and revalidates any
captured screenshots. Confirm to write the exact reviewed Markdown to
`docs/adr/` in the separate review Worktree. A crash between reservation and
write is reconciled by **Inspect**, never an automatic overwrite. The file is
left **uncommitted** for independent Git review, Push and PR publication.

See [ADR-0010](docs/adr/0010-screenshot-artifacts-and-reviewed-adr-staging.md)
for provenance, quotas, trust boundaries and publication limits.

## Orchestra canvas controls

Open the **Orchestra** PI WEB workspace tab (its stable internal panel ID remains `live-runs`). Run windows appear automatically from `agents.list` and live `agents.events` as one-shot Pi Sessions are launched via the experimental manual workflow below. The canvas is contained in the PI WEB tab; narrow views scroll horizontally, not via a PI WEB host DOM override. Up to 12 active/pending Runs are shown on a page, with previous/next navigation and role/Task/Run filtering. The panel stays within PI WEB's public third-column tab API.

- Click an Agent to inspect it (loading up to 60 retained public activity entries); click empty canvas to de-emphasize nodes without hiding their status. Click an Agent again to restore full opacity.
- Drag a node **header** to move the window and attached links. Keyboard users can focus its header and use arrow keys (Shift+arrow for larger steps). Positions, blank-canvas dimming and per-Run compact/expanded view are remembered in browser storage, keyed by machine/project/workspace. These are UI preferences only, not Workflow mutations; **agent prompts, message drafts and transcript text are never put into browser layout storage**.
- Each node has its own per-Run draft and exact direct Pi Session target, and a +/- control that overrides the role's default log density. Configured new Runs show **Start**; running ones offer **Steer** or **Follow-up**. Unconnected, held/uncertain and finished Sessions cannot be messaged from these controls. Acknowledge receipts do not claim task completion.
- The Orchestrator console is an observation surface until a real planner Run is present; then its composer sends **directly** to that planner Pi Session. A planner is not automatically spawned. Task-scoped workflow amendments remain in the separate **Micromanager → Task Lens** prototype.
- **Micromanager → Task Lens → Steer implementer/QC** opens the Orchestra workspace panel and focuses the matching active one-shot Run. If none exists, it never selects a different Agent. The read-only activity stream retries up to five times on disconnection; switched-away workspaces release their subscriptions.
- Dashed lines mean Run membership in this workspace. Solid lines represent Task DAG dependencies only if both linked Tasks have visible live Runs. These lines do **not** claim to visualize hidden model reasoning or implicit communication between Agents.

No fake Agents, automatic dispatch, synthesized chats, or permanent Session reuse are introduced by this UI.

## Boundaries and safety

- The control plane controls *workflow admission*, not the model's hidden reasoning; observable text and tools only.
- No unsafe force merge or admin branch-protection bypass, provider credential storage or destructive Workspace cleanup. Final Pi Runs may merge divergent source branches before their own QC; GitHub auto-merge uses the ordinary required checks. Dependents can safely auto fast-forward with explicit Workflow permissions. Git Push/Draft PR are only enabled with an explicit publication target and Workflow permission gates. Code changes occur **only** through explicitly started Pi implementation Runs in validated, isolated Worktrees.
- All real modifying agents must be in isolated worktrees before concurrent execution is permitted.
- Native Pi transcripts stay with their owning host; Micromanager stores bounded public activity projections and immutable evidence references instead of copying raw JSONL. ADR promotion into target repos is not yet implemented.
- TTS/Swarmfield is a later, deliberately low-priority experiment.

## License

MIT, see [LICENSE](LICENSE).

## Role history across attempts

New Durable implementation and QC attempts continue separate native Pi conversations by task and role with automatic compaction. The DAG supervisor continues a tool-free conversation per workflow. Writers see their own conversation and bounded QC feedback. Reviewers see their own earlier findings and must check the new revision again. Changing the model, effort, workspace or permission policy starts a new history. Two consecutive matching QC failures also reset dialogue. Use `mm_history` to search earlier compatible attempts and verified direct dependency summaries. See [ADR 0028](docs/adr/0028-native-continuation.md).

Each attempt still gets a separate Run ID, approval checks and evidence. The dynamic **Live Runs** PI WEB panel shows running/pending sessions; settled runs move to History (no steer). The Workflow Task, not the Agent role, remains the durable object. Evidence must be sealed before a modifying worktree can even become eligible for separate, manual lifecycle cleanup. See [ADR-0006](docs/adr/0006-ephemeral-execution-runs.md).

The manual one-shot Pi creation form is experimental: it requires an admitted Task run, an existing linked worktree for a modifying Luna, a target PI WEB Workspace ID, and a configured provider/model. An opt-in, background, DAG-driven Autopilot scheduler and explicit managed Worktree creation are available, but authenticated real-provider E2E is not yet proven. The earlier DAG demo and its transition buttons remain simulation-only.

## Bounded automatic diagnosis and scoped direct QC controls

[ADR-0019 implementation](docs/ADR19_DIAGNOSTICS_AND_COCKPIT.md) adds an explicit Durable-only automatic diagnostic policy: exact failing QC can atomically hold a Task, allocate two readonly investigations and one synthesis with immutable finite shares, and require human resume. It is off by default and does not reset QC budgets. The public PI WEB panel now provides a compact card and focused inspector, exact Run/scope command revalidation, and direct QC UI acceptance. The authenticated four-Run result remains a separate recorded acceptance, not inferred from faux CI.

The [actual ADR-0019 authenticated quartet acceptance](docs/ADR19_DIAGNOSTICS_AND_COCKPIT_ACCEPTANCE.md) now verifies four live model-backed sessions, direct QC UI steering, a QC-time human barrier, two frozen-source diagnoses and explicit one-time resume. Broader native runtime, screenshot/knowledge lifecycle and deployment qualification remain separate.
