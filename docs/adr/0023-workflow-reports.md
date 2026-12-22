# ADR 0023 — Return workflow decisions to the originating Home conversation

Accepted for multi-project Studio in v0.1.0-alpha.2.

## Why change the boundary

An owner can ask Home for several projects, close the browser, and expect pending decisions and results on return. Previously the workspace built Home questions when a browser requested an overview. That tied reporting to a reader and gave presentation code responsibility for deciding which actions to offer.

## Decision

The local Studio server still hosts the project control planes. Each Orchestrator now produces and routes reports while the server runs, even with no browser connected. The server requires no new daemon or network service. The hosted PI WEB plugin, standalone single-project Studio and offline demo retain their existing entry points.

| Component | Responsibility |
| --- | --- |
| Orchestrator | Own the route, inspect authoritative workflow records, compute available decisions, verify results and retry delivery. |
| Supervisor | Advise on the affected workflow within its configured permissions and consider recent confirmed decisions. |
| Studio workspace | Bind the project and workspace to a local inbox, store deliveries and render acknowledged questions. |
| Home agent | Explain the current evidence and offer recommendations through the planner selected for the original request. |
| Owner | Confirm an exact action, including any restart or change to the plan. |

### First admission

Studio supplies the original batch ID and an opaque conversation key tied to the project name, canonical root and workflow. The execution host binds these to its project, orchestra workspace and workflow in `autopilot.sqlite`. The route records who requested the work and where to return the result. Home is the only destination in this release. Manual and older assignments use the local Studio route and incur no automatic planner charges. On upgrade, a missing route is initialized once from the saved workspace context. The last six confirmed Home decisions are imported for Supervisor context.

### Delivery and recovery

1. The scheduler and owner operations signal a change. A SQLite trigger also marks the route for refresh when the scheduling ledger changes, including a pause outside the normal scheduler tick.
2. The host reads the DAG, permissions, diagnostics, comparison state and independent QC evidence. It stages the current report before contacting the inbox. A newer report supersedes older questions, including during an outage. An empty question list retires obsolete choices. Permission changes may occur at the same graph revision and scheduling generation.
3. Home commits the snapshot and receipts together in `home.sqlite`. A repeated sequence must match the saved payload. The host clears the pending flag only for the acknowledged sequence. A failed write leaves the report retryable. Browser notifications and periodic reads refresh the view.
4. The host reconciles all configured workflows on startup, including paused workflows outside the recent activity page. It checks the current records before resending. This covers crashes between separate database commits.

The inbox retains the latest state per assignment. Decision receipts have a separate history. Closing the server stops local scheduling. Report delivery itself never calls a model. Opening a workspace can request a billable explanation if the owner enabled **Let Home** at launch.

### Clarifications and Home explanations

The inbox counts a run waiting for clarification as awaiting an answer. Its notification opens the corresponding input in Home. When another step advances, the browser keeps the editor and selection for an unchanged question in the same workflow, step and run. If the graph arrives before its report, the browser detaches the editor until it can match the question again. A confirmation opened against an earlier report still requires a fresh review.

Home can finish or reuse an automatic explanation when a permission request gets a new ID. The cache key includes the project root, workflow, original planner, goal, request, decision context, selected steps and question evidence, including the operation, run, destination and commit. The host still validates the exact permission ID when the owner decides.

### Owner replies

The host serializes replies per workflow. It checks the current route, question, revision, generation and offered choice again. A winner selection goes through the existing commit-specific preview and apply path. A resume must pass the same production configuration and storage checks as a direct start.

Home, Inbox and the DAG approval list use the same confirmed question for commit and integration permissions. The Inbox binds its confirmation to the delivered question ID. A refreshed question invalidates the old action even if the underlying permission ID stays the same. When the current report is unavailable, the UI waits for delivery. Publication actions remain outside the Home protocol.

Before applying a decision the host records its intent. After an interruption it can recover the receipt from the exact permission state, an applied workflow command or the recorded scheduling transition. A missing proof cannot authorize a replay. Model output supplies no executable action, authority, destination or model selection.

### Scheduling controls

The DAG header and the step inspector both confirm scheduling changes against the generation the owner saw. A newer pause invalidates an older resume even if both views display a paused state. Pausing only stops new admissions. Already running agents continue and the DAG header shows their count. A resume may incur model charges and cannot release a held step.

### Declined implementation attempts

Declining an attempt or Git integration closes admission for the DAG before the host records the rejection. A crash between these writes leaves scheduling paused. Already admitted work can finish and record its result. No new review or unrelated worker may start. The declined implementation stays bound to the next attempt, worktree and reviewed plan through unrelated progress. A reviewed plan change invalidates that refusal for future requests. Historical decisions remain visible. If an unstarted, editable step has no dependents and another step remains, the owner can preview removing just that step. Other cases use the existing manual and assisted planning controls. Applying the reviewed plan leaves scheduling paused. A distinct owner confirmation is required to resume, and each new attempt still needs its own permission.

## Verification boundary

[ReportRouting.lean](../../formal/ReportRouting.lean) proves monotone report versions, rejection of mismatched or stale decisions, and coverage of each selected task when the completion predicate succeeds. [The conformance runner](../../formal/report-routing.mjs) compares these rules with the TypeScript predicates over 1,422 inputs. Run `npm run build` and `npm run test:lean` with the pinned Lean toolchain.

These proofs assume correct scope comparisons, membership checks and evidence inputs. Tests exercise actual routing and database behavior, including a disconnected recipient, concurrent replies, an interrupted receipt write, a restart with no browser, missing QC evidence and exclusion of unselected candidates. Neither the proof nor the tests certify an external model, a filesystem or a deployment.
