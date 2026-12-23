# Micromanager

Create goals, edit workflows, assign models and use Home memory in Pi Roam. Roam is the primary interface. The local Studio service runs the agents. You can leave the legacy Studio web UI closed.

See the [illustrated quick start](../docs/QUICKSTART.md#launch-from-a-roam-conversation) to try the workflow. Micromanager defaults to English. Choose **日本語** explicitly in Roam’s language settings for Japanese. Returning to automatic language selection restores English in Micromanager. Studio has a separate **EN / JA** selector.

## Install

Run Pi Roam and Studio as the same trusted Linux user on the same machine or inside the same WSL distribution. Use a private Pi whose **every owner** may control the entire Studio workspace. A Roam workspace or project selection does not restrict this dashboard. Only install trusted plugins. A server plugin runs with your operating system account's authority.

Use a Pi Roam 1.11.0 server and its `pi-roam` command. Extract the [built release ZIP](https://github.com/zkamiyama/pi-micromanager/releases/latest) and run `OPENUI_TELEMETRY_DISABLED=1 npm ci` once in its root to install Studio's dependencies. For a source checkout, also [build Studio](../docs/INSTALL.md#run-studio-locally).

Start Pi Roam, then run the following command from the extracted directory. Keep the directory where it is. Roam links to the source folder.

```sh
pi-roam plugin install "$PWD/roam"
```

Check the folder and approve the install. If you run several Pis, use `--pi <name>` for the intended one. The plugin has no runtime npm dependencies of its own. Roam supplies the UI and the SDK. You only need to install the plugin's development dependencies to change or test it.

When upgrading, stop Studio, point the installed plugin at the new release folder using Roam’s Plugins page, and apply the change. Upgrade the host and plugin together.

## Try the demo

From the Studio root, run `npm run studio:roam` without a configuration. Keep its terminal open and the Studio URL private. Choose **Micromanager** in Roam's app switcher. The demo shows a simulated workflow. It cannot launch agents or approve work.

## Follow real work

Stop the demo or your existing Studio before restarting it with the same [configuration](../docs/INSTALL.md#start-a-live-workspace).

```sh
npm run studio:roam -- /absolute/path/to/workspace.json
```

Keep this process running. All the following workspace operations work in Roam without opening a Studio browser tab. Use a configuration with `projects`, even for one repository. The older `project` mode supports monitoring and local decisions only.

## Start a goal

1. In Coding, use the branching arrow beside Send to open **New goal** over the chat. The **+** button still attaches files. To start from a response, choose the same arrow under the answer. Review the text and choose **Use as goal** or **Append**. You can also start from Micromanager. An explicit request to run a task graph now can start work from Coding when automatic starts are enabled. For a plan you want to review, use **New goal** and select **Review Task Graph before running**.
2. Select the project explicitly. The first project is selected initially. **All projects** lets Home route to multiple projects and propose new ones if configured. Check which models and notes will receive your request. Only the text you choose and the displayed Home context are submitted. This does not copy a Coding session or its attachments.
3. **Plan and run** requests a new Task Graph, even for a direct instruction such as “Fix the bug now.” If you configured a separate Home model, it summarizes the request for Planner. The host validates the plan before scheduling it. Fresh workspaces allow automatic starts. Existing manual settings still require review. To review once, select **Review Task Graph before running**, then **Generate Task Graph**. Edit the generated steps and prerequisites, then select **Run Task Graph** or cancel.
4. **Automatic Home updates** inherits your Studio preference. Clear it before submitting or starting a reviewed plan to opt out. The service can send the displayed model your request excerpt, goal, decisions, evidence and results for a completion report even when the Studio web UI is closed. Reading the live graph in Roam does not request explanations.
5. Continue using Roam while the indicator shows progress. Select **Open Task Graph** on the in-app notification to follow a started workflow. Each destination has its own link. If Planner returns no tasks, no work starts. If the original draft is still available, choose **Revise goal** to clarify it. After a reload, **Back to goal editor** returns to the current draft.

### How Coding starts work

Coding decides whether you want to run the graph now. For example, asking it to combine two results after both steps finish can start a graph immediately. Asking it to wait for your approval before starting should leave the graph unstarted.

For an automatic start, the plugin checks that Coding quoted words from your latest message. Home receives that message's text, plus any context Coding supplies to resolve references. If the combined goal exceeds 3,000 UTF-16 units, use **New goal** to shorten it. The model can misinterpret a request even with an exact quote. Disable automatic starts if you want to review every graph. Git approvals stay separate.

## Check the result

When the workflow is complete, choose **View results** in the original chat for the verified local commits. You can do this even with automatic Home updates turned off. To see files, open the Task Graph and select the step. Its latest QC shows the review summary, commit and changed file names. A missing file list means the list could not be loaded. A passing QC count alone does not establish completion.

## Manage a goal in its original chat

Launch from an existing Coding conversation to receive one live Home card there. Each destination shows its own progress, active steps, QC count and pending decisions. Use **Goals** below the composer to find the card again in a long conversation. **Open Task Graph** takes you to the graph when you need a closer look.

- **Review a request.** Check what the worker wants to change, the target and the acceptance criteria. Confirm an approval or rejection, answer a worker's question, or choose an available recovery action. Pause new work from the card. A completion report appears after Studio verifies the results.
- **Ask Home.** Open the discussion on a request and send a question to the displayed model. Home receives the question, recent discussion and case context. Advice never approves work. A normal Coding message stays in Coding. Reading the card and receiving notifications do not call a model.
- **Check Inbox.** The owner who launched the goal also gets a personal Roam request for each outstanding item. Use the form inside it to respond. The Inbox menu's **Decline** dismisses only the reminder. Responding through the card, Inbox or Studio updates all three views. A changed request needs a new review.
- **Return later.** Keep a signed-in Roam page open for live updates. Reopening it checks for outstanding work. Roam shows in-app notices without sending an OS push notification. The separate **Automatic Home updates** preference controls automated model explanations.

If you start from Coding before a conversation exists, use **Goals** on that start screen and **Inbox**. A goal created directly in Micromanager has no originating chat. A goal never attaches itself to whichever conversation you open next.

## Manage the workspace

On a narrow screen, **Overview**, **New goal** and **Memory & search** appear as **All**, **Goal** and **Memory**.

- **Overview** lists workflows across projects with scheduling status, pending decisions and QC counts. Select a workflow to see its steps.
- **Task Graph** shows dependencies and current QC. Choose **Edit Task Graph** to add, remove, replace or reconnect eligible future steps. Select **Preview changes** to compare the old and new steps, then **Apply changes**. An intervening edit or scheduling change invalidates the preview.
- **Models** assigns Home, Planner, Implementer, QC, Architect and Supervisor. Select workspace defaults or an individual project. Use the configured Studio model catalog. Provider accounts and credentials remain on the host. A Roam chat model and a Studio role model can differ. Changes apply to future uses. Existing workflows keep their configured execution profiles.
- **Memory & search** manages the same notes as Home. Edit, pin, forget or preview matching notes privately. Search execution evidence across all projects. Review the excerpt and attach it to one goal. Attached evidence can include information from another project. Check the destination before sending.
- Pause prevents new scheduling. Work already running continues. Resume may run every eligible step. It does not clear a hold. During an automatic stop, wait for active runs to finish before resuming. An unresolved evidence check or a request for manual reconciliation also disables Resume.
- Read the task, operation, run and target before approving. A commit decision authorizes the implementation attempt. Integration approves a specific change into the stated target. Declining can block dependent work. Publication and decisions that cannot be fully reviewed here stay in Studio.
- If a decision is out of date, check the latest view and confirm again. If delivery is uncertain, check Studio before taking further action. Reopening the app never repeats a command.
- Use Studio for comparisons, provider sign-in, detailed logs, publication and diagnostics.

## Follow running steps

On the graph, swipe left or press **→** to focus the next running step. Swipe right or press **←** to go back. You can also use the chevrons beside **Fit graph**. For keyboard navigation, Tab into the graph or point at it with no text field selected. While you edit text, the arrow keys move the caret, even when the pointer is over the graph.

The graph centers the card and enlarges it while keeping its proportions and the original text size. Live activity appears above the step description. Scroll inside the card to read longer output.

With multiple active steps, the counter shows your position. Navigation wraps around, includes running QC and skips steps waiting for a decision.

Once you focus a step, the graph follows that branch. If the step finishes or waits, its card stays centered until the next connected step starts. QC on the same step keeps the card in place. When several connected steps are running, the nearest one wins, with ties resolved in graph order. Unrelated work never takes focus. When the branch ends, the graph returns to the full view.

![The invoice worker centered in the graph with its live output above the requirements and adjacent steps dimmed](../docs/images/roam-focused.png)

Choose **Fit graph** (the diagonal arrows) or press **Esc** while focused to stop following and see the whole workflow. Tapping the enlarged card or pressing **Enter** opens the step details. Focusing a step leaves the agent running.

## Intervene in a step

Follow dependencies from left to right on a wide screen or from top to bottom on a narrow screen. Step numbers follow the plan order. Each active card can show the model, attempt, QC round, tool activity and the latest public text as it arrives. The graph shows up to three recent entries per run. A tool name shows what ran. Only a verified QC result counts toward the pass total. Investigation steps do not increase that total.

Gray cards are complete or waiting to run. You can still open them. Blue marks active work. Check the status label for requests that need your answer or approval. When a plan changes, the graph moves existing steps into place and draws new connections. Your device's reduced motion setting turns off the animation.

Select a step to open its full-screen details. On a wide screen, you can guide the agent while reading requirements and run history alongside it. On a phone, scroll down for those details. Use the close button, Escape or Back to return to the graph. The latest available QC commit can include up to 40 changed filenames. Open Studio to review the patch.

| Intent | What to do |
|---|---|
| Guide a running agent | Choose the run if several are active. Enter your instruction and select **Send now** or **Next turn**, then press the send arrow. A receipt confirms acceptance. Check activity for the outcome. |
| Investigate before continuing | Choose **Hold after next QC** and describe what to check. Independent tasks can continue. You can cancel before the investigation takes effect. |
| Decide after investigation | Review the findings and QC result. Depending on the evidence, you can approve rework, accept a pass or close without retry. If another implementation attempt is available, pause scheduling and wait for active runs to settle before adding a QC round. At the implementation limit, **Close without retry** ends a failed investigation. The step and its dependents remain stopped. If you approve rework while scheduling is paused, close the details and select **Resume** on the graph. Other eligible steps can start too. |
| Stop one run | Choose **Stop this run** and confirm the run and model. Partial changes can remain. Stopping can pause the entire Task Graph and may require recovery in Studio. |

The same invoice example in dark mode shows a running step, its instruction box and the graph in a separate Japanese test run. The browser test uses scripted Pi SDK responses.

| Follow the Task Graph | Guide a worker | Japanese interface |
| --- | --- | --- |
| <img src="../docs/images/roam-dark-phone.png" width="275" alt="Invoice steps arranged vertically with the running step highlighted"> | <img src="../docs/images/roam-dark-inspector-phone.png" width="275" alt="A worker received one instruction and a second is ready for its next turn"> | <img src="../docs/images/roam-dark-phone-ja.png" width="275" alt="The invoice example with Japanese controls and a Japanese sample request"> |

Available actions depend on the current run and Studio's checks. A draft stays bound to the original run. If delivery is uncertain, check the history in Studio first. Retrying the same instruction with the same timing and target on the same page reuses its request ID. Reloading never resends an instruction.

## Access and recovery

The app uses Roam's owner check. It never needs a Studio link, bearer token or model credential. The opt-in launcher creates a private Unix socket at `~/.config/pi-micromanager/roam.sock`. One shared Studio can run per OS account. Other users, non-owner Roam members and session agents cannot use the dashboard. A process with the same OS account can access the socket. Use separate accounts for separate trust domains.

Roam keeps an opaque request ID on the device for launch recovery. The Pi stores the original owner and conversation address separately. The Coding transcript stores only a reference. The plugin checks the signed-in owner and current Studio state before displaying the card. It does not copy workflow data into the Coding model's context. A reload checks the receipt and never resends a goal. Manual previews expire after 30 minutes and on Studio restart. If a result is uncertain, use **Check again** and inspect **Overview** before submitting a new request.

If Studio appears offline, check that both servers use the same home directory and user, that Studio started with `--roam`, and that its private directory is owned by that user with mode 0700. Keep the socket on a Linux filesystem. The view reconnects automatically. If a large workspace is marked incomplete, inspect omitted workflows in Studio.

Stop Studio with Ctrl+C and start it with `npm run studio -- /absolute/path/to/workspace.json` to turn off access. Remove the source through Roam's Plugins page to uninstall the app. This leaves Studio data intact.

### Resume an unsent draft

Reopen the same conversation and project in the same browser. The inline DAG composer and **New goal** sheet share that conversation’s text. A goal opened directly in Micromanager has its own draft. To move a chat draft into the workspace, use **Open Micromanager** from the sheet.

Roam also keeps unsent Home replies and questions, edits to a proposed plan or future graph, instructions, investigation requests and note edits. Reopen the matching item to continue. Review the current recipients, evidence and run before you send. When the workspace drops an attachment, only a reminder stays with the draft. Reattach the excerpt from **Memory & search** or choose **Continue without evidence**. If Home rejects an answer before delivery, you can edit it on the open page. Check the latest request before retrying an unconfirmed reply. Approvals and confirmation dialogs never reopen from a draft.

You can visit another step and come back. Each step keeps its own instruction, delivery timing and investigation brief. Switching steps sends nothing. If the step stops accepting input, you can still read and copy your saved draft once Roam verifies the step. A replacement worker never receives the previous worker’s draft automatically.

- **When you send**, Roam removes those words from device storage before contacting Studio. If the result is unclear, check the original request. Reloading cannot retry it. If no plan was made, **Revise goal** can reuse the submitted wording and keep manual review or an opt-out from Home updates while the original page remains open. When the host rejects a new instruction or investigation because the step changed before dispatch, Roam restores the draft. An instruction stays bound to its original run.
- **Where drafts live**. Roam uses the signed-in person’s browser storage on this device. Use a private browser profile and keep secrets out of drafts. Replacing the Studio process changes the draft scope. Another device cannot retrieve the text.
- **If storage is unavailable**, copy your words before leaving. Browser data cleanup and storage limits can remove records. A chat answer without a known source stays on the open page.

## Development

Use Node.js 26.15.1 or later for plugin development. From this directory run `npm ci --ignore-scripts`, `npm run check`, `npm test` and `npm run test:page`. Run `CHROMIUM_BIN=/absolute/path/to/chromium npm run test:browser` on Linux after building Studio. The tests start isolated Pis and Studio in temporary homes. They use local Git projects and scripted model responses, with real permissions, storage, scheduling and browser interaction. Use **Apply** on Roam's Plugins page after editing a linked folder.

To exercise live interventions, install bubblewrap on Linux with working user namespaces. Run `node --test tests/roam-interventions.required.mjs` from the Studio root and `CHROMIUM_BIN=/absolute/path/to/chromium npm run test:interventions` from this directory.

### Optional live check of Coding decisions

From this directory, `node --import @earendil-works/pi-roam/v1/testing/register test/order.eval.mjs PROVIDER MODEL` runs 98 synthetic English and Japanese cases against the selected model using your Pi account. Calls may incur charges. It uses the plugin instructions and tool schema in isolation. It never executes a tool. The regular test suite runs offline with scripted decisions.

### Document screenshots and recordings

Install Noto Sans CJK JP (`fonts-noto-cjk` on Debian and Ubuntu) and FFmpeg in the Linux capture environment. The capture configuration prefers the Japanese Noto family without changing the app's CSS. Capture mode records at 2× screen density and checks the actual font used for Japanese text in Chromium.

From the Roam directory, with `CHROMIUM_BIN` pointing to Chromium, run:

```sh
export FONTCONFIG_FILE="$PWD/test/capture-fonts.conf"
fc-match 'Noto Sans CJK JP:lang=ja'
shots=$(mktemp -d)
MM_ROAM_LANGUAGE=ja MM_ROAM_SHOTS="$shots" npm run test:interventions
frames=$(mktemp -d)
MM_ROAM_LANGUAGE=ja MM_ROAM_FRAMES="$frames" npm run test:browser
python3 test/encode-capture.py "$frames" follow-ja.gif
```

Omit `MM_ROAM_LANGUAGE=ja` for English. Use separate output directories for each language. The GIF uses real browser frames at their recorded resolution, with long idle periods shortened. PNGs retain the original browser output.
