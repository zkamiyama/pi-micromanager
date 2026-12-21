import { lstatSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, sep } from "node:path";

// The owner selects a trusted host executable outside all application and
// editable roots. A model profile never supplies a path or extra arguments.
export function validateAgyWorker(
  value: unknown,
  excludedRoots: readonly string[],
): string {
  try {
    if (
      typeof value !== "string" ||
      !isAbsolute(value) ||
      realpathSync(value) !== value
    )
      throw Error();
    const file = lstatSync(value);
    if (!file.isFile() || file.nlink !== 1 || !(file.mode & 0o100))
      throw Error();
    for (const st of [file, lstatSync(dirname(value))]) {
      if (
        (st.uid !== process.getuid?.() && st.uid !== 0) ||
        (st.mode & 0o022) !== 0
      )
        throw Error();
    }
    for (const root of excludedRoots) {
      const rel = relative(realpathSync(root), value);
      if (rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel))
        throw Error();
    }
    return value;
  } catch {
    throw Error(
      "Expected a trusted agyWorker executable outside Studio, state and project directories",
    );
  }
}
