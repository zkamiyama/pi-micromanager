# Studio roadmap for hands-on supervision

Decision proposal, 21 December 2026. The baseline is [dcdce63](https://github.com/zkamiyama/pi-micromanager/tree/dcdce6383575d006f5dba56664ed698573e6bdb5). Linked pull requests are related work. Check their merge status before relying on them.

**An owner should be able to spot a decision across ten tasks, inspect the exact attempt, intervene and return to the same view.** Start with provider setup, role selection and that review loop. Keep Pi as the default runtime. Qualify Antigravity CLI (`agy`) separately for each role. Wait for evidence of unmet needs before adding more runtimes or executable plugins.

## What people value and where it breaks down

These are adoption hypotheses. A product manual establishes a capability. A user report identifies a use case or suggests a regression test. Neither establishes frequency, retention or the cause of a project's popularity. Stars, topic tags, a vendor's reach and model pricing would be poor measures of whether an owner can supervise work accurately.

| Evidence | Implication for Studio |
| --- | --- |
| [T3 Code](https://github.com/pingdotgg/t3code/blob/33c9e09a292f6c7b277a4822fd3b028decea4d26/README.md) brings existing agent logins, worktrees, diffs and mobile clients together. It already supports Pi. [One developer comparing Orca](https://qiita.com/hibiki_987kk/items/22239cd57eea6100dbdf) liked T3's continuous design-to-implementation chat and found side-by-side monitoring easier in Orca. | Reuse existing Pi credentials. Keep one task history across role changes. Preserve the graph and let the owner pin two attempts for comparison. A common timeline does not require sending the entire transcript to each worker. |
| [T3 workflows](https://github.com/pingdotgg/t3code/blob/33c9e09a292f6c7b277a4822fd3b028decea4d26/skills/t3-workflows/SKILL.md) persist step outputs, pause and wait for decisions. [T3 #20096](https://github.com/pingdotgg/t3code/discussions/20096) describes a parent's question disappearing behind busy children. [DSH #14694](https://github.com/deepseek-ai/deepseek-harness/discussions/14694) reports an idle session triggering a running-work warning. | Separate execution state from the need for a reply. Test both missed decisions and false alarms. Recovery must preserve the owner's last decision. |
| [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/README.md) ships a quick npm entry point and an extensible Cordis architecture. It warns about incompatible changes. [A user reports broken plugins after upgrades](https://github.com/deepseek-ai/deepseek-harness/discussions/5497). | Offer a guided first run and versioned, inspectable presets. The [Cordis paper](https://arxiv.org/abs/2608.25512) motivates explicit dependencies and cleanup. Removing a plugin cannot undo an external publication. |
| [Shiguredo's account](https://voluntas.ghost.io/deepseek-harness-fork/) combines a fork, Japanese UI changes, a hosted model plan and repeated review. [DSH #520](https://github.com/deepseek-ai/deepseek-harness/discussions/520) describes anxiety about API bills. | Let owners tailor role defaults and see usage. Changing the harness, model, plan and review procedure together leaves the source of savings uncertain. Compare verified work per cost before routing automatically. |
| [ParallelPilot](https://arxiv.org/abs/2609.33113) studied planning and monitoring with 16 participants in short tasks. [Vibetrace](https://arxiv.org/abs/2611.04466) explores correcting OpenCode runs from an execution trace. [Microsoft's correction guideline](https://www.microsoft.com/en-us/haxtoolkit/guideline/support-efficient-correction/) calls for easy repair. | Prototype direct navigation from alert to evidence to correction. Measure resumed work on long tasks locally. These studies do not predict Studio's throughput. |

## The first five minutes and the next interruption

[Home, Inbox, Now and Next](../README.md#multi-project-studio) already exist. The [current Inbox](../studio/workspace.js) lists pending approvals, takes the first failed or held task per workflow and also checks status text. It can miss a second blocked sibling. Extend that view.

1. **Connect.** Show available Pi providers and what each requires. Separate installed, owner-allowed, credential present and successfully tested. A paid test needs an explicit action. Give an unavailable model a reason and a next step. Preserve the offline demo and manual planning route.
2. **Preview.** Show destination, role, runtime, provider, model, permissions and budget in a compact summary. Reveal overrides on demand. Label inherited settings and show what will change before Start. [Existing workflows keep their frozen profile](adr/0022-workspace-quality.md). Show the effective settings for an old attempt even after defaults change.
3. **Monitor.** Put actionable items first. Show “2 running · 1 needs you” when both are true. Give each question, approval and hold a stable identity. Keep sibling decisions visible. Collapse repeated progress updates for the same item. Separate warnings from blocking decisions.
4. **Inspect and act.** Open the selected attempt with the proposed diff, base and head, failing criterion, cited lines and test result together. Show what **Now** will interrupt and where **Next** will queue. Display receipt, pending or failure after the action. Disable stale decisions and preserve the exact reviewed revision. Never approve multiple changes through “mark read”.
5. **Return.** Restore keyboard focus, filter, graph position and selected task. Announce the changed decision once to screen readers. Support narrow screens, reduced motion and state labels that work without color. Keep private reasoning, provider secrets and unbounded logs out of the inspector.

## Provider and runtime decisions

[Pi 1.10.0 is pinned here](../package.json). Consult its installed registry and [owner role profiles](../studio/profiles.mjs) at runtime. The [latest Pi provider](https://docs.pi.dev/latest/providers) and [subscription](https://docs.pi.dev/latest/subscriptions) pages can describe newer builds.

| Owner intent | Route | Constraint |
| --- | --- | --- |
| Use ChatGPT-backed Codex models, Claude, OpenCode Zen or Go | Start with Pi's `openai-codex`, `anthropic`, `opencode` or `opencode-go` provider where enabled. | Each runs the Pi tool loop. Native CLI histories, plugins and billing terms remain separate. [Anthropic](https://support.claude.com/en/articles/13189465-log-in-to-your-claude-account) warns that third-party usage may draw on extra credits. |
| Connect a provider | Offer the methods supported by the installed Pi build. Keep credentials in owner-controlled Pi storage. | Preserve the [local owner boundary](adr/0021-standalone-studio.md). Avoid returning saved keys to the UI. Exclude credentials from snapshots, traces, URLs and analytics. Cancelled login must preserve prior access. |
| Plan with agy | Review [#157](https://github.com/zkamiyama/pi-micromanager/pull/157), [headless events](https://antigravity.google/docs/cli/headless) and [agent configuration](https://antigravity.google/docs/subagents/?app=cli). | A tool-free preview can propose tasks. It cannot authorize work. Test a real authenticated CLI before claiming compatibility. |
| Implement with agy | Admit bounded proposals through host-controlled edits, tests and approval gates. | Verify the exact worktree and input revision. Reject unauthorized paths, late replies and edits after a hold. Preserve the failing-test requirement where configured. Do not give an external CLI blanket write permission. |
| Review with agy | Use a fresh read-only review with scoped evidence and independent criteria. | Withhold the previous verdict. Check citations against the delivered diff and code. Pause on incomplete evidence or unsupported capabilities. A model's success message cannot replace [host checks](adr/0022-workspace-quality.md). |

Test each role with a fake transport, then an authorized disposable workspace. Exercise cancellation, restart, malformed output and insufficient permissions. Treat unknown usage as unknown. If a role fails qualification, leave it unavailable and let the owner choose another route explicitly.

## Review order

1. **Protect the current run.** Verify launch replay [#121](https://github.com/zkamiyama/pi-micromanager/pull/121), an inconclusive QC pause [#130](https://github.com/zkamiyama/pi-micromanager/pull/130) and sandbox checks on restart [#146](https://github.com/zkamiyama/pi-micromanager/pull/146). Test changing settings while a decision is pending.
2. **Connect and choose.** Review Pi credential handling separately from provider discovery and role selection. A configured credential alone cannot authorize a role. A project override must never widen the owner's allowlist.
3. **Qualify agy one role at a time.** Test planning before implementation and then independent review. Repeat the same intervention tests across runtimes. A read-only QC worker should fail qualification if it can write even when no write happened during the test.
4. **Check the whole interaction.** Review attention cues, evidence, correction and recovery together before enabling cost-based suggestions. Use the [autonomy review](https://github.com/zkamiyama/pi-micromanager/pull/142) to track unresolved prerequisites.

## Disposition of all 40 proposals

**Now** covers the first usable supervision loop. **Next** depends on the named evidence or prerequisite. **Trial** requires a measured benefit before rollout. **Defer** requires a new use case or trust boundary. **Fold** removes a separate project by combining it with existing work. These decisions specify review order. Release dates depend on qualification.

### Daily use

| ID | Decision | First acceptance check or reason to wait |
| --- | --- | --- |
| UX-01 Environment check | Now | Extend [doctor](../scripts/doctor.mjs). Identify missing sandbox, model or login without launching a paid task. |
| UX-02 Setup wizard | Now | Pair provider selection with authentication and one role preview. A cancelled login leaves other providers intact. |
| UX-03 Draft persistence | Next | Restore a scoped draft after reload. Require explicit retention and deletion controls. Never replay Start. |
| UX-04 Cross-project search | Next | Search authorized task titles, decisions and evidence. A result opens its exact attempt. Exclude secrets and other workspaces. |
| UX-05 Overview | Now | Preserve a visible parent question while children run. Show both blocked siblings and one-click access to the graph. |
| UX-06 Inbox | Now | Group notifications, preserve every separate approval and reject stale actions. Check [#126](https://github.com/zkamiyama/pi-micromanager/pull/126). |
| UX-07 Diff and proof | Now | Opening an earlier attempt after a new commit still shows the earlier diff and cited lines. Check [#133](https://github.com/zkamiyama/pi-micromanager/pull/133) and [#125](https://github.com/zkamiyama/pi-micromanager/pull/125). |
| UX-08 Cost | Next | Follow the [usage work in #156](https://github.com/zkamiyama/pi-micromanager/pull/156). Label missing prices, estimates, retries and uncovered CLI usage separately. |
| UX-09 Template chooser | Fold | Share PL-06's preview. Show resolved commands and permissions before importing. |
| UX-10 Practice task | Now | Extend the [offline demo](INSTALL.md#open-the-offline-demo) with a held task and a deliberately stale approval. Distinguish simulation from live runs. |

### Runtimes and model selection

| ID | Decision | First acceptance check or reason to wait |
| --- | --- | --- |
| HA-01 Adapter contract | Now | Define only the capabilities Pi and agy need for plan, implementation and review. Test failure handling for each. |
| HA-02 Pi extraction | Fold | Keep [Durable](../src/runtime/durable-runner.ts) intact. Extract a shared interface only where a second role implementation uses it. |
| HA-03 Detection | Now | Read Pi's registry and validate configured CLI paths. Avoid probing arbitrary executables in a checkout. |
| HA-04 Capabilities | Now | Refuse a selection that cannot enforce required read, write, cancellation or evidence limits. Explain why. |
| HA-05 Handoff | Next | Carry goals, revision, failed checks and next action across eligible roles. Keep QC separate as in [#139](https://github.com/zkamiyama/pi-micromanager/pull/139). |
| HA-06 Codex CLI | Defer | Use Pi for model access. Revisit for a reproducible need such as native thread resumption. |
| HA-07 Claude Code CLI | Defer | Use Pi for Claude. Require a native workflow need and documented authentication terms. |
| HA-08 ACP | Trial | Test cancellation, tool permissions and transcript boundaries against two clients before exposing the option. |
| HA-09 Role selector | Now | Display the effective runtime and model before Start. Changing a future default leaves a running review unchanged. |
| HA-10 T3 connection | Trial | Try a read-only status link. T3 already drives Pi. Avoid competing writers to a session. |

### Customization

| ID | Decision | First acceptance check or reason to wait |
| --- | --- | --- |
| PL-01 Manifest | Fold | Use PL-06's versioned schema. Reject unknown executable fields. |
| PL-02 Permissions | Now | Apply existing owner policy to every preset and runtime. Importing a preset cannot expand scope. |
| PL-03 Lifecycle | Defer | Wait for a proven need for executable extensions and tested cleanup of subscriptions and jobs. |
| PL-04 Compatibility | Next | Reject an incompatible preset before mutation and identify the unsupported field. |
| PL-05 Pin and restore | Next | Pin the chosen version per run. Restore future defaults without changing past decisions. |
| PL-06 Workflow format | Next | Start with local, declarative profiles. Preview the resolved changes and test a round trip. |
| PL-07 Verification plugins | Fold | Extend [host checks](../src/runtime/quality-checks.ts) behind existing policy. A preset cannot waive a failed test. |
| PL-08 Recovery plugins | Defer | Compare bounded recovery strategies under AU-10 before allowing third-party execution. |
| PL-09 Notifications | Fold | Build deduplication and redaction into UX-06 first. External delivery needs a separate opt-in. |
| PL-10 Catalog | Next | Ship reviewed examples with the repository after compatibility tests. Revisit a marketplace only after provenance and revocation work. |

### Autonomy

| ID | Decision | First acceptance check or reason to wait |
| --- | --- | --- |
| AU-01 Difficulty estimate | Trial | Estimate from task features before execution. Check calibration on held-out projects against a fixed baseline. |
| AU-02 Model history | Next | Count all admitted attempts with task type and profile version. Keep missing results visible as in [#151](https://github.com/zkamiyama/pi-micromanager/pull/151). |
| AU-03 Routing | Trial | Evaluate [RouteLLM](https://arxiv.org/abs/2406.18665)-style suggestions in shadow mode. Compare with owner choices on identical tasks. |
| AU-04 Escalation | Trial | Compare a bounded [model cascade](https://arxiv.org/abs/2305.05176) with a fixed model. Never retry a policy denial or silently change billing source. |
| AU-05 Failure memory | Next | Save scoped failure class, evidence, revision and expiry. Recheck validity before reuse. |
| AU-06 Recovery memory | Trial | Compare [Reflexion](https://arxiv.org/abs/2303.11366)-inspired hints against no hints. Remove stale advice and isolate independent review. |
| AU-07 Project memory | Defer | Require owner editing, provenance, deletion and evidence that scoped search is insufficient. |
| AU-08 Session forks | Trial | Fork into a fresh worktree at a known revision. Never inherit approvals or replay external writes. |
| AU-09 Parallel solutions | Defer | Wait for reliable cost coverage and independent tests. [Passing patches can still differ in behavior](https://arxiv.org/abs/2503.15223v2). |
| AU-10 Evaluation | Now | Baseline intervention accuracy and independently verified outcomes. Add a dashboard only after the counts reconcile. |

**Other surface requests.** Keep mobile control behind pairing, revocation and revision-bound approval tests. Start with redacted read-only updates. Defer embedded browsers and terminals until observed task switches justify the extra permissions. Keep voice input optional and text-to-speech last.

## How to decide whether the changes helped

Run a counterbalanced comparison with the baseline. Give each participant equivalent tasks in a different order, with fresh worktrees and the same resource limits. Record sample size, missing outcomes, median and slowest times. Collect event timings with consent and no prompt text.

| Scenario | Measure | Reject the change if |
| --- | --- | --- |
| Connect a permitted model, preview a practice task, find its first test result | Setup completion, time to first evidence, unexpected charges. Separate preinstalled and clean hosts. | A secret appears in the journal, the wrong account is charged or a simulation looks live. |
| Interleave a running child, two holds, one stale approval and an idle notification | Time to first correct intervention, missed decisions, false alarms, wrong-target actions and focus restoration with keyboard only | An approval reaches a different attempt, a held task resumes unasked or a second blocker disappears. |
| Resume after restart, switch the next role and inspect the old review | Time to recover context and correctness of the displayed revision, role and evidence | A prior decision changes or a write repeats. Include the [batch recovery scenario](https://github.com/zkamiyama/pi-micromanager/pull/145). |
| Compare Pi and agy on matched tasks | Verified successes per admitted task, false completions, independent regressions, recovery time, interventions and total priced cost per verified success | Lower intervention counts hide misses or weaker verification. Suppress cost comparisons when coverage differs or no task passes. |

Use [#154](https://github.com/zkamiyama/pi-micromanager/pull/154) and [#155](https://github.com/zkamiyama/pi-micromanager/pull/155) for matched recovery trials when available. Browser studies must measure operator behavior separately. Treat five minutes to first evidence, ten seconds to find a decision and thirty seconds to resume as hypotheses. Establish baselines before setting savings or retention targets. Measure optional seven-day return separately from task quality.
