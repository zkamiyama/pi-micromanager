# Install pi-micromanager

Start with [Pi Roam](../roam/README.md#install). The plugin connects to the local engine through a private Unix socket. [Choose Roam only, Studio only or both](../roam/README.md#3-choose-a-launcher). Keep any PI WEB state directory separate.

For a real project, follow **Start a live workspace** below to configure a repository and models, then [start the Roam bridge](QUICKSTART.md#connect-once). The ZIP also includes an offline simulation.

For a walkthrough, see the [illustrated quick start](QUICKSTART.md). It follows the source in this checkout. When using a stable ZIP, follow the documentation inside that ZIP for the matching controls.

## Open the offline demo

Open the [latest stable release](https://github.com/zkamiyama/pi-micromanager/releases/latest). In **Assets**, download `pi-micromanager-X.Y.Z.zip` and `SHA256SUMS` from the same release into an empty directory. For tag `vX.Y.Z`, the built ZIP omits the leading `v`. GitHub's automatic source archives require a build.

On Linux or WSL, run these commands in that directory. Check that the ZIP prints **OK** before opening the demo.

```sh
archive=$(awk 'NR == 1 { print $2 }' SHA256SUMS)
sha256sum -c SHA256SUMS &&
  unzip "$archive" &&
  cd "${archive%.zip}"
```

Open `dist/micromanager-demo.html` in a browser. In **Orchestra**, choose **Start task**, **Pass tests**, then **QC passed**. Older releases may show **作業を開始**, **テスト合格** and **QC 合格**. Inspect the graph in **Workflow** and the event in **Journal**. Everything is simulated. Reloading clears the demo.

## Run Studio locally

Use Linux or WSL 2 with Node.js 22.19 or later and npm. Under WSL keep the installation and projects in the Linux filesystem under your home directory. If you already extracted the built ZIP or have a source checkout, skip the clone.

To clone the same stable version, copy the full tag (including `v`) from the [latest stable release](https://github.com/zkamiyama/pi-micromanager/releases/latest). Paste it at the prompt.

```sh
printf 'Stable release tag (vX.Y.Z) > '
read -r tag
git clone --branch "$tag" --depth 1 https://github.com/zkamiyama/pi-micromanager.git &&
  cd pi-micromanager
```

Run the remaining commands from the directory containing `package.json`.

```sh
node --version
npm --version
OPENUI_TELEMETRY_DISABLED=1 npm ci
npm run build
npm run studio
```

The environment variable disables OpenUI's install telemetry even on older npm versions. The browser uses the local parser without an OpenUI account.

Look for **Studio demo**. Open the whole terminal URL, including the fragment after `#`. Keep it private. This single-project simulation needs no account. To generate the portable HTML from source, run `npm run demo:html` after building.

Stop the server with **Ctrl+C** before continuing.

## Start a live workspace

For an upgrade, stop the old server and back up the entire private state directory. Use the same project paths and state directory when you restart. Planner handles Studio chat and reports. Remove obsolete `roles.home` entries. Older workflows retain local records and decisions but cannot post new automated reports to a different chat. It rebuilds current questions from its ledgers. Keep the backup if you need to revert.

You can close the browser while the server runs. Reopen Micromanager in Roam or the private Studio URL to see current questions and local results in Home. Closing the server stops local scheduling. The server checks saved state on restart. See [report delivery](adr/0023-workflow-reports.md) for the recovery rules.

Live planning sends your request, recent chat context, project IDs and task summaries to the selected model. Agents can modify working files. The walkthrough creates an isolated sample Git repository and disables new project creation.

### Check prerequisites

On Ubuntu or Ubuntu under WSL, install Git and Bubblewrap if missing. Use a regular user for Studio. The host must allow unprivileged user namespaces.

```sh
sudo apt-get update
sudo apt-get install -y git bubblewrap
bwrap --ro-bind / / --unshare-user -- /bin/true
```

Use the Pi CLI installed by `npm ci`. If you need to sign in, run `./node_modules/.bin/pi`, enter `/login`, select your provider and exit Pi. Check the provider and model you intend to use. The example below uses the IDs in [workspace.json](../examples/workspace.json). Availability depends on your account.

```sh
./node_modules/.bin/pi auth check --provider openai --model gpt-6.3-astra
```

### Create a practice project

Run this block once in Bash. It prints the path to your new configuration. Save the path for later.

```bash
lab=$(mktemp -d "$HOME/pi-studio.XXXXXXXX")
git init -q -b main "$lab/sample"
echo 'module.exports = (a, b) => a - b' > "$lab/sample/add.cjs"
git -C "$lab/sample" add add.cjs
git -C "$lab/sample" -c user.name=Demo -c user.email=demo@example.org commit -qm "Seed addition example"
node - "$lab" <<'NODE'
const fs = require('node:fs')
const dir = process.argv[2]
const config = require('./examples/workspace.json')
config.projects = { sample: dir + '/sample' }
config.state = dir + '/state'
config.modelAuthFile = require('node:os').homedir() + '/.pi/agent/auth.json'
delete config.newProjectRoot
fs.writeFileSync(dir + '/workspace.json', JSON.stringify(config, null, 2), { mode: 0o600 })
NODE
echo "$lab/workspace.json"
```

Check the generated file. Adjust `models` and `modelAuthFile` to match your Pi setup. Store only the path to the credentials.

**For Pi Roam**, [install the plugin](../roam/README.md#install) and run `npm run roam -- "$lab/workspace.json"` in the same shell. Continue in [your Coding conversation](QUICKSTART.md#create-a-goal).

### Legacy Studio web UI

To use the standalone web UI without the Roam bridge, run this command in the same shell.

```sh
npm run studio -- "$lab/workspace.json"
```

Look for **Studio workspace**. Open its private URL and select **Home** and **sample**. Try “Fix add.cjs so it adds two numbers. Cover positive and negative inputs with node:test.” By default a valid new plan starts immediately. Turn off automatic start in Home before sending if you want to review the destination, scope and criteria before **Start**. Configure **Home** and **Planner** separately under **Models by role**. Use **Manual** to skip the planner. Starting a manual task still uses agents.

Scroll to zoom, drag to rearrange or double-click a node to maximize it. Open the shield to inspect test results and QC evidence. Review each commit request in the inbox. Approval applies to the current attempt. Git integration and publication are separate steps.

## Use Pi Roam on a phone or desktop

[Install the Micromanager app](../roam/README.md) on a trusted Pi running as the same Linux user. Stop Studio before switching to `npm run roam -- /absolute/path/to/workspace.json`. Use the same private configuration and state directory. Sign into Roam as an owner. Do not forward the Studio URL or expose its HTTP port. Each owner of the connected Pi can see and operate the entire workspace, including starting work, reading notes across projects and changing role assignments.

Use a configuration with `projects` to [create goals and manage the workspace in Roam](../roam/README.md#start-a-goal). Start with **New goal** in an existing Coding conversation to receive progress and requests there. Open Micromanager from the app switcher for the full workspace. Legacy single-project monitoring requires `npm run studio:roam`.

## Use your own repositories

Copy the [example](../examples/workspace.json) outside Studio. Replace all sample paths. Use a fresh state directory for this configuration. For two existing repositories, set the `projects` field to a map like this one.

```json
{
  "api": "/home/alex/code/api",
  "web": "/home/alex/code/web"
}
```

- Use absolute, canonical paths to Git roots with an initial commit. Keep Studio, each repository, state and the optional creation directory separate. None may contain another.
- Omit `newProjectRoot` to restrict work to listed repositories. To allow new projects, choose a dedicated private directory. Studio needs at least one project or a creation root.
- The default profile expects Node tests. See [quality profiles](adr/0022-workspace-quality.md) for Python, Lean, role models and independent QC. For the older single-project host, use [studio.json](../examples/studio.json) and [its setup guide](adr/0021-standalone-studio.md).

## Limit agent runs in each project

In builds that include multi-project run limits, add a top-level `limits` object to your workspace JSON and restart Studio. The v0.1.0-alpha.1 multi-project release ignores this field.

```json
{
  "limits": {
    "maxModelRequests": 40,
    "maxToolCalls": 100,
    "maxRunMs": 900000,
    "maxConcurrentRuns": 2
  }
}
```

Each project has its own host. In multi-project Studio the example allows at most two concurrent worker or QC runs across the workspace. With no override the shared ceiling is 32. Set a lower value explicitly to bound resource use. Restart the host after changing the configuration. CPU availability and free memory can lower admission further. Each new Durable run has its own request, tool and time limits. Existing reservations keep their saved limits. The workspace planner runs separately and does not count toward these limits. They do not cap total spending.

| Field | Default | Allowed integers |
| --- | ---: | ---: |
| `maxModelRequests` | 120 | 1–500 |
| `maxToolCalls` | 500 | 1–2,000 |
| `maxRunMs` | 3,600,000 | 1,000–14,400,000 |
| `maxConcurrentRuns` | 32 | 1–32 |

Omit fields to keep their defaults. Studio rejects unknown fields inside `limits` and values outside these bounds before opening any project.

## Stop, restart and troubleshoot

Before stopping, check for running tasks and save any drafts. Press **Ctrl+C** and restart with `npm run studio -- /absolute/path/to/workspace.json` using your saved path. Open the newly printed URL. Project and task records persist in the configured state directory. Native Pi Home history persists even when draft saving is off. Use **Chat history** to see up to 12 recent messages. **Start a new chat** opens a fresh thread for that project and Home identity. Older records, existing workflows and project notes remain. To restore unsent text and unstarted plans, enable **Drafts** and wait for **Saved**. If tabs disagree, compare both copies before closing the tab.

| Symptom | What to check |
| --- | --- |
| Home is missing | Check for **Studio workspace**. Pass the JSON path after `--` and use the plural `projects` field. |
| A module under dist is missing | Run `OPENUI_TELEMETRY_DISABLED=1 npm ci` and `npm run build` in the Studio directory. |
| The browser rejects the URL | Copy the entire current URL including the fragment. Avoid sharing it in logs or screenshots. |
| Private directory error | Use owner-only directories (0700) for state and creation. Avoid symlinks and shared mounts. |
| Unsafe host model credential source | Check that your private Pi file is owned by you, has mode 0600, has no links and lives outside all managed paths. Its parent must be private against writes by others. |
| Bubblewrap reports Operation not permitted | Check namespace support and host policy. Use a compatible Linux environment. Keep sandboxing enabled. |
| Model unavailable | Check the exact provider and model with Pi as the same OS user. Update the configuration and restart. |

### Collect evidence for a bug

In multi-project Studio, open **Diagnostics** next to the language selector. Choose **Download workspace ZIP** while the issue is recent. This step stays local. Record the approximate time, the last action, what you expected and what you saw. These details help distinguish a broken workflow from an intentional pause.

If Studio cannot start, use the configured `state` directory and a new output filename. This also works for single-project Studio. The collector runs with Node alone, without the Studio build or model credentials.

```sh
npm run diagnostics -- /absolute/path/to/state /private/path/incident.zip
```

**Review the archive before sharing.** It covers multiple projects. The CLI also scans retained project directories. Commit hashes, stable hashed identifiers, timing, resource use and workflow structure may reveal sensitive information. Keep the ZIP outside repositories. Never send a state directory, account file or private Studio URL.

Start with `summary.md` and `diagnostics.json`. Check missing sources and dropped events before drawing conclusions. Follow an action from a click to its API request in `timeline.jsonl`. Use the trace for related server events and the workflow, task and run references for database records. The databases are read separately, so repeat the export if a delivery appears to be in flight.

To consult Planner, review the smaller excerpt and the named Planner model in **Diagnostics**. **Send excerpt for diagnosis** sends the excerpt to that model. Reopen the dialog if the five-minute preview expires, another preview replaces it or the planner changes. **Draft repair request** fills an empty Home composer. Check the target repository and proposed test before sending. Diagnosis grants no execution or approval rights.

Studio keeps two local log segments of up to 256 KiB each in the private state directory. Browser events are rate-limited and may be lost if the tab closes during an outage. The export samples recent records with row and size limits. It excludes raw exception messages, request bodies, prompts, source code, test output, access keys and model reasoning. A hard crash before startup or a full disk can leave gaps. See [diagnostic boundaries](adr/0024-diagnostics.md).

### Answer a blocked step in Home

Open the question and check the criterion, impact and inspected sources. Enter the missing decision in the step's answer field. Review the recipients before sharing an answer across identical questions. Home retains answers locally. Subsequent implementation and QC runs for that step may receive the answer. Never enter credentials. Restore provider access in model settings.

An answer can resume work after the scheduler checks the current run and capacity. It cannot approve Git operations or change the goal. With recovery enabled the Supervisor may first suggest one more local search. See [scope and limits](adr/0031-clarification.md).

### Cascade review

New Studio assignments with recovery enabled use the configured Supervisor as one independent auditor by default. The default six-attempt limit stays in place. At the usual thresholds the Architect advises after three failures, the auditor reviews after four and Home asks after five. Shorter budgets that cannot accommodate the audit keep ordinary recovery. Set `"cascade": false` to disable the cascade.

The example uses GPT-6.3 Astra with low effort for implementation, medium for QC, high for planning and architecture, and xhigh for supervision. Choose a model and effort your provider supports. Set `MM_PI_CLI_MODELS=1` on the host only if you trust the local Pi CLI model configuration and need its custom providers.

In Task Graph, open an implementation step to change the next writer or QC run. A manual selection takes priority for one run. Automatic effort increases are optional per step. Changing only writer effort keeps the verified Pi conversation. The next prompt includes QC feedback.

After the audit limit, a failed QC with a spare attempt and QC round can trigger one Supervisor proposal per workflow. Review the plan in Task Graph or, for a goal launched from Coding, on the live Supervisor card in the original chat. Clear a pending writer override in Task Graph before approving. In Roam, **Approve and resume** adds one or two read-only investigations and a synthesis, then restarts scheduling on the same graph if the approved change is still current. Other eligible steps can start. After synthesis, the proposed strategy and profile guide the retry. Declining keeps the workflow paused. Neither choice resets the budgets. A plain Studio approval or a lost approval receipt does not launch work; check Task Graph before manually resuming.

Automatic application is off by default. Set `MM_AUTO_REBUILD=1` on the trusted host to allow this bounded change without approval when no writer override is pending. A failed or interrupted proposal consumes the reservation. Review the stopped workflow manually.

For new Studio assignments, merge this example into workspace defaults. Replace all indices with entries from your own Pi model list. Enable the Supervisor. QC and Architect can use the same model in separate sessions. Model selection stays explicit.

```json
{
  "defaults": {
    "roles": {
      "qc": {"model": 0},
      "architect": {"model": 1},
      "supervisor": {"model": 1}
    },
    "architectAfter": 3,
    "cascade": [{"model": 2, "effort": "high"}, {"model": 3}],
    "attempts": 8
  }
}
```

The Architect advises after three failed attempts. The next two failures trigger independent audits. After six unsuccessful attempts Home asks for a decision. Two attempts remain for individual owner-authorized retries. Choose one to three auditors. With an explicit auditor list the default lifetime cap is ten. The usual Supervisor failure threshold is replaced by the audit sequence. Stalled handoffs still use the Supervisor. See [review rules and limits](adr/0030-cascade.md).
