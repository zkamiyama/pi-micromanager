import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { probeDecision } from "../dist/core/verification-lane.js";
import { windowsTools } from "../dist/runtime/windows-tools.js";
import { buildKey, digest, requestWindowsBuild, ticketFor, verifyLocal } from "../dist/security/windows-broker.js";

const rows = execFileSync("lean", ["-DwarningAsError=true", "--run", "WindowsBuild.lean"], {
  cwd: new URL(".", import.meta.url),
  encoding: "utf8",
}).trim().split("\n");
assert.equal(rows.length, 390);
assert.equal(new Set(rows).size, rows.length);
const scope = { projectId: "project", orchestraWorkspaceId: "main", workflowId: "flow", taskId: "step", generation: 1 };
const policy = digest("policy");
const source = digest("committed source");
const lane = (kind) => kind.startsWith("project") ? kind+"-v1" : `${kind}-test-${policy}`;
const keyFor = (kind) => buildKey(scope, digest("repo"), "a".repeat(40), lane(kind));
const root = mkdtempSync(join(tmpdir(), "mm-verification-model-"));

// Only synthetic data is written here. No adapter or project is executed.
function observation(dir, key, [ticketOK, sourceOK, trustOK, manifestOK, targetMet, intact, revoked]) {
  const save = (file, data) => writeFileSync(file, data, { mode: 0o600, flag: "wx" });
  const ticket = ticketFor(key), prefix = join(dir, ticket);
  const header = { ticket, sha: key.sha, profile: key.profile, state: "measured" };
  const project = key.profile.startsWith("project");
  const outcome = JSON.stringify({ ...header, sourceDigest: source,
    ...(project ? {exitCode:targetMet ? 0 : 1} : {targetMet}) });
  const receipt = JSON.stringify({ ...header, files: [
    { name: "outcome.json", bytes: Buffer.byteLength(outcome), sha256: digest(outcome) },
    { name: "details.txt", bytes: 2, sha256: digest("ok") },
  ] });
  save(prefix + ".claimed", JSON.stringify({
    mode: project ? "owner-project-check" : "trust-local-windows-project-code", ticket: ticketOK ? ticket : digest("other"),
    sourceDigest: sourceOK ? source : digest("stale"), trustDigest: trustOK ? policy : digest("changed"),
  }));
  if (revoked) save(prefix + ".stop", "stop");
  mkdirSync(prefix, { mode: 0o700 });
  save(join(prefix, "0"), outcome);
  save(join(prefix, "1"), intact ? "ok" : "no");
  save(join(prefix, "receipt"), receipt);
  return manifestOK ? digest(receipt) : digest("wrong manifest");
}

try {
  for (const row of rows) {
    const [kind, ...args] = row.split(" ");
    if (kind === "access") {
      const [bound, name, matched, writer, frozen, expected] = args;
      const selected = name === "absent" ? undefined : ["invalid", "portable"].includes(name) ? name : lane(name);
      const project = name.startsWith("project");
      const local = bound === "true" ? {
        ...(project ? {kind:"project"} : {}),
        profiles: [matched === "true" ? selected : lane("check").replace(policy, digest("other"))],
        verificationReady: () => true, verificationTrust: () => policy,
        verify: () => true, execute: () => assert.fail("model may not execute"),
      } : undefined;
      const access = writer === "true" ? { kind: "implementation", locked: () => false } :
        { kind: "qc", headSha: frozen === "true" ? "a".repeat(40) : "" };
      const tools = windowsTools(root, root, scope, "test", {}, access, () => {}, local, selected, () => {}, () => 1);
      const names = project
        ? { none: [], writer: ["mm_project_evidence", "mm_project_check"], reader: ["mm_project_evidence"] }
        : { none: [], writer: ["mm_windows_evidence", "mm_windows_build"], reader: ["mm_windows_evidence"] };
      assert.deepEqual(tools.map((tool) => tool.name), names[expected], row);
    } else if (kind === "probe") {
      const [observed, held, expected] = args;
      assert.equal(probeDecision(observed, JSON.parse(held)), expected, row);
    } else {
      const bits = args.map((value) => JSON.parse(value));
      const expected = bits.pop();
      const dir = mkdtempSync(join(root, "case-"));
      if (kind === "fresh" || kind === "projectFresh") {
        const [same, secondFlag, resolved] = bits;
        const project = kind === "projectFresh";
        const previous = keyFor(project ? "project" : secondFlag ? "exclusive" : "check");
        requestWindowsBuild(dir, previous, "first");
        if (resolved) observation(dir, previous, [true, true, true, true, true, true, false]);
        const next = { ...previous, generation: 2, sha: same ? previous.sha : "b".repeat(40) };
        const request = () => requestWindowsBuild(dir, next, project && secondFlag ? "first" : "second", (key, manifest, trust) =>
          trust === policy && verifyLocal(dir, key, manifest, trust));
        if (expected) assert.doesNotThrow(request, row);
        else assert.throws(request, /do not replay/i, row);
      } else {
        assert.ok(kind === "measured" || kind === "projectMeasured");
        const key = keyFor(kind === "projectMeasured" ? "project" : "check");
        requestWindowsBuild(dir, key, "writer");
        const manifest = observation(dir, key, bits);
        assert.equal(verifyLocal(dir, key, manifest, policy), expected, row);
      }
    }
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
console.log("390 verification access, contention, replay and receipt conformance cases passed");
