import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { snapshot } from "./diagnostic-export.mjs";
const [, , state, output] = process.argv;
if (!state || !output)
  throw Error("Usage: npm run diagnostics -- STATE_DIRECTORY NEW.zip");
writeFileSync(output, await snapshot(resolve(state), undefined, 0, true), {
  flag: "wx",
  mode: 0o600,
});
console.log("Diagnostic archive created. Review before sharing.");
