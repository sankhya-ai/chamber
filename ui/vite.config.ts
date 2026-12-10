import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Built into ../board with fixed names: the relay hands these files out with the
// client, and `chamber board` serves them. In development the API is a running board.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: {
    proxy: {
      "/api": {
        target: process.env.CHAMBER_API || "http://127.0.0.1:7878",
        changeOrigin: true,
        // The board only takes changes from its own origin: speak as it, not as this dev server.
        configure: (proxy) => proxy.on("proxyReq", (req) => req.setHeader("origin", process.env.CHAMBER_API || "http://127.0.0.1:7878")),
      },
    },
  },
  build: {
    outDir: "../board",
    emptyOutDir: true,
    sourcemap: false,
    chunkSizeWarningLimit: 1500,
    // Fonts go inside board.css: the relay's installer ships a fixed list of files (board.mjs, board.css).
    assetsInlineLimit: (file) => (/\.(woff2?|ttf)$/.test(file) ? true : undefined),
    // One script: lazy chunks (the emoji picker's) would be missing where the relay's installer updates the app.
    rollupOptions: { output: { entryFileNames: "assets/board.mjs", inlineDynamicImports: true, assetFileNames: "assets/board[extname]" } },
  },
});
