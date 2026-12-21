# 0030. Bounded review of failed advice

## Decision

New Studio workflows with recovery and sufficient attempts default to a single auditor using the configured Supervisor in an isolated session. An explicit list overrides this choice. Set cascade to false to opt out. Previously reviewed batches retain their routing. Each configured model can receive task requirements and public evidence and incur charges. The owner selects every model. Legacy recovery and single-episode automatic diagnosis keep their separate policies.

The host counts consecutive sealed failed attempts on an immutable started task. A failed implementation check and a rejected QC count at most once per attempt. Missing evidence stops consultation. A restart cannot replay a claimed call. Each reviewer can only advise or pause. Host tests and an independent current QC pass remain mandatory.

At the configured threshold the Architect advises. After another failure, the returning reviewer revisits its advice. A fresh auditor first diagnoses from the evidence without the earlier recommendations, then compares its conclusion with both recommendations. A pause from either participant forces a stop. Each additional configured tier repeats this protocol. A tier can use at most three consultations per task, each subject to host request, time and workflow limits. Native Pi conversations are scoped by workflow, task, tier, policy and model. Never share the audit context with ordinary QC.

After the final advised attempt fails, Home offers a single retry with the remaining lifetime budget, a fresh QC session, a fresh writer and QC pair, or continued suspension for a new approach. Start remains explicit. Each retry spends one attempt and returns to the same stop on failure. Review records, prior tests and charges survive resets. No additional paid audits run after exhaustion. Rethinking leaves the task paused. Changing the goal requires an owner decision and a new plan. No semantic deduplication is claimed across independently created workflows.

### Review identity after a stop

A retry keeps the previous review for diagnosis. Starting the retry closes any pending `qc_finalized` dependency until the new attempt receives its own verdict. If a host check fails before QC, an exhausted task has no current review to diagnose. A PASS that the owner sent back for rework cannot be restored by requesting and then cancelling another intervention. Cancelling a stale hold from an older installation returns the task to owner review.

Admission, dependent Git integration, finalization and publication check that the passing verdict belongs to the current attempt. A second intervention after a completed diagnosis on the same passing review also invalidates an older cascade result. A saved workflow with a stale PASS requires reconciliation before restarting. The host preserves its history.

## Evidence and limits

[EvilGenie](https://arxiv.org/abs/2511.21654) studies test editing and hardcoded answers. [SpecBench](https://arxiv.org/abs/2605.21384) distinguishes visible checks from the intended specification. [Self-Preference Bias](https://arxiv.org/abs/2410.21819) motivates separating reviewers. We pin and rerun earlier host-recorded RED and coverage tests on each later verification for the same task. These protections do not detect every hardcoded answer, freeze arbitrary repository tests or prove that a model is impartial.

Cascade.lean covers monotonic escalation, terminal bounds, permits and the two-input pass condition. Conformance tests compare the scheduling arithmetic. Database durability, session isolation, provider responses and sandbox checks require integration tests.
