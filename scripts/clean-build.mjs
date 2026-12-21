// Remove stale compiler output, including the former plugin, before packaging.
import { rmSync } from "node:fs";
rmSync(new URL("../dist/", import.meta.url), { recursive: true, force: true });
