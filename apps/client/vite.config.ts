import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type Plugin } from "vite";
import path from "node:path";
import { thirdPartyLicenses } from "../../scripts/licenses/vite.mjs";

function webHtml(product: boolean): Plugin {
  return {
    name: "iori-web-html",
    transformIndexHtml(html) {
      html = html.replace(
        "viewport-fit=cover",
        "viewport-fit=cover, interactive-widget=resizes-content",
      );
      if (!product) return html;
      return html.replace(
        '<link rel="icon" href="data:," />',
        `<link rel="manifest" href="./manifest.webmanifest" crossorigin="use-credentials">
    <link rel="icon" type="image/png" sizes="192x192" href="./icons/icon-192.png">
    <link rel="apple-touch-icon" href="./icons/icon-192.png">
    <meta name="theme-color" content="#26324B">`,
      );
    },
  };
}

export default defineConfig(({ command, mode }) => {
  const web = mode === "web";
  const productWeb = web && command === "build";
  return {
    base: "./",
    // Parallel layout tests use the Tauri alias. Their dependency optimizer
    // must not remove the WebUI's chunks before a pane first imports them.
    cacheDir: web ? "node_modules/.vite-web" : undefined,
    // The conflict worker loads diff only after an edit. Avoid a dev-server reload then.
    optimizeDeps: { include: ["diff"] },
    plugins: [
      react(),
      tailwindcss(),
      thirdPartyLicenses(web ? "web" : "client"),
      web && webHtml(productWeb),
    ],
    publicDir: productWeb ? "public-web" : "public",
    build: { outDir: productWeb ? "dist-web" : "dist" },
    // The development server supplies its own bridge URL (per test in E2E).
    define: {
      __IORI_WEB_BUILD__: productWeb,
      ...(productWeb ? { __IORI_WEB_BRIDGE_URL__: JSON.stringify("/ws") } : {}),
    },
    resolve: {
      alias: {
        "@": path.resolve(import.meta.dirname, "src"),
        "#native-platform": path.resolve(
          import.meta.dirname,
          web ? "src/native-platform-web.ts" : "src/native-platform-tauri.ts",
        ),
      },
    },
    server: {
      host: "127.0.0.1",
      port: 1420,
      strictPort: true,
      watch: {
        ignored: ["**/src-tauri/target/**"],
      },
    },
  };
});
