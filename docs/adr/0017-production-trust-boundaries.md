# ADR-0017: Host-enforced production trust boundaries

Status: implemented candidate, subject to successful exact-commit CI and deployment evidence.

## Context

The R01–R23 remediation established deterministic workflow gates, but idle execution, same-user repository tests, native extension tools, executable Git configuration, and unlocked multi-database state still could not justify system-level production assurance. A test mock is not a runtime authority and a model assertion is not a security attestation.

## Decision

Keep compatibility mode explicit. Add a host-owned immutable production settings profile that wraps the existing public control plane rather than letting Workflow JSON enable or relax isolation. Production uses Durable only, sandboxed file/shell tools with no host SDK filesystem, and fixed local Git broker operations. Git metadata is masked in sandbox mounts; network and credentials remain outside untrusted tools. Read-only roles/tests get read-only mounts. External mutations require exact operator approval and a host destination allowlist.

Persist request/tool/input/deadline limits independently of model reports. At runtime settlement, check every admitted input's committed outcome through the public Durable transaction API; failed/missing proof cannot become a successful workflow transition. Retain uncertain reservations. Use a private canonical state root and lifetime OS lock for production activation.

Pin CI actions to verified upstream full SHAs, do not persist checkout credentials, and distinguish mandatory successful isolation from portable refusal tests. Publish controls and unknowns through a readiness projection rather than an unconditional safe boolean.

The separate trusted local-owner profile now shares the network and service environment for build commands. See [ADR 0056](0056-local-owner-build-access.md). The strict production isolation criteria still apply to production.

## Checking isolation after a restart

Before a production or local-owner Run accepts its first input or resumes
pending work, the Durable host checks the current Workspace and runs a
read-only Bubblewrap probe. A refusal blocks dispatch. The original session
and its limits remain in place. Resolving an already completed input requires
no new execution. Keep the existing hold and approval rules when resolving a
failed check.

Run this drill on the intended Linux or WSL host after building the project.

```sh
MM_REQUIRE_SANDBOX=1 node --test --test-name-pattern='Production recovery' tests/production-runtime.test.mjs
```

All three tests must pass. Two reject a Workspace that grew beyond its limit
before recovery. The third reopens a configured session, checks refusal,
removes the oversized fixture, then runs a synthetic worker. It checks that
the worker sees its own network namespace, cannot see a private host marker
and writes exactly once across another reopen. This exercises a Durable host
restart within the test process. It uses a simulated model and does not
certify the full deployment.

[Laadan and Nieh](https://www.usenix.org/conference/2007-usenix-annual-technical-conference/transparent-checkpoint-restart-multiple-processes)
describe the operating system dependencies of checkpointed processes. The
drill follows the [CRIU test pattern](https://www.criu.org/ZDTM_Test_Suite)
of preparing a known state, restoring it and checking what survived. The
[host capability check](https://www.criu.org/Check_the_kernel) is separate
from the saved state. Micromanager restores application records in SQLite.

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

## Alternating tool failures

An agent can alternate between two or three failing operations and never hit
the identical-error threshold. After three full cycles across separate model
requests, the host sends one advisory to the model and the activity stream.
It stores at most nine digests in memory. The detector compares the tool,
arguments and error. A successful call, accepted operator input, a gap in
the sequence or a fresh host clears the cycle. Mixed batches cannot supply
multiple steps. The identical-error stop limit does not apply to cycles.

[OpenHands](https://github.com/OpenHands/software-agent-sdk/blob/63e73d8d4e7512a898eae1ade6e19fb66251e717/openhands-sdk/openhands/sdk/conversation/stuck_detector.py)
checks alternating actions and observations. [TokenEconomizer](https://arxiv.org/abs/2610.22732)
considers progress alongside repeated errors. Here the cycles are a local
heuristic. Polling can still be intentional, so this hint cannot stop a run,
grant permission or authorize a retry.

## Recovering from repeated tool errors

A Durable conversation issues one diagnostic to the model and one activity entry
when the same tool, serialized arguments and error recur across three model
requests. The diagnostic asks the agent to inspect the state, change its approach
or report a blocker. The host keeps a digest and counters in memory. Activity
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

## Advising the operator when a live model goes quiet

The owner can set `limits.idleWarningMs` to 1,000–3,600,000 milliseconds.
The default is zero, which disables the warning. The value is frozen on
admission. A supervised, running Durable conversation that stops producing
observable progress emits one activity warning per quiet interval. Inspect
the provider and current work before deciding whether to intervene.

Message boundaries, streamed updates and admitted operator input reset the
interval. Tool execution suspends it. A workflow waiting for approval without
a live turn has no idle timer. Reconnecting starts a fresh observation window.
The absolute deadline, request limits, hold and abort rules stay in force.
The warning cannot cancel, retry, submit another message or publish a change.

[LangGraph](https://docs.langchain.com/oss/python/langgraph/fault-tolerance#timeouts)
separates elapsed time from progress. [Fail-Fast, Restart-Smart](https://arxiv.org/abs/2608.03222)
discusses premature termination. Silent reasoning, provider queueing and
missing progress events can look alike. This is why Pi only alerts the operator.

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
