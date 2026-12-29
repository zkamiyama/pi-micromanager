# Verifying an installed project check

[ADR 0053](adr/0053-project-neutral-verification.md) defines the separation between policy, an operator-installed worker and the independent reviewer. The default is **no external execution**. Ordinary projects need no configuration. A new procedure never requires adding a product-specific branch in the host.

## Enrollment and trust

In the local-owner workspace configuration:

- `verificationProjects`: an array of registered project IDs that require explicit, scoped step resources. With enrollment alone the only choice is `portable`. Never unenroll a project as a workaround for unavailable checks.
- `pendingVerificationProjects`: optional map in the same format as the trust map, **not** an authorization. Use during migration while the operator reviews the package. The host validates its pins and retains the unavailable terms and all declared names as vetoes. Only portable work is offered and no worker is constructed. The same project cannot also appear in the trust map.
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

Profile names are `check-<id>` or `exclusive-<id>`. The host appends the policy SHA-256 to freeze an exact name and revision. Use up to 16 profiles. Do not put private data in the public name or description. `terms` are literal, case-insensitive obligation names without clause separators or negations; `explicit` requires one in the original request and the planned goal. Exclusive profiles require this option. Negative clauses containing `exclusions` veto an incompatible profile. `unavailable` names checks with no installed implementation. Avoid ambiguous terms and use distinct identifiers. For Coding, additional referenced work can veto a plan but cannot supply missing explicit intent. Only the owner text or an unchanged, verified acceptance of a visible proposal counts. Direct batch launches and retries cannot bypass review. These textual checks are conservative vetoes, **not** semantic guarantees or a source of authority. Review conflicting or incomplete plans. `protectedInputs` lists immutable project-relative inputs the worker must guard. The host can reject references to these before freezing a new reproduction. No exceptional rewrite of a prior reproduction is authorized.

## Adapter protocol

There is no general shell tool. The only program is the pinned Node adapter; its verified bytes are sent on standard input to a separate local Node process. The working directory is the policy directory. Use built-in imports and explicitly pinned absolute dependencies. No model-supplied commands or arguments. Only the following host-supplied arguments are accepted:

- `process.argv.slice(2) = ["probe", policyFile]` for an exclusive check. Output only `free` or `busy`. This is a passive, bounded observation, not a reservation or activation. Unknown or invalid results fail. The host waits on known contention outside the queue and rechecks at its head.
- `["run", policyFile, jobFile]` exactly once. Read the private job: `project`, `projectRoot`, `repo`, `root` (private inbox), `cwd` (clean managed worktree), `ticket`, `profile` (short name), `trustDigest`, `deadline` in epoch milliseconds. Validate the reserved `<ticket>.request` containing `{key,run}`, the ticket digest, policy pin, clean source, authority and managed identity. Treat input and results as data. Never log private inputs. Communicate no data on stdout.

Use the host-controlled fence (16 fresh random bytes sent on fd 3 and exactly echoed back; bound each exchange). Require an active fence and unexpired original deadline before every protected invocation, monitor authority, and stop on loss or uncertainty. Take and recheck the actual shared OS resource lock; a queue or probe is not the lock. Own the child process tree, necessary watchdogs, limits, sampling and kill-on-close. Never retry an interrupted or ambiguous operation.

Only the adapter may claim the job. Create private files once. The key fields in wire order are `profile, projectId, orchestraWorkspaceId, workflowId, taskId, generation, repository, sha`; the ticket is SHA-256 of their compact JSON object. The claim at `<ticket>.claimed` binds `ticket, mode, sourceDigest, trustDigest`. The source digest covers the actual frozen inputs. Store raw evidence under `<ticket>/` as files `0`, `1`, ... and write `receipt` last. The JSON inventory binds `ticket, sha, profile, state, files`; files have `name, bytes, sha256`. One file named `outcome.json` must bind the same identity and state, plus the same source digest and `targetMet: true` for a measured pass. Inventory and payload limits are enforced in the transport. No additional files in the receipt directory. A changed payload invalidates the whole result.

The installed adapter must independently check all domain-specific outputs before returning zero. On failure preserve the evidence, return nonzero and reconcile. Only the host creates a seal binding the measured inventory after successful validation. Both the writer and independent QC must refer to that exact result; QC reads the inventory and can inspect file pages. No operator ticket, prose or test scaffold is a substitute. Host tests with synthetic adapters are not a qualification of a real external machine.
