# 0052. Archive a graph from its original conversation

A stopped scheduler is not a result. A graph can be waiting for a decision, settling work, missing evidence, complete, or unable to make progress after all permitted attempts. Hiding paused graphs would lose owner questions. Removing worktrees to tidy the conversation would endanger the evidence.

## Decision

Dashboard v10 separates **Goals** from **Archive**. Keep a graph in Goals until its owner confirms an archive action. No migration classifies old workflows. These are the only allowed mappings:

| Sole delivered report, verified again at admission | Explicit decision | Result preserved |
| --- | --- | --- |
| `complete` with current selected passes | `completed` | Local graph completion, not proof of the wider objective |
| `exhausted` with sealed final non-pass after the rebuild | `retired` | Unsuccessful. No retry, budget reset or synthetic PASS |

The owner remote derives a channel digest from the signed-in person and the immutable workspace, session and conversation. A save must match a live return link. The page cannot choose the channel. The private Studio socket checks the instance, original launch receipt, project, workflow, revision, generation, exact Home post and outcome. No new operation is available through the agent tools or generic workspace execute route. Project access in general remains subject to the existing trusted-owner policy.

The host holds the scheduler admission lock and serializes with Home decisions. It reprojects the report from the execution ledgers, checks delivery and refuses changes in progress, unresolved evidence, pending approvals, unsealed runs, publication and uncertain maintenance. It inserts one receipt in the scheduling database conditional on the same acknowledged report and paused generation. Repeating the same decision returns its receipt; different input cannot replace it. A missing acknowledgement is not a reason for automatic resubmission.

Both decisions close the graph to new work. Control-plane guards reject starts before provisioning and prevent plan edits, interventions and run changes. A SQLite trigger also fences updates from stale scheduling clients. The archive does not increment the generation: the receipt for an inconclusive final QC depends on the exact pause generation. Retention treats archived work as pinned. There is no restore, delete, merge, publication or follow-up operation in this protocol.

`archive.page` reads the public index by channel in project order, newest first within each project. Its cursor advances by receipt number, not by position in the dashboard. Each page is bounded by row count and byte size and rechecks the original destinations and Pi routes. It works outside the latest 100 graphs. Entries include the selected steps, attempt and QC counts, verdicts, commit references and public result text, not private prompts or transcripts. A missing route or launch receipt prevents disclosure. The original reports, Git references and QC evidence remain in their existing stores. This is not a backup or a recovery mechanism for previously removed files.

## Verification boundary

`tests/workflow-archive.test.mjs` uses temporary scheduling, workflow and delivery stores, with synthetic verifier outcomes. It checks explicit decisions, stale input, delivery failures, reopening the stores, concurrent insertion during paging, isolation and rejected restarts. `tests/exhaustion.test.mjs` exercises the underlying non-pass verifier. The Roam server and page tests cover owner routing, confirmation and read-only history. The scripted browser journey additionally archives a verified local result and finds the same commit in the conversation history. None of these tests inspect or classify an owner's existing graphs.
