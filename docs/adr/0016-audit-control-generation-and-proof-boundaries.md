# ADR-0016: control generations, execution leases and final proof boundaries

- Status: Accepted (supersedes conflicting admission/merge details in ADR-0007, ADR-0012, ADR-0013 and ADR-0015).
- Date: 2026-10-14
- Scope: Residual audit R01–R23; see [remediation matrix](../AUDIT_REMEDIATION_R01_R23.md).

## Context

Local integration, GitHub merge completion, operator admission and public progress are different facts. Treating one as another allowed misleading completion, late re-enabling after Pause and inconsistent recovery. Individually bounded IDs/prompts did not imply a bounded executable composed plan. A host executing mutable tests is not automatically a safe verifier.

## Decision

1. Use a monotone durable control generation for explicit Start/Pause/configuration. Every awaited admission validates that generation. Progress text cannot change the operator's control decision through an old snapshot. In-flight observations can preserve facts without authorizing a new side effect.
2. Use a shared SQLite lease for host convergence and agent admission, keyed by host-resolved physical Workspace identity. Hold affected leases through preflight, Git mutation and proof. Retain leases for unresolved reserved Git operations; never let an uncertain write silently release the checkout.
3. Generic local integration cannot advance the final system Task. Global upstream integration requires all configured dependent checkouts, while final completion requires exact GitHub MERGED observation. Observation is independent of automatic-merge consent.
4. Do not authorize future native auto-merge in new executions. Use synchronous GitHub REST merge with exact head SHA, ordinary protection and verified checks. Definite policy refusal is retryable waiting; ambiguous results are not blindly replayed. Cancel/re-read legacy owned deferred requests on Pause or a failing publication preflight.
5. Default mutable repository tests to a real Linux Bubblewrap namespace without host credentials/home/network. Retain an explicit trusted-host compatibility mode and document that worker-runtime OS isolation remains a separate requirement.
6. Validate the entire execution plan before creating Worktrees or running models: combined task/workspace quotas, dynamic/final slot budgets, executable DAG shapes and complete prompt contracts. Required source criteria are never silently truncated. Durable final QC pages complete source contracts and persists digest-bound retrieval receipts.
7. Provide explicit reasoned recovery actions. QC budget extensions preserve prior failed evidence. A configured automatic Run may resume only after zero-input proof, using the original frozen host-built job and original Session, never a reconstructed or replacement input after an uncertain send.
8. Keep scheduler inventories separate from bounded UI projections. Paused quick goals remain observable/resumable and journals select their Workflow before applying projection limits.

## Consequences

The default Linux sandbox may expose missing build dependencies/toolchains previously inherited from a daemon home. This is visible failure, not permission escalation; operators must deliberately prepare a suitable execution host or review trusted-host mode. A clean Git tree still does not fingerprint every ignored dependency or external system input, and no universal reproducibility guarantee is made.

Some expressible DAGs remain unsupported by automatic ff-only propagation. They now fail at admission, with deliberate optional linearization, rather than incurring implementation costs before stalling. Native prompt overflows also fail at admission; paged final contract retrieval is a Durable capability.

Legacy configured Runs without frozen inputs remain manual-reconciliation cases. Actual browser/production-daemon E2E, kernel hardening and cross-host deployment are not inferred from CI. Broad arbitrary worker-tool isolation remains tracked separately in issue #36.

## Concurrent publication checks

Two publisher calls can both finish a remote read before either starts a
write. Only the call that inserts the operation receipt may send the initial
push, create, ready or merge request. The
[SQLite uniqueness constraint](https://www.sqlite.org/lang_upsert.html)
chooses that caller. A second call that loses the race yields to the next
scheduler tick. On restart the host reconciles an existing reservation
against remote evidence.

A definite HTTP 405 allows the same merge request to wait for checks and
reviews. Before retrying, exactly one caller must change the receipt from
`waiting` to `reserved` after the normal admission checks. An uncertain
response retains the reservation. A late refusal cannot reopen a completed
operation.

[RIFL, section 3](https://web.stanford.edu/~ouster/cgi-bin/papers/rifl.pdf)
uses operation identities and completion records for duplicate detection.
Our SQLite writes and remote Git or GitHub writes do not share a transaction.
This decision prevents competing local dispatches. It cannot guarantee
exactly-once execution on a remote service.

## Recovering the original pull request

[LangGraph](https://docs.langchain.com/oss/python/langgraph/fault-tolerance#protect-side-effects-with-an-idempotency-key)
recommends saving an operation key before an external write.
[The AWS Builders’ Library](https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/)
describes labeling the resulting resource with the caller's identifier.
Use the existing publication receipt UUID as a correlation marker in the
Draft PR description. Anyone who can read the PR can see the marker.
It grants no permission and does not make GitHub deduplicate retries.

The host checks the repository, PR URL and number, same-repository head
branch, QC commit and base branch using the
[CLI list](https://cli.github.com/manual/gh_pr_list) and
[view](https://cli.github.com/manual/gh_pr_view) fields.

- On a normal [create](https://cli.github.com/manual/gh_pr_create), save
  the returned URL before checking GitHub. The receipt stays reserved until
  exactly one matching open draft appears.
- After a lost response, require the original operation marker in that
  draft and the saved URL if available. Read the description only during
  reconciliation and discard it. Older unresolved writes without a marker,
  missing drafts, edited markers or conflicting results require operator
  inspection. Never send a second create request to resolve uncertainty.
- Once creation is complete, the saved URL identifies the PR for Ready,
  merge, human merge observation and legacy auto-merge cancellation.
  Editing a completed PR description does not invalidate its receipt.

If the first inspection finds an existing matching open PR before the
host attempts any creation, the existing adoption rule still applies.
