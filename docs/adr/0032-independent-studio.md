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
- **Status.** The time above the panels is the last Studio snapshot used for the view. **Refresh status** reads a new snapshot. Each project includes the latest 100 workflows plus pending Home workflows and up to 200 runs, prioritizing active runs. Retired steps and losing candidates are excluded. Implementation progress counts current QC passes on selected or uncontested steps after holds clear. This does not certify integration. Blocked counts include held steps and steps needing human input.
- **Costs.** **Load usage** queries recorded execution calls over the entire selected scope. Studio groups by provider and model. It excludes Home and Planner calls and leaves incomplete totals blank with a dash. Estimates can differ from the provider's invoice. Refresh costs separately with **Reload usage**.

## Media and trust

Home's Preview button opens a user-selected file in the current browser. No upload or model attachment is made. For an agent result, use Markdown such as `![Demo](artifacts/demo.webm)`. The owner clicks a separate button showing the originating project and path. Studio reads the current HEAD of that mounted project and shows the actual commit next to the preview. This can differ from the source of an older report. A preview confers no QC authority.

Only regular Git blobs inside `artifacts/` up to 16 MiB are eligible. Images support PNG, JPEG, GIF, WebP and AVIF. Media supports MP3, WAV, Ogg, MP4 and WebM subject to browser codec support. Each request reads the whole blob. The browser can seek inside it. No public file URL, network range endpoint, remote image fetch, uncommitted worktree access or persistent player session is provided. For larger or uncommitted files use the browser picker. Closing a preview releases its object URL.

## Home attachments

Send up to four files totaling 16 MiB. Paste and drop queue files in the current tab by project. Sending stores them in the private Studio state database even if the model later fails. **Recent** shows the latest 100 in scope. The database accepts up to 256 MiB of original bytes. Removing an item prevents reuse. It cannot erase model history, provider copies or approved tasks.

Home and Planner receive up to 24,000 extracted characters shared between files. Pi vision models can receive images. Supported Google Gemini routes also offer original audio and video on the current request. Clear the native media checkbox to use local extraction. Files may contain private data and embedded instructions. Only send files you trust to the selected providers.

With `gpt-6.3-astra` on `openai` or `openai-codex`, enabling native media sends supported audio directly. Video stays in Studio. The model can request metadata and time ranges from the current attachments. Studio uses Python 3, ffprobe and ffmpeg to return selected frames and audio. Repeated reads can cover a whole short clip and incur additional API charges. Each read is limited to 30 seconds and 32 frames. Studio allows up to four follow-up requests, eight calls and 24 MiB of serialized results per invocation.

Back up durable state before upgrading from Pi 1.3. Pi 1.10 can migrate existing SQLite storage when opening it.

Native Pi Home can call `inspect_attachment` up to three times for additional text, PDF pages, video frames or audio windows. It can select only current attachment indices and offsets. File-reading turns use isolated sessions with the recent chat excerpt. An attached plan always requires owner review before launch. Check the editable requirements and use **Add excerpt to goal** to share relevant source text with the Supervisor, implementers and QC. They receive the approved text, without access to the attachment database.

On Linux or WSL install Python 3 for DOCX, XLSX and PPTX, Poppler for PDF text, FFmpeg for media conversion and Tesseract for image OCR. Use FFmpeg 7 or later for seekable MP4 input. Scanned PDFs need a text layer. UTF-8 text and source files work without these helpers.

```sh
sudo apt-get install python3 poppler-utils ffmpeg tesseract-ocr tesseract-ocr-jpn
```

Local video extraction samples up to three frames. Audio extraction measures levels for up to 60 seconds. For speech, install a trusted whisper.cpp executable at `/usr/local/bin/whisper-cli` and set `MM_WHISPER_MODEL` to a small local multilingual model file before starting Studio. Without this option the local audio reader cannot interpret words. Decoders run as the Studio user with resource limits. Keep them updated.

## Acceptance

Run `npm run check`, `npm run test:studio` and the [local-owner gates](../LOCAL_OWNER_CI_ACCEPTANCE.md) from a clean checkout. The four-worker test uses the Studio server, local Git worktrees and Chromium with scripted model replies. The Lean comparison imports the same admission predicates as Studio. It covers the existing decision model only. Historical PI WEB receipts are not evidence for this build.
