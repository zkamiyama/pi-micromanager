# Micromanager

Create goals, edit workflows, assign models and use project memory in Pi Roam. The local host runs the agents and stores work. You can run it without the Studio web server.

See the [illustrated quick start](../docs/QUICKSTART.md#launch-from-a-roam-conversation) to try the workflow. Micromanager defaults to English. Choose **日本語** explicitly in Roam’s language settings for Japanese. Returning to automatic language selection restores English in Micromanager. The retry list above the chat input opens in Japanese and offers **English** when the rest of Micromanager is in English. Studio has a separate **EN / JA** selector.

## Install

Use Linux or WSL 2. Keep the host, repositories and Pi Roam under the same Linux user in one distribution. **Every owner of the connected Pi can control all projects in this workspace.** Use a private Pi and trusted plugins. Server plugins run with your account's permissions.

**Connect only trusted projects.** For new single-project owner goals, the planner can schedule checks on the local machine. The implementer can prepare a missing check as an ordinary committed project script. It runs with your OS account's privileges, outside the ordinary worker sandbox. No per-test setup is required. Independent QC must inspect the script and recorded output. Old worker lists do not restrict new owner goals. See [project checks](../docs/VERIFYING.md).

### 1. Prepare Pi Roam

Use Node.js 26.15.1 or later with npm and a running [Pi Roam](https://pi.dev/roam) server. Check the terminal where you will install the plugin.

```sh
node --version
pi-roam status
```

If you already have Pi Roam, use its CLI. For a fresh installation, the following commands install the tested version and start the default Pi. Keep the owner link private.

```sh
npm install -g @earendil-works/pi-roam@1.11.0
pi-roam start
```

### 2. Install Micromanager once

[Verify and extract the built ZIP](../docs/INSTALL.md#open-the-offline-demo) into a permanent folder under your Linux home directory. A source checkout works too. In the folder containing the root `package.json`, run this in an interactive terminal.

```sh
npm run roam:setup
```

For a named Pi, use `npm run roam:setup -- --pi NAME` instead. Check the target and plugin folder before confirming. The command checks the server, installs the locked root dependencies with npm ci, builds the engine when needed and registers the local `roam/` folder. It replaces the root node_modules folder. Roam supplies the plugin SDK. Keep the installation folder in place.

### 3. Choose a launcher

| Where you work | Command | What starts |
| --- | --- | --- |
| Pi Roam only | `npm run roam` | Local engine and private Unix socket |
| Studio only | `npm run studio` | Engine and local Studio web server, no Roam connection |
| Both | `npm run studio:roam` | One engine with both interfaces |

Run one launcher at a time. From source, run `npm run build` before using either Studio option. The release ZIP includes the web assets. The Roam-only launcher uses the shared package but skips the Studio web build and opens no Studio TCP port.

## Try the demo

Run `npm run roam`. When the terminal says **Micromanager demo ready**, open **Micromanager** from the Pi Roam app switcher. The sample graph is read-only. It uses no model account. Press **Ctrl+C** in the terminal to stop the host.

## Follow real work

[Connect a Git repository and check model access](../docs/INSTALL.md#start-a-live-workspace). Use a `projects` map even for one repository. Stop the demo and run the following command with the path to your configuration.

```sh
npm run roam -- /absolute/path/to/workspace.json
```

Keep the terminal open. Look for **Micromanager workspace ready**, then open **New goal** in Pi Roam. To restart, repeat the launch command with the same configuration. You only need setup on first install or upgrade. The legacy singular `project` format requires `studio:roam` and supports monitoring and local decisions only.

### Troubleshooting and upgrades

- **Missing command or script.** Check `node --version`, `command -v pi-roam` and `npm run` in the root folder. Releases through v1.4.13 use [the older procedure](https://github.com/zkamiyama/pi-micromanager/blob/v1.4.13/roam/README.md#install).
- **App missing.** Check the selected Pi, owner sign-in and Plugins page. If the CLI only needs to finish registration, run `pi-roam plugin install "$PWD/roam"` in a terminal. Append `--pi NAME` for a named Pi.
- **Disconnected or already running.** Check the account and WSL distribution. Stop the previous launcher before switching. Do not delete a live socket or lock.
- **Upgrade.** Stop the host and back up the private state directory. Extract the new release separately, run `OPENUI_TELEMETRY_DISABLED=1 npm ci` there and change the plugin source to its `roam/` folder in Roam's Plugins page. Apply the change and start the new host with your existing configuration. Keep the old folder and backup until you verify the workspace.

## Start a goal

1. In Coding, use the branching arrow beside Send to open **New goal** over the chat. The **+** button still attaches files. To start from a response, choose the same arrow under the answer. Review the text and choose **Use as goal** or **Append**. You can also start from Micromanager. An explicit request to run a task graph now can start work from Coding when automatic starts are enabled. For a plan you want to review, use **New goal** and select **Review Task Graph before running**.
2. In the global chat editor, select a destination even if the list contains only one project. If the host has a `newProjectRoot`, you can also choose **New project…** and **Create and select**. Creating the repository starts no work. In a project conversation, check the suggested destination. In Micromanager’s separate workspace editor, **All projects** lets Planner route to multiple projects and propose new ones if configured. Check which models and notes will receive your request. Only the text you choose and the displayed planning context are submitted. This does not copy a Coding session or its attachments.
3. **Plan and run** requests a new Task Graph, even for a direct instruction such as “Fix the bug now.” Planner receives the request directly. The host validates the plan before scheduling it. Fresh workspaces allow automatic starts. Existing manual settings still require review. To review once, select **Review Task Graph before running**, then **Generate Task Graph**. Edit the generated steps and prerequisites, then select **Run Task Graph** or cancel.
4. **Automatic chat updates** follows the host preference. Clear it in the goal sheet or during plan review to opt out. When enabled, the original Coding model receives outstanding decisions and verified results. It can respond while the browser is closed. These turns use model tokens. Goals without an originating conversation have no chat recipient.
5. Continue using Roam while the indicator shows progress. Select **Open Task Graph** on the in-app notification to follow a started workflow. Each destination has its own link. If Planner returns no tasks, no work starts. If the original draft is still available, choose **Revise goal** to clarify it. After a reload, **Back to goal editor** returns to the current draft.

### How Coding starts work

The switch beside **DAG** shows the verified project and its saved local YOLO preference, even when the editor is closed. In a project conversation, just ask Coding to run a task graph. There is no need to name the project if the current local folder matches exactly one registered repository. **YOLO · Choose project** means there is no verified binding; open the editor to select a project. The editor's last selection does not silently redirect ordinary chat.

In global chat you can name a registered project or refer to a recent request. Coding can also offer a concrete graph for one project. Reply in your own words. There is no prescribed language or confirmation phrase. For example, if the offer includes YOLO, repeating it in “実行してYOLO” does not change the offer. You do not have to repeat the project or mode. Coding must distinguish an unchanged acceptance from a question, condition, change, cancellation or mode alone. The host independently verifies the current owner input and the immediately preceding delivered proposal, even after a worker restart. At dispatch the proposal must be no more than an hour old and your reply no more than 30 minutes old. If the proposal expired or its delivery cannot be verified, ask for a fresh proposal. A restart does not extend either limit or resend a request.

With YOLO on, new graphs for that project can commit and integrate locally without asking each time. Independent QC still runs. This does not authorize publication, change existing graphs, release a held step or permit a run by itself. A clear one-off mode in the order or confirmed question overrides the saved default only for that graph.

Asking Coding directly to merge or push a branch is not a graph order. Outside a graph, the host and repository rules govern that request. Micromanager neither grants nor blocks that access. A graph, a completion notice or YOLO cannot authorize a push.

Coding decides whether you want to run the graph now. For example, asking it to combine two results after both steps finish can start a graph immediately. Asking it to wait for your approval before starting should leave the graph unstarted.

For an automatic start, the plugin checks that Coding quoted words from your latest message. For a direct order Planner receives that message's text, plus any context Coding supplies to resolve references. For an unchanged acceptance it receives the actual reply and visible proposal instead, never a new summary supplied by the model. If the combined goal exceeds 3,000 UTF-16 units, use **New goal** to shorten it. The model can misinterpret a request even with an exact quote. Disable automatic starts if you want to review every graph. Use **New goal** to preview project notes. Direct orders omit those notes.

## Check the result

When the workflow is complete, choose **View results** in the original chat for the verified local commits. You can do this even with automatic chat updates turned off. To see files, open the Task Graph and select the step. Its latest QC shows the review summary, commit and changed file names. A missing file list means the list could not be loaded. A passing QC count alone does not establish completion.

## Check concurrent runs

**Running** below the composer shows active runs across all projects in the connected workspace, including independent QC, against the configured ceiling (32 by default). It refreshes with the dashboard, roughly every three seconds. A separate **Uncertain** count holds capacity without implying that those runs are active. A dash means no current reading. Parked questions and the separate workspace planner are not active runs. Fewer runs may be admitted because of CPU, memory, other limits or dependencies.

## Manage a goal in its original chat

Launch from an existing Coding conversation to receive one live Task Graph card there. Each destination shows its own progress, active steps, QC count and pending decisions. Use **Goals** below the composer to find the card again in a long conversation. **Open Task Graph** takes you to the graph when you need a closer look.

- **Reply through Coding.** Give Coding your decision and identify the step. It can answer a live clarification for you, pass your exact instruction to an available run now or on its next turn, or resume an ordinary paused graph at your request. Resume can start every eligible step. For example, “Use SDK 26.03 for step four; keep the existing installation intact.” No new graph is necessary. One message can answer distinct steps. Check the returned status: a recorded answer is not a running agent or a QC pass.
- **Delegate a technical clarification.** On an owner turn Coding can use your earlier directions, or cite the exact current acceptance criterion when it answers a missing-fact question on a verified new YOLO launch. Notifications alone never authorize a write. The launch marker is separate from the host's persisted workflow authority. Older graphs can share a verified managed local YOLO scope; changing today's preference cannot upgrade them. On an active managed local YOLO step, a confirmed reply can be followed by a fresh answer to a different live question during the same turn. Read the new question and its own binding first. An updated post for the same question is not a new target. If delivery is uncertain, inspect the graph instead of sending again.
- **Use shared local YOLO controls.** Ask Coding to inspect a specific step, pause, resume eligible work, relay an instruction, abort a live run, request or cancel an investigation, choose a live retry or diagnosis decision, or review a Supervisor rebuild. Approval of a rebuild includes a separately checked Start; declining keeps it paused. An exhausted step can stay stopped while other answered sessions continue. Live decisions require the original owner and conversation, fresh terms and an available exact target. Hidden terms, uncertainty, a new permission request, shutdown attestations and extra QC or attempt budget are not delegated. The host can resolve bounded technical cases [while already running](../docs/adr/0030-cascade.md#shared-local-yolo-controls), without a new chat instruction.
- **Compare retry choices.** When a stopped step is ready for a decision, Coding lists the choices from its live card in order and recommends one with a reason. It can use the attempt and QC counts, the remaining budget and the latest review, which can describe an earlier attempt. With automatic chat updates off, ask for the step’s status. To see the scope, review and remaining budget first, expand **Terms and remaining budget**. A single press on a numbered retry option above the input, in the matching notification or on the live card confirms that choice. There is no second prompt. The list stacks vertically on desktop and phone. Changing its language changes neither the choice order nor your account preferences. For several pending decisions, use **Retry decisions** to see the goals. Typing a number does not record a decision. Allowing another attempt does not start it. Once the stop is resolved, you can ask Coding in the original conversation to resume scheduling. All eligible steps can start.
- **Review a request.** Check what the worker wants to change, the target and the acceptance criteria. Confirm an approval or rejection, answer a worker's question, or choose an available recovery action. Pause new work from the card. A completion report appears after Studio verifies the results.
- **Review a Supervisor proposal.** After repeated failed checks, use **Review Supervisor proposal** below the original chat, the matching notification, **Goals** or the Inbox request. Read the proposed approach, read-only investigations and next writer profile, then select **Approve and resume** once. Roam records the approval before resuming this graph, including other eligible steps. The investigated step stays on hold until synthesis. **Decline and stay paused** asks for confirmation and does not resume work. Neither choice resets a budget. If the approval was recorded but the restart was not confirmed, inspect the current graph before using **Resume**. Only a confirmed live operation records a decision; a chat recommendation alone does not. If the proposal cannot be verified, check the current step in Task Graph.
- **Ask in the same conversation.** The assistant reports results in its own turn. Ask what changed or why it matters. A notification cannot launch work or approve actions. After QC passes, the assistant can save one reusable lesson supported by a verified result.
- **Check Inbox.** The owner who launched the goal also gets a personal Roam request for each outstanding item. Use the form inside it to respond. The Inbox menu's **Decline** dismisses only the reminder. Responding through the card, Inbox or Studio updates all three views. A changed request needs a new review.
- **Return later.** Keep a signed-in Roam page open for live updates. Reopening it checks for outstanding work. Roam shows in-app notices without sending an OS push notification. The separate **Automatic chat updates** preference controls automated model explanations.

If you start from Coding before a conversation exists, use **Goals** on that start screen and **Inbox**. A goal created directly in Micromanager has no originating chat. A goal never attaches itself to whichever conversation you open next.

### Archive a finished graph

Open **Goals** in the original conversation. A verified result offers **Archive as completed**. After a rebuild uses the last permitted attempt and the host verifies that no work remains executable, **Retire and archive** records an unsuccessful outcome instead. Check the project, graph, revision, scheduling generation and result before confirming. Both choices are permanent: the graph cannot be restarted or edited. A pause, a missing report, a pending approval or an unanswered question is not a reason to archive.

**Archive** remains available even when Goals is empty. Expand an entry for the steps, attempts, QC verdicts and commit references. If a confirmation is lost, check Archive before trying again. Archiving neither deletes evidence nor certifies the wider goal. It does not start a follow-up. See [the archive decision](../docs/adr/0052-conversation-archive.md).

## Manage the workspace

On a narrow screen, **Overview**, **New goal** and **Memory & search** appear as **All**, **Goal** and **Memory**.

- **Overview** lists workflows across projects with scheduling status, pending decisions and QC counts. Select a workflow to see its steps.
- **Task Graph** shows dependencies and current QC. Choose **Edit Task Graph** to add, remove, replace or reconnect eligible future steps. Select **Preview changes** to compare the old and new steps, then **Apply changes**. An intervening edit or scheduling change invalidates the preview.
- **Implementation attempt limit** is in **Models** after selecting a project. Select the total per step (including the first run), review the QC and cascade limits, then save or restore the inherited setting. Only new DAGs are affected. The available choices respect the host's 1–10 range and configured recovery policy. This does not start or retry anything.
- **Models** assigns Planner, Implementer, QC, Architect and Supervisor. Select workspace defaults or an individual project. Choose an **Effort** beside each model. The list follows Pi’s supported thinking levels. **Default** uses the role’s runtime default. Changing the model clears the draft effort. Save and confirm to apply the choices to new workflows. Use the configured Studio model catalog. Provider accounts and credentials remain on the host. A Roam chat model and a Studio role model can differ. Changes apply to future uses. Existing workflows keep their configured execution profiles.
- **Memory & search** manages project notes. Edit, pin, forget or preview matching notes privately. Search execution evidence across all projects. Review the excerpt and attach it to one goal. Attached evidence can include information from another project. Check the destination before sending.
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

Each step shows its recorded agents in start order. **All agents** opens a full-size list with the step, role, model, time and result of every recorded visit. The count is visits, not unique people, scheduled tasks or model requests. Implementation checks and independent QC are different. A missing verdict is not a failure or a pass. A new inspection, rework run or consultation appears separately. Advisor visits without an exact step link and runs on earlier discarded branches appear under **Graph / earlier steps**. Workspace routing before the graph exists is not attributed to a particular graph.

The graph starts with the latest 512 visits. A **+** indicates earlier pages or incomplete coverage. Use **Load earlier runs** to extend both views. A question mark instead of the count means history is unavailable, for example with an older Studio host. The demo never simulates a run history.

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

Roam keeps an opaque request ID on the device for launch recovery. The Pi stores the original owner and conversation address separately. The live card stores a reference. Automatic chat updates also put bounded event data and the assistant reply into the originating conversation history. The plugin checks the signed-in owner and current Studio state before displaying the card. Opening the card alone does not trigger inference. When the owner asks about progress, Coding can use `micromanager_status` to read graphs launched from that conversation. The tool returns task status, pending questions, agent models, bounded reports and recent public messages. It cannot send instructions or approve work. A reload checks the receipt and never resends a goal. Manual previews expire after 30 minutes and on Studio restart. If a result is uncertain, use **Check again** and inspect **Overview** before submitting a new request.

If Studio appears offline, check that both servers use the same home directory and user, that Studio started with `--roam`, and that its private directory is owned by that user with mode 0700. Keep the socket on a Linux filesystem. The view reconnects automatically. If a large workspace is marked incomplete, inspect omitted workflows in Studio.

Stop Studio with Ctrl+C and start it with `npm run studio -- /absolute/path/to/workspace.json` to turn off access. Remove the source through Roam's Plugins page to uninstall the app. This leaves Studio data intact.

### Resume an unsent draft

Reopen the same conversation and project in the same browser. The inline DAG composer and **New goal** sheet share that conversation’s text. A goal opened directly in Micromanager has its own draft. To move a chat draft into the workspace, use **Open Micromanager** from the sheet.

Roam also keeps unsent Home replies and questions, edits to a proposed plan or future graph, instructions, investigation requests and note edits. Reopen the matching item to continue. Review the current recipients, evidence and run before you send. When the workspace drops an attachment, only a reminder stays with the draft. Reattach the excerpt from **Memory & search** or choose **Continue without evidence**. If Home rejects an answer before delivery, you can edit it on the open page. Check the latest request before retrying an unconfirmed reply. Approvals and confirmation dialogs never reopen from a draft.

You can visit another step and come back. Each step keeps its own instruction, delivery timing and investigation brief. Switching steps sends nothing. If the step stops accepting input, you can still read and copy your saved draft once Roam verifies the step. A replacement worker never receives the previous worker’s draft automatically.

- **When you send**, Roam removes those words from device storage before contacting Studio. If the result is unclear, check the original request. Reloading cannot retry it. If no plan was made, **Revise goal** can reuse the submitted wording and keep manual review or an opt-out from chat updates while the original page remains open. When the host rejects a new instruction or investigation because the step changed before dispatch, Roam restores the draft. An instruction stays bound to its original run.
- **Where drafts live**. Roam uses the signed-in person’s browser storage on this device. Use a private browser profile and keep secrets out of drafts. Replacing the Studio process changes the draft scope. Another device cannot retrieve the text.
- **If storage is unavailable**, copy your words before leaving. Browser data cleanup and storage limits can remove records. A chat answer without a known source stays on the open page.

## Development

Use Node.js 26.15.1 or later for plugin development. From this directory run `npm ci --ignore-scripts`, `npm run check`, `npm test` and `npm run test:page`. Run `CHROMIUM_BIN=/absolute/path/to/chromium npm run test:browser` on Linux after building Studio. The tests start isolated Pis and Studio in temporary homes. They use local Git projects and scripted model responses, with real permissions, storage, scheduling and browser interaction. Use **Apply** on Roam's Plugins page after editing a linked folder.

To exercise live interventions, install bubblewrap on Linux with working user namespaces. Run `node --test tests/roam-interventions.required.mjs` from the Studio root and `CHROMIUM_BIN=/absolute/path/to/chromium npm run test:interventions` from this directory.

### Optional live check of Coding decisions

From this directory, `node --import @earendil-works/pi-roam/v1/testing/register test/order.eval.mjs PROVIDER MODEL` runs synthetic multilingual intent cases against the selected model using your Pi account. Calls may incur charges. It uses the plugin instructions and tool schema in isolation. It never executes a tool. The regular test suite runs offline with scripted decisions.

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
