import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  if (command === "build" && mode === "production" && env.VITE_AUTH_MODE !== "server") {
    throw new Error("Refusing a production build without VITE_AUTH_MODE=server.");
  }
  return {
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
