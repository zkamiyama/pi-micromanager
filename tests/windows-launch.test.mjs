import test from "node:test";
import assert from "node:assert/strict";
import { digest } from "../dist/security/windows-broker.js";
import { stagedDriver } from "../application/windows-source.mjs";
import { cacheIdentity, validateAudit } from "../application/windows-hyb.mjs";
import { auditModule } from "../application/windows-inspect.mjs";

test("read normalized CMake paths but bind the actual cache file to the link", () => {
  const raw = Buffer.from("CMAKE_HOME_DIRECTORY:INTERNAL=F:\\build\\src\r\n");
  const { text, sha256 } = cacheIdentity(raw);
  assert.equal(text, "CMAKE_HOME_DIRECTORY:INTERNAL=F:/build/src\r\n");
  assert.equal(sha256, digest(raw));
  assert.notEqual(sha256, digest(text));
});

const pairs = {
  deltas: Array.from({ length: 9 }, (_, i) => ({ deltaSeconds: i })),
  off: { targetMet: false },
  on: { targetMet: true },
};
const build = {
  source: "a".repeat(40),
  binary: digest("binary"),
  layer: digest("layer"),
  closure: {
    harness: {
      "scripts/hyb_compare.mjs": stagedDriver,
      "scripts/hyb_trial.ps1": "6496fb9ffdc9551c57e810ca5c9af293a719d14d274bdba5235ab979d5b7a31e",
    },
  },
};
const identity = {
  source: build.source,
  binary: build.binary,
  layer: build.layer,
  manifestSha256: digest("link"),
  resultSha256: digest("on"),
};
const layout = ["--target-env", "vulkan1.4", "--scalar-block-layout"];
const probe = "F:\\copy.spv";
function output(n = 0) {
  const role = "role" + n;
  return {
    input: { role, sha256: digest(role), bytes: "124", entry: "main" },
    binding: {
      ...identity,
      path: "F:\\original" + n + ".spv",
      stage: 32,
      recipeSha256: digest("recipe" + n),
    },
    graph: { functions: ["%1"], unknown: [] },
    sizes: { "%1": 16 },
    reflection: [],
    comparison: { status: "unknown" },
    abi: ["OpTypeInt"],
    abiSha256: digest('["OpTypeInt"]'),
    assemblySha256: digest("asm"),
    validation: [...layout, probe],
  };
}

test("module comparison binds the independently inspected copy back to the generated input", () => {
  const out = output();
  const summary = auditModule(out, probe, identity);
  assert.deepEqual(summary.validation, [...layout, out.binding.path]);
  // The raw input byte count is a decimal string in the renderer transcript.
  assert.equal(summary.bytes, "124");
  assert.ok(!Object.hasOwn(summary, "differenceCount"));
  out.comparison = { status: "instruction comparison only", differences: [] };
  assert.equal(auditModule(out, probe, identity).differenceCount, 0);
  out.comparison = { status: "unknown" };
  assert.equal(summary.comparisonSha256, digest(JSON.stringify(out.comparison)));
  for (const bad of [
    { ...out, abi: [] },
    { ...out, validation: layout },
    { ...out, validation: [...layout, out.binding.path] },
    {
      ...out,
      binding: { ...out.binding, manifestSha256: digest("wrong link") },
    },
  ])
    assert.throws(() => auditModule(bad, probe, identity));
});

test("the staged profile requires all nine pairs AND the expanded raw replay, never just a matching summary", () => {
  const memory = Object.fromEntries(
    ["off", "on"].map((k) => [k, Array.from({ length: 18 }, (_, pid) => ({ pid, peakPrivateBytes: 1000 }))]),
  );
  const modules = Array.from({ length: 9 }, (_, n) => auditModule(output(n), probe, identity));
  const facts = { identity, memory, modules, offResultSha256: digest("off") };
  const full = {
    ...pairs,
    build,
    ...facts,
    semanticEquivalence: "unverified",
    executedPaths: "unknown",
  };
  const verify = (x) => validateAudit(x, pairs, build, facts);
  verify(JSON.parse(JSON.stringify(full)));
  assert.throws(() => verify(pairs));
  for (const edit of [
    (r) => (r.off.targetMet = true),
    (r) => r.deltas[0].deltaSeconds++,
    (r) => (r.build.binary = digest("exe")),
    (r) => r.memory.on[11].pid++,
    (r) => (r.identity.resultSha256 = digest("off")),
    (r) => r.modules.pop(),
    (r) => (r.modules[5].abiSha256 = digest("wrong")),
    (r) => (r.semanticEquivalence = "verified"),
    (r) => delete r.offResultSha256,
  ]) {
    const bad = structuredClone(full);
    edit(bad);
    assert.throws(() => verify(bad));
  }
  const legacy = {
    ...build,
    closure: {
      harness: {
        "scripts/hyb_compare.mjs": "d8e2078758366c250c359a23ca084d97aafb46dd8d3aa1d9b4809eb62424081b",
        "scripts/hyb_trial.ps1": "ae82d585bfba8339af0024031f89e4bb052fff3982cf5ce2651cd90f41ab079b",
      },
    },
  };
  validateAudit(pairs, pairs, legacy);
  assert.throws(() => validateAudit(full, pairs, legacy));
  legacy.closure.harness["scripts/hyb_trial.ps1"] = build.closure.harness["scripts/hyb_trial.ps1"];
  assert.throws(() => validateAudit(pairs, pairs, legacy), /Unknown HYB pair/);
});
