import { defineConfig } from "vitest/config";
import solid from "vite-plugin-solid";
import wasm from "vite-plugin-wasm";

export default defineConfig({
  base: "./",
  build: {
    // Rapier ships its physics engine as a WebAssembly module.
    target: "esnext",
  },
  plugins: [
    solid({
      ssr: false,
      include: /\.[jt]sx$/,
      refresh: { disabled: process.env.VITEST === "true" },
    }),
    wasm(),
  ],
  server: {
    host: "127.0.0.1",
  },
  worker: {
    format: "es",
  },
  optimizeDeps: {
    entries: ["index.html"],
  },
  test: {
    environment: "node",
  },
});
