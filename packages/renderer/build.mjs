// The React console imports index.js directly. Home uses a classic script.
// The diagram engine runs only in an opaque, network-isolated document.
import { build } from "vite";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { styles } from "./index.js";

const here = fileURLToPath(new URL(".", import.meta.url));
const out = new URL("../../dist/", import.meta.url);
// This is separate from the Studio output cleared by Vite.
await mkdir(new URL("renderer/", out), { recursive: true });

async function bundle(entry, format) {
  const result = await build({
    root: here,
    configFile: false,
    logLevel: "error",
    build: {
      write: false,
      lib: {
        entry: here + entry,
        formats: [format],
        name: "MicromanagerRenderer",
      },
      rolldownOptions: { output: { codeSplitting: false } },
    },
  });
  const output = (result[0] ?? result).output;
  if (
    output.length !== 1 ||
    output[0].type !== "chunk" ||
    output[0].imports.length
  )
    throw Error("Expected a self-contained renderer for " + entry);
  return output[0].code;
}
const emit = (file, content) => writeFile(new URL(file, out), content);
await emit("renderer/home.js", await bundle("home.js", "iife"));
await emit(
  "renderer/home.css",
  styles + (await readFile(here + "home-panels.css", "utf8")),
);
await emit("renderer/diagram.js", await bundle("diagram.js", "iife"));
