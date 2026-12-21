# Workflow reliability review

Reviewed [the alpha.5 source](https://github.com/zkamiyama/pi-micromanager/tree/2f9f993bc2585015931979be5262c809625d77e6). The most serious failure let a cancelled intervention restore a passing review after the owner had requested rework. A second failure sent the previous project's recent chat turns to the next project's planner.

## What to check on upgrade

- Inspect any stopped cascade where the owner requested rework after a passing review. A later failed host check can leave the earlier review in history. The new checks reject a PASS from a different attempt and a second intervention after resolution of the same passing review. Reconcile inconsistent records before restarting. The patch preserves stored history and cannot undo past integrations.
- A replayed clarification must match the original question and trimmed answer. If an older receipt has no answer binding, check the workflow before trying again. Supervisor advice cannot prove that the owner replied.
- Project summaries still include the latest 30 workflows for each mounted project. The shared inbox, explicit evidence search, browser conversation context and native Pi history have different scopes. See [Home and Planner](adr/0029-home-planner.md).

## Failure drills

| Scenario | Required outcome | Regression coverage |
| --- | --- | --- |
| Cancel an intervention after a failed retry, or reload a superseded PASS | No new consumer, integration or publication can use that PASS | [Workflow](../tests/workflow-retry-guards.test.mjs), [publication](../tests/final-publication.test.mjs) |
| Compare two branches, diagnose the original, then choose either winner | Preserve the diagnosis on the original and move only future work. The loser cannot reopen a hold. | [Alternatives](../tests/workflow-retry-guards.test.mjs) |
| Rewire a repeated dependency with a Git integration requirement | Preserve the integration requirement in either input order | [DAG edits](../tests/workflow-retry-guards.test.mjs) |
| Race two different answers and interrupt the receipt write after the worker consumes one | Confirm only the accepted text. Recover the receipt without resubmitting work. | [Home receipts](../tests/clarification-receipts.test.mjs) |
| Restart after an idle question, or answer while all slots are occupied | Verify all input receipts. Keep the answer queued until a slot opens. | [Pi Durable](../tests/durable-runtime.test.mjs), [scheduler](../tests/adversarial-scheduler.test.mjs) |
| Change project or provider during a slow response, or lose the overview after launch | Preserve the original conversation and the acknowledged start | [Home browser](../tests/home-start-browser.mjs), [model selection](../tests/model-choices.test.mjs) |
| Reopen the graph while a steer is pending, type during draft deletion, or display a diagnosis without criteria | Send once, keep new text, and render the diagnosis | [Workspace browser](../tests/workspace-browser.mjs) |
| Complete over 200 runs while one worker is still active | Keep the running session visible and available for steering | [Registry](../tests/runtime-registry.test.mjs) |

## Planning overhead

Run `npm run build` in each checkout. From this checkout run `node scripts/benchmark-planning.mjs /absolute/path/to/built/checkout` with Node 24. The [benchmark](../scripts/benchmark-planning.mjs) creates temporary Git repositories and SQLite databases. It checks the serialized planner input against expected summaries, including stale approvals, tied timestamps and an approval older than the latest 100. It measures a separate call for the SQL counts.

One local run on Node 24.24.0 used two projects, 120 workflows per project, two runs per workflow and 60 activity rows per run. After five warm-ups, the script measured 31 calls to the planning endpoint in process with a stub planner. Both versions produced identical serialized project summaries.

| Measurement | Alpha.5 | Revised |
| --- | ---: | ---: |
| Median local planning time | 177.034 ms | 1.494 ms |
| 95th percentile | 205.726 ms | 2.110 ms |
| SQLite statement executions per plan | 2,325 | 6 |
| Activity records returned for the inbox | 24,000 | 0 |
| Activity records returned for a single open graph | 24,000 | 120 |

Times depend on the host and fixture. These measurements exclude model latency, browser rendering, network calls and worker execution. The full overview remains available to existing API clients. The browser requests activity for the open graph. It still receives workflow metadata for the entire inbox.

## Basis for the decisions

- [Chubby, section 2.4](https://research.google.com/archive/chubby-osdi06.pdf#page=5) checks ownership generations. [Temporal's attempt mismatch test](https://github.com/temporalio/temporal/blob/498fe258b86612f1001b8aebc0567997ab634265/service/history/api/activity_util_test.go#L39-L50) checks stale completions. Here the host checks the task, attempt and review identity before using old evidence.
- [RIFL, sections 3–4](https://web.stanford.edu/~ouster/cgi-bin/papers/rifl.pdf) distinguishes a retry from new work using completion records. [AWS's guidance on different intent](https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/) addresses changed parameters on a repeated request. Home checks the accepted answer as well as the question ID. The runtime and report ledger commit separately, so recovery still requires runtime evidence.
- [Airflow pools](https://airflow.apache.org/docs/apache-airflow/stable/administration-and-deployment/pools.html) queue ready work when capacity runs out. Studio keeps the task active while its verified idle session releases capacity.
- [LangGraph persistence](https://docs.langchain.com/oss/python/langgraph/persistence) scopes short-term memory to a thread. [TanStack Query](https://tanstack.com/query/latest/docs/framework/react/guides/query-keys) includes changing inputs in cache keys. The browser binds recent turns to the project and model route and the host checks that route before contacting a provider.
- [Incremental building with dynamic dependencies](https://www.mathematik.uni-marburg.de/~seba/publications/pie-scalable-incremental-build.pdf) follows changed tasks to their dependents. Studio builds a reverse adjacency list for the downstream impact count and visits each reachable step once. [SQLite's query planner](https://www.sqlite.org/queryplanner.html) explains how a matching index avoids a separate sort for recent rows.

These comparisons inform the design. The tests establish behavior for the listed cases. They do not establish provider reliability, production isolation or exactly-once execution of external effects.
