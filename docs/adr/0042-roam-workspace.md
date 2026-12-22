# 0042. Operate the workspace from Pi Roam

[ADR 0041](0041-roam-frontend.md) established a read model and a small set of owner decisions. Version 1.2 extends this boundary to the [workspace operations](../../roam/README.md#manage-the-workspace). Studio remains the only engine.

## Entry points and scope

- Coding uses the public composer extension and the answer footer. The footer keeps the built-in actions. Its replacement can conflict with another replacement of the same token. The app entry point remains available independently.
- The owner chooses exactly what text to transfer. A chat send, plugin reload, reconnection or app switch cannot launch work. Session agents have no access to the owner remote.
- One app provides a cross-project overview and a selected DAG. A page hold follows an outstanding launch while the person uses another app. It presents in-page notifications on an open Roam page. It does not send an external notification.
- The workspace configuration defines the available model identities. Roam only saves role indexes through Studio's revision checks. The server keeps provider credentials, account sign-in, private policy and test commands.

### Step controls

The composer contributes a control next to Send. Roam owns the attachment picker, sheet navigation and answer actions. The owner can launch a goal over Coding without switching apps. Selecting a step opens a full-screen Elanor dialog on Roam's sheet history. The graph stays mounted so closing the dialog preserves the view.

The graph matches steps by ID and connections by their endpoints within one workflow. A change to the dependency graph triggers motion unless the device requests reduced motion. Activity updates can resize a card without replaying that transition.

Workspace API version 3 adds `node.info` and `node.act` for owners of a multi-project host, including workspaces with one configured project. The selected step can expose 24 recent runs, 40 activity entries from the latest four runs and 40 filenames from a sealed QC commit. The response excludes raw patches, session IDs, private prompts and tool payloads.

The host checks the workflow revision and scheduling generation again on each action. A live command binds to one run, session and model through an opaque target. A changed target invalidates the draft. An explicit retry of the same instruction after an uncertain response reuses the request ID. A reconnect never submits a command.

Investigation requests use the workflow transition checks. Home supplies the available decisions. For decisions that depend on a synthesis, Studio checks the sealed report against the evidence for the same run and supplies its full summary. If the required text cannot be shown, the action is unavailable.

### Live activity and Home updates

Dashboard version 4 includes short step requirements, active run counts and QC eligibility. A separate owner-only Roam hold subscribes to the selected DAG through the private socket. Studio coalesces worker events for 220 ms and rechecks idle streams every three seconds. The streamed data is bound to the Studio instance, project, workflow, revision and scheduling generation. A disconnected stream withdraws its data and never sends a command.

Studio limits each update to 128 KiB, 32 runs and three entries per run. Only filtered public text and recognized tool names are eligible. The current partial replaces the previous partial. Pi Durable can combine the final text fragment with the commit, so the completed entry uses the assistant's committed text blocks. User messages, hidden reasoning, tool arguments and tool results are excluded. The feed cannot grant approval or establish a QC verdict.

Home updates follow the saved launch preference. The goal sheet discloses the recipient and possible charges. A review can withdraw consent. Missing consent leaves updates off. Only the Studio client requests the automatic explanation.

### New goal and chat

As of 1.2.1, Studio marks every Roam goal submission as a planning request. The host sets the intent separately from the original text and includes it in the durable request claim. A separate Home model summarizes context for Planner. Only regular Home chat asks it whether to delegate. The planner proposes a fresh DAG within the reviewed scope. An empty proposal leaves the draft available and starts no work.

## Permissions and recovery

The local bridge accepts only named workspace operations and checks the Studio instance before dispatch. The workspace server validates the fields for each operation. Memory and evidence are fetched only on demand, outside the live dashboard. All owners of the connected Pi can now read all project notes and search execution evidence, change models and start paid work. Enable this only for a private trusted account.

| Action | Required result |
|---|---|
| Send a scoped goal | Bind the project, routing, reviewed memory and any evidence. Reject plans for another project. |
| Plan and run | Reuse Home's preference revision and committed request ID. Automatic startup still requires the exact Git permissions and respects holds. |
| Review first | Keep a short-lived plan on the server. The owner can edit steps. Check the ticket, destination, routing and execution profile at launch. |
| Lose the acknowledgement | Look up the original request. A missing, interrupted or incomplete receipt cannot announce a successful launch. Never resubmit on reconnect. |
| Review a DAG change | Bind the displayed diff to project, workflow, revision, scheduling generation and a one-use Studio approval. Preserve paused scheduling. |
| Change models or notes | Check revisions and reject conflicts. Never copy provider authentication into a page slot. |

Home's durable SQLite claim and the per-project ledgers remain authoritative. The latest request ID survives a browser restart. Draft texts and preview tickets are excluded from durable Roam storage. Manual reviews are process-local. The launch tracker caches at most 128 recent jobs and accepts at most six in flight.

## Verification

The same Lean models cover the underlying Home launch claim, role policy, memory, evidence and launch receipts. Studio's browser and Roam now use the same receipt validator. The contracts job compares Roam outcomes against the generated cases. The real Roam browser tests exercise the running host, owner sign-in, a two-repository workspace and a scripted planner. They do not establish live provider or external relay behavior.
