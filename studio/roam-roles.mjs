// Check the same catalog indexes and inherited policies as Studio's model editor.
// Authentication and the trusted model catalog stay on the Studio host.
import { validateEfforts } from "./role-effort.mjs";
import { roleConflict } from "../packages/renderer/workspace-state.js";

const names = ["home", "planner", "implementer", "qc", "architect", "supervisor"];
const exact = (value, keys) => value && typeof value === "object" && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const scope = (project) => typeof project === "string" && (project === "" ||
  (/^[a-z][a-z0-9-]{0,38}$/.test(project) && !["constructor", "prototype", "new"].includes(project)));
const identifier = (id, max) => typeof id === "string" && id.trim() && id.length <= max &&
  !/[\u0000-\u001f\u007f]|(?:bearer |sk-[\w-]{8}|gh[pousr]_|github_pat_|api[_ -]?key=)/i.test(id);
// Roam reserves a null field on its wire. Studio has five configurable roles.
const active = ({ home: _unused, ...roles }) => roles;
const message = (text) => Object.assign(Error(text), { publicMessage: true });

function view({ levels, efforts, revision, models, roles, overridden, projectRoles }) {
  return {
    revision, overridden, projectRoles: projectRoles.filter((role) => names.includes(role)),
    models: models.map(({ provider, model }) => ({ provider, model })),
    roles: { ...roles, home: null }, levels, efforts: { ...efforts, home: null },
  };
}

function allowed(models, roles) {
  return exact(roles, names) && names.every((role) => {
    const index = roles[role];
    if (role === "home") return index === null;
    if (index === null) return role === "supervisor";
    return Number.isSafeInteger(index) && index >= 0 && index < models.length &&
      (models[index].provider !== "agy" || role === "implementer" || role === "qc");
  });
}

export async function rolesOperation(engine, op, input) {
  const list = op === "roles.list";
  if ((!list && op !== "roles.check" && op !== "roles.save") ||
      !exact(input, list ? ["project"] : ["project", "revision", "roles", ...(input?.efforts !== undefined ? ["efforts"] : [])]) ||
      !scope(input.project))
    throw Error("Invalid model request");
  const { project, revision, roles } = input;
  const current = await engine.execute("pi.models", { project });
  // A malformed unused catalog entry must not expose an arbitrary object in the picker.
  if (!current.models.every(({ provider, model }) => identifier(provider, 120) && identifier(model, 160)))
    throw Error("Invalid model catalog");
  if (list) return view(current);
  if (revision !== current.revision)
    throw message("Model settings changed. Reload and review the current choices.");
  if (input.efforts !== undefined) validateEfforts(current.levels, roles, input.efforts);
  if (roles !== null || op === "roles.check") {
    if (!allowed(current.models, roles)) throw Error("Invalid role selection");
    const conflict = roleConflict(current, roles);
    if (op === "roles.check") return { conflict };
    if (conflict) throw message("Resolve the role conflict before saving.");
  }
  // The host rechecks the same revision when saving, including after a reset race.
  return view(await engine.execute("pi.select", {
    project, revision, ...(input.efforts && { efforts: active(input.efforts) }), roles: roles === null ? null : active(roles),
  }));
}
