import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync, mkdirSync, existsSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { failedTrial, watchdogFailure } from "../application/windows-failure.mjs";
import { recordStageRefusal } from "../application/windows-auto.mjs";
import { livePair } from "../application/windows-source.mjs";
import {
  digest,
  requestWindowsBuild,
  buildKey,
  windowsEvidence,
  putOnce,
} from "../dist/security/windows-broker.js";
function temp(t) {
  const root = mkdtempSync(join(tmpdir(), "mm-failure-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
const linked = { source: "c".repeat(40), control: "e".repeat(64), layer: "d".repeat(64) };
const failed = "Renderer failed: stage=exitc0000005 samples=1 state=sampling pid=42 lastTicks=2500000";
const closed = "Monitor disconnected: stage=exit samples=1 state=sampling pid=42 lastTicks=2500000";
const trial = { series: "a", side: "control", phase: "Cold", run: 0 };
function fixture(t, reason = closed) {
  const root = temp(t),
    dir = join(root, "control-a", "Cold");
  mkdirSync(dir, { recursive: true });
  const request = JSON.stringify({
    ...trial,
    flags: { mode: 2 },
    scg0: false,
    binary: linked.control,
    layerHash: linked.layer,
  });
  const write = (name, data) =>
    writeFileSync(join(dir, name), typeof data === "string" ? data : JSON.stringify(data));
  write("request.json", request);
  write("monitor-failure.json", { ...trial, reason, requestHash: digest(request) });
  const sample = { privateBytes: 123, freeBytes: 456, seconds: 0.25 };
  const monitor = { pid: 42, exitCode: 1, seconds: 0.3, samples: [sample] };
  const watchdog = watchdogFailure("stack\r\nError: " + reason + "\r\n    at child");
  return { write, dir, root, monitor, read: () => failedTrial(root, watchdog, linked, "off") };
}
test("a worker disconnect after a failed Vulkan startup carries only the bound error and resource observations", (t) => {
  const { write, monitor, read } = fixture(t);
  write("monitor.json", "\uFEFF" + JSON.stringify(monitor));
  write(
    "err.txt",
    "vkCreateInstance failed with error VK_ERROR_OUT_OF_HOST_MEMORY!\r\nunsafe diagnostic stderr\r\n",
  );
  const r = read();
  assert.deepEqual(r.vulkan, { call: "vkCreateInstance", error: "VK_ERROR_OUT_OF_HOST_MEMORY" });
  assert.deepEqual(
    [r.exitCode, r.pid, r.seconds, r.minFreeBytes, r.peakPrivateBytes],
    [1, 42, 0.3, 456, 123],
  );
  assert.doesNotMatch(JSON.stringify(r), /unsafe|stderr\b/);
  write("err.txt", "vkCreateDevice failed with error VK_ERROR_ARBITRARY!\n");
  assert.equal(read().vulkan, undefined);
  write("request.json", "{}");
  assert.throws(read, /Unbound/);
});
test("a private Win32 status can explain a killed worker but cannot certify exit or telemetry", (t) => {
  const { write, read, monitor } = fixture(t, failed);
  const r = read();
  assert.equal(r.exitCode, -1073741819);
  assert.equal(r.monitorHash, undefined);
  write("monitor.json", monitor);
  assert.throws(read, /Unbound/);
  for (const s of [
    failed.replace("c0000005", "00000000"),
    failed.replace("Renderer failed", "Other"),
    failed.replace("pid=42", "pid=4294967296"),
    failed + "\n" + closed,
  ])
    assert.equal(watchdogFailure(s), undefined);
});
test("stale, incomplete, ambiguous and symlinked failure evidence is never attributed to the renderer", (t) => {
  const { write, dir, monitor, read, root } = fixture(t);
  assert.throws(read, /Unbound/);
  for (const field of [{ exitCode: 0 }, { pid: 11 }, { samples: [] }, { seconds: 0.2 }]) {
    write("monitor.json", { ...monitor, ...field });
    assert.throws(read, /Unbound/);
  }
  write("monitor.json", monitor);
  symlinkSync(join(dir, "request.json"), join(dir, "err.txt"));
  assert.throws(read, /Unbound/);
  const second = join(root, "candidate-b", "Warm2");
  mkdirSync(second, { recursive: true });
  writeFileSync(join(second, "monitor-failure.json"), "{}");
  assert.throws(read, /Unbound/);
});
test("reviewed live samplers are never interchangeable, missing or wildcard", () => {
  const pairs = [
    [
      "88e59146de8bed4f4b863ad716985377f4b39edf998d3b04e1ad61e9efe14654",
      "022bbb58e2a4b385ca673143526f18c17db66856ea7816e0f453e4ee1c4c302c",
    ],
    [
      "d8e2078758366c250c359a23ca084d97aafb46dd8d3aa1d9b4809eb62424081b",
      "ae82d585bfba8339af0024031f89e4bb052fff3982cf5ce2651cd90f41ab079b",
    ],
    [
      "91cb28a013c7ef7aa8d413f720462056d051acde972957ac8f07562a4ec617d7",
      "6496fb9ffdc9551c57e810ca5c9af293a719d14d274bdba5235ab979d5b7a31e",
    ],
  ];
  for (const [driver, sampler] of pairs) {
    assert.ok(livePair(driver, sampler));
    for (const [, other] of pairs) if (sampler !== other) assert.equal(livePair(driver, other), false);
    assert.equal(livePair(driver, "0".repeat(64)), false);
    assert.equal(livePair("0".repeat(64), sampler), false);
    assert.equal(livePair(undefined, undefined), false);
  }
});
test("only an explicit pre-launch refusal imports a failed observation, never a retry", (t) => {
  const root = temp(t),
    dest = join(root, "evidence");
  const key = buildKey(
    { projectId: "p", orchestraWorkspaceId: "main", workflowId: "wf", taskId: "step-2", generation: 4 },
    "d".repeat(64),
    linked.source,
  );
  const { ticket } = requestWindowsBuild(root, key, "writer");
  const record = (fn = () => {}) => recordStageRefusal(root, ticket, dest, fn);
  assert.throws(() => record());
  assert.equal(existsSync(dest), false);
  putOnce(join(root, ticket + ".refused"), ticket);
  assert.throws(
    () =>
      record(() => {
        throw Error("stale");
      }),
    /stale/,
  );
  assert.equal(existsSync(dest), false);
  record();
  const data = windowsEvidence(root, key);
  assert.equal(data.state, "failed");
  assert.match(data.observations["outcome.json"], /No Windows launch/);
  assert.throws(() => record());
  assert.equal(existsSync(join(root, ticket + ".claimed")), false);
});
