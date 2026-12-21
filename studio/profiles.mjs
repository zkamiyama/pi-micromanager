import { readFileSync } from "node:fs";
import { parseQuality, digest } from "../dist/automation/quality.js";
import { parseAutopilotConfig } from "../dist/automation/ledger.js";
const roles = ["planner", "implementer", "qc", "architect"];
const bodies = Object.fromEntries(
  [...roles, "rework", "verifier"].map((k) => [
    k,
    readFileSync(
      new URL("./agents/" + k + ".md", import.meta.url),
      "utf8",
    ).trim(),
  ]),
);
function ok(v) {
  if (!v) throw Error("Invalid workspace quality profile");
}
export function projectProfile(config, project) {
  const settings = Object.hasOwn(config.profiles ?? {}, project)
    ? config.profiles[project]
    : {};
  const p = { ...config.defaults, ...settings };
  ok(
    Object.keys(p).every((k) =>
      [
        "tdd",
        "test",
        "roles",
        "proof",
        "attempts",
        "requireDistinctQc",
      ].includes(k),
    ),
  );
  const choices = { ...config.defaults?.roles, ...settings.roles };
  ok(Object.keys(choices).every((k) => roles.includes(k)));
  const models = Object.fromEntries(
    roles.map((k) => {
      const choice = choices[k] ?? {};
      ok(
        typeof choice === "object" &&
          !Array.isArray(choice) &&
          Object.keys(choice).every((name) =>
            ["model", "effort"].includes(name),
          ),
      );
      const { model = 0, effort } = choice;
      ok(
        Number.isInteger(model) &&
          config.models[model] &&
          (effort === undefined ||
            ["minimal", "low", "medium", "high", "xhigh"].includes(effort)),
      );
      if (config.models[model].provider === "agy") {
        ok(
          config.agyWorker &&
            config.models[model].model === "default" &&
            (k === "implementer" || k === "qc"),
        );
        return [k, { ...config.models[model] }];
      }
      return [k, { ...config.models[model], ...(effort ? { effort } : {}) }];
    }),
  );
  ok(
    p.requireDistinctQc === undefined ||
      typeof p.requireDistinctQc === "boolean",
  );
  if (p.requireDistinctQc)
    ok(
      models.qc.model !== models.implementer.model ||
        models.qc.provider !== models.implementer.provider,
    );
  const cmd = p.test ?? { file: "node", args: ["--test"] };
  ok(
    !Object.hasOwn(cmd, "execution") &&
      ["file", "args", "timeoutMs"].every(
        (k) => k === "timeoutMs" || Object.hasOwn(cmd, k),
      ) &&
      Object.keys(cmd).every((k) => ["file", "args", "timeoutMs"].includes(k)),
  );
  const { test, maxAttempts } = parseAutopilotConfig({
    runtime: "durable",
    managedWorktrees: true,
    models,
    test: { ...cmd, execution: "sandbox" },
    maxAttempts: p.attempts ?? 3,
  });
  ok(
    JSON.stringify(test).length <= 900 &&
      !JSON.stringify(test).includes("\\u0000"),
  );
  const quality = parseQuality({
    ...bodies,
    profile: digest(JSON.stringify({ protocol: 3, models, test, maxAttempts })),
    tdd: p.tdd ?? "node",
    proof: p.proof,
  });
  return { models, test, maxAttempts, quality };
}
export function normalizeStep(step) {
  const text = (s, max = 350) => {
    if (
      typeof s !== "string" ||
      !s.trim() ||
      s.length > max ||
      s.includes("\0")
    )
      throw Error("Invalid work specification");
    return s.trim();
  };
  const title = text(step.title, 150);
  const criteria = step.criteria?.map((x) => text(x));
  if (
    !Array.isArray(criteria) ||
    criteria.length < 2 ||
    criteria.length > 6 ||
    new Set(criteria.map((s) => s.toLowerCase())).size !== criteria.length
  )
    throw Error("Provide 2–6 distinct acceptance criteria");
  return {
    title,
    requirements: text(step.requirements, 750),
    constraints: text(step.constraints),
    nonGoals: text(step.nonGoals),
    criteria,
    after: step.after ?? [],
  };
}
