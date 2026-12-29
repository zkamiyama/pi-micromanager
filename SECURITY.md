# Production security and assurance scope

> **Profile scope update (ADR-0020):** Strict `production` keeps its existing human-approval rules. The explicit `local-owner` profile is for one trusted owner on local-only Windows/WSL, with the same ordinary worker isolation, identity, generation and no-replay boundaries but preauthorized exact-destination YOLO. **Exception: [Roam owner project checks](#roam-owner-project-verification) run trusted project code outside the sandbox.** It requires a fresh private state root; this is not an implicit production downgrade. Multi-tenant/public-service certification is outside this profile. Software CI acceptance and target WSL qualification are separate; the owner selected the latter as a post-merge check. See [local operation](docs/LOCAL_OWNER_OPERATION.md) and [CI acceptance](docs/LOCAL_OWNER_CI_ACCEPTANCE.md).


Micromanager is not unconditionally safe merely because CI passes. Production operation requires the host-owned profile below, a trusted patched Linux execution host, authenticated PI WEB ingress, and deployment-level quotas and recovery procedures. Compatibility mode retains native Pi support and is **not** an OS isolation boundary.

## Threat model and implemented controls

Untrusted inputs include repository code, test programs, model tool arguments, model reports, and network replies. Trusted components include this control plane, public Pi/PI WEB SDKs, Linux kernel, Bubblewrap, system Git/gh binaries, the host workspace provider, operator settings and credentials. Compromise of these trusted components, a malicious same-UID process, kernel vulnerabilities, or a malicious administrator are not solved by this package.

With `host.settings.productionSecurity.mode = "production"`:

- Native Pi Session creation/attachment/configuration is refused. Durable workers receive only sandboxed file/shell tools plus fixed local Git broker tools. No unconfined NodeExecutionEnv is installed for them.
- Worker shells cannot see the daemon home, inherited credentials, outbound/host network, or linked Git metadata. QC/planning file tools and host tests get a read-only workspace. Arbitrary user extensions are not admitted into this tool registry.
- Git commit and final-source merge operations are brokered through fixed argv and a verified linked non-main checkout. Hooks, fsmonitor, signing and background maintenance are disabled. Executable/redirecting repository Git configuration is rejected. Final merges accept only host-frozen QC source SHAs.
- Project roots and model selections are host allowlisted. Workspaces must be inside an allowed project or the plugin's managed-worktree root. Publication repositories are separately allowlisted, and effective external mutation policies must be `ask` or `deny`, not YOLO `allow`.
- The state root must be private/owned/canonical. An OS flock prevents a second cooperating production activation from opening the same state root; lock loss aborts the wrapped host lifetime. No stale PID lock is stolen.

All Durable Runs now have persisted finite request/tool/input/deadline budgets and committed input outcome checks. An idle Harness or a provisional report is not success. The server's actual QC, planning, implementation and proposal-acceptance boundaries recheck the immutable persisted `completed` outcome even if a stale `settled` projection or lost event appears after an aborted/failed turn. Failed or unproved input outcomes remain uncertain at the workflow boundary. Counters and deadlines do not reset on restart.

## Host policy example

This is a configuration example, not an automatically enabled deployment:

```json
{
  "productionSecurity": {
    "mode": "production",
    "projectRoots": ["/srv/micromanager/projects/example"],
    "models": [{"provider": "YOUR_PROVIDER", "model": "YOUR_EXACT_MODEL"}],
    "publication": [{"repository": "YOUR_ORG/YOUR_REPOSITORY", "baseBranch": "main"}],
    "limits": {"maxConcurrentRuns": 4, "maxModelRequests": 60, "maxToolCalls": 200, "maxRunMs": 1800000},
    "maxCommandMs": 60000,
    "maxWorkspaceBytes": 536870912
  }
}
```

Configure this through the host-owned plugin settings snapshot, not Workflow JSON. The directory and exact model must exist. The workflow must explicitly set external actions to `ask` or `deny`, runtime `durable` and test execution `sandbox`. The profile refuses startup/resume rather than silently converting existing unsafe configurations. Existing Runs without the complete new input inventory are not automatically resumed.

Production requires `/usr/bin/bwrap`, `/usr/bin/prlimit`, `/usr/bin/flock`, `/usr/bin/git`, and (only for publication) `/usr/bin/gh`. GitHub publication uses an explicit HTTPS destination and a fixed host credential helper. Do not persist a credential helper, URL rewrite, executable filter or hook configuration in the agent repository. Place only required source/dependencies in workspaces; files mounted into a worker are intentionally readable by that worker and may enter model requests. Provision dependencies separately; tools have no outbound network and no arbitrary home-directory toolchains.

## Release gates and evidence

Run `npm ci --no-audit --no-fund && npm run check`. CI includes portable Node 22/24 compatibility tests and a separate required `successful-isolation` job with `MM_REQUIRE_SANDBOX=1`, which unconditionally runs `tests/production-server-isolation.required.mjs` (delayed provider and actual sandbox-tool lifetime tests). In that job, missing or refused namespaces are failures, not passing refusal coverage. Portable hosts may skip only known sandbox-unavailability cases with an explicit diagnostic; these runs do not certify isolation success.

The security suite uses synthetic secrets, disposable Git repositories and loopback servers, real SQLite/flock, and the real Durable Harness with a deterministic faux provider. It does not incur provider charges or publish an application PR. Authenticated model-SDK smoke is a separately approved, default-branch-only workflow with explicit reviewed SHA and an in-memory test-only API key; it is not production isolation or hosted-browser certification. The former ambient-auth/unconfined Autopilot smoke is blocked and tracked in #92. See `docs/E2E_ACCEPTANCE.md`.

The `security.readiness` peer operation reports bounded `pass`/`fail`/`not-verified` evidence for enforced code-level controls and explicitly unverified deployment conditions; it never returns a universal-safety guarantee. Before production rollout, record evidence for TLS/authentication and authorization, provider scopes/spend alerts, OS/SDK patching, cgroup memory/PID/CPU limits, disk quotas, isolation success on the **actual** execution host, offline backup/restore drills including external Git/provider state, and an independent security review.

## Limits and residual risk

Workspace size scanning and per-process rlimits are not a hard aggregate disk, memory or PID quota. A fork/file flood must also be contained by a dedicated cgroup/container and filesystem quota. The host's provider request is necessarily network-capable; request budgets limit calls, not exact monetary spend or an already admitted provider request. Read-only mount checks do not make ignored dependencies hermetic. The daemon and publisher still share a trusted control-plane process; complete process/credential separation is a further deployment hardening measure.

Private state and flock are not a verified full-system backup. The offline CLI offers `snapshot`, `verify`, and **fresh-root-only** `restore`, requiring a separately trusted manifest SHA-256 digest. Restore creates a new private directory and durably writes `RESTORE_REQUIRES_REVIEW` before copying verified payloads; errors or interruptions leave that directory quarantined. Production **and compatibility** activation reject the quarantine marker. No unquarantine or automatic replay command exists. Independently verify database integrity, immutable evidence, external Git Worktrees/PR branches, provider outcomes and native PI WEB sessions before a future manually reviewed production recovery. Never reset uncertain Runs, overwrite an existing or active state directory, or infer external side effects from local backup timestamps.

These are explicit deployment release blockers, not silently waived checks. Code-level S01–S06/#18 acceptance evidence is mapped in `docs/PRODUCTION_ISSUE_ACCEPTANCE_72_77_18.md`; broader worker/resource/recovery and deployment obligations remain tracked in #36–#38. No production daemon is reloaded by the tests or configuration example.

## Responsibility and acceptance ownership

[ADR-0018](docs/adr/0018-runtime-deployment-and-evidence-ownership.md) separates product admission/evidence obligations from platform isolation,
quotas, credential provisioning and real-environment acceptance. Existing
production controls remain mandatory. Splitting an Issue does not certify a
deployment, authorize production operations, or permit unsupported fallback.

## Explicit host model credential source

An optional host-only `productionSecurity.modelAuthFile` selects the existing
private canonical credential file for the public Pi ModelRuntime. It never copies
credentials into a Workspace or returns their path in readiness. Files under a
project, control state or executable package, aliases, hardlinks, shared file
permissions and unsafe parents are refused. Workflow/model arguments cannot set
this field. Unspecified profiles retain existing behavior; an explicitly selected
source disables ambient custom models.json. The trusted SDK still owns refresh.
This is not credential isolation from a malicious same-UID host process.

Final integration receives a separate persisted `allowedMergeShas` broker
capability, checked against current exact QC evidence. It is not the set of
ancestors that must already exist before an ordinary dependent Run starts.
Legacy final Runs missing that proof fail closed; do not rewrite their ledgers
or reconstruct unproved authority to force a resume.

The [hosted acceptance runner](docs/HOSTED_E2E_ACCEPTANCE.md) preserves sandboxing
and scoped public APIs. Its GitHub transport fault injection acts only after
real successful test-branch operations. Rehearsal uses faux/local-bare transport
and is not real-provider or real-remote certification. A stopped parent or a
kernel-blocked child is not a joined process tree. The runner retains test state
on uncertain shutdown instead of silently claiming cleanup.

## Additional bounded production controls

The [residual acceptance map](docs/RESIDUAL_ACCEPTANCE.md) documents the supported
execution backend, actual hosted/browser test boundaries, source discovery,
capacity admission and exact own-activity retention. Host-owned `storage` limits
block new work on exhausted or unproved capacity; `security.capacity` remains a
read-only inspection endpoint. Existing uncertain work is never cleared to free
capacity. These sampled metadata limits do not replace hard filesystem/cgroup quotas.

Production failure diagnostics expose only explicitly allowlisted test labels and
fixed compiler codes. Optional private raw capture is **disabled by default**,
count/byte bounded, owner-only and never model/browser readable. Enabling it requires
an operator decision about sensitive logs, backups and keep-until-reviewed retention.
The activity GC does not delete these private failure files or native Pi data.

The hosted-browser CI uses only scripted faux responses and no account credentials
or remote publication. Real OAuth and same-repository publication are separate,
explicitly authorized local acceptance modes. Success never certifies deployment
TLS, tenant separation, provider budgets, hard quotas, or independent security review.

## Owner-approved local live acceptance (not production qualification)

The [actual local Pi/PI WEB/Luna and GitHub test-branch receipt](docs/HOSTED_E2E_LIVE_ACCEPTANCE_2026-10-15.md) passed on 2026-10-15 (PR #100 to synthetic test base). This verifies one approved single-tenant product path, not deployed TLS, publisher/process identity separation, hard CPU/RAM/PID/disk limits, tenant isolation, exact spend or physical native-session/worktree GC. Production qualification remains open in #86/#89/#5.

## Opt-in automatic diagnostic authority

The [bounded diagnostic policy](docs/ADR19_DIAGNOSTICS_AND_COCKPIT.md) is Durable-only and off by default. Only an explicit committed QC fail and known complete host test outcome can atomically create one diagnostic episode per Task. Its two readonly investigators and synthesis have disjoint immutable request/tool shares and a common absolute deadline; current host limits remain the ceiling. Authentication, sandbox, timeout, unproved input and verification truncation never trigger automatic privilege or budget expansion. Model text cannot resume held implementation; only an explicit idempotent human decision can. New UI scope/run checks supplement, not replace, the existing server authorization and no-replay controls.

## Local artifacts and completed-resource retirement

The local-only Journal accepts bounded operator PNG/JPEG uploads tied to the current sealed QC source; it does not treat an upload as automatic QC capture. Detailed public JSONL archives have bounded input, output and Zstandard window memory. Every read verifies original stored and decoded hashes; old archive identities are reused, never overwritten after late activity. Pins and unresolved retirement records retain evidence independent of display pagination. Git ADR documents remain authoritative; Journal links do not publish data.

Owned-resource retirement requires an original Worktree creation identity, stable Git registration/HEAD/ref, no dirty/untracked/ignored/submodule data, sealed successful Runs and no conflicting leases, holds, pins or unresolved external effects. The final operation generation and filesystem inventory are checked after asynchronous Git inspection. Git receives normal `worktree remove`, never a force/delete substitute. Original refs and minimum receipts remain.

Durable DB reclamation additionally requires verified archive bytes, actual Harness shutdown, successful committed inputs, pre-open file identity and SQLite checkpoint/integrity. Busy WAL readers and aliased/damaged files fail closed. A persisted tombstone prevents reopening the removed Run as new work. Human native Session files and user-created Worktrees are not managed by this feature.

Maintenance returns a persisted bounded admission receipt immediately. Repeated request IDs observe that result; interrupted attempts become uncertain, and shutdown joins admitted work before ownership release. An absent resource alone is not a successful deletion receipt. There is no automatic unquarantine or reset of uncertain operations. CI uses only fresh synthetic data and no real provider credentials. The particular WSL host remains unverified until its own post-merge evidence is recorded.

## Chat decisions and automatic start

[Coding decides intent](docs/adr/0055-structured-order-intent.md). The host verifies the actor, conversation, delivery, literal evidence, selected destination and settings. It cannot prove the model interpreted the language correctly. An incorrect positive decision with valid evidence, or a mistaken plan in automatic Studio Home, can start new work. If that is unacceptable, disable automatic starts and review the plan before launch. Chat text never selects a pending permission or recovery option. Keep using the matching action controls.

## Roam owner project verification

**Trust the entire connected project and generated checks before running a private Roam workspace.** New scoped owner goals can invoke committed code outside the ordinary worker sandbox, in both manual and automatic local Git modes. This is a change from the installed-worker-only design. Old enrollment, pending and trust lists do not constrain new Roam goals. The local account's files, devices and network may be accessible. Fixed interpreters, hashes and QC do not contain malicious programs. Do not connect untrusted projects, contributions or dependencies. Use a separate account or machine when trust differs.

A scoped Coding planner can read bounded excerpts of committed Markdown from the selected repository. This sends document text to the configured planner model. Keep credentials and private material out of project documents. Text screening is a precaution, not a confidentiality guarantee.

The host checks the script, source, original run, output and local process group. The project must supervise actual downstream operations, especially detached processes and other operating systems. An uncertain stop is not success. Project output is private evidence supplied to the reviewer model: omit credentials and sensitive data. See [ADR 0054](docs/adr/0054-owner-project-checks.md). Strict production gets no local execution path.

## Legacy installed verification without a Roam owner host

Windows execution is **off by default** and unavailable in strict `production`. In `local-owner` mode, enabling it means trusting arbitrary committed project code, including build scripts and dependencies, to run with the Windows account’s privileges without per-job approval. Bubblewrap does not contain that process. It may have access to the account’s files, credentials and network. **Do not enable this for untrusted contributions.** Use a dedicated account, isolate the worker and limit its resources. Pins identify inputs; they do not make those inputs safe.

The owner’s `trustedWindowsProjects` map names [private policy files](docs/VERIFYING.md) that bind each enrolled project and repository to a separately installed, pinned worker and manifest. Keep these outside project control. Neither a task, planner, repository setting nor YOLO can grant this authority. Review installed policies before upgrading. Automatic selection relies on the operator's standing grant, never an inferred prohibition or permission in prose. Explicit-only profiles require a bound, manually reviewed plan. The host admits only the bound check, not a general command or a fallback worker. It verifies the saved result with the installed verifier and requires independent QC on the same commit. An observation is not proof that the producer behaved honestly.

[ADR 0053](docs/adr/0053-project-neutral-verification.md) supersedes the [offline request path](docs/adr/0049-windows-build.md) and [earlier local trust settings](docs/adr/0050-local-windows-trust.md). Migrate explicitly. Revoking trust cannot guarantee that an already started process stopped. Preserve outstanding requests and receipts and reconcile uncertain execution before considering new work. Never replay a job to diagnose it.
