# pi-micromanager

Give Pi agents a goal in Roam. Follow progress, answer questions and approve changes in the same conversation. Open the task graph (DAG) to see what each agent is doing and which steps depend on it.

**[Quick start with screenshots](docs/QUICKSTART.md)** · [Install](docs/INSTALL.md) · [Download the latest stable release](https://github.com/zkamiyama/pi-micromanager/releases/latest) · [Troubleshooting](docs/INSTALL.md#stop-restart-and-troubleshoot)

![Roam shows the invoice worker reading a file on the left. PDF generation and print preview both wait for that step.](docs/images/roam-workflow.png)

*Running Roam and Studio with a local Git project and scripted Pi SDK responses. The [quick start](docs/QUICKSTART.md) covers the offline demo and live work.*

| Goal | Start here |
| --- | --- |
| Run a workspace from Pi Roam on desktop or phone | [Install the Micromanager app](roam/README.md) |
| Explore without installing anything | [Offline demo](docs/INSTALL.md#open-the-offline-demo) in the built ZIP |
| Run the simulation locally | [Local Studio](docs/INSTALL.md#run-studio-locally) on Linux or WSL |
| Use Home, project routing and live agents | [First workspace](docs/INSTALL.md#start-a-live-workspace) with a practice repository |
| Connect existing repositories | [Workspace configuration](docs/INSTALL.md#use-your-own-repositories) |
| Show tables, diagrams or media in Home | [Renderer and preview scope](docs/adr/0032-independent-studio.md) |

## Pi Roam

Install [Micromanager](roam/README.md) on a trusted Pi Roam server. In an existing Coding conversation, choose **New goal** beside Send. The default **Plan and run** starts a validated plan automatically. Select **Review DAG before running** to edit the plan first. Git approvals still apply.

Return to **Goals** under the composer for pending requests and verified results. Use **Ask Home** for advice or **Open DAG** to [guide a running agent](roam/README.md#intervene-in-a-step). On the graph, swipe sideways or use the arrow keys to [focus a running step](roam/README.md#follow-running-steps). **Overview** lists work across projects. **Models** and **Memory & search** share Studio's settings, notes and execution history.

Use `npm run studio:roam -- /absolute/path/to/workspace.json` instead of the normal launcher to opt in. For a read-only simulation, omit the configuration. Every owner of a connected Pi can access the entire dashboard. The ordinary Studio launcher keeps the bridge off. See the [integration and access boundaries](docs/adr/0042-roam-workspace.md).

## Interface language

Micromanager opens in English. To use Japanese, choose **日本語** in Roam's language settings or **JA** in Studio's header. Roam's automatic language setting leaves Micromanager in English even on a Japanese device. The Roam shell has its own language behavior. Switching languages keeps your goals, project names and model replies in their original language.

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

[What happens when you retry, resume or attach evidence](docs/adr/0040-owner-controls.md) explains how to check an uncertain delivery and when a paused workflow can continue.

[How Studio protects drafts and recovers from incomplete launches](docs/adr/0038-owner-recovery.md) covers retention conflicts, missing replies, delayed navigation and parallel retries.

[How Studio handles interruptions and work in multiple tabs](docs/adr/0037-owner-continuity.md) covers group replies, unsaved edits, sign-in, diagnostics and planner cancellation.

See [how Studio handles edits, delayed responses and failed reviews](docs/adr/0035-owner-actions-in-flight.md) for the rules behind the controls and their tests. See [owner expectations across delays and restarts](docs/adr/0036-owner-intent-across-restarts.md) for launch, recovery, approval and settings tests.

On Linux or WSL, install Node.js 22.19+, Git, Bubblewrap and Pi. Run `OPENUI_TELEMETRY_DISABLED=1 npm ci` and `npm run build`. Sign in with Pi and adapt [workspace.json](examples/workspace.json) to your own absolute paths. Start with `npm run studio -- /absolute/path/to/workspace.json` and open the private URL printed in the terminal. Keep the fragment secret.

- Open the model name in Home to choose **Models by role** or **Pi accounts**. Only entries from the owner's `models` list appear. Choose defaults or a specific project. Saving a project pins its role choices for future tasks. Existing workflows retain their profiles. Editing the model list, initial defaults or project profiles resets saved choices at the next start.
- **Home** answers questions, delegates work and explains results. **Planner** builds new DAGs. Home defaults to **Same as Planner** and creates DAGs in its own persistent Pi session. Home history is saved locally even when draft saving is off. Use **Chat history** to review recent messages or **Start a new chat** to begin without the prior turns. With separate models, work requests and attached evidence go to both providers and may incur two charges. [Routing and approval details](docs/adr/0029-home-planner.md).
- For [recovery advice](docs/adr/0022-workspace-quality.md#recovery-advice), select an Architect you trust for harder problems than QC and confirm the DAG Supervisor. Both require Pi models. Check the two models and retry limit before sending work. Extra calls can incur charges. In the DAG, open a step's shield to inspect its recovery history or pause scheduling.
- For sign-in, set `modelAuthFile` to an existing, private Pi credential file outside the project, state and Studio directories. Use a separate owner-only file containing `{}` for a fresh account. A saved credential indicates storage only. Check your provider's third-party billing before starting work. Replacing a credential can affect active work using the same file. Use Pi directly for providers with multi-field setup.
- The house opens the workspace chat and inbox. Select a project and send a request. **Approve and start new DAGs automatically** is on by default. Turn it off before sending to review the destinations and dependencies first. **Manual** prepares a single task without calling the planner.
- Return to [the Home conversation](docs/adr/0022-workspace-quality.md#answer-in-home) for Supervisor questions, permissions, comparisons and verified results. Use **Reply to Home** to discuss a decision. Confirm the exact action before work continues. Clear **Home updates** before sending or **Let Home** in manual review to keep reports local and avoid additional explanation charges.
- Choose **Edit DAG** from Home or an open graph to [change future steps](docs/adr/0022-workspace-quality.md#change-future-steps). Edit by hand, ask Home, or ask the workflow's configured Supervisor. Check the workflow, dependencies and reason before **Apply changes**. An active workflow can start new paid work under its existing settings. A paused workflow stays paused.
- Use **Search evidence** to find a sealed QC finding or failed check across mounted projects and open the exact attempt. Review the recipients before sending. One attachment allows one request to share up to six matching summaries and citations. If a reply is lost, check the conversation before attaching again.
- In multi-project Studio, describe the outcome and review the dependencies in the preview. Independent steps can run together. A step that needs both results waits for their QC and approved Git integrations. [How Studio schedules work](docs/adr/0025-parallel-dag.md).
- To compare implementations, open **Start parallel alternatives** in the DAG editor. Enter two or three approaches for one unstarted step. Review the additional work before applying it. Return to **Compare results** in the inbox to choose a verified commit, give a reason and review the new dependencies. Resume the DAG when ready. Each Git integration still needs its own approval.
- The planner sends the request, recent chat context, project IDs and task summaries to the selected planner model. Starting tasks may incur further charges. The planner cannot grant permissions. Review each commit request individually. Git integration and publication are separate from task completion.
- Optional [Antigravity CLI](https://antigravity.google/docs/cli/headless) for Home previews and follow-up advice. Sign in interactively with `agy`, then set the top-level `"agyPlanner": "/absolute/path/to/agy"` in your private workspace JSON. Use a trusted CLI and account. Studio sends the same planning context to Antigravity, which may retain history and incur charges. The CLI runs in a temporary folder under your account, outside the worker sandbox. It must report an empty tool list and request-review mode before receiving context. Unsupported versions or extra tools stop the request. Remove the setting to restore Pi planning. Pi still runs the actual tasks and QC.
- For existing repositories set `projects` to a map such as `{"alpha":"/home/owner/code/alpha"}`. Omit `newProjectRoot` to forbid creation. Use disjoint directories for existing repositories, Studio, private state and new projects. State and creation directories must be owner-only (0700). Use a separate state directory per configuration. Keep the Pi auth file private and outside these roots.
- Drag a node, scroll to zoom and double-click to maximize. Use **Now** to steer a running session or **Next** to queue a follow-up. Project and task records survive restart. Draft retention is off by default. **Drafts** can save unsent messages and unstarted plans for 1, 7 or 30 days in plaintext in the private Studio state directory. Activity shows recent records (up to 60 per session). A task may have a separate QC run. The default Node profile requires a witnessed failing test, green rerun, sandboxed `node --test` and independent cited QC. See [quality profiles, Python, Lean and evidence](docs/adr/0022-workspace-quality.md) for role and project configuration.
- Run `npm run test:studio` for browser tests. With explicit account authorization, `node tests/workspace-browser.mjs --use-luna` uses the signed-in owner's model to plan two temporary repositories, checks the UI and rejects one pending request. It removes the temporary repositories after the test.

## Standalone Studio

Try the [Studio simulation](docs/QUICKSTART.md#try-studio-without-a-model) on Linux or WSL with Node.js 22.19+ and npm. The demo needs no model credentials.

```sh
OPENUI_TELEMETRY_DISABLED=1 npm ci
npm run build
npm run studio
```

Open the private loopback URL printed in the terminal. Start a task in Orchestra, simulate tests and QC, then inspect dependencies in Workflow and events in Journal. For a portable simulation, run `npm run demo:html` and open `dist/micromanager-demo.html`. Reloading the file clears its state.

For real local work, follow [Studio setup and verification](docs/adr/0021-standalone-studio.md) and adapt [the example configuration](examples/studio.json). Run `npm run studio -- /absolute/path/to/config.json`. This mode can change files and start paid model runs. Keep the printed URL private.

[Resume a draft or check a launch after restarting](docs/adr/0039-standalone-restart.md). Single-project Studio autosaves drafts in plaintext in the private state directory. Keep secrets out. Reopen the printed URL to recover saved edits and check outstanding requests. Reopening does not send a new start command.

> **Local-owner product scope:** [ADR-0020](docs/adr/0020-local-owner-durable-product.md) selects single-owner Windows/WSL, Durable-only supported automation, local artifacts and Git ADR links. The [local-owner gates](docs/LOCAL_OWNER_CI_ACCEPTANCE.md) cover the Journal and owned-resource lifecycle. Qualification of the owner's particular WSL installation remains a separate post-merge check; no blanket production-safety guarantee is implied.

> **Current execution contract (ADR-0016):** host verification defaults to Linux Bubblewrap (`test.execution:"sandbox"`); there is no automatic privileged fallback. Final PR merges use synchronous exact-SHA REST requests rather than new deferred `--auto` reservations. `autoMerge:false` still observes a human merge. See [R01–R23 remediation](docs/AUDIT_REMEDIATION_R01_R23.md) for recovery, limits and migration.


## Project memory

Select a project in Studio and open **Memory**. Save a short convention, or review and edit a recent failed QC finding before saving it as a lesson. Use **Edit** to correct a note and **Delete** to stop retrieving it. Studio never promotes a conversation or QC result on its own.

- **Always include** pins up to four notes. Pi Home gets up to six notes in total per request, including relevant word or semantic matches. Unpinned notes lose half their ranking weight every 30 days. After 90 days they remain in the list until you edit or delete them, and Home stops retrieving them.
- Notes survive restarts and model changes for the same project and path. Studio keeps up to 128 notes of 360 characters each in plaintext SQLite under the private state directory. Keep secrets out.
- Home can quote notes in replies or pass information to a separate Planner. Existing replies, transcripts and downstream work can retain that information after deletion. Check the selected provider before sending a request. [Retrieval, scope and verification](docs/adr/0033-project-memory.md)

### Find notes by meaning

Word matching works immediately. To add local semantic search on Linux with Python 3.12+, pip and `libseccomp.so.2`, run `npm run memory:setup` once from the repository root and restart Studio. Setup downloads the [EmbeddingGemma 2 Q4 text model](https://huggingface.co/onnx-community/embeddinggemma-2-ONNX/tree/daa72c51243991dfcaf9f9137d2c573d8f7790c0) and CPU runtime. Allow about 360 MiB of installed space plus temporary download space.

Open **Memory** and expand **Preview locally without sending to Pi**. Try a request to see which saved notes Home would receive. The first search may take a few seconds to build the local index. Studio caches 256-dimensional note vectors in the same project database. Preview leaves the Home draft alone.

If the model is missing or temporarily unavailable, Studio keeps matching words and including pins. To turn off semantic search, set `"semanticMemory": false` at the top level of the workspace JSON file and restart Studio. Pin essential instructions because both search methods can miss relevant notes.

## Home previews

This checkout runs Studio independently. It no longer installs or registers a PI WEB plugin. The [alpha.6 release](https://github.com/zkamiyama/pi-micromanager/releases/tag/v0.1.0-alpha.6) predates this change. Standalone rendering first shipped with alpha.7. Keep any old plugin data separate.

Select **Home → Overview** to check projects without calling a model. Use the tabs for DAG progress, current QC results, running agents and estimated costs. Select **Refresh status** to update the snapshot. Select **Load usage** for recorded execution costs. Home and Planner calls are excluded.

You can also ask Home “Which steps are blocked and how did they do in QC?” Home can choose [OpenUI panels](docs/adr/0032-independent-studio.md#home-status-panels) for the answer. Studio fills them with local records. Three or more panels share one set of tabs.

Home displays Markdown and tables. Select **Show diagram** on a closed Mermaid code block to render it locally.

- **Local files** — Paste an image, video or audio file into the Home message box. If your browser does not provide the file on paste, select **Preview** to choose it. The file stays in your browser. Sending the message does not attach it to the model request.
- **Project files** — Home can offer a preview in a reply or update using Markdown such as `![Demo](<artifacts/demo clip.webm>)`. Check the project name before opening it. Studio reads the file from that project's current HEAD when you click. Only committed media under `artifacts/` up to 16 MiB is eligible. See [renderer policy and source tracking](docs/adr/0032-independent-studio.md).

## Development

Run `OPENUI_TELEMETRY_DISABLED=1 npm ci` and `npm run check` from the root. For browser tests install Chromium with `npx --no-install playwright install --with-deps --only-shell chromium` and run `npm run test:studio`. Run `npm run test:lean` and `npm run test:ux` with the pinned Lean toolchain to check [owner expectations against the running product](docs/adr/0034-owner-expectations.md). The [Studio verification guide](docs/adr/0021-standalone-studio.md) covers Lean and the portable demo. Run `npm run test:e2e:quartet` on a host supporting Bubblewrap to exercise four concurrent workers, intervention, independent QC and restart using simulated responses.

For historical plugin features, maintenance instructions and host-specific limits see the [archived guide](https://github.com/zkamiyama/pi-micromanager/blob/v0.1.0-alpha.6/README.md). Older ADRs describe decisions at the time they were written. [ADR 0032](docs/adr/0032-independent-studio.md) supersedes the plugin entry point.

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

## Boundaries and safety

- The control plane controls *workflow admission*, not the model's hidden reasoning; observable text and tools only.
- No unsafe force merge or admin branch-protection bypass, provider credential storage or destructive Workspace cleanup. Final Pi Runs may merge divergent source branches before their own QC; GitHub auto-merge uses the ordinary required checks. Dependents can safely auto fast-forward with explicit Workflow permissions. Git Push/Draft PR are only enabled with an explicit publication target and Workflow permission gates. Code changes occur **only** through explicitly started Pi implementation Runs in validated, isolated Worktrees.
- All real modifying agents must be in isolated worktrees before concurrent execution is permitted.
- Native Pi transcripts stay with their owning host; Micromanager stores bounded public activity projections and immutable evidence references instead of copying raw JSONL. ADR promotion into target repos is not yet implemented.
- TTS/Swarmfield is a later, deliberately low-priority experiment.

## License

MIT, see [LICENSE](LICENSE).
