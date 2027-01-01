[日本語](README.ja.md)

# pi-micromanager

https://github.com/user-attachments/assets/ea372fb0-f8e0-4d68-813d-806ef163a5df

[Download the 42-second demo (MP4)](docs/images/roam-autofit.mp4) · Coding chat → parallel implementation → independent QC → Home AI summary. Captured in Pi Roam with GPT-6.1 Sol Low; idle time is shortened.

> See everything. Hear everything. Steer anything. Welcome to Cognitive Overload!

**Run a team of coding agents from one [Pi Roam](https://pi.dev/roam) conversation.** Give them a goal. A planner splits the work into steps, agents tackle independent steps in parallel, and a separate reviewer checks the results. Questions, approvals and the final report come back to the chat where you started.

[Install in Pi Roam](roam/README.md#install) · [Quick start](docs/QUICKSTART.md#launch-from-a-roam-conversation) · [Latest release](https://github.com/zkamiyama/pi-micromanager/releases/latest)

<p align="center">
  <img src="docs/images/roam-goal.png" width="31%" alt="New goal in Roam with a request for invoice previews and PDF downloads">
  <img src="docs/images/roam-approval.png" width="31%" alt="Home requests approval for an invoice change">
  <img src="docs/images/roam-dark-phone.png" width="31%" alt="A running agent checks the invoice data while dependent steps wait">
</p>

## From a request to a reviewed change

> Let customers preview and download invoices as PDFs. Add tests for both outputs.

1. In a Coding chat, ask Pi to build and run a multi-agent task graph in the current project. You can also choose **New goal** beside Send to select a repository and review the plan before running.
2. Keep working in chat. When an agent needs a decision, **Ask Home** for context, answer a question or review the proposed change. Reopen the card from **Goals**.
3. Choose **Open Task Graph** to see which steps depend on each other. Select a running step to read its output, send instructions or stop it.

In a project chat, the **YOLO** switch beside **DAG** shows the persistent project preference. Turn it on to delegate implementation, setup and verification through local commit and integration without stopping for each local Git approval. A matching chat folder needs no project name. If you already specified a multi-agent job, you can also ask to continue its named handoff with maximum parallelism. Parallelism alone is not a launch order. If Coding offers one concrete project and DAG, you can accept in your own words. [Coding interprets the request](docs/adr/0055-structured-order-intent.md); the host verifies the owner, quotes, destination and current turn without a reply grammar. Language decisions can be wrong. Turn off automatic start to review each plan. Independent QC is still required. Micromanager dispatch never publishes. Separate Git requests in ordinary chat follow the host and repository rules.

Ask Coding what happened to your last request in the same chat, even if no new graph appeared. It can check [launch records](docs/adr/0045-roam-execution-and-recovery.md#read-only-launch-diagnostics) without resending the order. For a rejected proposal, Coding can report the failed check, plan and step numbers where applicable, and how to correct it. In the original conversation, **Archive → Recent launch failures** shows up to four such failures from recent requests. Ask about a specific request ID to inspect Planner call timings and distinguish a local deadline from an SDK cancellation or error response. Earlier records can lack details. A missing acknowledgement does not mean the job failed.

An owner can update an existing request while Coding works. After the update is delivered, only the latest message from that person can supply a current instruction. [Private clarification answers](docs/adr/0031-clarification.md#private-owner-answers-are-not-public-evidence) accept full commit IDs and URLs without a content filter. Do not include credentials. The worker and its model receive the answer and private task history retains it.

The arrows show which steps must finish before others can start. If a quality check (QC) requests changes, the worker can revise the same step and submit it again, up to the retry limit.

An owner can set the [implementation attempt limit](docs/adr/0022-workspace-quality.md#project-attempt-limits-in-roam) in **Models → select a project → Implementation attempt limit**. Review the total per step, including the first attempt, and the corresponding QC and recovery limits. Saving affects future DAGs only. It neither grants a retry nor changes a paused DAG.

Swipe or press **←** or **→** to follow a running step. When it finishes or waits, the view follows the next connected step as it starts. **Fit graph** ends tracking.

![Focus stays on address wrapping through quality control, moves to the dependent test, then returns to the full graph](docs/images/roam-follow.gif)

*The goal form and Home card show Pi Roam components rendered in Chromium with sample data. The running graph uses a scripted model. The animation shows the built-in simulation.*

## Try it locally

With [Pi Roam running](roam/README.md#install), open the extracted release or source directory. Every owner of that Pi must be trusted to operate the whole workspace.

```sh
npm run roam:setup
npm run roam
```

Confirm the plugin directory during setup. Open **Micromanager** in Roam to try a read-only demo without model calls. On later starts, run only the second command.

For real work, [connect a Git repository and configure your models](docs/QUICKSTART.md#launch-from-a-roam-conversation). Every owner of the connected Pi can operate the entire workspace. Agents can change files. Micromanager uses your existing model accounts and does not bill you. Your model provider’s terms apply.

[Choose a launcher](roam/README.md#3-choose-a-launcher) for Roam, Studio or both. Roam-only mode runs the local engine without a Studio web server.

[Models and memory](roam/README.md#manage-the-workspace) · [Reference](docs/REFERENCE.md) · [Troubleshooting](docs/INSTALL.md#stop-restart-and-troubleshoot)

Local-owner implementation and QC workers can [search committed Git history](docs/VERIFYING.md#local-git-history) with `mm_git_history`. They can find the commit introducing a phrase, inspect its changed files and compare old versions without asking the owner to run Git. The shell still has no Git metadata. Historical content cannot replace current verification.

In managed local YOLO workflows, the [Architect sends technical fixes and a check](docs/adr/0030-cascade.md#repair-before-asking-the-owner) to the next eligible writer without stopping unrelated work. A technical objection goes to the final comparison. Ask the owner when no safe approach remains or a real decision, access or safety issue blocks progress. Existing stops, attempt limits, execution reconciliation and independent QC still apply. For supported Windows Job checks a [host resource agent](docs/VERIFYING.md#windows-job-resource-inspection) can independently verify current safety after interruption without replaying the job or claiming a successful exit.

Managed local YOLO graphs also share [technical recovery and controls](docs/adr/0030-cascade.md#shared-local-yolo-controls) between Coding and Studio. A cascade stop need not interrupt unrelated workers. In the original conversation, ask Coding to inspect the live choices, use a specific retry strategy, review a Supervisor proposal or resume eligible work. Once Home confirms a reply, Coding can handle a distinct follow-up question from that same active step during your turn. A repeated question, an unconfirmed delivery or a changed run does not carry that right forward. A paused graph never restarts just because a notification arrived.

With managed recovery enabled, the Supervisor screens a worker’s first missing-fact question before Home is notified. It can [cite the current criterion or the preceding failed check](docs/adr/0031-clarification.md#first-technical-reply-local-evidence-not-owner-delegation). This is not a human approval. In [managed local YOLO](docs/adr/0031-clarification.md#managed-local-fact-review), a writer or independent QC reviewer can also get a fixed read-only host observation, including Windows build tool identities, local dependency hints or Temp checks. The Supervisor can consult the Architect once on a technical blocker and screen distinct follow-ups within the same three-question limit. Access, changes to the goal and unresolved decisions still go to the owner. A [verified inconclusive review](docs/adr/0022-workspace-quality.md#supervisor-first-evidence-review-for-managed-durable-workflows) can go to the Supervisor once for a new investigation without pausing sibling jobs. This is not a QC pass.

## Project checks in Roam

Describe the result you need, including measurements, constraints and exclusions. For a single-project owner goal the planner can schedule setup, sandbox work and [local project checks](docs/VERIFYING.md) without a test registry or installed adapter. The implementer can prepare a missing check. QC must read the committed script and observed output; exit zero is not a pass.

A recorded project check failure sends that step back for correction within its existing limits. The same applies if the host can prove that the writer never issued the required check. Neither case passes the step. Independent steps can continue. If an input is missing, the worker can ask before checking. A lost or unverified job still stops scheduling: inspect it rather than repeating the operation.

An automatic stop blocks new work, not the recording of finished siblings. A proven missing check can settle as a non-pass without Start. After all runs are sealed, the owner's retry choices are available within the remaining budget. Choosing one does not start the graph. In the original Coding chat, the assistant lists the available retry choices and recommends one with reasons. You can inspect the terms before choosing. A single press on a numbered option above the message field or in the matching notification confirms your choice. Typing a number in chat does not.

**Local-owner builds inherit the host network and the service environment by default.** This includes access to local services, credentials in environment variables and dependency install hooks. Use a dedicated service account and remove secrets from its environment before connecting projects. [Build access and isolation](docs/adr/0056-local-owner-build-access.md) describes what changes for existing installations. Strict production remains offline.

**Only connect trusted projects to the Roam owner host.** Project checks run outside the ordinary worker sandbox with your OS account's privileges. Old installed-worker settings are not restrictions on new Roam goals. Read [the migration and trust model](docs/adr/0054-owner-project-checks.md) before upgrading. Standalone Studio without Roam and strict production do not acquire this execution path.
