import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  root: "app",
  base: "./",
  publicDir: "../public",
  plugins: [react()],
  build: {
    outDir: "../dist",
    emptyOutDir: true,
    // The portable HTML inlines only the main script: lazily imported
    // modules (eSpeak NG for DA_VOICE) stay in it and run on first use.
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
