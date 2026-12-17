import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = path.resolve(APP_ROOT, "../..");
const FEATURES = [
  ["/home", "Home"], ["/books", "Soho Books"], ["/crm", "Soho CRM"],
  ["/people", "Soho People"], ["/inventory", "Soho Inventory"], ["/desk", "Soho Desk"],
  ["/projects", "Soho Projects"], ["/cliq", "Soho Cliq"], ["/mail", "Soho Mail"],
  ["/reports", "Reports"], ["/calendar", "Calendar"], ["/files", "Files"], ["/settings", "Settings"],
];
const serverEnv = { ...process.env, VITE_AUTH_MODE: "server" };

function runPnpm(args, env, label, timeout = 120_000) {
  const result = spawnSync("pnpm", args, { cwd: ROOT, env, encoding: "utf8", timeout });
  const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  if (result.error || result.status !== 0) {
    throw new Error(`${label} failed.\n${output.slice(-6000)}`);
  }
  return output;
}

function expectRejected(args, authMode, label, timeout = 15_000) {
  const result = spawnSync("pnpm", args, {
    cwd: ROOT,
    env: { ...process.env, VITE_AUTH_MODE: authMode },
    encoding: "utf8",
    timeout,
  });
  const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  assert.equal(result.error, undefined, `${label} did not exit cleanly: ${result.error?.message ?? ""}`);
  assert.notEqual(result.status, 0, `${label} unexpectedly succeeded.`);
  assert.match(output, /VITE_AUTH_MODE/, `${label} failed for an unrelated reason.\n${output.slice(-3000)}`);
}

function allocatePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") return reject(new Error("Could not allocate a local port."));
      server.close(error => error ? reject(error) : resolve(address.port));
    });
  });
}

async function waitForPreview(child, url, logs) {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Production preview exited early.\n${logs()}`);
    try {
      const response = await fetch(`${url}/home`);
      if (response.ok) return;
    } catch { /* wait for Vite preview to bind */ }
    await delay(150);
  }
  throw new Error(`Production preview did not become ready.\n${logs()}`);
}

async function stopProcess(child) {
  if (!child || child.exitCode !== null) return;
  child.kill("SIGTERM");
  await Promise.race([new Promise(resolve => child.once("exit", resolve)), delay(3000)]);
  if (child.exitCode === null) child.kill("SIGKILL");
}

async function installDemoStorageSentinel(page) {
  await page.addInitScript(() => {
    const keys = new Set(["soho-one-demo-state-v1", "soho-one-demo-org-v1", "soho-one-demo-role-v1"]);
    localStorage.setItem("soho-one-demo-state-v1", JSON.stringify({ invoices: [{ number: "PL003_LOCAL_STORAGE_SENTINEL" }] }));
    localStorage.setItem("soho-one-demo-org-v1", "demo-soho-india");
    localStorage.setItem("soho-one-demo-role-v1", "super_admin");
    window.__sohoDemoStorageReads = [];
    const originalGetItem = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      if (keys.has(key)) window.__sohoDemoStorageReads.push(key);
      return originalGetItem.call(this, key);
    };
  });
}

async function main() {
  console.log("Building the production web bundle with server authentication...");
  runPnpm(["--filter", "@soho/contracts", "build"], serverEnv, "Contracts build");
  runPnpm(["--filter", "@soho/web", "build"], serverEnv, "Server-auth web build");

  for (const mode of ["demo", "local"]) {
    expectRejected(["--filter", "@soho/web", "exec", "vite", "build", "--mode", "production-smoke"], mode, `Production build with ${mode} auth mode`);
  }
  for (const mode of ["demo", "local"]) {
    const startupPort = await allocatePort();
    expectRejected(["--filter", "@soho/web", "exec", "vite", "--mode", "production", "--host", "127.0.0.1", "--port", String(startupPort), "--strictPort"], mode, `Production-mode server startup with ${mode} auth mode`);
  }
  console.log("PASS: demo and local auth modes are rejected for production builds and production-mode server startup.");

  const invalidPreviewPort = await allocatePort();
  expectRejected(["--filter", "@soho/web", "exec", "vite", "preview", "--host", "127.0.0.1", "--port", String(invalidPreviewPort), "--strictPort"], "demo", "Production preview with demo auth mode");
  console.log("PASS: production preview refuses demo authentication.");

  const port = await allocatePort();
  const url = `http://127.0.0.1:${port}`;
  let previewLogs = "";
  const viteCli = path.join(APP_ROOT, "node_modules", "vite", "bin", "vite.js");
  const preview = spawn(process.execPath, [viteCli, "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
    cwd: APP_ROOT,
    env: serverEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });
  preview.stdout.on("data", chunk => { previewLogs += chunk.toString(); });
  preview.stderr.on("data", chunk => { previewLogs += chunk.toString(); });

  let browser;
  try {
    await waitForPreview(preview, url, () => previewLogs);
    const chromiumPath = process.env.CHROMIUM_PATH ?? ["/usr/bin/chromium", "/usr/bin/chromium-browser"].find(existsSync);
    browser = await chromium.launch({ headless: true, ...(chromiumPath ? { executablePath: chromiumPath } : {}), args: ["--no-sandbox"] });

    const context = await browser.newContext({ viewport: { width: 1280, height: 850 } });
    for (const [routePath, label] of FEATURES) {
      const page = await context.newPage();
      await installDemoStorageSentinel(page);
      await page.route("**/api/v1/**", route => route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "SMOKE_API_DOWN", message: "Simulated auth API outage" } }),
      }));
      await page.goto(`${url}${routePath}`, { waitUntil: "domcontentloaded" });
      await page.getByRole("heading", { name: "Sign in to your workspace" }).waitFor({ timeout: 8000 });
      await page.getByRole("alert").filter({ hasText: "Simulated auth API outage" }).waitFor({ timeout: 8000 });
      assert.equal(await page.locator(".app-shell").count(), 0, `${label} rendered the business shell without an authenticated session.`);
      assert.deepEqual(await page.evaluate(() => window.__sohoDemoStorageReads), [], `${label} read browser demo storage in the production bundle.`);
      const body = await page.locator("body").innerText();
      assert(!body.includes("PL003_LOCAL_STORAGE_SENTINEL"), `${label} rendered a localStorage demo sentinel.`);
      assert(!body.includes("Nila Works Studio"), `${label} rendered a synthetic demo record.`);
      await page.close();
      console.log(`PASS: ${routePath} requires API authentication and displays the API outage.`);
    }
    await context.close();

    const workspacePage = await browser.newPage({ viewport: { width: 1280, height: 850 } });
    await installDemoStorageSentinel(workspacePage);
    await workspacePage.route("**/api/v1/**", route => {
      const requestPath = new URL(route.request().url()).pathname;
      if (requestPath === "/api/v1/auth/me") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            user: { id: "smoke-user", email: "owner@example.test", name: "Production Smoke Owner" },
            memberships: [{ organisationId: "smoke-org", organisationName: "Smoke Organisation", workspaceId: "smoke-workspace", workspaceName: "Smoke Workspace", role: "super_admin", branchIds: ["smoke-branch"] }],
            mfaEnabled: true,
            mfaRequired: false,
          }),
        });
      }
      return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "SMOKE_API_DOWN", message: "Simulated workspace API outage" } }) });
    });
    await workspacePage.goto(`${url}/books`, { waitUntil: "domcontentloaded" });
    await workspacePage.getByRole("heading", { name: "Workspace data unavailable" }).waitFor({ timeout: 8000 });
    await workspacePage.getByRole("alert").filter({ hasText: "Simulated workspace API outage" }).waitFor({ timeout: 8000 });
    assert.equal(await workspacePage.locator(".app-shell").count(), 0, "A workspace API outage left business screens visible.");
    assert.deepEqual(await workspacePage.evaluate(() => window.__sohoDemoStorageReads), [], "An authenticated API outage read browser demo storage.");
    console.log("PASS: an outage after authentication shows a persistent error, not empty-as-success or synthetic records.");
    await workspacePage.close();
    await browser.close();
    browser = undefined;
  } finally {
    if (browser) await browser.close();
    await stopProcess(preview);
  }

  console.log(`Production authentication smoke passed for ${FEATURES.length} business routes.`);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
