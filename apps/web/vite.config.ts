/// <reference types="vitest/config" />
import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@opshub/contracts": path.resolve(__dirname, "../../packages/contracts/src/index.ts"),
    },
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      manifest: {
        name: "NAVI",
        short_name: "NAVI",
        description: "Stock, requests, approvals and repairs for all your sites",
        theme_color: "#0b0c0c",
        background_color: "#F8FAFC",
        display: "standalone",
        start_url: "/sites",
        icons: [{ src: "/favicon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
      },
      workbox: {
        // App shell assets only. API responses are never cached: operational data is sensitive and
        // must not be served stale or to another user, and writes are not queued offline.
        globPatterns: ["**/*.{js,css,html,svg,woff2}"],
        // Only the front page needs these, so people who just use the app never download them.
        globIgnores: ["**/vendor-three*", "**/archivo*"],
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [],
      },
    }),
  ],
  build: {
    rollupOptions: {
      output: {
        manualChunks: (id) => {
          if (id.includes("node_modules/@xyflow")) return "vendor-xyflow";
          if (id.includes("node_modules/recharts")) return "vendor-charts";
          if (id.includes("node_modules/lucide-react")) return "vendor-icons";
          if (id.includes("node_modules/three")) return "vendor-three";
          if (id.includes("node_modules/react") || id.includes("node_modules/react-dom") || id.includes("node_modules/react-router-dom")) return "vendor-react";
        },
      },
    },
    chunkSizeWarningLimit: 800,
  },
  server: { port: 5173, proxy: { "/api": { target: "http://localhost:4000", changeOrigin: false } } },
  test: { environment: "jsdom", globals: true, setupFiles: ["./tests/setup.ts"], include: ["tests/**/*.test.{ts,tsx}"] },
});
