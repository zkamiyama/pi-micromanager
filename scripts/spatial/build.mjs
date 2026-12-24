// npm ci && node build.mjs /path/to/private/models
// Keep the private voice pack out of the source tree and release archives.
import { build } from "esbuild";
import {
	readFileSync,
	writeFileSync,
	cpSync,
	mkdirSync,
	readdirSync,
} from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const input = resolve(process.argv[2]);
process.chdir(dirname(fileURLToPath(import.meta.url)));
const read = (file, encoding = "utf8") => readFileSync(file, encoding);
const out = "../../spatial-local";
const runtime = "node_modules/chibi-runtime";
const bundle = await build({
	absWorkingDir: process.cwd(),
	entryPoints: ["worker.mjs"],
	bundle: true,
	format: "iife",
	minify: true,
	write: false,
	define: {
		"import.meta.url": '"file:///"',
		MODEL: JSON.stringify(read(join(input, "q4.gguf"), "base64")),
		YOMI: JSON.stringify(read(join(input, "yomi.gguf"), "base64")),
		WORDS: JSON.stringify(read(join(input, "words.tsv"))),
	},
	plugins: [
		{
			name: "offline",
			setup(b) {
				b.onLoad({ filter: /js\/(tts|yomi)\.mjs$/ }, ({ path }) => ({
					contents: read(path).replace(
						/new URL\("\.\.\/dist\/([^"]+)", import.meta.url\)/g,
						(_, file) =>
							'Uint8Array.from(atob("' +
							read(join(runtime, "dist", file), "base64") +
							'"),c=>c.charCodeAt(0))',
					),
				}));
			},
		},
	],
});
mkdirSync(out, { recursive: true });
for (const name of readdirSync("../../roam"))
	if (/\.(ts|tsx|css|json|md)$/.test(name))
		cpSync("../../roam/" + name, join(out, name));
cpSync(runtime + "/LICENSE", out + "/chibi-LICENSE");
writeFileSync(out + "/voices.bin", bundle.outputFiles[0].contents);
writeFileSync(
	out + "/voice-asset.ts",
	'export { default as voiceAsset } from "./voices.bin?url";\n',
);
writeFileSync(
	out + "/voice-config.ts",
	"export const spatialEnabled = true;\n",
);
