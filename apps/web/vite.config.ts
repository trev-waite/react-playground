import path from "node:path";
import { fileURLToPath } from "node:url";
import babel from "@rolldown/plugin-babel";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import { assetHeadersPlugin } from "./vite/assetHeadersPlugin.ts";
import { liveCatalogPlugin } from "./vite/liveCatalogPlugin.ts";
import { liveRoutesPlugin } from "./vite/liveRoutesPlugin.ts";
import { liveSourcePlugin } from "./vite/liveSourcePlugin.ts";
import { previewMetaPlugin } from "./vite/previewMetaPlugin.ts";
import { themeTogglePlugin } from "./vite/themeTogglePlugin.ts";
import { vgpuGatePlugin } from "./vite/vgpuGatePlugin.ts";

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, root, "");
  return {
    plugins: [
      react(),
      // React Compiler: memoizes components and hooks at build time, so the code skips useMemo and useCallback.
      babel({ presets: [reactCompilerPreset()] }),
      liveCatalogPlugin(),
      previewMetaPlugin(),
      liveSourcePlugin(env),
      themeTogglePlugin(env),
      liveRoutesPlugin(env),
      vgpuGatePlugin(),
      assetHeadersPlugin(),
    ],
    resolve: {
      alias: {
        "@": path.join(root, "src"),
      },
    },
    build: {
      rolldownOptions: {
        output: {
          codeSplitting: {
            // React changes less often than the app, so it keeps its cache across deploys.
            groups: [
              // One cache rule for preview styles, while the shell paints on its own.
              { name: "preview-styles", test: /\/src\/live\/.*\.css$/ },
              // The camera and geometry helpers load together. Share one cache rule across them.
              { name: "worlds", test: /\/shaders\/TinyWorlds\/(camera|craft|mesh)\.ts$/ },
              {
                name: "vendor",
                test: /node_modules\/(react|react-dom|scheduler)\//,
              },
            ],
          },
        },
      },
    },
    server: {
      port: 3000,
      strictPort: true,
      proxy: {
        "/api": { target: env.API_PROXY_TARGET || "http://127.0.0.1:3001" },
      },
    },
    preview: {
      port: 3000,
      strictPort: true,
    },
  };
});
