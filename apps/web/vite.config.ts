import path from "node:path";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const server = process.env.HUB_SERVER_URL ?? "http://localhost:3000";
const repositoryRoot = path.resolve(import.meta.dirname, "../..");

/**
 * Small files that several pages share: icons, components, and our own code
 * without the Handbook's and the forms, which bring large libraries.
 */
const SMALL_SHARED =
  /^(?!.*(handbook|form|editor|markdown)).*(lucide-react|@meldgrove[\\/]ui|apps[\\/]web[\\/]src|packages[\\/]shared)/;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Separate caches let several dev servers of this project run at once.
  cacheDir: process.env.VITE_CACHE_DIR ?? "node_modules/.vite",
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  server: {
    port: Number(process.env.VITE_PORT ?? 5173),
    // The API, sign-in, health checks and the AI apps' endpoints (MCP and
    // OAuth; /oauth/consent is a page of the web app) come from the server;
    // keep the Host header so cookies and origins match APP_URL
    // (http://localhost:5173).
    proxy: {
      "/api": { target: server, changeOrigin: false },
      "/-": { target: server, changeOrigin: false },
      "/mcp": { target: server, changeOrigin: false },
      "/.well-known/oauth-": { target: server, changeOrigin: false },
      "^/oauth/(register|authorize|token|revoke)": { target: server, changeOrigin: false },
    },
  },
  build: {
    outDir: "dist",
    sourcemap: true,
    chunkSizeWarningLimit: 1500,
    rolldownOptions: {
      output: {
        // Pages load on demand. Without this, each icon, button or list of
        // messages that two pages share becomes a file of its own, and a page
        // waits for dozens of them one after another.
        codeSplitting: {
          groups: [{ name: "common", minShareCount: 3, maxModuleSize: 20_000, test: SMALL_SHARED }],
        },
        // Source paths from the repository root (app:///apps/web/src/…), the
        // same on every host, so that error reports link to the code (Sentry
        // code mapping app:/// → repository root).
        sourcemapPathTransform: (source, sourcemapPath) =>
          `app:///${path.relative(repositoryRoot, path.resolve(path.dirname(sourcemapPath), source))}`,
      },
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["src/test-setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
