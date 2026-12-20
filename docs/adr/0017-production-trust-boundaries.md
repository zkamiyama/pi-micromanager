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
