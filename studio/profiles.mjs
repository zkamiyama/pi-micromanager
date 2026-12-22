import { readFileSync } from "node:fs";
import { createProjectProfile } from "../application/profiles.mjs";
export { supervisorChoice, homeModel } from "../application/profiles.mjs";
export { normalizeStep } from "../application/workflow.mjs";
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
export const projectProfile = createProjectProfile(bodies);
