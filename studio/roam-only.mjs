import { readFileSync } from "node:fs";
import { executionHost } from "./execution-host.mjs";

process.umask(0o077);
const path = process.argv[2];
if (process.argv.length > 3 || path?.startsWith("-"))
  throw Error("Usage: npm run roam [-- /path/to/workspace.json]");
const config = path ? JSON.parse(readFileSync(path, "utf8")) : {};
if (path && (!config.projects || !config.state || config.project))
  throw Error("Use a workspace with projects and state. For legacy project configs use npm run studio:roam.");
const host = await executionHost(config, true);
try {
  host.attach();
} catch (error) {
  await host.close();
  throw error;
}
let closing;
const stop = () => closing ??= host.close();
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
console.log("Micromanager " + (path ? "workspace" : "demo") +
  " ready. Open Micromanager in Pi Roam. Keep this terminal open. Ctrl+C to stop.");
