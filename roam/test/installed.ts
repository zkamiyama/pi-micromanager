// The SDK resolves built-in contracts from the running app. A development
// node_modules inside the plugin would make them look like private imports.
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";

export async function installedPlugin(t: TestContext): Promise<string> {
	const root = await mkdtemp(join(tmpdir(), "mm-roam-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const plugin = join(root, "roam");
	await cp(fileURLToPath(new URL("../", import.meta.url)), plugin, {
		recursive: true,
		filter: (path) => basename(path) !== "node_modules",
	});
	return plugin;
}
