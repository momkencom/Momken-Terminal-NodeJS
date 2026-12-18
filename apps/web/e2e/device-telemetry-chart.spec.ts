import { test, expect } from "@playwright/test";

test.describe("Device Overview Real-Time CPU & Memory Telemetry Chart", () => {
  test("renders Recharts CPU & Memory area chart with live updates and pause/resume controls", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on("pageerror", (err) => consoleErrors.push(err.message));

    await page.goto("/login");
    const oneClickButton = page
      .getByRole("button", { name: /1-Click Sign In|دخول فوري بنقرة/i })
      .first();
    await expect(oneClickButton).toBeVisible();

    await Promise.all([
      page.waitForURL((url) => !url.pathname.startsWith("/login"), {
        timeout: 15000,
      }),
      oneClickButton.click(),
    ]);

    let pollCount = 0;
    const baseTime = Date.now();

    await page.route("**/api/v1/hosts/*/monitoring/history*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          points: [
            {
              collected_at: new Date(baseTime - 15_000).toISOString(),
              metrics: {
                cpu_percent: 22.4,
                load_1m: 0.42,
                memory_total_bytes: 8 * 1024 ** 3,
                memory_available_bytes: 4 * 1024 ** 3,
                disk_total_bytes: 100 * 1024 ** 3,
                disk_used_bytes: 30 * 1024 ** 3,
              },
            },
            {
              collected_at: new Date(baseTime - 10_000).toISOString(),
              metrics: {
                cpu_percent: 28.1,
                load_1m: 0.55,
                memory_total_bytes: 8 * 1024 ** 3,
                memory_available_bytes: 3.5 * 1024 ** 3,
                disk_total_bytes: 100 * 1024 ** 3,
                disk_used_bytes: 30 * 1024 ** 3,
              },
            },
          ],
        }),
      });
    });

    await page.route("**/api/v1/hosts/*/monitoring", async (route) => {
      pollCount += 1;
      const cpu = pollCount === 1 ? 34.5 : 48.2;
      const availBytes = pollCount === 1 ? 3 * 1024 ** 3 : 2 * 1024 ** 3;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          collected_at: new Date(baseTime + pollCount * 5_000).toISOString(),
          metrics: {
            hostname: "bastion-edge-01",
            os: "Ubuntu 24.04 LTS",
            kernel: "6.8.0-45-generic",
            uptime_seconds: 86400,
            cpu_percent: cpu,
            load_1m: 0.64,
            load_5m: 0.52,
            load_15m: 0.41,
            memory_total_bytes: 8 * 1024 ** 3,
            memory_available_bytes: availBytes,
            disk_total_bytes: 100 * 1024 ** 3,
            disk_used_bytes: 30 * 1024 ** 3,
            disk_available_bytes: 70 * 1024 ** 3,
          },
          processes: [],
          containers: [],
          warnings: [],
        }),
      });
    });

    await page.goto("/operations/device");

    const chartCard = page.getByTestId("device-telemetry-chart");
    await expect(chartCard).toBeVisible({ timeout: 15000 });
    await expect(
      chartCard.getByText(/Real-time CPU & memory usage|استهلاك المعالج والذاكرة في الوقت الفعلي/i),
    ).toBeVisible();

    await expect(chartCard.getByText("34.5%").first()).toBeVisible({ timeout: 10000 });
    await expect(chartCard.getByText("62.5%").first()).toBeVisible();

    const rechartsSvg = chartCard.locator("svg.recharts-surface");
    await expect(rechartsSvg).toBeVisible();
    const box = await rechartsSvg.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(200);
    expect(box!.height).toBeGreaterThan(100);

    const pauseBtn = chartCard.getByRole("button", {
      name: /Pause live|إيقاف التحديث المباشر مؤقتاً/i,
    });
    await pauseBtn.click();
    await expect(
      chartCard.getByRole("button", {
        name: /Resume live|استئناف التحديث المباشر/i,
      }),
    ).toHaveAttribute("aria-pressed", "true");

    await chartCard
      .getByRole("button", {
        name: /Resume live|استئناف التحديث المباشر/i,
      })
      .click();

    await expect(chartCard.getByText("48.2%").first()).toBeVisible({ timeout: 10000 });
    await expect(chartCard.getByText("75.0%").first()).toBeVisible();

    expect(consoleErrors).toEqual([]);
  });

  test("shows explicit empty/unavailable state when live telemetry fails without history", async ({
    page,
  }) => {
    await page.goto("/login");
    await Promise.all([
      page.waitForURL((url) => !url.pathname.startsWith("/login"), {
        timeout: 15000,
      }),
      page
        .getByRole("button", { name: /1-Click Sign In|دخول فوري بنقرة/i })
        .first()
        .click(),
    ]);

    await page.route("**/api/v1/hosts/*/monitoring/history*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ points: [] }),
      });
    });

    await page.route("**/api/v1/hosts/*/monitoring", async (route) => {
      await route.fulfill({
        status: 502,
        contentType: "application/json",
        body: JSON.stringify({ error: "SSH connection timed out" }),
      });
    });

    await page.goto("/operations/device");

    const chartCard = page.getByTestId("device-telemetry-chart");
    await expect(chartCard).toBeVisible({ timeout: 15000 });
    await expect(
      chartCard.getByText(/No CPU or memory telemetry yet|لا توجد قراءات معالج وذاكرة متاحة بعد/i),
    ).toBeVisible();
    await expect(chartCard.locator("svg.recharts-surface")).toHaveCount(0);
  });
});
