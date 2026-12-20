// Standalone file preview uses the same deterministic transitions. No network or live adapter.
import { build } from "vite";
import { fileURLToPath } from "node:url";
import { writeFileSync } from "node:fs";
import { demoHost } from "./demo.mjs";
const engine = demoHost();
const [workflow] = engine.request("list", null);
engine.close();
const result = await build({
  root: fileURLToPath(new URL(".", import.meta.url)),
  mode: "preview",
  logLevel: "error",
  define: { __SAMPLE__: JSON.stringify(workflow) },
  resolve: {
    alias: {
      "node:crypto": fileURLToPath(new URL("hash.ts", import.meta.url)),
    },
  },
  build: {
    write: false,
    cssCodeSplit: false,
    rolldownOptions: { output: { codeSplitting: false, format: "iife" } },
  },
});
const out = result[0]?.output || result.output;
const scripts = out.filter((f) => f.type === "chunk");
if (scripts.length !== 1) throw Error("Unexpected dynamic chunk");
const css = out.find((f) => f.fileName.endsWith(".css")).source;
const js = scripts[0].code.replace(/<\/script/gi, "<\\/script");
writeFileSync(
  "dist/micromanager-demo.html",
  `<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:"><title>Micromanager · Demo</title><style>${css}</style><body><div id="root"></div><script>${js}</script></body></html>`,
);
