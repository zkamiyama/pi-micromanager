// Node unit tests resolve Pi Roam's asset URL import to the same file on disk.
import { registerHooks } from "node:module";

registerHooks({
	load(url, context, next) {
		if (url === new URL("../voice-runtime.bin?url", import.meta.url).href)
			return { format: "module", shortCircuit: true, source: `export default ${JSON.stringify(url)}` };
		return next(url, context);
	},
});
