import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Absolute base: the SPA uses client-side routing on Netlify, inside the Go
// binary and in a Capacitor shell (all serve the app from the root).
export default defineConfig({
  plugins: [react()],
  base: "/",
  build: {
    outDir: "dist",
    chunkSizeWarningLimit: 1200,
  },
  server: { port: 5173 },
});
