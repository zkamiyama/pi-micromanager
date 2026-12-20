# ADR-0017: Host-enforced production trust boundaries

Status: implemented candidate, subject to successful exact-commit CI and deployment evidence.

## Context

The R01–R23 remediation established deterministic workflow gates, but idle execution, same-user repository tests, native extension tools, executable Git configuration, and unlocked multi-database state still could not justify system-level production assurance. A test mock is not a runtime authority and a model assertion is not a security attestation.

## Decision

Keep compatibility mode explicit. Add a host-owned immutable production settings profile that wraps the existing public control plane rather than letting Workflow JSON enable or relax isolation. Production uses Durable only, sandboxed file/shell tools with no host SDK filesystem, and fixed local Git broker operations. Git metadata is masked in sandbox mounts; network and credentials remain outside untrusted tools. Read-only roles/tests get read-only mounts. External mutations require exact operator approval and a host destination allowlist.

Persist request/tool/input/deadline limits independently of model reports. At runtime settlement, check every admitted input's committed outcome through the public Durable transaction API; failed/missing proof cannot become a successful workflow transition. Retain uncertain reservations. Use a private canonical state root and lifetime OS lock for production activation.

Pin CI actions to verified upstream full SHAs, do not persist checkout credentials, and distinguish mandatory successful isolation from portable refusal tests. Publish controls and unknowns through a readiness projection rather than an unconditional safe boolean.

## Consequences

Existing unsafe/YOLO profiles and old unproved input inventories require explicit migration. Production tools have a bounded subset of repository functionality; native arbitrary extensions, network-dependent tool setup, executable Git filters, and unrestricted Git commands are not supported there. Intentional refusal is preferable to a hidden privileged fallback.

Kernel/host compromise, same-UID malicious processes, authentication/TLS outside this plugin, hard machine-resource quotas, exact provider billing, external-state restore, and independent review remain deployment obligations. Git commit brokers and the publisher are trusted code and must stay small and separately tested. Ordinary state-machine core semantics are unchanged.

## Continuation: public entrypoint hardening candidate

The state-owner lock is retained by the daemon's own file descriptor.
The public server now invokes canonical Workspace/project separation,
persists a production-mode marker, supplies a state-owner/lifetime signal to
Durable Harnesses and joins all in-flight requests and worker shutdown before
releasing flock. Every production Git operation captures a host-owned workflow
generation/ownership admission fence and repeats it after asynchronous security
inspection, immediately before native execution.

Offline snapshot/verify retain committed SQLite WAL evidence and trusted SHA-256
digests. Restore is limited to an atomic fresh directory with an immediate
durable quarantine marker. It has no automatic external-state reconciliation,
unquarantine, or replay mechanism. This is intentional: Git Worktrees,
GitHub PRs, provider outcomes, credentials and native PI WEB sessions must be
reconciled independently before any later production use.

These code changes require exact-commit CI success, real namespace isolation
and independent security review before merging. They do **not** certify a
deployed production host or waive ingress authentication, OS patching,
cgroups/quotas or spending controls. See
[the continuation matrix](../PRODUCTION_REMEDIATION_PROGRESS.md).

## Recovering from repeated tool errors

A Durable conversation issues one diagnostic to the model and one activity entry
when the same tool, serialized arguments and error recur across three model
requests. The diagnostic asks the agent to inspect the state, change its approach
or report a blocker. The host keeps one digest and counters in memory. Activity
contains only the fixed diagnostic. Successful tools, changed errors or arguments,
accepted user input and reopening a conversation break the streak. Duplicate
calls in a single response count once. Alternating failures and failures before
tool execution are outside this detector.

The default is advisory. To stop a new Run after five identical failures, set
`"limits": {"maxRepeatedToolErrors": 5}` in the host production settings or the
single-project Studio configuration. Use 4 through 64, or 0 to disable stopping.
The host freezes the limit when it reserves the Run. At the limit it records
failure before the next tool or model request. A provisional report remains
ineligible for QC. Reopening cannot clear this terminal outcome. The independent
request, tool and wall-clock limits also survive restarts.

[OpenHands](https://github.com/OpenHands/software-agent-sdk/blob/63e73d8d4e7512a898eae1ade6e19fb66251e717/openhands-sdk/openhands/sdk/conversation/stuck_detector.py#L366-L417)
provides a precedent for a single recovery hint. [Incremental repairs](https://github.com/OpenHands/software-agent-sdk/issues/6277)
and [TokenEconomizer, sections 2 and 3](https://arxiv.org/abs/2610.22732)
illustrate why a repeated action alone cannot establish failure. Three requests
is a local heuristic. It has no measured success or cost guarantee on Pi.

## Sharing a request ceiling across a workflow

Set `limits.maxWorkflowModelRequests` to a positive integer up to 1,000,000
in the trusted host settings. The default of zero leaves this additional
ceiling off. For example, with a ceiling of 80, a writer using 50 requests
and a reviewer using 20 leave 10 for all later runs combined. The host also
enforces each run's existing limits.

The host counts admitted Durable model requests in the same project, orchestra
workspace and workflow, including earlier attempts, failures and diagnostic
roles. It reads the full run inventory and checks the existing SQLite counters
under the same write lock used to admit a request. This costs a scan of the
workflow's runs per request when enabled. The smaller nonzero ceiling in the
saved run and current host settings applies after reopening. Missing counters
for an attached Durable session block admission. A refused run retains a failed
outcome and cannot resume automatically.

The count excludes native PI WEB sessions, the separate Studio routing call,
other workflows and retries internal to a provider. It measures neither tokens
nor money. [mini-SWE-agent](https://github.com/SWE-agent/mini-swe-agent/blob/eea7bc9f9c5eed05a176203c4eb8734c95d26e1e/src/minisweagent/agents/default.py#L100-L155)
checks several budgets before requesting inference. Here, prior sessions must
also count because each new attempt starts a fresh conversation.

## Check Durable usage and pricing coverage

After building and starting the updated host, run this command as the operator.

```sh
node dist/commands/usage.js /absolute/path/to/host-state
```

Use the directory containing `run-safety.sqlite`. For multi-project Studio,
choose the project's `host-<project>` subdirectory. The command reads one SQLite
snapshot. It needs no provider login and makes no model calls.

Read `requests`, `measured` and `priced` before comparing costs. The first counts
all admitted requests. The second counts usable Pi token reports. The third
counts those with a consistent estimate for every used token category.
Each row groups a workflow, role, run kind, provider and configured model.
`knownInput`, `knownOutput`, `knownCacheRead` and `knownCacheWrite` sum measured
requests only. Pi already includes reasoning tokens in output and long-lived
cache writes in cache writes. Counting either again would inflate usage.

If only two of three requests have a price, `knownEstimatedUsd` gives the
subtotal for those two and `estimatedUsd` is null. Zero rates can mean missing
catalog data, so the report treats them as unknown for used categories.
Pi may report a different `responseModel` while retaining the requested
model's rates. In that case, count tokens under the requested model and
leave the price unknown. This rule also applies to Studio routing and
to aliases that might have the same price. Earlier receipts retain their
original estimates because they did not record the reported model ID.

The estimates come from Pi at request time. Subscriptions, discounts and
provider-internal retries can make the invoice differ. These figures do not
enforce a spending limit.

The host records the run key and next request number in the admission
transaction. Only the first valid completion fills that row. A lost response,
a mismatched model, a deferred request or missing usage leaves a gap.
Earlier admissions without a row appear in `unattributed`. The ledger stores
identifiers and counters only. Native PI WEB and Studio's separate planning
call are outside this host report.

[Langfuse](https://langfuse.com/docs/observability/features/token-and-cost-tracking)
separates token usage from available pricing.
[Six Pitfalls in Measuring the Cost of Coding Agents, section 5](https://arxiv.org/html/2612.15434v1)
motivates showing cache usage and incomplete accounting alongside dollar estimates.

## Account for Studio planning before a workflow exists

After a multi-project Studio planning call, use the workspace state root
instead of a project's host directory.

```sh
node dist/commands/usage.js --planner /absolute/path/to/workspace-state
```

Studio records each routing request once in `planner-usage.sqlite`, including
requests that return an invalid plan or never receive a reply. The report
uses the same coverage rules as the Durable report. A single plan may span
several projects. Its project, workspace and workflow columns stay empty,
and the request does not reduce any workflow's Durable allowance. The
routing ledger keeps the provider, model, counts and estimate. It excludes
requests' text, conversation history, proposed tasks and credentials.

A missing database means no routing history is available. Reading the
report does not create it. Calls from older versions cannot be reconstructed.
