import { test, expect } from "@playwright/test";

test.describe("Momken Terminal First-Run Setup & Auth E2E", () => {
  test("redirects unauthenticated access to /setup when no admin exists, then completes setup", async ({
    page,
  }) => {
    const statusRes = await page.request.get("/api/v1/auth/setup/status");
    expect(statusRes.ok()).toBeTruthy();
    const status = (await statusRes.json()) as { setup_required: boolean };

    if (!status.setup_required) {
      await page.goto("/setup");
      await expect(page).toHaveURL(/\/login/);
      await expect(page.locator("#login-email")).toBeVisible();
      await expect(page.getByText(/Demo|تجريبي/i)).toHaveCount(0);
      return;
    }

    await page.goto("/");
    await expect(page).toHaveURL(/\/setup/, { timeout: 15000 });
    await expect(page.locator("#setup-email")).toBeVisible();

    await page.locator("#setup-name").fill("E2E Admin");
    await page.locator("#setup-email").fill("e2e-admin@example.com");
    await page.locator("#setup-password").fill("SecureAdminPass#2026!");
    await page.locator("#setup-confirm-password").fill("SecureAdminPass#2026!");

    await Promise.all([
      page.waitForURL((url) => !url.pathname.startsWith("/setup"), {
        timeout: 15000,
      }),
      page.getByRole("button", { name: /Create administrator|إنشاء حساب المسؤول/i }).click(),
    ]);

    await expect(page.getByText("e2e-admin@example.com").first()).toBeVisible({
      timeout: 15000,
    });
  });

  test("demo login endpoints are removed and return 404", async ({ request }) => {
    const listRes = await request.get("/api/v1/auth/demo-accounts");
    expect(listRes.status()).toBe(404);

    const loginRes = await request.post("/api/demo-login", {
      data: { account: "admin" },
    });
    expect(loginRes.status()).toBe(404);
  });
});
