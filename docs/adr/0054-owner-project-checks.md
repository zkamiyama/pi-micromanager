# 0054. Delegate verification methods to the project

**Accepted for new single-project Roam owner goals.** Supersedes [0053](0053-project-neutral-verification.md) for this entry point. Amends [0020](0020-local-owner-durable-product.md) for project checks, not for ordinary agent tools, strict production or publication.

## Decision

A goal can require a test that did not exist at installation time. Requiring the operator to supply a new adapter, list of names or request dictionary first defeats delegation. The host does not interpret domain vocabulary or certify project results.

- The Planner preserves explicit constraints and decides what to prepare, where to run checks, what to measure and which dependencies matter. Resource contention is not a dependency.
- The implementer reads the project instructions, prepares or reuses an ordinary check, commits the change and exercises the actual method. A successful fixture cannot replace a requested measurement.
- The host schedules exclusive work, supervises the local process group and binds the private observation to the actual checkout, commit, writer, task, generation and reviewer.
- Independent QC must inspect both the program and its entire recorded output against the acceptance criteria. Process success alone is not a verdict. Missing evidence is not a pass.

A new test needs no separate approval. Both manual and automatic local Git modes use the same machine. YOLO delegates local commit and integration decisions, not OS access, publication, holds or QC. No selection can override an explicit restriction or make a missing device available.

## Scope and migration

Only a multi-project execution host that reserved the private Roam socket provides this service. Coding and the goal editor carry their origin outside model and HTTP data. A JSON setting, ordinary batch, workflow, plan or saved worker cannot install the service. Scoped plans bind a portable, project or exclusive project obligation. New routing rejects stale previews. Untagged workflows do not gain project execution.

The owner workspace does not load former enrollment, pending or trust maps. They are **not** access controls for new Roam goals. Review the trust change before upgrading and put project requirements in project instructions and goals. Standalone Studio without Roam retains its installed-worker policy. Previous jobs, receipts and grants are not translated or replayed. Old installed lanes cannot run as project checks, or vice versa.

## Context and evidence

The scoped Coding Planner can request up to four pages of committed project Markdown from the selected repository before its one proposal. Each additional Pi call is accounted for and has no execution tool. Every call can finish with the one proposal, including the first. Sharing a 90-second timer across all calls left large proposals with only the unused portion of earlier turns. Coding now gives each Pi call a fresh 180-second deadline and requests up to 12,288 output tokens (bounded by the model's advertised maximum; the SDK and provider can impose lower limits). Each local document read has its own 10-second deadline. At most five model calls and four local reads are possible. A deadline stops planning, never authorizes a retry, and a late response cannot launch work. An abort request does not prove provider-side cancellation or zero cost. Persistent Home conversations and worker budgets are unchanged. See [launch diagnostics](0045-roam-execution-and-recovery.md#read-only-launch-diagnostics). A changed checkout is not a new source of context. Never send another project's documents, worktree edits or authentication material. This is not a general document reader in the persistent Home conversation.

The host binds the owner/reference split to the existing filtered Home request and route in `owner_scopes`. This supplies both the implementer and QC with the original shareable scope, distinct from the Planner's rewrite. Referenced work is context, not additional authorization. A redacted request is not permission to infer missing terms. No old route is backfilled.

A request consumes the writer even if it later changes HEAD. Exclusive work uses a workspace queue, owner lock and persistent active marker. A known pre-launch failure or a fully joined process releases the marker. A lost or uncertain process does not. Recorded terminal failures remain readable, without a passing seal or automatic replay.

### A joined failure is a negative observation, not an unknown job

A supervised check that returns nonzero or produces no observations has failed. Do not pause unrelated work just because that receipt has no positive seal. The owner adapter checks the exact ticket, writer, claim, job, local trust, entry blob, inventory, failure status and both stream digests. A pending exclusive marker for this ticket, contradictory success, revoked claim, missing or changed receipt, interrupted process or uncertain completion still stops scheduling for reconciliation. The installed-worker protocol does not inherit this rule.

At writer settlement record a separate immutable `project-failure-v1` receipt. The effective transition is the conjunction of the frozen local suite and this project observation. A negative can only veto success. Never edit a prepared local result, mint a measurement, admit QC for this attempt or release its consumers. After a lost workflow write, recheck the same negative before committing. When upgrading a paused graph, a retained negative may settle only the exact prepared writer at its frozen epoch and SHA. No positive observation or permission crosses that boundary.

Use ordinary bounded rework, including writer authorization and recovery advice. A prior negative is resolved for admission only when the producer was sealed with that exact failure and its artifacts still match. A new attempt requires a different writer and a changed commit. Never repeat the prior operation, increase a retry limit, release a hold or waive independent review. For a missing prerequisite, use the existing scoped clarification before running a check; a missing-input question parks only its own run. The host does not classify transcript text or guess a business reason from a process code. See [0031](0031-clarification.md) for admission after an answer.

The evidence inventory and UTF-8 transcript must be read in full along with the entry file. QC may submit a pass only after a subsequent root model request, not as another tool in the same read batch. Revalidate the original Run deadline and authority, not an already completed tool call's abort signal. Recheck the actual Git blob on disk even if Git status ignores a modified file. The writer and reviewer must bind the same observation through settlement.

### A required check that was never issued

A writer can finish without requesting a check. Another step's Supervisor pause can also fence the writer before reservation. Treating both as a lost job repeatedly stops independent work on resume. A timeout cannot distinguish these cases. Preserve the distinction between non-admission, a joined failure and an unresolved handoff.

Only an intact, completed, native owner writer may supply a negative non-admission proof. Bind the existing safety fingerprint, original epoch, current verification epoch, limits, run, managed checkout, launch, frozen portable result and exact ticket. Inspect the current attempt's committed input and answer range, including all consumed clarifications, in the public Durable SDK. Bound the scan and require complete input, model and tool accounting, including terminal tasks, call owners and result identities. Neither model prose nor the bounded activity feed is authoritative. Do not submit an input or resume a tool. Hash structural facts, not private output.

Every check call must be absent or proved refused before reservation. New tools distinguish a stale initial preflight from later loss of authority. For earlier hosts the same diagnostic could also occur after handoff: require a strictly earlier same-generation sibling verification pause in host records, a changed generation and the committed tool diagnostic. Require an intact private inbox without a matching ticket, any reservation by this writer, orphan artifacts or an active exclusive marker. An interrupted task, an unexplained refusal or a missing observation after admission still blocks. These are consistency checks on a trusted owner machine, not protection against a malicious OS account.

Freeze a separate `project-unissued-v1` veto. Preserve the portable result and any existing failure marker, recheck the inventory before a lost workflow write, and reject conflicting seals. This is not an execution receipt, a measured failure, a QC read or a reason to replay the old writer. An authorized new writer may prepare the missing check within the original attempt and review budgets. This does not release a hold, alter a deadline or start a paused workflow.

## Assurance and limits

The owner trusts the project and its generated checks with the OS account's privileges. A check can call other programs. [ADR 0056](0056-local-owner-build-access.md) replaces the original minimal build environment with service environment inheritance. Fixed interpreters and exact Git blob checks are not a sandbox. Test authors must handle actual device locks, resource limits and external descendants. Host observations cannot prove semantic completeness or defend against malicious same-user code. See [verification](../VERIFYING.md).

The isolated integration test uses a scripted provider, temporary Git repository, private socket and real local process. It checks that early QC is refused and that the producer and successful reviewer bind the same manifest. It does not qualify any specific machine or device. [Lean](../../formal/WindowsBuild.lean) models role admission, measurement binding and rework freshness; its conformance fixtures cover both protocols. It does not prove SDK scheduling, process supervision, actual tool behavior or the adequacy of a review.
