# Local-owner Journal, YOLO and resource maintenance

> For the Roam workspace, read [ADR 0054](adr/0054-owner-project-checks.md) before upgrading. Scoped project checks trust repository code with the local account. The strict production and legacy PI WEB instructions below do not configure Roam project checks.

> Historical PI WEB instructions for alpha.6 and earlier. For the standalone application use [Studio installation](INSTALL.md) and [current acceptance](LOCAL_OWNER_CI_ACCEPTANCE.md).

This is the single-trusted-owner Windows/WSL product profile selected in [ADR-0020](adr/0020-local-owner-durable-product.md). It is not a multi-user or Internet-facing service profile. Software regression acceptance is in [CI-first acceptance](LOCAL_OWNER_CI_ACCEPTANCE.md); the particular operator WSL environment is verified separately after merge under #86.

## Opt in on a new state root

Keep the existing PI WEB service/state unchanged. Prepare a separate development PI WEB configuration and a fresh `PI_WEB_DATA_DIR` using the host's documented setup. Its Micromanager plugin data subdirectory must be private, owned, canonical, and empty on first local-owner activation. Do not delete/move an old state marker, copy an old production database into it, or attempt to switch an existing strict/native root by changing a flag.

Example host-owned plugin settings (replace the paths/model/repository with the owner's reviewed values):

```json
{
  "productionSecurity": {
    "mode": "local-owner",
    "projectRoots": ["/home/OWNER/projects/APP"],
    "models": [{"provider": "openai", "model": "gpt-6-luna"}],
    "publication": [{"repository": "OWNER/APP", "baseBranch": "main"}],
    "limits": {
      "maxConcurrentRuns": 4,
      "maxModelRequests": 60,
      "maxToolCalls": 200,
      "maxRunMs": 1800000
    },
    "maxCommandMs": 60000,
    "maxWorkspaceBytes": 536870912,
    "localRetention": {
      "maxBytes": 268435456,
      "maxAgeDays": 30,
      "autoReclaimWorktrees": true
    }
  }
}
```

Use PI WEB's existing authentication and local-only ingress; bind the gateway to `127.0.0.1`. Windows localhost forwarding and the effective WSL network configuration remain operator assumptions to verify, not settings changed by this plugin. The host/OS/account, Pi SDK and fixed Git publisher are trusted; worker code is not. The model authentication source remains controlled by Pi or the existing validated host-only `modelAuthFile` option. Never put token contents in settings examples, Workflows, Git, logs or CI.

Workflow/quick-launch configuration must select `runtime: "durable"` and `test.execution: "sandbox"`. Explicit external `allow` decisions implement YOLO only inside the host's exact repository/base allowlist. An example Workflow permission set is:

```json
{
  "permissions": {
    "default": "ask",
    "actions": {
      "git.commit": "allow",
      "git.push": "allow",
      "github.pr.create": "allow",
      "github.pr.merge": "allow",
      "deploy.production": "deny"
    }
  }
}
```

This does not skip QC, target validation, operation generations, GitHub checks or exact-SHA merge. Omit publication configuration and deny external actions for a no-publication workflow. Strict `mode: "production"` continues to require `ask`/`deny` for external changes. Neither profile installs unconfined worker tools or falls back to native sessions.

## Display language and short navigation label

Micromanager publishes the short **[μMng]** label to PI WEB's application and Workspace tab bars. The stable plugin/panel IDs are unchanged; **Orchestra**, Git, and other PI WEB-owned tabs are not renamed. Two bars can still appear because PI WEB supplies separate application and Workspace navigation scopes.

The Micromanager header offers **Auto (browser)**, **JPN**, and **ENG**. Initially **Auto** reads the browser's primary `navigator.languages` preference (or `navigator.language` as fallback): `ja` / `ja-*` selects Japanese; other languages select English. An explicit JPN/ENG choice is kept in the browser's local storage and takes precedence after reload; selecting Auto returns to browser detection. If storage is denied, the current tab retains a volatile choice and the next load returns to automatic selection. The preference belongs to the browser, not to Workflow state or the server.

Operator-facing Micromanager, Journal and Orchestra controls and status headings are localized without translating model output, filenames, task IDs, SHA values, JSON configuration keys, provider/model identifiers or permission values. PI WEB's own Files/Git/Terminal/navigation copy follows PI WEB's separate localization policy. Technical backend error details can remain in English for diagnosis. Language switching does not start a Run, change permissions or publish anything.

## Journal operations

PI WEB renders an application-level tab bar (including **Chat**) and a separate Workspace tool bar. Tools such as **Micromanager** may appear in both rows because the rows have different navigation scopes; these are not two running plugin instances. **JOURNAL** is an internal Micromanager view, not either PI WEB tool tab.

Choose an existing Workflow in the **Workflow** selector (use **Reload** to refresh), or click **Create/load demo DAG** for a simulation-only preview. Without a selected Workflow, clicking **JOURNAL** displays guidance instead of an empty view. No model Run or Autopilot start is necessary to browse a Journal.

Open **JOURNAL**, then **Load evidence-linked journal**. The **Local storage usage** section is available only under local-owner settings.

Select the current sealed QC Run, then a PNG/JPEG file and **Import local image**. The raw file limit is 180 KiB; dimensions are bounded to 4096 pixels per side. The image is an operator-supplied local annotation linked to that exact QC/source SHA, not evidence that a model captured it. No image is implicitly committed, published or sent to another model. The older tracked-Git screenshot capture remains a distinct operation.

**View local image** and **Read compressed activity** explicitly load verified local bytes. A Run's public projection contains bounded summaries/events, not hidden reasoning or native transcripts. It is compressed with Zstandard and limited to 128 KiB before compression. Images and detailed archives share the configured total capacity. The oldest eligible completed details are reclaimed on subsequent storage/maintenance passes; this is not an always-running hourly deletion service.

**Pin local artifact** protects the owning Workflow's local artifacts and owned resources. Unpinning releases that pin only; active/held/unsealed work and uncertain external/retirement operations remain protected. If every eligible byte is protected, new storage is refused rather than discarding protected data. Display pagination never limits safety checks.

For **Link Git ADR**, enter the public Workspace ID and an existing tracked `docs/adr/*.md` path. The host verifies a clean regular Git file and stores its exact commit/path. A recognized HTTPS GitHub origin produces an immutable browser link; other repositories retain the local path/commit reference. Journal never becomes the canonical ADR text or starts a separate commit/push/PR flow. Use ordinary reviewed Git development for the ADR itself.

## Maintenance receipts and recovery

Completed eligible workflows can receive one automatic maintenance pass. The Journal also offers **Run local maintenance** and **Refresh local Journal**. The initial response acknowledges a persistent operation ID, not successful deletion. Refresh observes `running`, `completed`, `blocked` or `uncertain`. Duplicate calls with the same request ID return the original receipt; a different payload under that ID is refused.

The public protocol is:

```text
auto.maintenance.run    { workflowId, requestId } -> operation receipt
auto.maintenance.status { operationId }          -> current receipt
auto.maintenance.preview { workflowId }         -> candidates and latest status
auto.worktree.retire.preview { workflowId, taskId } -> immutable preview
auto.worktree.retire.confirm { previewId }       -> operation receipt
```

An external Git command may outlive a peer connection, so never infer failure or success from a lost response. Read the same operation ID. Explicitly selecting a **new maintenance pass** after a completed/blocked pass does not discard underlying resource receipts or retry an uncertain deletion. Uncertain operations require inspection; there is no automated reset or replay endpoint.

Only newly recorded, controller-created Worktrees with original directory identity, sealed successful Runs, retained result refs, and no active/held/pinned/uncertain work are eligible. Dirty, untracked, ignored, aliased, submodule, locked and legacy-unproved checkouts are retained. Git removes the working copy without `--force`; branches and result commits are not removed. Human-created native sessions and user Worktrees are never swept.

Successful owned Durable DB reclamation requires actual Harness shutdown, verified archived public evidence, a successful persisted input, SQLite checkpoint/integrity and stable file identity. No-replay tombstones and minimal QC/external operation records survive. An expired archive without a prior successful retirement receipt cannot authorize destruction of the original DB. An interrupted delete remains unknown rather than being repeated or reported successful merely because a file disappeared.

Maintenance has a 120-second side-effect admission deadline, four concurrent operation slots, bounded inventories and per-command timeouts. It drains before state ownership is released. Logical counters, archive byte limits and per-process rlimits are not WSL-wide cgroup/disk quotas, a monetary spending cap or protection against a malicious same-UID process. Metadata/receipts have finite admission limits and are retained for safety; there is no unsafe automatic tombstone sweep.

## Post-merge WSL check

For the operator's exact Windows browser, disposable local-owner UI start/stop, observed WSL evidence, and remaining real-account acceptance, follow the [step-by-step WSL acceptance runbook](WSL_LOCAL_OWNER_ACCEPTANCE_RUNBOOK.md). It distinguishes previously passed 47/47 credential-free gates from untested live-profile qualification.

Use the exact merged commit and the credential-free commands in [CI-first acceptance](LOCAL_OWNER_CI_ACCEPTANCE.md) on a separate disposable checkout. Supply only the resulting counts, code, commit and environment metadata, not tokens or native databases. Record actual namespaces, localhost/auth assumptions and stop/restart behavior for the selected WSL installation. The remaining approved real-account/test-target check is separate from these faux-provider tests. No production deployment or data migration is performed by merging this implementation.
