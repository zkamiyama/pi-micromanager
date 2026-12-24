import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";

// Pi owns both model capabilities and the provider-specific wire mapping.
export function capabilities(models, runtime) {
  return models.map(({ provider, model }) => {
    const entry = provider !== "agy" && runtime.getModel(provider, model);
    return entry ? getSupportedThinkingLevels(entry) : [];
  });
}

export function acceptsEffort(levels, index, value) {
  return value === null || (Number.isSafeInteger(index) &&
    typeof value === "string" && levels[index]?.includes(value) === true);
}

export function validateEfforts(levels, roles, efforts) {
  if (!roles || !efforts || typeof efforts !== "object" || Array.isArray(efforts) ||
      Object.keys(efforts).length !== Object.keys(roles).length ||
      !Object.keys(roles).every(role => Object.hasOwn(efforts, role) &&
        acceptsEffort(levels, roles[role], efforts[role])))
    throw Error("Invalid effort for selected model");
}
