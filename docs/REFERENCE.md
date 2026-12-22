# Micromanager reference

[Project overview](../README.md) · [Quick start in Roam](QUICKSTART.md#launch-from-a-roam-conversation) · [Install](INSTALL.md) · [Latest stable release](https://github.com/zkamiyama/pi-micromanager/releases/latest) · [Troubleshooting](INSTALL.md#stop-restart-and-troubleshoot)

Use **Pi Roam** for daily work. The local **Studio server** runs the scheduler, agents and quality control (QC) checks. Keep it running with the Roam bridge enabled. You can leave the legacy Studio browser interface closed.

For workspace settings, see [project memory](#project-memory), [experimental CLI workers](#antigravity-cli-workers-experimental) and [permissions](#boundaries-and-safety). For the legacy UI, see [multi-project Studio](#multi-project-studio), [standalone Studio](#standalone-studio) and [Home previews](#home-previews). For contributors, see [development](#development) and [architecture](#architecture-and-adrs).

## Pi Roam

The **Task Graph** shows a directed acyclic graph (DAG) of step dependencies. QC retries repeat work within a step without adding a reverse dependency.

| Goal | Start here |
| --- | --- |
| Run a workspace from Pi Roam on desktop or phone | [Install the Micromanager app](../roam/README.md#install) |
| Explore without installing anything | [Offline demo](INSTALL.md#open-the-offline-demo) in the built ZIP |
| Try the legacy interface | [Local Studio](INSTALL.md#run-studio-locally) on Linux or WSL |
| Use Home, project routing and live agents | [First workspace](INSTALL.md#start-a-live-workspace) with a practice repository |
| Connect existing repositories | [Workspace configuration](INSTALL.md#use-your-own-repositories) |
| Show tables, diagrams or media in the legacy Home interface | [Renderer and preview scope](adr/0032-independent-studio.md) |

Install the plugin on a trusted Pi Roam server running under the same Linux account as Studio. Every owner of the connected Pi can access the entire workspace and start work. See [owner access](adr/0041-roam-frontend.md) and [workspace permissions](adr/0042-roam-workspace.md).

From the built project root, start the server with a workspace configuration containing a `projects` map.

```sh
npm run studio:roam -- /absolute/path/to/workspace.json
```

For a read-only simulation, omit the configuration. The ordinary `npm run studio` launcher leaves the bridge off.

In an existing Coding conversation, choose **New goal** beside Send. In a new workspace, **Plan and run** starts a validated plan automatically. Existing manual settings still require review. Select **Review Task Graph before running** to edit the dependency graph (Task Graph) first. Git approvals still apply.

Return to **Goals** under the composer for pending requests and verified results. Use **Ask Home** for advice or **Open Task Graph** to [guide a running agent](../roam/README.md#intervene-in-a-step). On the graph, swipe sideways or use the arrow keys to [focus a running step](../roam/README.md#follow-running-steps). **Overview** lists work across projects. **Models** and **Memory & search** share Studio's settings, notes and execution history.

## Interface language

Micromanager opens in English. To use Japanese, choose **日本語** in Roam's language settings or **JA** in Studio's header. Roam's automatic language setting leaves Micromanager in English even on a Japanese device. The Roam shell has its own language behavior. Switching languages keeps your goals, project names and model replies in their original language.

## Project memory

In Roam, open **Memory & search** and choose a project. In the legacy Studio UI, select a project and open **Memory**. Both use the same notes. You can save a convention, edit a note or remove it from future retrieval.

In Studio you can also review and edit a recent failed QC finding before saving it as a lesson. Studio never promotes a conversation or QC result on its own.

- **Always include** pins up to four notes. Pi Home gets up to six notes in total per request, including relevant word or semantic matches. Unpinned notes lose half their ranking weight every 30 days. After 90 days they remain in the list until you edit or delete them, and Home stops retrieving them.
- Notes survive restarts and model changes for the same project and path. Studio keeps up to 128 notes of 360 characters each in plaintext SQLite under the private state directory. Keep secrets out.
- Home can quote notes in replies or pass information to a separate Planner. Existing replies, transcripts and downstream work can retain that information after deletion. Check the selected provider before sending a request. See [retrieval, scope and verification](adr/0033-project-memory.md).

### Find notes by meaning

Word matching works immediately. To add local semantic search on Linux with Python 3.12+, pip and `libseccomp.so.2`, run `npm run memory:setup` once from the repository root and restart Studio. Setup downloads the [EmbeddingGemma 2 Q4 text model](https://huggingface.co/onnx-community/embeddinggemma-2-ONNX/tree/daa72c51243991dfcaf9f9137d2c573d8f7790c0) and CPU runtime. Allow about 360 MiB of installed space plus temporary download space.

In the legacy Studio UI, open **Memory** and expand **Preview locally without sending to Pi**. Try a request to see which saved notes Home would receive. The first search may take a few seconds to build the local index. Studio caches 256-dimensional note vectors in the same project database. Preview leaves the Home draft alone.

If the model is missing or temporarily unavailable, Studio keeps matching words and including pins. To turn off semantic search, set `"semanticMemory": false` at the top level of the workspace JSON file and restart Studio. Pin essential instructions because both search methods can miss relevant notes.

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

The legacy Studio UI still handles provider sign-in, comparisons, detailed evidence, diagnostics and publication. If you already started the Roam bridge, open Studio’s private URL from that terminal. The following setup runs Studio on its own.

On Linux or WSL, install Node.js 22.19+, Git, Bubblewrap and Pi. Run `OPENUI_TELEMETRY_DISABLED=1 npm ci` and `npm run build`. Sign in with Pi and adapt [workspace.json](../examples/workspace.json) to your own absolute paths. Start with `npm run studio -- /absolute/path/to/workspace.json` and open the private URL printed in the terminal. Keep the fragment secret.

For existing repositories set `projects` to a map such as `{"alpha":"/home/owner/code/alpha"}`. Omit `newProjectRoot` to forbid creation. Use disjoint directories for existing repositories, Studio, private state and new projects. State and creation directories must be owner-only (0700). Use a separate state directory per configuration. Keep the Pi auth file private and outside these roots.

### Models and accounts

- Open the model name in Home to choose **Models by role** or **Pi accounts**. Only entries from the owner's `models` list appear. Choose defaults or a specific project. Saving a project pins its role choices for future tasks. Existing workflows retain their profiles. Editing the model list, initial defaults or project profiles resets saved choices at the next start.
- For sign-in, set `modelAuthFile` to an existing, private Pi credential file outside the project, state and Studio directories. Use a separate owner-only file containing `{}` for a fresh account. A saved credential indicates storage only. Check your provider's third-party billing before starting work. Replacing a credential can affect active work using the same file. Use Pi directly for providers with multi-field setup.
- **Home** answers questions, delegates work and explains results. **Planner** builds new DAGs. Home defaults to **Same as Planner** and creates DAGs in its own persistent Pi session. Home history is saved locally even when draft saving is off. Use **Chat history** to review recent messages or **Start a new chat** to begin without the prior turns. With separate models, work requests and attached evidence go to both providers. [Routing and approval details](adr/0029-home-planner.md).
- For [recovery advice](adr/0022-workspace-quality.md#recovery-advice), select an Architect you trust for harder problems than QC and confirm the DAG Supervisor. Both require Pi models. Check the two models and retry limit before sending work. In the DAG, open a step's shield to inspect its recovery history or pause scheduling.

### Optional Antigravity planning

To use the [Antigravity CLI](https://antigravity.google/docs/cli/headless) for Home previews and follow-up advice, sign in interactively with `agy`. Set the top-level `"agyPlanner": "/absolute/path/to/agy"` in your private workspace JSON. Use a trusted CLI and account. Studio sends the same planning context to Antigravity, which may retain history under its provider terms.

The CLI runs in a temporary folder under your account, outside the worker sandbox. It must report an empty tool list and request-review mode before receiving context. Unsupported versions or extra tools stop the request. Remove the setting to restore Pi planning. Setting `agyPlanner` alone leaves implementation and QC on Pi.

### Planning, approvals and supervision

The planner sends the request, recent chat context, project IDs and task summaries to the selected planner model. Starting tasks invokes the configured models. The planner cannot grant permissions. Review each commit request individually. Git integration and publication are separate from task completion.

- The house icon opens the workspace chat and inbox. Select a project and describe the outcome. **Approve and start new DAGs automatically** is on by default. Turn it off before sending to review the destinations and dependencies first. **Manual** prepares a single task without calling the planner.
- Independent steps can run together. A step that needs both results waits for their QC and approved Git integrations. See [how Studio schedules work](adr/0025-parallel-dag.md).
- To compare implementations, open **Start parallel alternatives** in the DAG editor. Enter two or three approaches for one unstarted step. Review the additional work before applying it. Return to **Compare results** in the inbox to choose a verified commit, give a reason and review the new dependencies. Resume the DAG when ready. Each Git integration still needs its own approval.
- Return to [the Home conversation](adr/0022-workspace-quality.md#answer-in-home) for Supervisor questions, permissions, comparisons and verified results. Use **Reply to Home** to discuss a decision. Confirm the exact action before work continues. Clear **Home updates** before sending or **Let Home** in manual review to keep reports local and avoid additional model calls for explanations.
- Choose **Edit DAG** from Home or an open graph to [change future steps](adr/0022-workspace-quality.md#change-future-steps). Edit by hand, ask Home, or ask the workflow's configured Supervisor. Check the workflow, dependencies and reason before **Apply changes**. An active workflow can start new work under its existing settings. A paused workflow stays paused.
- Use **Search evidence** to find a sealed QC finding or failed check across mounted projects and open the exact attempt. Review the recipients before sending. One attachment allows one request to share up to six matching summaries and citations. If a reply is lost, check the conversation before attaching again.

### Graph controls and drafts

Drag a node, scroll to zoom and double-click to maximize. Use **Now** to steer a running session or **Next** to queue a follow-up.

Project and task records survive restart. Draft retention is off by default. **Drafts** can save unsent messages and unstarted plans for 1, 7 or 30 days in plaintext in the private Studio state directory.

Activity shows recent records (up to 60 per session). A task may have a separate QC run. The default Node profile requires a witnessed failing test, green rerun, sandboxed `node --test` and independent cited QC. See [quality profiles, Python, Lean and evidence](adr/0022-workspace-quality.md) for role and project configuration.

### Recovery and delivery

| Situation | Expected behavior and tests |
| --- | --- |
| Retrying a request, resuming work or attaching evidence | [Check the delivery and the conditions for resuming](adr/0040-owner-controls.md) |
| An incomplete launch, a missing reply or a draft conflict | [Recover the reviewed work](adr/0038-owner-recovery.md) |
| Interruptions, multiple tabs, sign-in or planner cancellation | [Keep work across tabs and diagnose interruptions](adr/0037-owner-continuity.md) |
| An edit, delayed response or failed review | [Handle work in progress](adr/0035-owner-actions-in-flight.md) |
| A restart during launch, approval or a settings change | [Preserve the owner's intent](adr/0036-owner-intent-across-restarts.md) |

[Report delivery and owner decisions](adr/0023-workflow-reports.md) describes how the Orchestrator routes confirmations and verified results to Home. Keep the local Studio server running while the browser is closed. Report delivery uses no model calls. Opening the workspace can request paid explanations if enabled at launch.

## Standalone Studio

Try the [legacy Studio simulation](QUICKSTART.md#try-studio-without-a-model) on Linux or WSL with Node.js 22.19+ and npm. The demo needs no model credentials.

```sh
OPENUI_TELEMETRY_DISABLED=1 npm ci
npm run build
npm run studio
```

Open the private loopback URL printed in the terminal. Start a task in Orchestra, simulate tests and QC, then inspect dependencies in Workflow and events in Journal. For a portable simulation, run `npm run demo:html` and open `dist/micromanager-demo.html`. Reloading the file clears its state.

For real local work, follow [Studio setup and verification](adr/0021-standalone-studio.md) and adapt [the example configuration](../examples/studio.json). Run `npm run studio -- /absolute/path/to/config.json`. This mode can change files and start model runs. Keep the printed URL private.

[Resume a draft or check a launch after restarting](adr/0039-standalone-restart.md). Single-project Studio autosaves drafts in plaintext in the private state directory. Keep secrets out. Reopen the printed URL to recover saved edits and check outstanding requests. Reopening does not send a new start command.

## Home previews

These controls belong to the legacy Studio interface.

Select **Home → Overview** to check projects without calling a model. Use the tabs for DAG progress, current QC results, running agents and estimated costs. Select **Refresh status** to update the snapshot. Select **Load usage** for recorded execution costs. Home and Planner calls are excluded.

You can also ask Home “Which steps are blocked and how did they do in QC?” Home can choose [OpenUI panels](adr/0032-independent-studio.md#home-status-panels) for the answer. Studio fills them with local records. Three or more panels share one set of tabs.

Home displays Markdown and tables. Select **Show diagram** on a closed Mermaid code block to render it locally.

- **Local files** — Paste an image, video or audio file into the Home message box. If your browser does not provide the file on paste, select **Preview** to choose it. The file stays in your browser. Sending the message does not attach it to the model request.
- **Project files** — Home can offer a preview in a reply or update using Markdown such as `![Demo](<artifacts/demo clip.webm>)`. Check the project name before opening it. Studio reads the file from that project's current HEAD when you click. Only committed media under `artifacts/` up to 16 MiB is eligible. See [renderer policy and source tracking](adr/0032-independent-studio.md).

## Boundaries and safety

[ADR 0020](adr/0020-local-owner-durable-product.md) covers a single owner on Windows with WSL, Durable automation, local artifacts and Git links to architecture decision records (ADRs). The [local-owner checks](LOCAL_OWNER_CI_ACCEPTANCE.md) cover the Journal and the lifecycle of resources the application owns. Each owner's WSL installation still needs a separate check after merge. CI alone cannot establish production safety.

[ADR 0016](adr/0016-audit-control-generation-and-proof-boundaries.md) sets the default for host verification to Linux Bubblewrap (`test.execution: "sandbox"`). There is no automatic privileged fallback. To merge a final pull request, the host submits a synchronous REST request for the exact head SHA. It never schedules a new deferred `--auto` merge. With `autoMerge: false`, the host still observes a human merge. See [R01–R23 remediation](AUDIT_REMEDIATION_R01_R23.md) for recovery, limits and migration.

- The control plane decides which workflows may run. It can observe public text and tool activity. Private model reasoning stays hidden.
- Only explicitly started implementation runs can modify project code. Each modifying agent needs a validated, isolated worktree before concurrent execution.
- Final Pi runs may merge divergent source branches before their own QC. With explicit workflow permission, dependent worktrees can fast-forward automatically. Pushes and draft pull requests require a publication target and workflow permission.
- Automated merges use ordinary required checks. Micromanager never forces a merge, bypasses branch protection as an administrator or performs destructive workspace cleanup.
- Provider credentials stay in the owner's provider store. Native Pi transcripts stay with their host. Micromanager stores bounded excerpts of public activity and references to immutable evidence. It cannot yet promote ADRs into target repositories.
- TTS and Swarmfield remain low-priority experiments.

## Development

Run the following commands from the repository root.

```sh
OPENUI_TELEMETRY_DISABLED=1 npm ci
npm run check
```

| Test | How to run it |
| --- | --- |
| Roam plugin, bridge and browser interaction | Follow the [plugin checks](../roam/README.md#development) with Node.js 26.15.1 or later. |
| Legacy Studio browser tests | Install Chromium with `npx --no-install playwright install --with-deps --only-shell chromium`, then run `npm run test:studio`. |
| Formal checks | Use the pinned Lean toolchain to run `npm run test:lean` and `npm run test:ux`. See [owner expectations](adr/0034-owner-expectations.md) and [Studio verification](adr/0021-standalone-studio.md). |
| Concurrent workers | On a host supporting Bubblewrap, run `npm run test:e2e:quartet`. It checks four workers, intervention, independent QC and restart with simulated responses. |

With explicit account authorization, `node tests/workspace-browser.mjs --use-luna` uses the signed-in owner's model to plan two temporary repositories, checks the UI and rejects one pending request. It removes the temporary repositories after the test.

## Architecture and ADRs

[ADR 0041](adr/0041-roam-frontend.md) describes the Roam app and the private bridge. [ADR 0042](adr/0042-roam-workspace.md) details workspace operations, step controls and how the app returns decisions to the originating chat.

[ADR 0018](adr/0018-runtime-deployment-and-evidence-ownership.md) assigns product, runtime and deployment responsibilities for issues #36–#38. [ADR 0019](adr/0019-bounded-product-capabilities-and-issue-disposition.md) lists alternatives, responsibilities and acceptance checks for #2, #3, #4, #5, #36, #37, #86 and #89. Adopting a design does not establish implementation or deployment.

See the [autonomy review and regression scenarios](AUTONOMY_REVIEW.md) for supervision and recovery.

### Earlier decisions

Older ADRs describe decisions at the time they were written. The retired PI WEB plugin is separate from Pi Roam. Keep its old data separate too. The [alpha.6 release](https://github.com/zkamiyama/pi-micromanager/releases/tag/v0.1.0-alpha.6) and its [archived guide](https://github.com/zkamiyama/pi-micromanager/blob/v0.1.0-alpha.6/README.md) cover historical features, maintenance and host limits. Standalone rendering shipped with alpha.7. [ADR 0032](adr/0032-independent-studio.md) supersedes that plugin entry point.

- [ADR-0001 — Control plane and product boundaries](adr/0001-control-plane-and-product-boundaries.md)
- [ADR-0002 — Deterministic DAG, QC barriers, and Workflow Amendments](adr/0002-deterministic-dag-and-live-interventions.md)
- [ADR-0003 — Evidence, Live Journal, retention, knowledge promotion](adr/0003-evidence-journal-retention-and-knowledge.md)
- [ADR-0004 — Cockpit, provider adapters, implementation order](adr/0004-cockpit-provider-adapters-and-delivery-order.md)
- [ADR-0005 — Task-scoped interventions and Sol planner boundary](adr/0005-task-scoped-interventions.md)
- [ADR-0006 — Ephemeral execution runs and dynamic live grid](adr/0006-ephemeral-execution-runs.md)
- [ADR-0007 — Opt-in durable Autopilot and fail-closed Pi execution](adr/0007-opt-in-autopilot.md)
- [ADR-0008 — Managed Worktree provisioning and verified Git integration](adr/0008-git-worktree-provisioning-and-integration.md)
- [ADR-0009 — Evidence-linked Journal and conservative activity retention](adr/0009-journal-and-conservative-retention.md)
- [ADR-0010 — Immutable QC screenshots and reviewed ADR staging](adr/0010-screenshot-artifacts-and-reviewed-adr-staging.md)
- [ADR-0011 — YOLO Workflow permissions and QC-gated Draft PR publication](adr/0011-yolo-workflow-permissions-and-publication.md)
- [ADR-0012 — Safe automatic dependent Worktree Git convergence](adr/0012-safe-automatic-git-convergence.md)
- [ADR-0013 — Final Pi integration, independent QC and GitHub auto-merge](adr/0013-final-integration-and-github-automerge.md)
- [ADR-0014 — Automatic managed Git Worktrees and PI WEB identity discovery](adr/0014-automatic-worktree-discovery.md)
- [ADR-0015 — Durable one-command natural-language DAG launch](adr/0015-one-command-goal-launch.md)

## License

MIT, see [LICENSE](../LICENSE).
