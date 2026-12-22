import { spawn } from "node:child_process";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join, isAbsolute } from "node:path";
import { tmpdir } from "node:os";
import { createInterface } from "node:readline";

const agent = "micromanager-preview";
export function agyPlanner(file, schema, instructions) {
  if (typeof file !== "string" || !isAbsolute(file) || file.includes("\0"))
    throw Error("Expected an absolute agyPlanner path");
  return async (_config, payload, format, prompt = instructions) => {
    const cwd = await mkdtemp(join(tmpdir(), "mm-agy-"));
    try {
      const dir = join(cwd, ".agents", "agents");
      await mkdir(dir, { recursive: true });
      await writeFile(
        join(dir, agent + ".md"),
        `---
name: ${agent}
description: Advise the workspace owner and propose plans for review.
excludeDefaultComponents: true
tools: []
---
${prompt.replace(/Use (?:propose_workspace_plan exactly|home_update|diagnose_workspace) once\./, "Return one JSON object matching the supplied schema.")}
`,
      );
      return await run(file, cwd, format?.parameters ?? schema, payload);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  };
}
function run(file, cwd, schema, payload) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      file,
      [
        "--agent",
        agent,
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--json-schema",
        JSON.stringify(schema),
      ],
      {
        cwd,
        stdio: ["pipe", "pipe", "ignore"],
        env: {
          HOME: process.env.HOME,
          PATH: process.env.PATH,
          LANG: process.env.LANG,
        },
      },
    );
    let sent = false,
      failed = false,
      bytes = 0,
      plan;
    const stop = () => {
      failed = true;
      child.kill("SIGKILL");
    };
    const timer = setTimeout(stop, 90000);
    child.on("error", stop);
    child.stdin.on("error", stop);
    child.stdout.on("error", stop);
    child.stdout.on("data", (chunk) => {
      bytes += chunk.length;
      if (bytes > 1024 * 1024) stop();
    });
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on("line", (line) => {
      if (failed) return;
      try {
        const { event, init, result, step_update } = JSON.parse(line);
        if (!sent) {
          // Require a tool-free CLI before disclosing any workspace context.
          if (
            event !== "init" ||
            init.agent !== agent ||
            init.permission_mode !== "request-review" ||
            !Array.isArray(init.tools) ||
            init.tools.length
          )
            return stop();
          sent = true;
          child.stdin.end(
            JSON.stringify({
              event: "user",
              message: { content: JSON.stringify(payload) },
            }) + "\n",
          );
        } else if (
          !plan &&
          event === "result" &&
          result.status === "SUCCESS" &&
          // Home also accepts replies and DAG proposals. Each caller
          // validates its own fields before displaying or using the result.
          result.structured_output &&
          typeof result.structured_output === "object" &&
          !Array.isArray(result.structured_output) &&
          schema.required.every((key) =>
            Object.hasOwn(result.structured_output, key),
          ) &&
          Object.keys(result.structured_output).every((key) =>
            Object.hasOwn(schema.properties, key),
          )
        ) {
          plan = result.structured_output;
        } else if (
          plan ||
          event !== "step_update" ||
          step_update.step_type === "tool"
        )
          stop();
      } catch {
        stop();
      }
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (failed || code !== 0 || !plan)
        reject(
          Error(
            "Antigravity planner failed. Check agy login, stream support and tool-free agent settings.",
          ),
        );
      else resolve(plan);
    });
  });
}
