# 0025. Schedule independent work from dependencies

Accepted for new multi-project Studio workflows. Supersedes the linear join policy in ADR 0022.

## Decision

Ask the planner to identify independent deliverables and explicit prerequisites. Preserve the reviewed graph. For example, a parser and a renderer can start together if both use an agreed interface. Their end-to-end test depends on both. Incorrect dependencies still need a plan edit. Preview groups illustrate possible overlap and promise no start times.

The orchestrator checks readiness and permissions. It favors reserved work and pending reviews, then gives priority to longer downstream chains. This heuristic does not estimate durations. Workers and QC share a workspace ceiling (four by default). Admission also considers available CPU and free memory, counting pending launches and occupied durable sessions. Reduced capacity delays starts and leaves active sessions intact. The pool covers registered hosts in one Studio process. Planner calls and separate Studio processes are outside it. Model and effort choices remain explicit.

## Integration and recovery

Retain fast-forwards where possible. For divergent inputs require managed histories, recorded integrations, sealed QC evidence and approval for the exact change. Use Git with merge-tree --write-tree support. Compute the tree before advancing the target, record the two-parent result and recheck the expected branch state. Recovery uses the recorded result. Stop on conflict or mismatched history. Review the report in Home for Home assignments. A clean merge can still be semantically wrong, so the consuming step must test the combined behavior and pass QC. Existing fast-forward-only workflows retain their policy.

## Verification boundary

Parallel.lean checks abstract launch, capacity and join guards. Run npm run test:lean to compare the executable cases with TypeScript. Git operations, recovery, provider behavior and scheduling progress need separate tests. The proof makes no claim of optimal throughput or fairness.

## Partial completion after an automatic stop

[Owner recovery](0038-owner-recovery.md) separates permission to start work from the duty to record results. A missing completion report closes admission. Independent runs already admitted may still settle against their own evidence. An explicit Pause stops scheduler transitions. An authorized retry keeps its own Start choice even if a sibling still needs a decision.
