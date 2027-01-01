import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vitest/config";

// Vitest gets its own config (instead of vite.config.ts) on purpose: the
// app's Vite config pulls in the React/Tailwind/SVGR plugins, none of which
// the unit tests need, and several of the modules under test are imported
// precisely because they are framework-free (pure TS, no DOM).
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // See src/test/monaco-stub.ts: monaco-editor has no resolvable entry
      // point for the test resolver, and the modules under test only need a
      // handful of its constants.
      "monaco-editor": fileURLToPath(new URL("./src/test/monaco-stub.ts", import.meta.url)),
    },
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    restoreMocks: true,
    clearMocks: true,
  },
});