/** Collect the same nine modules that the live layer observed, outside timed intervals. */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual as equal } from "node:util";
import { digest } from "../dist/security/windows-broker.js";
import { check } from "./windows-source.mjs";
const modules = {
  vertexMain: "gltf_raster.slang.h",
  fragmentMain: "gltf_raster.slang.fragment_main_only.spv",
  fragmentWireframeMain: "gltf_raster.slang.fragment_only.spv",
  screenspace_classifier: "screenspace_classifier_pass.comp.slang.h",
  screenspace_composite: "screenspace_composite_pass.comp.slang.spv",
  ...Object.fromEntries(
    ["rt", "sssr", "denoiser", "sharc"].map((k) => [
      "screenspace_" + k + "_pass",
      "screenspace.comp.slang." + k + "_pass.spv",
    ]),
  ),
};
export function moduleBytes(bytes, header) {
  if (!header) return bytes;
  const text = bytes.toString("ascii");
  const frame =
    /^const uint32_t (\w+)\[\]\s*=\s*\{([^{}]+)\};\s*const size_t \1_sizeInBytes = (\d+);\s*$/.exec(text);
  check(frame && Number(frame[3]) <= 16 * 1024 * 1024, "Unrecognized Slang header");
  const result = Buffer.alloc(Number(frame[3]));
  let offset = 0;
  for (const match of frame[2].matchAll(/0x[\da-fA-F]{8}/g)) {
    result.writeUInt32LE(Number(match[0]), offset);
    offset += 4;
  }
  check(
    offset > 0 &&
      offset === result.length &&
      result.readUInt32LE(0) === 0x07230203 &&
      !frame[2].replace(/0x[\da-fA-F]{8}|[,\s]/g, ""),
    "Invalid Slang payload",
  );
  return result;
}
// The independent inspector validates a fresh extraction, while the raw audit
// validates the original generated sidecar. Check both bindings before comparing.
export function auditModule(out, copy, identity) {
  const { input, binding, graph, sizes, reflection, comparison, assemblySha256, abiSha256 } = out;
  const args = ["--target-env", "vulkan1.4", "--scalar-block-layout"];
  check(
    Object.entries(identity).every(([key, value]) => binding[key] === value) &&
      equal(out.validation, [...args, copy]) &&
      abiSha256 === digest(JSON.stringify(out.abi)),
    "Unbound SPIR-V inspection",
  );
  return {
    role: input.role,
    entry: input.entry,
    stage: binding.stage,
    bytes: input.bytes,
    sha256: input.sha256,
    recipeSha256: binding.recipeSha256,
    validation: [...args, binding.path],
    assemblySha256,
    abiSha256,
    graph,
    sizes,
    reflection,
    comparison: comparison.status,
    ...(comparison.differences ? { differenceCount: comparison.differences.length } : {}),
    comparisonSha256: digest(JSON.stringify(comparison)),
  };
}
export function inspectShaders({
  win,
  work,
  src,
  build,
  linked,
  release,
  invoke,
  node22,
  collect,
  record,
  identity,
}) {
  const folder = join(work, "spirv"),
    result = join(work, "on", "result.json"),
    exe = join(release, "render_cli.exe");
  const rows = JSON.parse(readFileSync(result, "utf8")).rows.filter((r) => r.side === "candidate");
  const image = readFileSync(exe);
  check(rows.length === 9 && digest(image) === linked.binary, "Missing runtime samples or executable");
  mkdirSync(folder);
  const sdk = win("/mnt/c/VulkanSDK/1.4.341.1/Bin");
  const jobs = [],
    audit = [];
  for (const [role, file] of Object.entries(modules)) {
    const bytes = moduleBytes(readFileSync(join(build, "aspirin3d", "_autogen", file)), file.endsWith(".h"));
    const sha256 = digest(bytes);
    check(
      image.includes(bytes) &&
        rows.every((row) => {
          const matching = row.metrics.jobs.filter((j) => j.role === role);
          return (
            row.binary === linked.binary &&
            row.layout?.pid === row.pid &&
            row.layout.scalarBlockLayout === true &&
            matching.length === 1 &&
            Number(matching[0].pid) === row.pid &&
            matching[0].sha256 === sha256 &&
            Number(matching[0].bytes) === bytes.length
          );
        }),
      "SPIR-V runtime binding mismatch",
    );
    const prefix = join(folder, role),
      spv = prefix + ".spv";
    writeFileSync(spv, bytes, { flag: "wx" });
    const script = win(join(src, "scripts", "scg0_inspect.mjs"));
    const program = `import {pathToFileURL} from 'node:url';process.env.PATH=${JSON.stringify(sdk)}+';'+process.env.PATH;await import(pathToFileURL(process.argv[1]));`;
    check(
      invoke(
        "inspect-" + role,
        node22,
        [
          "--input-type=module",
          "-e",
          program,
          script,
          win(result),
          role,
          win(spv),
          win(exe),
          "vulkan1.4",
          win(folder) + "\\" + role,
        ],
        120000,
      ) === 0,
      "SPIR-V inspection failed",
    );
    const out = JSON.parse(readFileSync(prefix + ".json", "utf8"));
    check(
      out.input.role === role &&
        out.input.sha256 === sha256 &&
        out.layout?.scalarBlockLayout === true &&
        out.target === "vulkan1.4" &&
        out.graph.unknown.length === 0 &&
        out.graph.functions.length > 0 &&
        out.assemblySha256 === digest(readFileSync(prefix + ".spvasm")),
      "Incomplete SPIR-V evidence",
    );
    if (identity) audit.push(auditModule(out, win(spv), identity));
    const reachableBytes = out.graph.functions.reduce((n, id) => n + out.sizes[id], 0);
    check(
      Number.isSafeInteger(reachableBytes) && reachableBytes > 0 && reachableBytes <= bytes.length,
      "Invalid call closure",
    );
    jobs.push({
      role,
      sha256,
      bytes: bytes.length,
      functions: out.graph.functions.length,
      reachableBytes,
      assemblySha256: out.assemblySha256,
      reflection: out.reflection,
      comparison: out.comparison.status,
      differences: out.comparison.differences?.length,
    });
    collect("spirv/" + role + ".json", prefix + ".json");
  }
  record("spirv.json", {
    source: linked.source,
    binary: linked.binary,
    target: "vulkan1.4",
    jobs,
    semanticEquivalence: "unverified",
    executedPaths: "unknown",
  });
  return audit;
}
