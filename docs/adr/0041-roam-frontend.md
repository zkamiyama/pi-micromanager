# 0041. Add an optional owner app to Pi Roam

Studio remains the sole execution host. The Micromanager app lets a trusted owner follow work from a second screen and respond to local Git requests. This extends [ADR 0032](0032-independent-studio.md) with a new frontend. The retired PI WEB plugin and its storage remain separate.

## Responsibilities

| Component | Owns |
|---|---|
| Studio | Workflow and scheduling revisions, Pi Durable runs, QC records, Home questions, permissions and the final decision |
| Roam | Sign-in, owner admission, app switcher, page lifecycle, connection and reactive state, theme, translations, accessible controls and confirmation sheets |
| Micromanager plugin | A view of tasks and dependencies, the exact request under review and a server connection to Studio |

Install from [the plugin folder](../../roam/README.md). Only the opt-in launcher creates the private Unix socket. This keeps Roam's Node 26 and SDK requirements out of the standalone install. No second scheduler, project database, browser token or copy of a transcript is needed. Both frontends can be open at once.

## Trust and data

Use one OS account per trust domain. The socket is available to processes running as that account. An owner of **any** Pi with this plugin running as that account can operate the entire connected Studio. The selection in Roam's Coding app has no bearing on Studio permissions. Use a dedicated Pi with trusted owners. An invited viewer, project administrator without owner status, agent or unauthenticated caller receives no dashboard. Roam checks this on the server and tracks revocation.

The web facet holds an owner-only remote object. Its server facet reads a fixed, versioned endpoint every three seconds while live, suppresses unchanged snapshots and refreshes after a decision. The desktop and phone use Roam's connection. Studio's HTTP access policy stays in effect. The bridge accepts no configurable URL, free-form API name, project path or executable. Its projection omits provider configuration, chat history, diagnostics and attachments. Task names, descriptions, criteria, run IDs, Git targets and QC references can still be sensitive. At 512 KiB the view omits whole workflows and indicates that the list is incomplete.

## Decisions and recovery

The view pins a command to the Studio instance, project, workflow, revision and scheduling generation. Local Git choices also bind the specific approval and, for a workspace, the Home question. The host checks the current view immediately before invoking an existing command. An approval token identifies a decision, it does not confer authority.

| Event | Required result |
|---|---|
| A workflow changes during review | Invalidate the old confirmation. No action on the new workflow. |
| A different Studio takes over the socket | Reject the previous instance's commands and discard the old review. |
| The connection goes away or permission is revoked | Withdraw owner data and stop offering actions. Never retry an uncertain command automatically. |
| A person pauses scheduling | Work in flight may finish. Eligible work may continue only after a deliberate resume. Existing holds remain. |
| A review cannot show its full scope | Keep the decision in Studio. No publication action is exposed. |
| A person opens the demo | Show simulated tasks and current QC. No agent control is enabled. |

Studio retains Home, planning, draft recovery, model and account settings, changes to the DAG, comparisons, publication and detailed evidence. This app does not turn an agent's approval request into a general Roam tool.

## Verification

The Studio tests use the real ledger, local Git and scripted model plans. The plugin tests use the public [Pi Roam testing APIs](https://github.com/earendil-works/pi/blob/main/apps/roam/docs/testing.md). The Linux CI job requires the Unix transport and an isolated Roam server with Chromium in desktop and phone viewports. It observes a Studio change, disconnect, replacement and reload, then checks that declining a real local Git request on a phone leaves the agent idle. These tests do not contact a paid model or test an external relay.

Run `npm run check` and `node --test tests/roam.required.mjs` from Studio. Follow the [plugin checks](../../roam/README.md#development) with Node 26. Keep the official [plugin contract](https://github.com/earendil-works/pi/blob/main/apps/roam/docs/plugins.md) and [app registration](https://github.com/earendil-works/pi/blob/main/apps/roam/docs/apps.md) as the integration points.
