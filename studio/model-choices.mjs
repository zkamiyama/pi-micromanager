import {cliBase} from "../application/cli-catalog.mjs";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { capabilities, validateEfforts } from "./role-effort.mjs";
import { localRuntime } from "./pi-catalog.mjs";
import { digest } from "../dist/automation/quality.js";
import { projectProfile, supervisorChoice } from "./profiles.mjs";

const roles = [
  "planner",
  "implementer",
  "qc",
  "architect",
  "supervisor",
];
const hash = (value) => digest(JSON.stringify(value));
const pairs = (fn) => Object.fromEntries(roles.map((role) => [role, fn(role)]));
const check = (ok) => {
  if (!ok) throw Error("Invalid workspace model selection");
};

// Persist role indexes and explicit reasoning levels separately. Any owner change to the catalog or starting profiles
// invalidates these preferences rather than silently redirecting future prompts.
export function modelChoices(initial, state, hasProject, catalog = localRuntime) {
  const { models, defaults, profiles } = initial;
  const source = hash([models, defaults, profiles]);
  const base = initial[cliBase] && hash([initial[cliBase], defaults, profiles]);
  const file = join(state, "role-models.json");
  const saved = existsSync(file)
    ? JSON.parse(readFileSync(file, "utf8"))
    : null;
  function restore() {
    if (!saved) return [];
    if (saved.source === source || (base && saved.source === base)) return saved.entries;
    if (!base || saved.base !== base || !Array.isArray(saved.catalog)) return [];
    // A new provider can change the order. Never silently switch a saved role.
    return saved.entries.map(([project, roles]) => [project, Object.fromEntries(
      Object.entries(roles).map(([role, index]) => {
        if (index === null) return [role,null];
        const old = saved.catalog[index];
        const current = models.findIndex(m => m.provider === old?.provider && m.model === old.model);
        if (current < 0) throw Error("Saved role model unavailable. Restore the Pi model before restarting.");
        return [role,current];
      })
    )]);
  }
  let choices = new Map(restore());
  let overrides = new Map((saved?.efforts ?? []).filter(([id]) => choices.has(id)));
  for (const selection of [...choices.values(), ...overrides.values()]) delete selection.home;
  let levels;
  async function loadLevels() {
    if (!levels) levels = capabilities(models, await catalog());
  }
  const validScope = (id) =>
    typeof id === "string" && (id === "" || hasProject(id));
  function settings(entries, effortMap) {
    const cfg = { ...initial, profiles: { ...profiles } };
    for (const [id, selection] of entries) {
      check(
        validScope(id) &&
          selection &&
          Object.keys(selection).every((role) => roles.includes(role)),
      );
      const base = (id ? profiles?.[id] : defaults) ?? {};
      const changed = {
        ...base,
        roles: Object.fromEntries(
          Object.entries(
            pairs((role) => {
              const index = selection[role];
              if (role === "supervisor" && index == null)
                return null;
              check(
                Number.isInteger(index) && index >= 0 && index < models.length,
              );
              const current =
                base.roles?.[role] ??
                defaults?.roles?.[role] ??
                (role === "supervisor" && index === selection.architect
                  ? (base.roles?.architect ?? defaults?.roles?.architect)
                  : undefined);
              const explicit = effortMap.get(id);
              if (explicit && Object.hasOwn(explicit, role))
                return { model: index, ...(explicit[role] && { effort: explicit[role] }) };
              // Legacy clients only send indexes. Drop a known incompatible inherited level.
              if (levels?.[index]?.length && current?.effort && !levels[index].includes(current.effort))
                return { model: index };
              return { ...current, model: index };
            }),
          ).filter(([, value]) => value !== undefined),
        ),
      };
      if (id) cfg.profiles[id] = changed;
      else cfg.defaults = changed;
    }
    for (const id of ["", ...Object.keys(cfg.profiles)])
      projectProfile(cfg, id);
    return cfg;
  }
  let config = settings(choices, overrides);
  // A workspace edit must also work in projects that inherit only some
  // roles. Send indexes and constraints, never private profile details.
  function policy(id, inherited) {
    const profile = config.profiles[id];
    const overrides = {};
    if (inherited) {
      for (const role of ["implementer", "qc", "architect", "supervisor"]) {
        const choice = profile.roles?.[role];
        // Setting just the Architect's effort does not choose a model
        // for supervision. Keep that distinction when editing defaults.
        if (choice !== undefined)
          overrides[role] =
            role === "architect" || role === "supervisor"
              ? (choice?.model ?? null)
              : (choice?.model ?? 0);
      }
    }
    return {
      project: id,
      distinctQc:
        profile?.requireDistinctQc ??
        config.defaults?.requireDistinctQc ??
        false,
      needsSupervisor: !!(profile?.cascade ?? config.defaults?.cascade),
      overrides,
    };
  }
  function list(project) {
    check(validScope(project));
    const selected = {
      ...config.defaults?.roles,
      ...config.profiles[project]?.roles,
    };
    return {
      levels: levels ?? models.map(() => []),
      efforts: pairs(role => {
        const choice = role === "supervisor" ? supervisorChoice(config, selected) : selected[role];
        if (choice == null && role === "supervisor") return null;
        return choice?.effort ?? models[choice?.model ?? 0]?.effort ?? null;
      }),
      policies: [
        policy(project, false),
        ...(project
          ? []
          : Object.keys(config.profiles).map((id) => policy(id, true))),
      ],
      models: models.map(({ provider, model }) => ({ provider, model })),
      roles: pairs((role) =>
        role === "supervisor"
          ? (supervisorChoice(config, selected)?.model ?? null)
          : (selected[role]?.model ?? 0),
      ),
      cascade: config.profiles[project]?.cascade ?? config.defaults?.cascade,
      attempts: config.profiles[project]?.attempts ?? config.defaults?.attempts,
      architectAfter:
        config.profiles[project]?.architectAfter ??
        config.defaults?.architectAfter ??
        3,
      supervisorAfter:
        config.profiles[project]?.supervisorAfter ??
        config.defaults?.supervisorAfter ??
        5,
      suggestSupervisor: selected.supervisor === undefined,
      overridden: choices.has(project),
      projectRoles: roles.filter((role) =>
        Object.hasOwn(profiles?.[project]?.roles ?? {}, role),
      ),
      revision: hash([source, project, [...choices], [...overrides], levels]),
    };
  }
  function save(input) {
    const { project, roles: selection, revision } = input;
    if (list(project).revision !== revision)
      throw Error("Model settings changed. Reopen settings and try again.");
    const next = new Map(choices);
    if (selection === null) next.delete(project);
    else next.set(project, selection);
    const nextOverrides = new Map(overrides);
    if (input.efforts !== undefined) {
      validateEfforts(levels ?? [], selection, input.efforts);
      nextOverrides.set(project, pairs(role => input.efforts[role]));
    } else if (selection === null) nextOverrides.delete(project);
    else if (overrides.has(project)) {
      const before = list(project);
      nextOverrides.set(project, pairs(role =>
        selection[role] === before.roles[role] ? overrides.get(project)[role] : null));
    }
    const updated = settings(next, nextOverrides);
    const tmp = file + "." + randomUUID();
    try {
      writeFileSync(tmp, JSON.stringify({ source, efforts: [...nextOverrides], entries: [...next], ...(base && {base,catalog:models.map(({provider,model})=>({provider,model}))}) }), {
        flag: "wx",
        mode: 0o600,
      });
      renameSync(tmp, file);
    } finally {
      rmSync(tmp, { force: true });
    }
    overrides = nextOverrides;
    choices = next;
    config = updated;
    return list(project);
  }
  return {
    list, loadLevels,
    save,
    get config() {
      return config;
    },
  };
}
