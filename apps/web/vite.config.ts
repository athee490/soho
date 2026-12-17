import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode, command, isPreview }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  const authMode = env.VITE_AUTH_MODE ?? "server";
  const productionLike = command === "build" || Boolean(isPreview) || mode === "production";
  if (authMode !== "server" && authMode !== "demo") {
    throw new Error("VITE_AUTH_MODE must be either server or demo.");
  }
  if (productionLike && authMode !== "server") {
    throw new Error("Refusing a production build or preview without VITE_AUTH_MODE=server.");
  }
  const demoEnabled = command === "serve" && !isPreview && !productionLike && authMode === "demo";
  return {
    define: { __SOHO_DEMO_ENABLED__: JSON.stringify(demoEnabled) },
    appType: "spa",
    plugins: [react()],
    server: {
      host: "0.0.0.0",
      port: 5173,
      strictPort: true,
      allowedHosts: ["localhost", ".manus.computer"],
    },
    preview: { host: "0.0.0.0", port: 4173, strictPort: true },
  };
});
