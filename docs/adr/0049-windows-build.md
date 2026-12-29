# 0049. Separate Windows builds from the Durable host

**Superseded by [ADR 0053](0053-project-neutral-verification.md).** This records the earlier request-only design, not an installation procedure. The original procedure and verification limits are preserved in `git show 574623b:docs/adr/0049-windows-build.md`.

## Boundary

Allowlisting a compiler does not make a checkout safe to compile. Generators, dependencies and the resulting programs can all execute arbitrary code. The original design kept Windows drives out of the sandbox and separated the managed writer's request from the operator's decision to run a job on an isolated builder.

`windowsBuildProjects` originally enabled requests and evidence reads, **not execution**. Each ticket identified a profile, project, orchestration workspace, workflow, task, control generation, repository and commit. The operator reviewed the inputs and approval separately and returned a bounded inventory with an independently pinned manifest. The reviewer could inspect observations for the frozen commit, not run the job or infer a pass from a ticket.

The admission and claim checks did not establish operator diligence, OS isolation, termination of detached processes or honesty of the evidence producer. An uncertain claim required reconciliation, not another launch.

## Retirement

There is no offline fallback. Do not convert an old request list into standing trust, import an old result into a new graph or discard outstanding claims. Keep the original records read-only. For new work see [verification policy and migration](../VERIFYING.md).
