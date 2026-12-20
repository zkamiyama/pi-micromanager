import tailwindcss from "@tailwindcss/vite";
export default {
  plugins: [tailwindcss()],
  build: { chunkSizeWarningLimit: 1400 },
};
