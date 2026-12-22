# ADR 0021 — Standalone Studio for one local owner

Accepted for the experimental Studio entry point.

## Decision

Run a browser client and a loopback Fastify server as a standalone application. The client owns navigation, task selection, panels and active edits. For single-project work, [the local host stores drafts and launch requests across restarts](0039-standalone-restart.md). The server owns project selection, policy, credentials and execution. WebSocket notifications invalidate snapshots. Clients fetch current state after updates and poll to recover missed notifications.

[ADR 0032](0032-independent-studio.md) retires the PI WEB plugin. Studio supplies the local host directly and runs Pi Durable.

## Modes and recovery

- With no configuration, the server creates an in-memory simulation. Restarting the process discards it. The single-file HTML demo runs entirely in the browser and resets on reload.
- For real work, copy examples/studio.json outside the managed checkout. Use three separate absolute locations for the Studio installation, an existing Git checkout with a commit, and a fresh private state directory. Use Linux storage under WSL. Limit state directory access to the owner (0700). Keep credentials in the existing Pi environment. List authorized provider and model IDs in the configuration. The example does not authorize publication.
- Run one owner process. Keep its terminal URL private. The fragment carries an access token for that process. Do not expose the server through a proxy. Stop with Ctrl+C and relaunch with the same configuration to reopen stored state. Use the newly printed URL. There is no automatic migration from PI WEB. Never point two hosts at the same state or concurrently manage the same checkout.
- Start with a disposable repository. Follow the local-owner operation guide for worktrees and retention. Stopping scheduling leaves existing work in flight. Declining a pending operation does not undo previous work.

## Compatibility and evidence

Callers of auto.permission.decide must send workflowId with approvalId and decision. Missing or mismatched workflow identity fails before mutation. Deploy updated plugin and client together. Demo actions, permission prompts and draft inputs must stay scoped to the selected workflow and task.

Single-project Studio requires `expectedGeneration` for HTTP start and pause. A resume also sends the reviewed workflow revision. Quick launch requires `expectedProfileVersion` from the displayed profile. The host checks this against the normalized profile at reservation or against the original receipt on replay. An out-of-date confirmation cannot start work. Refresh and review the current settings.

A declined implementation keeps its DAG closed. In single-project Studio an owner cannot revise the rejected quick plan. Once all admitted runs have sealed and settlement is complete, the host marks that goal `needs_attention`. The owner may submit a separate goal. A normal pause keeps the original goal reservation.

The standalone QC diff uses the requested run’s sealed evidence and prepared QC transition. Later reviews of the same task do not change the commit displayed for that run. If the original evidence or managed worktree is unavailable, Studio refuses the request. The recent activity limit does not apply to exact run lookups.

Run npm run check before the following checks. Install Lean using the version in formal/lean-toolchain and install Playwright Chromium with its operating system dependencies.

```sh
elan toolchain install "$(cat formal/lean-toolchain)"
npm run test:lean
npx --no-install playwright install --with-deps --only-shell chromium
npm run test:studio
npm run test:ux
npm run demo:html
npm run test:preview
```

[Owner expectations](0034-owner-expectations.md) documents the Lean models, browser traces and assumptions. The host checks admission, scheduling and data retention separately from UI observations.

For behavior changes, first reproduce the failure in an API or browser test. Update the model and conformance examples when a rule changes. Run the checks above after implementing the change. Browser tests exercise a simulated QC intervention through release and a real temporary Git checkout through denial before model dispatch. Authenticated provider runs, publication, successful namespace isolation and qualification on the owner's WSL host require separate evidence.
