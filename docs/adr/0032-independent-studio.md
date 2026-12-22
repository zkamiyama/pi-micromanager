# ADR 0032 — Studio owns its host and rendering

Studio is the single application. This decision supersedes the PI WEB entry point in ADRs 0020 and 0021. The previous plugin remains in [alpha.6](https://github.com/zkamiyama/pi-micromanager/tree/v0.1.0-alpha.6). Neither PI WEB distribution is required for install, build, runtime or CI. Studio still uses the Pi SDK and Pi Durable.

## Host boundary

Studio opens the secured control plane directly. It supplies a scoped Git workspace resolver, an execution policy, cancellation and state ownership. The HTTP server authenticates operations with a bearer token and keeps media outside the JSON conversation history. The build drops stale plugin output. There is no plugin manifest, compatibility matrix, hosted daemon or SDK capability negotiation.

Use a fresh, private Studio state directory when leaving the plugin. Keep the original checkout and data for historical inspection. Existing Studio owners should back up their own state before upgrading. The ledger still identifies pre-Durable runs. Never reinterpret them as new Durable work or copy private PI WEB databases into Studio.

## Shared rendering

[packages/renderer](../../packages/renderer) is a private npm workspace. The React conversation view imports its Markdown renderer. Home uses a classic script built from the same source. Both support GFM tables, lists and code. Only Home mounts local media and the on-demand Mermaid engine. Unfinished fences stay as code. Unknown markup stays inert. The host creates controls separately from model text. Permission scope, commands and owner decisions stay plain text.

The [source pin](../../packages/renderer/upstream.json) records the original MIT-licensed Markdown allowlist, fence parser and Mermaid engine. See [third-party notices](../../THIRD_PARTY_NOTICES.md). A different implementation, [agegr's MarkdownBody](https://github.com/agegr/pi-web/blob/5a4db4915f587ea4ef44096db04d315e17d58833/components/MarkdownBody.tsx), informed the use of image syntax for audio and video. Studio does not import either application.

Keep the source fork outside this project. For a fresh local fork use the following commands. If one already exists, start with the fetch.

```sh
git clone -o upstream https://github.com/jmfederico/pi-web.git ~/src/pi-web
git -C ~/src/pi-web fetch upstream --tags
npm run renderer:upstream -- ~/src/pi-web
```

The comparison verifies the tag and source blobs, then lists changes up to upstream/main. A deleted or moved file needs human review. To compare another revision, append its commit ID. Review the license, rendering changes and isolation tests before updating the pin. No upstream script is executed. Builds never fetch the fork.

## Home status panels

Home can choose up to six read-only panels in a single, closed OpenUI Lang block. For example, a reply about failed checks might include the following block after a short explanation.

```openui
root = Home([DAGProgress(), QCComparison()])
```

Studio uses the [OpenUI Lang Core](https://github.com/thesysdev/openui) parser and a local DOM renderer. The catalog also includes `ProjectOverview()`, `AgentActivity()`, `CostSummary()` and `ArtifactGallery(["artifacts/demo.webm"])`. The gallery accepts up to eight distinct media paths. Other arguments, actions, expressions, incomplete blocks and unknown components stay visible as code. Raw worker reports cannot create panels. **Home → Overview** uses the same renderer without sending a model request.

- **Scope.** Project overview compares mounted projects. Details use the project selected when the owner sent the question. A workflow update or follow-up limits status and cost data to the original project and workflow. Media paths are project-relative.
- **Status.** The time above the panels is the last Studio snapshot used for the view. **Refresh status** reads a new snapshot. Each project includes the latest 100 workflows plus pending Home workflows and up to 200 runs, prioritizing active runs. Retired steps and losing candidates are excluded. An open question counts once. Its waiting run is excluded from the running count in the inbox, overview and DAG. The **Important** filter keeps failed tool events visible across status changes. Implementation progress counts current QC passes on selected or uncontested steps after holds clear. This does not certify integration. Blocked counts include held steps and steps needing human input.
- **Costs.** **Load usage** queries recorded execution calls over the entire selected scope. Studio groups by provider and model. This table excludes Home and Planner calls and leaves incomplete totals blank with a dash. The project overview shows separate workspace-wide Home and Planner counts, including pending calls. A missing price leaves their total unknown. Individual workflow reports exclude these shared counts. Estimates can differ from the provider's invoice. Refresh costs separately with **Reload usage**.

## Media and trust

Pasting a file or choosing **Preview** opens a local preview outside Home’s conversation. The model cannot see it. Audio, video, GIF and AVIF stay local.

To share one PNG, JPEG or WebP image up to 2 MiB, choose **Attach to Home**, check the file name and destination in the composer, then send a message. **Detach** cancels the attachment. Attaching authorizes one submission attempt. If the reply is lost, the local preview stays available and sending the image again requires a fresh attachment. Changing project or model clears the selection. Studio offers this action only when the selected Pi model accepts image input.

The Home provider receives the original image, including embedded metadata, on that turn. Studio keeps the image bytes out of drafts, conversation history and subsequent requests. A separate Planner can receive Home’s written description. Provider retention policies still apply.

For an agent result, use Markdown such as `![Demo](artifacts/demo.webm)`. The owner clicks a separate button showing the originating project and path. Studio reads the current HEAD of that mounted project and shows the actual commit next to the preview. This can differ from the source of an older report. A preview confers no QC authority.

Only regular Git blobs inside `artifacts/` up to 16 MiB are eligible. Images support PNG, JPEG, GIF, WebP and AVIF. Media supports MP3, WAV, Ogg, MP4 and WebM subject to browser codec support. Each request reads the whole blob. The browser can seek inside it. No public file URL, network range endpoint, remote image fetch, uncommitted worktree access or persistent player session is provided. For larger or uncommitted files use the browser picker. Closing a preview releases its object URL.

## Acceptance

Run `npm run check`, `npm run test:studio` and the [local-owner gates](../LOCAL_OWNER_CI_ACCEPTANCE.md) from a clean checkout. The four-worker test uses the Studio server, local Git worktrees and Chromium with scripted model replies. The [owner expectation suite](0034-owner-expectations.md) compares Lean rules with production functions, SQLite records and live Chromium observations. Historical PI WEB receipts are not evidence for this build.
