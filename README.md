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

In a project chat, the **YOLO** switch beside **DAG** shows the persistent project preference. Turn it on to automatically approve local commits and integration for new graphs. A matching chat folder needs no project name. If you already specified a multi-agent job, you can also ask to continue its named handoff with maximum parallelism. Parallelism alone is not a launch order. If Coding offers one concrete project and DAG, you can simply accept the proposal. Independent QC is still required. Micromanager dispatch never publishes. Separate Git requests in ordinary chat follow the host and repository rules.

Ask Coding what happened to your last request in the same chat, even if no new graph appeared. It can check [launch records](docs/adr/0045-roam-execution-and-recovery.md#read-only-launch-diagnostics) without resending the order. For a rejected proposal, Coding can report the failed check, plan and step numbers where applicable, and how to correct it. In the original conversation, **Archive → Recent launch failures** shows up to four such failures from recent requests. Earlier records can lack details. A missing acknowledgement does not mean the job failed.

The arrows show which steps must finish before others can start. If a quality check (QC) requests changes, the worker can revise the same step and submit it again, up to the retry limit.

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

For technical questions, a worker can receive a [source-bound reply](docs/adr/0031-clarification.md#first-technical-reply-local-evidence-not-owner-delegation) from the current criterion or the preceding failed check. This is not a human approval. The [trusted Stage C CPU check](docs/adr/0050-local-windows-trust.md#separate-stage-c-cpu-contract) has a separate Windows evidence path; YOLO does not grant access to it.
For new `aspirin3d` plans the host requires [verification lanes](docs/adr/0050-local-windows-trust.md#mandatory-verification-lanes-for-new-aspirin3d-graphs). Independent work can proceed while the monitored GPU comparison waits. Unavailable profiles, ambiguous execution and missing evidence do not count as success.

With managed recovery enabled, the Supervisor screens a first missing-fact question before Home is notified. A [verified inconclusive review](docs/adr/0022-workspace-quality.md#supervisor-first-evidence-review-for-managed-durable-workflows) can go to the Supervisor once for a new investigation without pausing sibling jobs. This is not a QC pass. Trusted local Windows checks queue before reservation; a missing CPU result is not a request for manual transfer.
