import { readFileSync } from "node:fs";
import { fileURLToPath, URL } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import svgr from "vite-plugin-svgr";

/**
 * Injects the window-background palette into index.html so the pre-paint
 * script uses the same values as src/lib/theme.ts instead of a hand-copied
 * literal. Keeps the native window colour in one place (see
 * docs/AUDIT_SUGGESTIONS.md B8).
 */
function themePalettePlugin(): Plugin {
  const palette = JSON.parse(
    readFileSync(new URL("./src/lib/palette.json", import.meta.url), "utf8"),
  ) as Record<string, string>;
  return {
    name: "mervcode-theme-palette",
    transformIndexHtml(html) {
      const tag = `<script>window.__MERV_BG__=${JSON.stringify(palette)};</script>`;
      return html.replace("<head>", `<head>${tag}`);
    },
  };
}

export default defineConfig({
  plugins: [themePalettePlugin(), svgr(), react(), tailwindcss()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
});
