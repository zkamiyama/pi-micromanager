import { parseQuality, digest } from "../dist/automation/quality.js";
import { parseAutopilotConfig } from "../dist/automation/ledger.js";
const roles = ["planner", "implementer", "qc", "architect"];
function ok(v) {
  if (!v) throw Error("Invalid workspace quality profile");
}
// Never infer model capability or enable paid advice merely because QC changed.
// A deliberately selected Architect can double as Supervisor on new workflows.
export function supervisorChoice(config, choices) {
  const architect = config.models[choices.architect?.model],
    qc = config.models[choices.qc?.model ?? 0],
    eligible =
      architect &&
      qc &&
      (architect.provider !== qc.provider || architect.model !== qc.model);
  if (choices.supervisor === null) return null;
  if (choices.supervisor === undefined)
    return eligible ? choices.architect : null;
  if (!eligible)
    throw Error("Choose an Architect different from QC to enable recovery.");
  ok(Number.isInteger(choices.supervisor?.model));
  return choices.supervisor;
}
function resolveRole(config, k, choice) {
  ok(
    typeof choice === "object" &&
      !Array.isArray(choice) &&
      Object.keys(choice).every((name) => ["model", "effort"].includes(name)),
  );
  const { model = 0, effort } = choice;
  ok(
    Number.isInteger(model) &&
      config.models[model] &&
      (effort === undefined ||
        ["off", "minimal", "low", "medium", "high", "xhigh", "max"].includes(effort)),
  );
  if (config.models[model].provider === "agy") {
    ok(
      config.agyWorker &&
        config.models[model].model === "default" &&
        (k === "implementer" || k === "qc"),
    );
    return { ...config.models[model] };
  }
  return { ...config.models[model], ...(effort ? { effort } : {}) };
}
export function homeModel(config, project) {
  const choice = {
    ...config.defaults?.roles,
    ...config.profiles?.[project]?.roles,
  }.home;
  return choice == null ? undefined : resolveRole(config, "home", choice);
}
export function createProjectProfile(bodies) {
  return function projectProfile(config, project, { legacyBatch = false, previousRouting = false } = {}) {
    const settings = Object.hasOwn(config.profiles ?? {}, project)
      ? config.profiles[project]
      : {};
    const p = { ...config.defaults, ...settings };
    ok(!Object.hasOwn(config.defaults ?? {}, "localYolo"));
    ok(!Object.hasOwn(settings, "localYolo") || typeof settings.localYolo === "boolean");
    const localYolo = settings.localYolo === true;

    ok(
      Object.keys(p).every((k) =>
        [
          "tdd",
          "test",
          "roles",
          "proof",
          "attempts",
          "architectAfter",
          "cascade",
          "supervisorAfter",
          "requireDistinctQc", "localYolo",
        ].includes(k),
      ),
    );
    const choices = { ...config.defaults?.roles, ...settings.roles };
    ok(
      Object.keys(choices).every(
        (k) => roles.includes(k) || k === "home" || k === "supervisor",
      ),
    );
    const resolve = (k, choice) => resolveRole(config, k, choice);
    homeModel(config, project);
    const models = Object.fromEntries(
      roles.map((k) => [k, resolve(k, choices[k] ?? {})]),
    );
    // A legacy retry can have an explicit diagnostic Architect without ever
    // authorizing a Supervisor. The batch still checks its original profile hash.
    const supervisor =
      legacyBatch && choices.supervisor === undefined
        ? null
        : supervisorChoice(config, choices);
    const defaultAudit = p.cascade === undefined && !previousRouting && !legacyBatch &&
      (p.attempts ?? 6) >= (p.architectAfter ?? 3) + 2;
    if(p.cascade!==undefined && p.cascade!==false)ok(supervisor&&Array.isArray(p.cascade));
    const recovery = supervisor
      ? {
          supervisor: resolve("supervisor", supervisor),
          ...(defaultAudit ? { cascade: [resolve("supervisor", supervisor)] } : p.cascade ? { cascade: p.cascade.map(choice=>{
            ok(Number.isInteger(choice?.model));
            return resolve("architect",choice);
          }) } : {}),
          architectAfter: p.architectAfter ?? 3,
          supervisorAfter: p.supervisorAfter ?? 5,
        }
      : undefined;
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
      maxAttempts: p.attempts ?? (p.cascade ? 10 : recovery ? 6 : 3),
      recovery,
    });
    ok(
      JSON.stringify(test).length <= 900 &&
        !JSON.stringify(test).includes("\\u0000"),
    );
    const quality = parseQuality({
      ...bodies,
      profile: digest(
        JSON.stringify({ protocol: 3, ...(localYolo && { localYolo }), models, test, maxAttempts, recovery }),
      ),
      tdd: p.tdd ?? "node",
      proof: p.proof,
    });
    return {
      models,
      test,
      maxAttempts,
      quality,
      ...(localYolo && { localYolo }),
      ...(recovery ? { recovery } : {}),
    };
  };
}
