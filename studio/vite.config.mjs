import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
export default {
  resolve: { alias: { "node:crypto": fileURLToPath(new URL("hash.ts", import.meta.url)) } },
  plugins: [tailwindcss()],
  build: { chunkSizeWarningLimit: 1400 },
};
