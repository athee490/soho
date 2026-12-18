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
            memberships: [{ organisationId: "11111111-1111-4111-8111-111111111111", organisationName: "Smoke Organisation", workspaceId: "22222222-2222-4222-8222-222222222222", workspaceName: "Smoke Workspace", role: "super_admin", branchIds: ["33333333-3333-4333-8333-333333333333"], branches: [{ id: "33333333-3333-4333-8333-333333333333", name: "Smoke Branch" }] }],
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

    const contextPage = await browser.newPage({ viewport: { width: 1280, height: 850 } });
    const orgA = "11111111-1111-4111-8111-111111111111";
    const workspaceA = "22222222-2222-4222-8222-222222222222";
    const branchA = "33333333-3333-4333-8333-333333333333";
    const branchB = "44444444-4444-4444-8444-444444444444";
    const orgB = "55555555-5555-4555-8555-555555555555";
    const workspaceB = "66666666-6666-4666-8666-666666666666";
    const branchC = "77777777-7777-4777-8777-777777777777";
    const observedTenantScopes = [];
    await contextPage.route("**/api/v1/**", route => {
      const requestPath = new URL(route.request().url()).pathname;
      if (requestPath === "/api/v1/auth/me") return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
        user: { id: "smoke-user", email: "owner@example.test", name: "Context Smoke Owner" },
        memberships: [
          { organisationId: orgA, organisationName: "Smoke Organisation", workspaceId: workspaceA, workspaceName: "Bengaluru Workspace", role: "super_admin", branchIds: [branchA, branchB], branches: [{ id: branchA, name: "Head Office" }, { id: branchB, name: "West Warehouse" }] },
          { organisationId: orgB, organisationName: "Northstar Group", workspaceId: workspaceB, workspaceName: "Mumbai Workspace", role: "admin", branchIds: [branchC], branches: [{ id: branchC, name: "East Warehouse" }] },
        ],
        mfaEnabled: true,
        mfaRequired: false,
      }) });
      if (requestPath === "/api/v1/records") {
        const headers = route.request().headers();
        observedTenantScopes.push({ organisationId: headers["x-organisation-id"], workspaceId: headers["x-workspace-id"], branchId: headers["x-branch-id"] });
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: [], nextCursor: null, limit: 100 }) });
      }
      if (requestPath === "/api/v1/audit") return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: [], nextCursor: null, limit: 50 }) });
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: [] }) });
    });
    await contextPage.goto(`${url}/crm?org=${orgA}&workspace=${workspaceA}&branch=${branchB}`, { waitUntil: "domcontentloaded" });
    await contextPage.getByTestId("current-tenant-context").getByText("Smoke Organisation").waitFor({ timeout: 8000 });
    await contextPage.getByTestId("current-branch-context").getByText("Current branch: West Warehouse").waitFor({ timeout: 8000 });
    assert(observedTenantScopes.some(scope => scope.organisationId === orgA && scope.workspaceId === workspaceA && scope.branchId === branchB), "Initial workspace records were not requested under the restored branch scope.");
    await contextPage.locator("#branch-select").selectOption(branchA);
    await contextPage.getByTestId("current-branch-context").getByText("Current branch: Head Office").waitFor({ timeout: 8000 });
    await contextPage.waitForFunction(() => document.querySelector("#branch-select")?.value === "33333333-3333-4333-8333-333333333333");
    await delay(250);
    assert(observedTenantScopes.some(scope => scope.organisationId === orgA && scope.workspaceId === workspaceA && scope.branchId === branchA), "Branch change did not load records with the new branch header.");
    assert.equal(new URL(contextPage.url()).searchParams.get("branch"), branchA, "Branch switch was not persisted in the URL.");
    await contextPage.getByRole("link", { name: "Soho Books" }).click();
    assert.equal(new URL(contextPage.url()).searchParams.get("org"), orgA, "In-app navigation dropped the organisation scope.");
    assert.equal(new URL(contextPage.url()).searchParams.get("workspace"), workspaceA, "In-app navigation dropped the workspace scope.");
    assert.equal(new URL(contextPage.url()).searchParams.get("branch"), branchA, "In-app navigation dropped the branch scope.");
    await contextPage.evaluate(() => history.back());
    await contextPage.getByTestId("current-branch-context").getByText("Current branch: Head Office").waitFor({ timeout: 8000 });
    await contextPage.evaluate(() => history.back());
    await contextPage.getByTestId("current-branch-context").getByText("Current branch: West Warehouse").waitFor({ timeout: 8000 });
    await contextPage.reload({ waitUntil: "domcontentloaded" });
    await contextPage.getByTestId("current-branch-context").getByText("Current branch: West Warehouse").waitFor({ timeout: 8000 });
    await contextPage.locator("#organisation-select").selectOption(`${orgB}::${workspaceB}`);
    await contextPage.getByTestId("current-tenant-context").getByText("Northstar Group").waitFor({ timeout: 8000 });
    await contextPage.getByTestId("current-branch-context").getByText("Current branch: East Warehouse").waitFor({ timeout: 8000 });
    await delay(250);
    assert(observedTenantScopes.some(scope => scope.organisationId === orgB && scope.workspaceId === workspaceB && scope.branchId === branchC), "Organisation change did not load records with the new workspace and branch headers.");
    assert.equal(new URL(contextPage.url()).searchParams.get("org"), orgB, "Organisation switch was not persisted in the URL.");
    console.log("PASS: org/branch switches clear the prior view, route navigation preserves scope, and back/refresh restore valid context.");
    await contextPage.close();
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
