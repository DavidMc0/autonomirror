import { defineConfig, type Plugin } from "vite";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

/**
 * Serves the SDK's media service worker as d/autonomi-stream-sw.js. It needs a fixed URL beside
 * the page it controls, and taking it from the package keeps it in step with the SDK version.
 */
function streamWorker(): Plugin {
  const file = createRequire(import.meta.url).resolve("@withautonomi/ant-browser-sdk/autonomi-stream-sw.js");
  const fileName = "d/autonomi-stream-sw.js";
  return {
    name: "autonomi-stream-worker",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url?.split("?")[0] !== server.config.base + fileName) return next();
        res.setHeader("Content-Type", "text/javascript");
        res.end(readFileSync(file));
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName, source: readFileSync(file) });
    },
  };
}

export default defineConfig({
  // Set BASE_PATH=/autonomirror/ when deploying under a sub-path (e.g. GitHub Pages).
  base: process.env.BASE_PATH ?? "/",
  plugins: [streamWorker()],
  build: {
    target: "es2022",
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, "index.html"),
        download: resolve(import.meta.dirname, "d/index.html"),
        ai: resolve(import.meta.dirname, "ai/index.html"),
        speech: resolve(import.meta.dirname, "speech/index.html"),
      },
    },
  },
  // Local test pages (git-ignored): a locked file in there crashed the dev server's watcher.
  server: { watch: { ignored: ["**/Test files/**"] } },
  // Keep the SDK out of dep pre-bundling so its `new URL(..., import.meta.url)` WASM path resolves in dev.
  optimizeDeps: { exclude: ["@withautonomi/ant-browser-sdk"] },
});
