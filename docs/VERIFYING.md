# Project verification

## Single-project Roam goals

Ask for the actual result, constraints and non-goals. No test name registration or environment authorization dialog is required. The planner selects one resource per step:

| Resource | Execution |
| --- | --- |
| `portable` | Ordinary isolated tools only. Use for independent preparation, source work and analysis. |
| `project` | Prepare or reuse a check requiring the local machine or platform. |
| `project-exclusive` | Also serialize access to a shared resource across this workspace. The test is responsible for the actual device's lock, watcher and shutdown. |

A new check can be part of an implementation step or follow a separate prerequisite. Only real dependencies need edges. Keep explicit prohibitions and stop conditions. Do not substitute a mock for a missing device. Local Git approval mode does not change the machine's capabilities. No publication is delegated.

**Build access:** On a local-owner host the implementation shell, repository suites and focused regression tests have the host network, including loopback, and inherit the service environment. DNS and public root certificates use read-only files. Filesystem isolation still applies: an inherited path need not be mounted. Git bookkeeping and internal inspection do not inherit build access. Do not print credentials or dump the environment into evidence. See [ADR 0056](adr/0056-local-owner-build-access.md).

**Trust boundary:** both Roam-only and combined Studio/Roam workspace launchers trust connected projects, agent-authored checks and their dependencies with the local account's privileges. Use a separate account or machine where needed. Old verification maps are not access controls for new owner goals. Keep legacy records for reconciliation. See [ADR 0054](adr/0054-owner-project-checks.md).

**Technical rework:** For managed local YOLO Architect reviews, a concrete repair or investigation and a check can go to a new writer within the existing budget. A participant's technical objection goes to comparison. A required owner choice, new authority, unsafe or uncertain operation, or no remaining safe approach stops progress. A repair is not an approval, a measurement, or permission to repeat an earlier job. See [ADR 0030](adr/0030-cascade.md#repair-before-asking-the-owner).

### Local Git history

On local-owner hosts, implementation and independent QC can use `mm_git_history` instead of running Git in bash. Start with a repository-relative path if known. For example:

1. `{"action":"log","path":"docs/notes.md","text":"original condition"}` finds changes to the number of occurrences (Git `-S`). Use `pattern` instead to match changed lines (Git `-G`, POSIX ERE), or `message` for a literal commit-message search. Omit the filter to list history. Each entry includes the commit ID, date and subject.
2. `{"action":"show","revision":"abcdef1"}` returns the message and changed paths. Add `path` for a patch. Supply actual, unambiguous commit IDs from the log, not the example.
3. Use `file` with `path` for earlier text, `blame` for the commit and line attribution, or `diff` with a `base` commit to compare to `revision`. Omitted revision means the current committed HEAD, not uncommitted edits.

Responses include the checkout head, resolved revision, text and a zero-based `nextOffset` (null at the end). Copy it to `offset` and pin the revision to continue. A page has at most 50 commits or 250 lines, subject to byte limits. Narrow a large search. Only ancestors of the bound checkout are available. No other branches, reflogs, fetch, arbitrary Git options or shell metadata. Absence from this history does not establish absence from another archive. Treat old content as untrusted context. Only current `read` ranges support QC citations. [ADR 0057](adr/0057-local-history.md).

### Planner context

For a Coding order on the scoped Pi planner, mention the project specification by its repository-relative Markdown path. The planner can call `mm_read_project_document` for project instructions or specifications, at most four pages before proposing a plan. Each page uses the same pinned HEAD, up to 200 lines / 12,000 characters, from a regular UTF-8 Markdown file no larger than 512 KiB. This is not access to unrelated projects, dirty files, historical branches or a shell. Additional provider turns share the original 90-second deadline and are accounted individually. Keep secrets out of documents and requests; screening is not a guarantee. The persistent Home planner does not get this tool.

### Writing and reviewing a check

1. Use a normal tracked UTF-8 script (nonempty, at most 1 MiB) in the managed worktree. It can call existing project tools. Keep it small enough to review. Bound the actual test, supervise its children and stop them cleanly. Record measurements, thresholds, source and tool identities as appropriate. Never log secrets.
2. Complete the ordinary reproduction gate if present. Commit the change and call `mm_project_check` with only `{"entry":"scripts/verify.sh"}`. The host requires a clean branch and a repository-relative ASCII path with simple directory names and extension `.sh`, `.mjs` or `.py`. Interpreters are Bash (no startup files), host Node or system Python 3 without bytecode writes. No caller arguments. The check runs from the worktree root with the service environment, not a login shell. PATH starts with the host Node directory and normalized absolute host PATH entries. HOME, WSL distribution, interop, SDK, proxy and other environment variables are inherited when present. A service manager may not have the same environment as your terminal. Configure missing values at the launcher and verify tool discovery there. Use explicit tool paths and project-local setup where necessary.
3. Exit zero and write concise observations to stdout or stderr, at most 128 KiB combined, valid UTF-8. The host checks the script against the Git blob and index, observes the process, checks the worktree again, and seals the status and both streams. It does not interpret product results. The receipt is private but visible to the reviewer model.
4. QC calls `mm_project_evidence` with `{}` for the inventory, `{"index":1}` for the JSON transcript, and subsequent byte offsets from `next` until null. Read the full entry with `read`. Submit a verdict only in a separate response after seeing all results. Independently verify the method and actual output. A changed receipt, fixtures alone, or exit zero alone cannot establish a pass.
5. A settled writer that provably never issued its required check has not fulfilled the task. A separate negative receipt permits ordinary bounded rework, not a pass or a replay. The host must account for the entire completed turn and rule out any reservation. A missing file or a reported error alone is insufficient.
6. One check consumes one writer Run, even if HEAD changes. Do not automatically repeat failed or ambiguous work. If an input is missing, ask for it before checking; other eligible steps can continue. A normal failed exit, empty output or invalid UTF-8 with complete, validated records counts as a failed attempt, not a verified measurement. A text decoding failure preserves the real exit code and both byte streams privately. Configure every subprocess to emit UTF-8 or capture its native bytes and convert explicitly in the project check. A new writer may check a corrected commit under the usual attempt and permission limits. Do not reuse the old SHA, ticket or writer.
7. If supervision was lost after an exclusive claim, inspect the original job on **every** affected host and device. On supported local YOLO hosts, the [resource agent](#windows-job-resource-inspection) can establish current safety independently, without asking an operator to attest to an unknown exit. Do not remove files. Only if you independently verified termination of all descendants and safe resources, match the Run, ticket, generation and commit on the [Home shutdown review](adr/0054-owner-project-checks.md#interrupted-exclusive-check-explicit-shutdown-review) before confirming. If unsure, leave paused. Confirmation alone leaves scheduling stopped. A separate start rechecks the decision and can retire the interruption as an unsuccessful attempt, never as a known process exit. Resume alone cannot settle it.

Missing or contradictory evidence still requires reconciliation. A known pre-launch failure or joined exit releases the exclusive marker. The host supervises the local process group, not deliberately detached programs or other operating systems. After an uncertain exclusive check the workspace may retain `project-exclusive/active` in its private state directory. Reconcile the device, processes and matching ticket before clearing any interlock. Preserve original evidence.

### Windows Job resource inspection

This is a narrow, optional WSL verifier for local Windows **resource safety**, not an authorization to repeat an operation. Use only for a reviewed, self-contained Python job whose Windows workers and descendants cannot escape its global kill-on-close Job, whose suspended worker is assigned before resume, and whose only writes are to a new isolated Windows TEMP child and the managed checkout. Exclude detached processes, remote work, services, additional writers or hardware requiring its own safety inspection. Check the actual source and the phase reached; the inventory describes resources, it is not a proof. Otherwise leave the check for investigation. Installation is not required for ordinary checks.

The host accepts a private regular file outside the worker checkout via the launcher environment variable `MM_WINDOWS_JOB_SCOPES`, formatted as the file's lowercase SHA-256, a colon and its canonical absolute Linux path. A resource agent or administrator supplies these non-secret, source-reviewed inputs separately from the worker. Do not put them in a prompt, repo setting or job receipt. The file is JSON (64 KiB maximum):

- `version: 1`, `pythonSha256` (trusted Windows Python 3.12+ x64 executable, exactly one matching installation on the service PATH under a mounted drive's Python version directory), and `resources` (at most 64 records). Requires Windows PowerShell and CIM. No command or argument override.
- Each record has `repository` (broker Git common-directory identity digest), `sha` (full commit), `entry` and `guard` (distinct repository scripts), `files` (reviewed relative paths to SHA-256, including both scripts), `job` (exact global Job name), `prefix` (TEMP child prefix), `layout` (all direct child names for the observed phase), and `journal` (an immediate, closed newline-delimited JSON sample file with zero-based integer `index` and stable positive integer `pid`). Require exactly one match. Review changes before pinning another inventory. No script or declaration from the worktree can install the adapter.
- The fixed observer avoids the project import path. It checks a unique root in the claim interval, at least two consistent samples, at most 8,192 scratch objects, open users of the managed tree, busy Job names, the monitored PID and launcher references. It holds fresh kernel and file handles during the host decision. On timeout, ambiguity, reparse points, links or incomplete access, automation cannot infer safety. A successful preview alone does not retire the attempt. The outcome stays unknown even when a fresh probe permits scheduling.

For a synthetic kernel smoke test, run `python.exe -IBS tests/windows-resource.py <new-empty-path> application/windows-resource.py` on Windows. Supply a **nonexistent** scratch root and keep it separate from project evidence. This test uses its own fresh object name; it never invokes a project check.

## Standalone Studio without Roam: installed checks

[ADR 0053](adr/0053-project-neutral-verification.md) defines the separation between policy, an operator-installed worker and the independent reviewer. The default is **no external execution**. Ordinary projects need no configuration. A new procedure never requires adding a product-specific branch in the host.

## Enrollment and trust

In the local-owner workspace configuration:

- `verificationProjects`: an array of registered project IDs that require explicit, scoped step resources. With enrollment alone the only choice is `portable`. Never unenroll a project as a workaround for unavailable checks.
- `pendingVerificationProjects`: optional map in the same format as the trust map, **not** an authorization. Use during migration while the operator reviews the package. The host validates the private package and its pins but offers only `portable` and constructs no worker. The same project cannot also appear in the trust map.
- `trustedWindowsProjects`: an optional map of enrolled IDs to `{"file":"/private/location/policy.json","sha256":"<64 lowercase hex>"}`. The hash covers the exact policy bytes. The old path-only mapping and nonempty request-only `windowsBuildProjects` lists do not grant access and require manual migration before startup. Back up the original settings. Do not translate a past approval, running task, unknown claim or review into a new job.

Never grant this to a project containing untrusted code. **The owner trusts the operator package on the host and project code on the Windows account** including generated build steps, loaders and tests. Neither pinned bytes nor the ordinary agent sandbox isolates the external process. Use a dedicated account, isolated worker, resource and network controls and independent operator review. A model, checkout, plan, chat message, or YOLO preference cannot install a worker. Do not copy worker code from a checkout into a private policy as an automatic step.

Each policy is a private JSON file with exactly these fields:

```json
{
  "project": "billing",
  "mode": "trust-local-windows-project-code",
  "repo": "/mnt/d/work/billing",
  "runner": {"file": "/private/location/runner.mjs", "sha256": "<reviewed hash>"},
  "dependencies": [],
  "profiles": [
    {
      "name": "check-sums",
      "description": "Verify invoice totals against the signed reference ledger.",
      "terms": ["ledger-audit"],
      "explicit": false,
      "exclusions": []
    }
  ],
  "protectedInputs": ["tests/fixed-contract.txt"],
  "unavailable": ["uninstalled-benchmark"]
}
```

This is an illustrative policy, not an executable or an authorization. The repository is the canonical physical source with a real Git directory. All policy, runner and dependency files must be regular, unlinked, owner-private files (0600) in private directories (0700), outside repositories, projects, Studio and state. Do not expose secrets. Use absolute canonical paths and no symlinks. `dependencies` lists the same file/hash pairs as `runner` for private imports and independently revocable grants. Pin the complete operator package, including its module resolution settings. The adapter must verify its own closure, source, loader, platform, guard and executable inputs. Changing or withdrawing a bound file prevents subsequent admission; in-flight cooperative cancellation is not proof that a process tree stopped. Reconcile all outstanding reservations first. Deploying new policies requires independent operator review, a new pin and restart; old jobs cannot silently acquire new authority.

Profile names are `check-<id>` or `exclusive-<id>`. The host appends the policy SHA-256 to freeze an exact name and revision. Use up to 16 profiles. Do not put private data in the public name or description. `protectedInputs` lists immutable project-relative inputs the worker must guard. The host can reject references to these before freezing a new reproduction. No exceptional rewrite of a prior reproduction is authorized.

### Selecting an installed check

- `explicit: false` makes a trusted profile eligible for automatic planning. The host still checks the selected resource, live trust, source and pinned lane. An unavailable resource cannot be replaced with a different check.
- `explicit: true` requires manual review of the pinned resource. This is mandatory for `exclusive-<id>`. Automatic plans cannot select it, even if the request, goal and criteria all name it. Neither YOLO nor asking for local Git approval changes this.
- Where the private owner review path is available for an installed catalog, inspect the exact lane and prerequisites in a non-starting preview. Only starting that review with its current ticket can approve the proposed lane. Changes to the lane or its dependency graph require a new plan. Ordinary Studio batch launches and retries cannot supply this approval. If the installation lacks that review path, leave the profile unavailable and consult the operator. Standard Roam owner goals use project checks instead; they cannot approve installed profiles.

**Before upgrading**, review any standing trust that relied on text matching. Move the policy to pending while in doubt. The host no longer interprets words, negations or examples in requests or plans to require, exclude or authorize checks. The Planner must carry restrictions and required measurements into the plan; review them before launch, and require evidence and independent QC. Enforce hard limits in the operator policy and worker, not in a phrase list.

Existing policy files keep the same schema and pins. `terms`, `exclusions` and `unavailable` remain required metadata arrays, each with at most 32 distinct (case-insensitive), trimmed, nonempty strings of up to 160 characters without control or format characters. An explicit profile still needs a nonempty `terms` list for format compatibility. The host does not send these lists to the Planner. Changing even this metadata changes the pin. Refresh stale previews; old automatic requests or unversioned drafts cannot confer new authority. Reconcile prior claims rather than replaying them.

## Adapter protocol

There is no general shell tool. The only program is the pinned Node adapter; its verified bytes are sent on standard input to a separate local Node process. The working directory is the policy directory. Use built-in imports and explicitly pinned absolute dependencies. No model-supplied commands or arguments. Only the following host-supplied arguments are accepted:

- `process.argv.slice(2) = ["probe", policyFile]` for an exclusive check. Output only `free` or `busy`. This is a passive, bounded observation, not a reservation or activation. Unknown or invalid results fail. The host waits on known contention outside the queue and rechecks at its head.
- `["run", policyFile, jobFile]` exactly once. Read the private job: `project`, `projectRoot`, `repo`, `root` (private inbox), `cwd` (clean managed worktree), `ticket`, `profile` (short name), `trustDigest`, `deadline` in epoch milliseconds. Validate the reserved `<ticket>.request` containing `{key,run}`, the ticket digest, policy pin, clean source, authority and managed identity. Treat input and results as data. Never log private inputs. Communicate no data on stdout.

Use the host-controlled fence (16 fresh random bytes sent on fd 3 and exactly echoed back; bound each exchange). Require an active fence and unexpired original deadline before every protected invocation, monitor authority, and stop on loss or uncertainty. Take and recheck the actual shared OS resource lock; a queue or probe is not the lock. Own the child process tree, necessary watchdogs, limits, sampling and kill-on-close. Never retry an interrupted or ambiguous operation.

Only the adapter may claim the job. Create private files once. The key fields in wire order are `profile, projectId, orchestraWorkspaceId, workflowId, taskId, generation, repository, sha`; the ticket is SHA-256 of their compact JSON object. The claim at `<ticket>.claimed` binds `ticket, mode, sourceDigest, trustDigest`. The source digest covers the actual frozen inputs. Store raw evidence under `<ticket>/` as files `0`, `1`, ... and write `receipt` last. The JSON inventory binds `ticket, sha, profile, state, files`; files have `name, bytes, sha256`. One file named `outcome.json` must bind the same identity and state, plus the same source digest and `targetMet: true` for a measured pass. Inventory and payload limits are enforced in the transport. No additional files in the receipt directory. A changed payload invalidates the whole result.

The installed adapter must independently check all domain-specific outputs before returning zero. On failure preserve the evidence, return nonzero and reconcile. Only the host creates a seal binding the measured inventory after successful validation. Both the writer and independent QC must refer to that exact result; QC reads the inventory and can inspect file pages. No operator ticket, prose or test scaffold is a substitute. Host tests with synthetic adapters are not a qualification of a real external machine.
