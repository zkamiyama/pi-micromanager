# 0053. Project-neutral verification

**Superseded for new Roam owner goals by [0054](0054-owner-project-checks.md).** Retained for standalone installations without Roam. Supersedes [0049](0049-windows-build.md) and [0050](0050-local-windows-trust.md). A project’s test procedure can change independently of Micromanager. The host owns admission, evidence and independent review. The operator installs the procedure and its verifier separately. Neither project names nor test names select executable code.

## A lane is a requirement, not permission

For a project enrolled in `verificationProjects`, use a project-scoped plan. The planner proposes one resource per implementation step from the host’s catalog. The host resolves it before review, records the full lane in `verification` and adds one deterministic `MM verification v2` criterion, leaving room for six user criteria.

| Lane | Obligation |
| --- | --- |
| `portable` | Use portable checks only. No Windows tools or claims of external results. |
| `check-<id>-<pin>` | Run the exact installed check on the committed source. |
| `exclusive-<id>-<pin>` | Also require exclusive access. Wait only on known contention and recheck availability and authority under lock within the original deadline. |

The ID matches `[a-z][a-z0-9-]{0,38}`. The pin is 64 lowercase hexadecimal digits. The entire lane, including class and pin, identifies the profile. The host checks the structured resource, not the wording of requests, goals, constraints or acceptance criteria. The Planner must preserve required measurements and restrictions. Neither lane validation nor a matching name can establish that a plan captures the owner’s intent.

Only a trusted profile with `explicit: false` can be proposed for automatic start. An `explicit: true` profile, including every installed exclusive profile, requires the private owner review path: a non-starting preview followed by a ticketed start bound to its original project, goal, lanes and dependencies. A preview alone grants nothing. Where that path is unavailable, the operator must intervene; no automatic plan, direct batch, retry, chat acceptance or local Git mode can stand in for it. This does not change the separate project-check protocol in [0054](0054-owner-project-checks.md).

Review preserves lanes and, for external plans, dependencies. Future edits and comparisons must not replace or redirect an external check, its inputs or dependent joins. New steps on a guarded graph are portable only. Implementation steps wait for their prerequisites to pass QC or integrate. Resource contention is not a dependency.

## Execution and evidence

Enrollment alone grants no execution. In `local-owner` mode, the owner’s [`trustedWindowsProjects` map](../VERIFYING.md) points to private policies binding project identity and repository to an immutable installed worker and manifest. **This trusts project code outside the sandbox.** Without a matching live binding, the host rejects plans requiring that check. A named profile, repository change, planner output or YOLO cannot supply the missing authority. Never substitute portable work, an offline request or an arbitrary command.

Only an unlocked automatic Durable writer in the managed checkout can call the argument-free `mm_windows_build`. Bind its ticket to the full lane, project, orchestration workspace, workflow, task, generation, repository and clean commit. Recheck trust and the snapshot before and after execution.

An external rework cannot use a coverage-only commit: it needs a normal reproduction and a new, verified check. Freeze the actual generation before offering tools. Settlement-only processing may read already finished sibling evidence from the immediately preceding generation, never launch a process. A pause, restart under a different generation or changed policy is not evidence.

Independent QC must read `mm_windows_evidence` for its frozen commit but cannot launch a job. At handoff and before applying PASS, the host checks the producer, live trust, receipt and payloads **and** requires the installed verifier to accept the evidence. The producer and QC must identify the same saved evidence manifest. Missing or changed evidence, revocation, timeout or uncertain execution cannot count as success.

## Migration and limits

Migrate legacy Windows settings explicitly. Keep pending policies separate from executable registrations. Earlier versions used operator-supplied names, clause boundaries and negations as vetoes. Quoted examples could block unrelated work, and a matching phrase did not prove consent. The host now validates and pins the legacy metadata without interpreting it. [Review standing grants](../VERIFYING.md#selecting-an-installed-check) before upgrading. Enrolled automatic planning requires the current route, including the installed policy revision. Keep unavailable requirements in the plan review; never substitute portable work for a missing measurement.

Never rewrite, relabel or replay old graphs, jobs or receipts. Untagged work and v1 criteria cannot acquire execution on upgrade. Preserve outstanding records read-only, reconcile uncertainties and review a new plan where required. There are no special [access replies or installation notices](0031-clarification.md#access-stays-with-the-owner) or exceptions to [frozen reproduction digests](0022-workspace-quality.md#check-proposed-regressions-before-freezing-them).

Portable tests cannot certify a worker’s isolation, process lifetime, resource locks or measurement quality. Qualify each installation separately.
