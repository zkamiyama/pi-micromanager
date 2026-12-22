import { randomUUID } from "node:crypto";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { digest } from "../dist/automation/quality.js";
import { projectProfile, supervisorChoice } from "./profiles.mjs";

const roles = [
  "home",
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

// Store only role indexes. Any owner change to the catalog or starting profiles
// invalidates these preferences rather than silently redirecting future prompts.
export function modelChoices(initial, state, hasProject) {
  const { models, defaults, profiles } = initial;
  const source = hash([models, defaults, profiles]);
  const file = join(state, "role-models.json");
  const saved = existsSync(file)
    ? JSON.parse(readFileSync(file, "utf8"))
    : null;
  let choices = new Map(saved?.source === source ? saved.entries : []);
  const validScope = (id) =>
    typeof id === "string" && (id === "" || hasProject(id));
  function settings(entries) {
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
              // A persisted choice predating this role cannot authorize new calls.
              if (role === "home" && index === undefined)
                return base.roles?.home;
              if ((role === "home" || role === "supervisor") && index == null)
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
  let config = settings(choices);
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
      policies: [
        policy(project, false),
        ...(project
          ? []
          : Object.keys(config.profiles).map((id) => policy(id, true))),
      ],
      models: models.map(({ provider, model }) => ({ provider, model })),
      roles: pairs((role) =>
        role === "home"
          ? selected.home === null || selected.home === undefined
            ? null
            : (selected.home.model ?? 0)
          : role === "supervisor"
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
      revision: hash([source, project, ...choices]),
    };
  }
  function save(input) {
    const { project, roles: selection, revision } = input;
    if (list(project).revision !== revision)
      throw Error("Model settings changed. Reopen settings and try again.");
    const next = new Map(choices);
    if (selection === null) next.delete(project);
    else next.set(project, selection);
    const updated = settings(next);
    const tmp = file + "." + randomUUID();
    try {
      writeFileSync(tmp, JSON.stringify({ source, entries: [...next] }), {
        flag: "wx",
        mode: 0o600,
      });
      renameSync(tmp, file);
    } finally {
      rmSync(tmp, { force: true });
    }
    choices = next;
    config = updated;
    return list(project);
  }
  return {
    list,
    save,
    get config() {
      return config;
    },
  };
}
