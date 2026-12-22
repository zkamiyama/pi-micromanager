# Micromanager

Follow Studio workflows, inspect dependencies and quality checks, and review local Git decisions from Pi Roam. The app uses the same running Studio as the browser UI. The Roam owner can use it from any device signed into that Pi.

## Install

Run Pi Roam and Studio as the same trusted Linux user on the same machine or inside the same WSL distribution. Use a private Pi whose **every owner** may control the entire Studio workspace. A Roam workspace or project selection does not restrict this dashboard. Only install trusted plugins. A server plugin runs with your operating system account's authority.

Use a Pi Roam 1.11.0 server and its `pi-roam` command. Extract the [built Studio ZIP](https://github.com/zkamiyama/pi-micromanager/releases/latest) and run `OPENUI_TELEMETRY_DISABLED=1 npm ci` once in its root to install Studio's dependencies. For a source checkout, also [build Studio](../docs/INSTALL.md#run-studio-locally).

Start the Pi, then run the following command from the Studio root. Keep the directory where it is. Roam links to the source folder.

```sh
pi-roam plugin install "$PWD/roam"
```

Check the folder and approve the install. If you run several Pis, use `--pi <name>` for the intended one. The plugin has no runtime npm dependencies of its own. Roam supplies the UI and the SDK. You only need to install the plugin's development dependencies to change or test it.

## Try the demo

From the Studio root, run `npm run studio:roam` without a configuration. Keep its terminal open and the Studio URL private. Choose **Micromanager** in Roam's app switcher. The demo shows a simulated workflow. It cannot launch agents or approve work.

## Follow real work

Stop the demo or your existing Studio before restarting it with the same [configuration](../docs/INSTALL.md#start-a-live-workspace).

```sh
npm run studio:roam -- /absolute/path/to/workspace.json
```

- Start work in Studio. In Roam, select a project and workflow to see tasks, dependencies, attempts and current QC results.
- Pause prevents new scheduling. Work already running continues. Resume may run every eligible step and incur model charges. It does not clear a hold.
- Read the task, operation, run and target before approving. A commit decision authorizes the implementation attempt. Integration approves a specific change into the stated target. Declining can block dependent work. Publication and decisions that cannot be fully reviewed here stay in Studio.
- If a decision is out of date, check the latest view and confirm again. If delivery is uncertain, check Studio before taking further action. Reopening the app never repeats a command.
- Use Studio for Home conversations, new goals, DAG edits, detailed evidence, comparisons, model setup and diagnostics.

## Access and recovery

The app uses Roam's owner check. It never needs a Studio link, bearer token or model credential. The opt-in launcher creates a private Unix socket at `~/.config/pi-micromanager/roam.sock`. One shared Studio can run per OS account. Other users, non-owner Roam members and session agents cannot use the dashboard. A process with the same OS account can access the socket. Use separate accounts for separate trust domains.

If Studio appears offline, check that both servers use the same home directory and user, that Studio started with `--roam`, and that its private directory is owned by that user with mode 0700. Keep the socket on a Linux filesystem. The view reconnects automatically. If a large workspace is marked incomplete, inspect omitted workflows in Studio.

Stop Studio with Ctrl+C and start it with `npm run studio -- /absolute/path/to/workspace.json` to turn off access. Remove the source through Roam's Plugins page to uninstall the app. This leaves Studio data intact.

## Development

Use Node.js 26.15.1 or later for plugin development. From this directory run `npm ci --ignore-scripts`, `npm run check`, `npm test` and `npm run test:page`. Run `CHROMIUM_BIN=/absolute/path/to/chromium npm run test:browser` on Linux after building Studio. It starts an isolated Pi and Studio in a temporary home, then verifies a local decision without starting a model. Use **Apply** on Roam's Plugins page after editing a linked folder.
