import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: "/",
  server: {
    proxy: {
      "/ward-api": {
        target: "http://127.0.0.1:8791",
        changeOrigin: false,
        rewrite: (path) => path.replace(/^\/ward-api/, ""),
      },
    },
  },
  build: { outDir: "dist", sourcemap: true },
});
