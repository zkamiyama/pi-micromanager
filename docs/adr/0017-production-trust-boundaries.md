# ADR-0017: Host-enforced production trust boundaries

Status: implemented candidate, subject to successful exact-commit CI and deployment evidence.

## Context

The R01–R23 remediation established deterministic workflow gates, but idle execution, same-user repository tests, native extension tools, executable Git configuration, and unlocked multi-database state still could not justify system-level production assurance. A test mock is not a runtime authority and a model assertion is not a security attestation.

## Decision

Keep compatibility mode explicit. Add a host-owned immutable production settings profile that wraps the existing public control plane rather than letting Workflow JSON enable or relax isolation. Production uses Durable only, sandboxed file/shell tools with no host SDK filesystem, and fixed local Git broker operations. Git metadata is masked in sandbox mounts; network and credentials remain outside untrusted tools. Read-only roles/tests get read-only mounts. External mutations require exact operator approval and a host destination allowlist.

Persist request/tool/input/deadline limits independently of model reports. At runtime settlement, check every admitted input's committed outcome through the public Durable transaction API; failed/missing proof cannot become a successful workflow transition. Retain uncertain reservations. Use a private canonical state root and lifetime OS lock for production activation.

Pin CI actions to verified upstream full SHAs, do not persist checkout credentials, and distinguish mandatory successful isolation from portable refusal tests. Publish controls and unknowns through a readiness projection rather than an unconditional safe boolean.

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
