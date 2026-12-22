import { expect, test } from "@playwright/test";

async function authenticateE2E(page: import("@playwright/test").Page) {
  const email = process.env.E2E_ADMIN_EMAIL || "e2e-admin@example.com";
  const password = process.env.E2E_ADMIN_PASSWORD || "SecureAdminPass#2026!";

  const statusRes = await page.request.get("/api/v1/auth/setup/status");
  const status = (await statusRes.json().catch(() => ({}))) as { setup_required?: boolean };

  if (status.setup_required) {
    await page.goto("/setup");
    await page.locator("#setup-name").fill("E2E Admin");
    await page.locator("#setup-email").fill(email);
    await page.locator("#setup-password").fill(password);
    await page.locator("#setup-confirm-password").fill(password);
    await Promise.all([
      page.waitForURL((url) => !url.pathname.startsWith("/setup"), { timeout: 15000 }),
      page.getByRole("button", { name: /Create administrator|إنشاء حساب المسؤول/i }).click(),
    ]);
    return;
  }

  await page.goto("/login");
  await page.locator("#login-email").fill(email);
  await page.locator("#login-password").fill(password);
  await Promise.all([
    page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 15000 }),
    page.getByRole("button", { name: /Sign in|تسجيل الدخول/i }).click(),
  ]);
}

async function mockHostsRoute(page: import("@playwright/test").Page, now: string) {
  await page.route("**/api/v1/hosts", async (route) => {
    if (route.request().method() !== "GET") {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([
        {
          id: "host-1",
          name: "prod-edge-01",
          hostname: "10.0.0.10",
          port: 22,
          username: "ubuntu",
          os: "Ubuntu 24.04.1 LTS",
          auth_type: "agent",
          agent_id: "agent-1",
          agent_status: "online",
          last_seen_at: now,
          tags: ["production"],
        },
      ]),
    });
  });
}

test.describe("Dedicated Device & Infrastructure Operations Pages", () => {
  test("navigates across all separate operations pages with live API inspection", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on("pageerror", (err) => consoleErrors.push(err.message));

    const now = new Date().toISOString();
    await authenticateE2E(page);
    await mockHostsRoute(page, now);

    await page.route("**/api/v1/hosts/*/monitoring/history*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ points: [] }),
      });
    });

    await page.route("**/api/v1/hosts/*/monitoring", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          collected_at: now,
          metrics: {
            hostname: "prod-edge-01",
            os: "Ubuntu 24.04.1 LTS",
            kernel: "6.8.0-48-generic",
            uptime_seconds: 172800,
            cpu_percent: 24.5,
            load_1m: 0.42,
            load_5m: 0.38,
            load_15m: 0.31,
            memory_total_bytes: 16 * 1024 ** 3,
            memory_available_bytes: 10 * 1024 ** 3,
            disk_total_bytes: 200 * 1024 ** 3,
            disk_used_bytes: 50 * 1024 ** 3,
            disk_available_bytes: 150 * 1024 ** 3,
          },
          processes: [
            { pid: 1042, ppid: 1, user: "postgres", state: "Ss", cpu_percent: 4.1, memory_percent: 2.3, command: "postgres" },
          ],
          containers: [
            { id: "c11111111111", image: "postgres:16-alpine", name: "app-postgres", status: "Up 3 days", ports: "5432/tcp" },
            { id: "c22222222222", image: "nginx:1.27-alpine", name: "edge-gateway", status: "Up 3 days", ports: "0.0.0.0:80->80/tcp" },
          ],
          services: [
            { unit: "nginx.service", load: "loaded", active: "active", sub: "running", description: "A high performance web server" },
          ],
          warnings: [],
        }),
      });
    });

    await page.route("**/api/v1/hosts/*/processes", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          collected_at: now,
          processes: [
            {
              pid: 2048,
              ppid: 1,
              user: "www-data",
              state: "R",
              cpu_percent: 18.4,
              memory_percent: 3.2,
              elapsed: "02:14:09",
              command: "nginx: worker process",
            },
            {
              pid: 1042,
              ppid: 1,
              user: "postgres",
              state: "S",
              cpu_percent: 4.1,
              memory_percent: 6.8,
              elapsed: "2-04:10:00",
              command: "/usr/lib/postgresql/16/bin/postgres",
            },
          ],
        }),
      });
    });

    await page.route("**/api/v1/hosts/*/systemd", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          collected_at: now,
          units: [
            {
              unit: "nginx.service",
              load: "loaded",
              active: "active",
              sub: "running",
              description: "A high performance web server",
            },
            {
              unit: "postgresql.service",
              load: "loaded",
              active: "active",
              sub: "running",
              description: "PostgreSQL Cluster 16-main",
            },
            {
              unit: "certbot-renew.service",
              load: "loaded",
              active: "failed",
              sub: "failed",
              description: "Renew Let's Encrypt certificates",
            },
          ],
        }),
      });
    });

    await page.route("**/api/v1/hosts/*/nginx", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          collected_at: now,
          installed: true,
          version: "nginx version: nginx/1.24.0 (Ubuntu)",
          service_status: "active",
          config_valid: true,
          config_test_output: "nginx: the configuration file /etc/nginx/nginx.conf syntax is ok\nnginx: configuration file /etc/nginx/nginx.conf test is successful",
          sites: [
            {
              name: "terminal.momken.dev.conf",
              path: "/etc/nginx/sites-available/terminal.momken.dev.conf",
              enabled: true,
              server_names: ["terminal.momken.dev"],
              listens: ["443 ssl http2"],
              upstreams: ["http://127.0.0.1:3000"],
            },
          ],
          error_logs: ["2026/12/17 18:01:02 [notice] 102#102: signal process started"],
        }),
      });
    });

    await page.route("**/api/v1/hosts/*/coolify", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          collected_at: now,
          installed: true,
          data_dir_present: true,
          proxy_running: true,
          core_containers: [
            {
              id: "co1111111111",
              image: "ghcr.io/coollabsio/coolify:latest",
              name: "coolify",
              status: "Up 12 days",
              ports: "0.0.0.0:8000->8080/tcp",
              role: "core",
              managed: false,
            },
            {
              id: "co2222222222",
              image: "traefik:v3.1",
              name: "coolify-proxy",
              status: "Up 12 days",
              ports: "0.0.0.0:80->80/tcp, 0.0.0.0:443->443/tcp",
              role: "core",
              managed: false,
            },
          ],
          managed_containers: [
            {
              id: "ma1111111111",
              image: "momken/webapp:v2.4",
              name: "momken-web-prod",
              status: "Up 4 hours",
              ports: "3000/tcp",
              role: "managed",
              managed: true,
              application_id: "app-42",
              service_type: "application",
            },
          ],
          warnings: [],
        }),
      });
    });

    await page.route("**/api/v1/jobs", async (route) => {
      if (route.request().method() === "POST") {
        await route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify({
            id: "job-test-1",
            host_id: "host-1",
            command: "uptime",
            status: "finished",
            exit_code: 0,
            started_at: now,
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([
          {
            id: "job-test-1",
            host_id: "host-1",
            command: "uptime",
            status: "finished",
            output: " 18:10:00 up 2 days,  0:00,  0 users,  load average: 0.42, 0.38, 0.31",
            exit_code: 0,
            started_at: now,
            finished_at: now,
          },
        ]),
      });
    });

    await page.route("**/api/v1/secrets", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([]),
      });
    });

    await page.route("**/api/v1/hosts/*/alerts", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([
          {
            id: 7,
            key: "memory",
            metric: "memory",
            severity: "warning",
            value: 87.4,
            threshold: 85,
            message: "Memory usage 87.4% reached the 85.0% threshold",
            status: "active",
            first_seen_at: now,
            last_seen_at: now,
          },
        ]),
      });
    });

    // 1. Device Overview
    await page.goto("/operations/device");
    await expect(page.getByText("prod-edge-01").first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId("device-telemetry-chart")).toBeVisible();

    // 2. Device Control & Management
    await page.goto("/operations/control");
    await expect(
      page.getByRole("heading", { name: /Device control|التحكم وإدارة الجهاز/i }).first(),
    ).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole("button", { name: /Reboot|إعادة تشغيل/i }).first()).toBeVisible();

    // 3. Docker
    await page.goto("/operations/docker");
    await expect(page.getByText("edge-gateway")).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("app-postgres")).toBeVisible();

    // 4. Processes
    await page.goto("/operations/processes");
    await expect(page.getByText("nginx: worker process")).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("18.4%")).toBeVisible();

    // 5. Systemctl
    await page.goto("/operations/systemctl");
    await expect(page.getByText("nginx.service")).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("certbot-renew.service")).toBeVisible();

    // 6. Nginx
    await page.goto("/operations/nginx");
    await expect(page.getByText("terminal.momken.dev.conf").first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("http://127.0.0.1:3000")).toBeVisible();

    // 7. Coolify
    await page.goto("/operations/coolify");
    await expect(page.getByText("coolify-proxy").first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("momken-web-prod")).toBeVisible();

    // 8. Databases
    await page.goto("/operations/databases");
    await expect(page.getByText("app-postgres")).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("edge-gateway")).toHaveCount(0);

    // 9. Jobs & Alerts
    await page.goto("/operations/jobs");
    await expect(page.getByText(/Memory usage 87\.4% reached/i)).toBeVisible({ timeout: 15000 });

    expect(consoleErrors).toEqual([]);
  });

  test("renders explicit not-installed states for Nginx and Coolify without fabricated data", async ({
    page,
  }) => {
    const now = new Date().toISOString();
    await authenticateE2E(page);
    await mockHostsRoute(page, now);
    await page.route("**/api/v1/hosts/*/nginx", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          collected_at: now,
          installed: false,
          version: "",
          service_status: "unknown",
          config_valid: false,
          config_test_output: "",
          sites: [],
          error_logs: [],
        }),
      });
    });

    await page.route("**/api/v1/hosts/*/coolify", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          collected_at: now,
          installed: false,
          data_dir_present: false,
          proxy_running: false,
          core_containers: [],
          managed_containers: [],
          warnings: [],
        }),
      });
    });

    await page.goto("/operations/nginx");
    await expect(
      page.getByText(/Nginx is not installed|خادم Nginx غير مثبت/i),
    ).toBeVisible({ timeout: 15000 });

    await page.goto("/operations/coolify");
    await expect(
      page.getByText(/Coolify is not detected|منصة Coolify غير مكتشفة/i),
    ).toBeVisible({ timeout: 15000 });
  });
});
