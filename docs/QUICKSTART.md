# Quick start

[Install Micromanager in Pi Roam](../roam/README.md#install) to manage coding agents from chat. To explore the graph without model calls, [try the Roam simulation](../roam/README.md#try-the-demo). The [legacy Studio demo](#try-studio-without-a-model) also works offline.

This guide follows the source in this checkout. For a released version, use the instructions included in its ZIP. The [historical PI WEB guide](QUICKSTART-PI-WEB.md) is still available for older installations.

## Launch from a Roam conversation

Live work can change files and incur model charges. The screenshots below show Chromium running Pi Roam and Studio with a disposable Git repository and scripted Pi SDK responses. The model name `faux-1` belongs to that test. Choose your own configured models for live work.

### Connect once

1. [Create the practice workspace](INSTALL.md#start-a-live-workspace) or use your existing configuration with a `projects` map. Check the model list and Pi sign-in. Stop any running Studio instance with Ctrl+C before changing launchers.
2. Start a trusted Pi Roam 1.11.0 server as the same Linux user on the same machine or WSL distribution. **Every Pi owner can control the entire connected workspace.** Keep the Studio URL private.
3. From the built Studio root, [install the plugin](../roam/README.md#install) and confirm the directory. Start Studio with your configuration path. For the practice workspace in the same shell, use `"$lab/workspace.json"`.

```sh
pi-roam plugin install "$PWD/roam"
npm run studio:roam -- /absolute/path/to/workspace.json
```

Keep the process running. Sign into Roam as an owner. You can leave the Studio browser tab closed. Without a configuration, the Roam launcher opens a read-only simulation.

### Create a goal

In an **existing Coding conversation**, choose the branching arrow beside Send to open **New goal**. Select a project, check the listed models and enter a specific result.

| Project | Example request |
| --- | --- |
| `sample` from the installation guide | Fix add.cjs so it adds two numbers. Cover positive and negative inputs with node:test. |
| `invoices` in the screenshots | Let customers preview and download invoices as PDFs. Add tests for both outputs. |

Choose **Plan and run** to generate a plan and start eligible work automatically. Git approvals still apply. To inspect the plan first, select **Review DAG before running**, then **Generate DAG**. Check the steps and their prerequisites before choosing **Run DAG**. A workspace that requires review already uses this path.

### Handle a request in chat

The original conversation gets a Home card for each destination. Return to **Goals** under the composer to find it. **Inbox** also lists outstanding requests.

![A Home card in the original invoice conversation asks for permission to edit and commit. The card shows scope, checks, Ask Home and Open DAG.](images/roam-home-approval.png)

- Read the step, target and checks. **Ask Home** can explain the request and may incur a model charge. Advice and ordinary chat messages never grant approval.
- If you agree, choose **Allow edit and commit** and confirm the specific attempt. Integration and publication are separate decisions. You can also decline or answer a worker's question on the card.
- Follow progress and the final verified report in the conversation. A goal created directly in Micromanager has no originating chat.

### Inspect or change the plan

Use **Open DAG** on the notification or Home card when you need the graph. Active steps show public text and tool activity.

Swipe left on the graph or press **→** to focus the next running step. The card expands and the text stays the same size. Swipe right or press **←** to go back. If the step finishes or waits, focus follows the next connected step when it starts. The diagonal arrows (**Fit graph**) end tracking and restore the full view.

Select a step to see its checks or [guide the worker](../roam/README.md#intervene-in-a-step). **Edit DAG** lets you preview and apply changes to eligible future steps.

| New goal in Coding | Running workflow in dark mode |
| --- | --- |
| <img src="images/roam-new-goal-phone.png" width="300" alt="The invoice request with optional plan review and the Plan and run button"> | <img src="images/roam-dark-phone.png" width="300" alt="The running invoice step streams an update above gray dependent steps"> |

Open **Models** to assign models by role for future work. Under **Memory & search**, save project notes or search across projects for prior results. Check the destination before attaching an excerpt to a new goal.

## Choose the interface language

English is the default, including on a Japanese device.

- **Roam** — Choose **日本語** in Roam's language settings for the [Japanese interface](images/roam-dark-phone-ja.png). Automatic selection keeps Micromanager in English. Roam's own menus may follow the device.
- **Studio** — Choose **JA** or **EN** in the header. If browser storage is available, Studio remembers the choice for that browser and address.

Changing the interface language leaves project names, goal text, model replies and evidence as written.

## Try Studio without a model

Open `dist/micromanager-demo.html` in the [verified release ZIP](INSTALL.md#open-the-offline-demo) after extracting it. Reloading resets the simulation. No sign-in, repository or model calls are needed.

From a source checkout on Linux or WSL, use Node.js 22.19+ and npm. Run these commands in the repository root and open the private URL printed by Studio.

```sh
OPENUI_TELEMETRY_DISABLED=1 npm ci
npm run build
npm run studio
```

![Studio's Orchestra shows four invoice tasks and the selected task, Wrap long addresses, ready to start.](images/studio-demo.png)

1. In **Orchestra**, select **Wrap long addresses**. The task details show what must fit on the invoice.
2. Choose **Start task**, **Pass tests**, then **QC passed**. The progress count goes from **1 / 4** to **2 / 4**.
3. Open **Workflow** to see dependencies. **Journal** shows the recorded actions.

To make a portable copy from source, run `npm run demo:html` after the build. Open `dist/micromanager-demo.html` in a browser.
