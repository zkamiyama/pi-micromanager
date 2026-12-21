// Only finite vocabularies, opaque references and bounded numeric fields cross
// the log boundary. Reapply the projection on export, including old segments.
import { createHash, randomBytes } from "node:crypto";
import {
  constants as C,
  lstatSync,
  realpathSync,
  openSync,
  closeSync,
  writeSync,
  readFileSync,
  renameSync,
  fstatSync,
} from "node:fs";
import { join } from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
export const context = new AsyncLocalStorage();
export const id = (x) =>
  typeof x === "string" && x
    ? createHash("sha256").update(x).digest("hex").slice(0, 16)
    : undefined;
export const number = (x) =>
  Number.isSafeInteger(x) && x >= 0 ? x : undefined;
export const choice = (x, list) =>
  typeof x === "string" && list.split(" ").includes(x) ? x : undefined;
export const date = (x) =>
  typeof x === "string" || number(x) !== undefined
    ? Number.isFinite(new Date(x).getTime())
      ? new Date(x).toISOString()
      : undefined
    : undefined;
export function privateState(path) {
  const s = lstatSync(path);
  if (
    !s.isDirectory() ||
    realpathSync(path) !== path ||
    s.uid !== process.getuid() ||
    s.mode & 63
  )
    throw Error("Expected private state directory");
}
const ops =
  "overview snapshot launch launch.retry plan inspect metrics pi.auth pi.select pi.models pi.catalog drafts.list drafts.settings drafts.put evidence.search home.ask home.brief home.usage home.change home.preview home.decide dag.info dag.preview dag.home dag.supervisor dag.apply act create diff agents.history agents.command auto.permission.decide auto.start auto.pause auto.configure auto.quick.configure auto.quick.start auto.quick.cancel diagnostics.preview diagnostics.ask diagnostics.zip";
const types =
  "start stop crash startup.error socket.open socket.close api.begin api.end api.error browser.error browser.rejection browser.click browser.disconnect browser.network host.warn host.error process.exit sample";
const files =
  "workspace.js home-ui.js supervision-ui.js diagnostics-ui.js server.mjs workspace.mjs host.mjs home.mjs supervision.mjs agy.mjs control-plane.js secure-control.js ledger.js workflow.js store.js registry.js git.js workflow-reports.js permissions.js report-projection.js durable-runner.js profiles.mjs batches.mjs drafts.mjs pi-auth.mjs";
function locationOf(error) {
  const frames = [];
  for (const m of String(error?.stack ?? "")
    .slice(0, 6000)
    .matchAll(/\/([\w.-]+):([0-9]+):([0-9]+)\)?$/gm))
    if (choice(m[1], files))
      frames.push({ file: m[1], line: +m[2], column: +m[3] });
  return frames.slice(0, 5);
}
const hex = (x) =>
  typeof x === "string" && /^[a-f0-9]{16}$/.test(x) ? x : undefined;
function project(r) {
  const kind = choice(r.kind, types),
    at = date(r.at);
  if (!kind || !at) throw Error("Invalid event");
  const out = {
    at,
    kind,
    action: hex(r.action),
    trace: hex(r.trace),
    project: hex(r.project),
    workflow: hex(r.workflow),
    task: hex(r.task),
    run: hex(r.run),
    op: choice(r.op, ops),
    control: choice(
      r.control,
      "home manageDag findEvidence drafts pending manual panel toggleInbox piSettings piSave task project backDAG diagnostics hubForm hubInput revisions closeInbox",
    ),
    error: choice(
      r.error,
      "Error TypeError RangeError WorkflowError SyntaxError AbortError ReferenceError TimeoutError AggregateError",
    ),
    code: choice(
      r.code,
      "EACCES EIO ENOENT ENOSPC EPIPE ECONNRESET ECONNREFUSED ETIMEDOUT ERR_SQLITE_ERROR ERR_SQLITE_BUSY ERR_INVALID_ARG_TYPE blocked finalization_held invalid_dependencies stale_revision",
    ),
    category: choice(
      r.category,
      "git sqlite model permission timeout network report scheduler process",
    ),
    frames: Array.isArray(r.frames)
      ? r.frames
          .slice(0, 5)
          .map((f) => ({
            file: choice(f.file, files),
            line: number(f.line),
            column: number(f.column),
          }))
      : undefined,
  };
  for (const k of [
    "ms",
    "status",
    "exit",
    "rss",
    "heap",
    "cpuMs",
    "lag",
    "width",
    "height",
    "sqliteCode",
    "clientTime",
  ])
    out[k] = number(r[k]);
  return out;
}
const limit = 262144;
function checkFile(s) {
  if (
    !s.isFile() ||
    s.uid !== process.getuid() ||
    s.nlink !== 1 ||
    s.mode & 63 ||
    s.size > limit
  )
    throw Error("Invalid diagnostic file");
}
export function recorder(state) {
  let dropped = 0;
  const file = join(state, "diagnostic.jsonl");
  function record(kind, x = {}) {
    try {
      privateState(state);
      const e = x.error,
        msg = String(e?.message ?? "").slice(0, 800);
      const category = [
        "sqlite",
        "git",
        "model",
        "permission",
        "timeout",
        "network",
        "report",
        "scheduler",
      ].find((k) => msg.toLowerCase().includes(k));
      const row = project({
        ...x,
        action: id(x.action),
        kind,
        at: Date.now(),
        trace: context.getStore() ?? randomBytes(8).toString("hex"),
        project: id(x.project),
        workflow: id(x.workflowId),
        task: id(x.taskId),
        run: id(x.runId),
        error: e?.name ?? x.name,
        code: e?.code,
        sqliteCode: e?.errcode,
        frames: e ? locationOf(e) : x.frames,
        category: category ?? x.category,
      });
      const data = JSON.stringify(row) + "\n";
      const st = lstatSync(file, { throwIfNoEntry: false });
      if (st) {
        checkFile(st);
        if (st.size + data.length > limit) renameSync(file, file + ".1");
      }
      const fd = openSync(
        file,
        C.O_WRONLY | C.O_CREAT | C.O_APPEND | C.O_NOFOLLOW | C.O_NONBLOCK,
        0o600,
      );
      try {
        checkFile(fstatSync(fd));
        if (writeSync(fd, data) !== data.length) dropped++;
      } finally {
        closeSync(fd);
      }
    } catch {
      dropped++;
    }
  }
  return {
    record,
    get dropped() {
      return dropped;
    },
  };
}
export function history(state, gaps) {
  const events = [];
  for (const file of ["diagnostic.jsonl.1", "diagnostic.jsonl"]) {
    try {
      const path = join(state, file),
        s = lstatSync(path, { throwIfNoEntry: false });
      if (!s) continue;
      checkFile(s);
      for (const line of readFileSync(path, "utf8").split("\n"))
        if (line) {
          try {
            events.push(project(JSON.parse(line)));
          } catch {
            gaps.add(file);
          }
        }
    } catch {
      gaps.add(file);
    }
  }
  return events;
}
