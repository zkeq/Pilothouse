import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";
import { buildSync } from "esbuild";
import react from "@vitejs/plugin-react";

// Absolute base: the SPA uses client-side routing on Netlify, inside the Go
// binary and in a Capacitor shell (all serve the app from the root).
export default defineConfig({
  plugins: [react(), {
    name: "external-agent-guide",
    resolveId(id) { return id==="virtual:external-agent-guide" ? "\0"+id : null; },
    load(id) {
      if (id!=="\0virtual:external-agent-guide") return;
      const file=resolve("../server/internal/app/external-guide.md");
      this.addWatchFile(file);
      return "export default "+JSON.stringify(readFileSync(file,"utf8").replace(/\r\n/g,"\n"));
    },
  }, {
    name: "agent-installer",
    generateBundle() {
      for (const fileName of ["install-agent.sh","upgrade.sh"]) {
        const source = readFileSync(resolve("../server/internal/app/",fileName), "utf8").replace(/\r\n/g, "\n");
        this.emitFile({ type: "asset", fileName, source });
      }
    },
  }, {
    // Bundle React and the JSX compiler into the sandbox itself. The frame
    // needs neither network access nor any modules from the parent window.
    name: "widget-frame",
    resolveId(id) { return id === "virtual:widget-frame" ? "\0" + id : null; },
    load(id) {
      if (id !== "\0virtual:widget-frame") return;
      const result = buildSync({
        entryPoints: ["src/components/widgetFrame.tsx"], bundle: true, write: false,
        format: "iife", platform: "browser", minify: true, metafile: true,
        define: { "process.env.NODE_ENV": '"production"' },
      });
      for (const file of Object.keys(result.metafile.inputs)) if (file.startsWith("src/")) this.addWatchFile(resolve(file));
      return "export default " + JSON.stringify(result.outputFiles[0].text);
    },
  }],
  base: "/",
  build: {
    outDir: "dist",
    chunkSizeWarningLimit: 1200,
  },
  server: { port: 5173 },
});
