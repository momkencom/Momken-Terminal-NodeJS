import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ADMIN_DIR = path.resolve(__dirname, "..");
const PORT = Number(process.env.ADMIN_E2E_PORT || "3002");
const CDP_PORT = Number(process.env.ADMIN_E2E_CDP_PORT || "9335");
const BASE = `http://127.0.0.1:${PORT}`;
const ROUTES = ["/", "/users", "/fleet", "/plans", "/marketplace", "/oauth", "/gateways", "/audit"];

const FALLBACK_CHROME =
  "/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell";
const CHROME_BIN =
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
  (fs.existsSync(FALLBACK_CHROME) ? FALLBACK_CHROME : "");

if (!CHROME_BIN) {
  throw new Error(
    "Chromium executable not found. Set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH to run admin E2E checks.",
  );
}

const NEXT_BIN = path.join(ADMIN_DIR, "node_modules/.bin/next");
const DB_PATH = path.join(os.tmpdir(), `momken-admin-e2e-${process.pid}-${Date.now()}.sqlite`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForUrl(url, timeoutMs = 25000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.status > 0) return res;
    } catch {
      // retry until ready
    }
    await sleep(200);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 0;
    this.pending = new Map();
    this.consoleErrors = [];
    this.pageErrors = [];
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
    });
    this.ws.addEventListener("message", (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id && this.pending.has(msg.id)) {
        const entry = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) entry.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else entry.resolve(msg.result);
      } else if (msg.method === "Runtime.exceptionThrown") {
        this.pageErrors.push(msg.params?.exceptionDetails?.text || "Runtime exception");
      } else if (msg.method === "Runtime.consoleAPICalled" && msg.params?.type === "error") {
        const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? "").join(" ");
        this.consoleErrors.push(text);
      }
    });
  }

  async send(method, params = {}) {
    await this.ready;
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Browser eval failed: ${res.exceptionDetails.text}`);
    }
    return res.result?.value;
  }

  async setViewport(width, height, mobile = false) {
    await this.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile,
    });
    await sleep(180);
  }

  async navigate(url, waitMs = 650) {
    await this.send("Page.navigate", { url });
    await sleep(waitMs);
    await this.eval(
      "document.readyState === 'complete' ? true : new Promise(r => window.addEventListener('load', () => r(true), {once: true}))",
    );
    await sleep(300);
  }

  close() {
    this.ws.close();
  }
}

async function inspectLayout(cdp, label, route) {
  return cdp.eval(`(() => {
    const docEl = document.documentElement;
    const stickyEls = Array.from(document.querySelectorAll('header, nav, [class*="sticky"], [class*="fixed"]'))
      .filter((el) => {
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') return false;
        if (cs.position !== 'sticky' && cs.position !== 'fixed') return false;
        const r = el.getBoundingClientRect();
        return r.width >= window.innerWidth * 0.6 && r.height > 0 && r.height < 200;
      });
    const stickyHeight = stickyEls.reduce((acc, el) => acc + el.getBoundingClientRect().height, 0);
    const smallMobileTargets = Array.from(document.querySelectorAll('button, a, select, input'))
      .filter((el) => {
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.height < 40;
      }).length;
    return {
      label: ${JSON.stringify(label)},
      route: ${JSON.stringify(route)},
      path: location.pathname,
      dir: docEl.dir,
      lang: docEl.lang,
      dark: docEl.classList.contains('dark'),
      scrollW: docEl.scrollWidth,
      innerW: window.innerWidth,
      overflow: docEl.scrollWidth > window.innerWidth + 1,
      stickyHeight: Math.round(stickyHeight),
      stickyPct: Number(((stickyHeight / window.innerHeight) * 100).toFixed(1)),
      smallMobileTargets,
      charts: document.querySelectorAll('.recharts-wrapper svg').length,
      h1: document.querySelector('h1')?.textContent?.trim() || '',
    };
  })()`);
}

function assertCleanLayout(info, { checkMobile = false, expectCharts = false } = {}) {
  assert.equal(info.overflow, false, `Horizontal overflow on ${info.label} ${info.route}: ${info.scrollW}/${info.innerW}`);
  assert.equal(info.path, info.route, `Unexpected route redirect on ${info.label}: expected ${info.route}, got ${info.path}`);
  assert.ok(info.h1.length > 0, `Missing heading on ${info.label} ${info.route}`);
  if (checkMobile) {
    assert.ok(info.stickyPct <= 15, `Sticky chrome exceeds 15% on ${info.label} ${info.route}: ${info.stickyPct}%`);
    assert.equal(info.smallMobileTargets, 0, `Found ${info.smallMobileTargets} mobile targets < 40px on ${info.label} ${info.route}`);
  }
  if (expectCharts) {
    assert.ok(info.charts >= 2, `Expected >= 2 Recharts SVGs on ${info.label} ${info.route}, got ${info.charts}`);
  }
}

async function run() {
  const adminServer = spawn(NEXT_BIN, ["start", "-p", String(PORT), "-H", "127.0.0.1"], {
    cwd: ADMIN_DIR,
    env: {
      ...process.env,
      NODE_ENV: "production",
      SQLITE_DB_PATH: DB_PATH,
      PORT: String(PORT),
    },
    stdio: "ignore",
  });

  let chrome;
  let cdp;
  const setupEmail = "e2e-admin@example.local";
  const setupPassword = `E2E!${crypto.randomBytes(12).toString("base64url")}`;

  try {
    await waitForUrl(`${BASE}/login`);

    const setupRes = await fetch(`${BASE}/api/v1/auth/setup`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: BASE },
      body: JSON.stringify({
        email: setupEmail,
        password: setupPassword,
        confirm_password: setupPassword,
        display_name: "E2E Admin",
      }),
    });
    assert.equal(setupRes.status, 201, `Initial admin setup failed with HTTP ${setupRes.status}`);

    chrome = spawn(
      CHROME_BIN,
      [
        `--remote-debugging-port=${CDP_PORT}`,
        "--no-sandbox",
        "--disable-dev-shm-usage",
        "--disable-gpu",
        "--window-size=390,844",
        "about:blank",
      ],
      { stdio: "ignore" },
    );
    const listRes = await waitForUrl(`http://127.0.0.1:${CDP_PORT}/json/list`, 10000);
    const targets = await listRes.json();
    const pageTarget = targets.find((t) => t.type === "page") || targets[0];
    cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Network.enable");

    // 1. Mobile (390x844) — login, RTL dark, LTR light, drawer auto-close
    await cdp.setViewport(390, 844, true);
    await cdp.navigate(`${BASE}/login`, 750);
    await cdp.eval(`(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      const emailEl = document.querySelector('input[type="email"]');
      const pwEl = document.querySelector('input[type="password"]');
      setter.call(emailEl, ${JSON.stringify(setupEmail)});
      emailEl.dispatchEvent(new Event('input', { bubbles: true }));
      setter.call(pwEl, ${JSON.stringify(setupPassword)});
      pwEl.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('button[type="submit"]').click();
    })()`);
    await sleep(1400);

    await cdp.eval(`localStorage.setItem('momken-locale', 'ar'); localStorage.setItem('momken-theme', 'dark');`);
    for (const route of ROUTES) {
      await cdp.navigate(`${BASE}${route}`, 600);
      const info = await inspectLayout(cdp, "mobile-ar-dark", route);
      assertCleanLayout(info, { checkMobile: true, expectCharts: route === "/" });
      assert.equal(info.dir, "rtl");
      assert.equal(info.dark, true);
    }

    // Drawer open + auto-close on route click
    await cdp.navigate(`${BASE}/`, 500);
    const drawer = await cdp.eval(`(async () => {
      const wait = (ms) => new Promise(r => setTimeout(r, ms));
      const openBtn = document.querySelector('button[aria-label="فتح قائمة التنقل"], button[aria-label="Open navigation menu"]');
      if (!openBtn) return { ok: false, reason: 'missing_open_btn' };
      openBtn.click();
      await wait(250);
      const link = document.querySelector('[role="dialog"] a[href="/gateways"]');
      if (!link) return { ok: false, reason: 'missing_drawer_link' };
      link.click();
      await wait(550);
      return {
        ok: true,
        afterPath: location.pathname,
        dialogOpenAfter: Boolean(document.querySelector('[role="dialog"]')),
      };
    })()`);
    assert.deepEqual(drawer, { ok: true, afterPath: "/gateways", dialogOpenAfter: false });

    await cdp.eval(`localStorage.setItem('momken-locale', 'en'); localStorage.setItem('momken-theme', 'light');`);
    await cdp.navigate(`${BASE}/`, 600);
    const mobileEn = await inspectLayout(cdp, "mobile-en-light", "/");
    assertCleanLayout(mobileEn, { checkMobile: true, expectCharts: true });
    assert.equal(mobileEn.dir, "ltr");
    assert.equal(mobileEn.dark, false);

    // 2. Tablet (768x1024)
    await cdp.setViewport(768, 1024, false);
    await cdp.eval(`localStorage.setItem('momken-locale', 'ar'); localStorage.setItem('momken-theme', 'dark');`);
    for (const route of ["/", "/users", "/fleet", "/plans", "/oauth", "/gateways"]) {
      await cdp.navigate(`${BASE}${route}`, 550);
      assertCleanLayout(await inspectLayout(cdp, "tablet-ar-dark", route), {
        expectCharts: route === "/",
      });
    }

    // 3. Desktop (1440x900) + ConfirmDialog delete/cancel regression check on /plans
    await cdp.setViewport(1440, 900, false);
    await cdp.eval(`localStorage.setItem('momken-locale', 'en'); localStorage.setItem('momken-theme', 'light');`);
    for (const route of ROUTES) {
      await cdp.navigate(`${BASE}${route}`, 600);
      assertCleanLayout(await inspectLayout(cdp, "desktop-en-light", route), {
        expectCharts: route === "/",
      });
    }

    // Verify ConfirmDialog guards plan deletion
    await cdp.navigate(`${BASE}/plans`, 600);
    const confirmFlow = await cdp.eval(`(async () => {
      const wait = (ms) => new Promise(r => setTimeout(r, ms));
      const setVal = (el, val) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      const nameInput = document.querySelector('form input[placeholder="Scale"]');
      setVal(nameInput, "E2E Temp Plan");
      document.querySelector('form button[type="submit"]').click();
      await wait(700);
      if (!document.body.innerText.includes("E2E Temp Plan")) {
        return { ok: false, step: "plan_not_created" };
      }
      const cards = Array.from(document.querySelectorAll('div')).filter(
        (d) =>
          d.querySelector('h3')?.textContent?.trim() === "E2E Temp Plan" &&
          Boolean(d.querySelector('button')),
      );
      const delBtn = cards[cards.length - 1]?.querySelector('button');
      if (!delBtn) return { ok: false, step: "delete_btn_missing" };
      delBtn.click();
      await wait(250);
      const dialog = document.querySelector('[role="alertdialog"]');
      if (!dialog) return { ok: false, step: "confirm_dialog_missing" };
      const cancelBtn = Array.from(dialog.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === "Cancel",
      );
      cancelBtn.click();
      await wait(250);
      if (!document.body.innerText.includes("E2E Temp Plan")) {
        return { ok: false, step: "cancel_did_not_preserve_plan" };
      }
      delBtn.click();
      await wait(250);
      const confirmDialog = document.querySelector('[role="alertdialog"]');
      const confirmBtn = Array.from(confirmDialog.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === "Delete plan",
      );
      confirmBtn.click();
      await wait(700);
      return {
        ok: true,
        stillPresentAfterDelete: document.body.innerText.includes("E2E Temp Plan"),
        dialogClosed: !document.querySelector('[role="alertdialog"]'),
      };
    })()`);
    assert.deepEqual(confirmFlow, { ok: true, stillPresentAfterDelete: false, dialogClosed: true });

    // Verify /gateways upstream circuit triage panel & ConfirmDialog reset flow
    const gwInitRes = await fetch(`${BASE}/api/v1/admin/gateways/upstreams`, {
      headers: {
        cookie: (await cdp.send("Network.getCookies", { urls: [BASE] })).cookies
          .map((c) => `${c.name}=${c.value}`)
          .join("; "),
      },
    });
    assert.equal(gwInitRes.status, 200);
    const { default: Database } = await import("better-sqlite3");
    const e2eDb = new Database(DB_PATH);
    const nowIso = new Date().toISOString();
    const adminRow = e2eDb.prepare("SELECT id FROM users LIMIT 1").get();
    e2eDb.prepare(
      `INSERT INTO mcp_gateway_upstreams (
        id, user_id, name, slug, description, transport, endpoint_url, auth_type, auth_header_name,
        credentials_ciphertext, enabled, health_status, last_error, rate_limit_per_min,
        circuit_breaker_threshold, consecutive_failures, circuit_state, circuit_opened_at,
        discovered_tools, discovered_resources, created_at, updated_at
      ) VALUES (?, ?, ?, ?, '', 'streamable_http', 'https://example.invalid/mcp', 'none', '', '', 1, 'error', 'Simulated timeout', 60, 5, 5, 'open', ?, '[]', '[]', ?, ?)`,
    ).run(crypto.randomUUID(), adminRow.id, "E2E Tripped Upstream", "e2e-tripped", nowIso, nowIso, nowIso);
    e2eDb.close();

    await cdp.navigate(`${BASE}/gateways`, 650);
    const circuitResetFlow = await cdp.eval(`(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      if (!document.body.innerText.includes("E2E Tripped Upstream")) {
        return { ok: false, step: "tripped_upstream_not_visible" };
      }
      const resetBtn = Array.from(document.querySelectorAll("button")).find((b) =>
        (b.textContent || "").includes("Reset circuit"),
      );
      if (!resetBtn) return { ok: false, step: "reset_btn_missing" };
      resetBtn.click();
      await wait(250);
      const dlg = document.querySelector('[role="alertdialog"]');
      if (!dlg) return { ok: false, step: "confirm_dialog_missing" };
      Array.from(dlg.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Cancel")?.click();
      await wait(250);
      if (!document.body.innerText.includes("E2E Tripped Upstream")) {
        return { ok: false, step: "cancel_lost_row" };
      }
      resetBtn.click();
      await wait(250);
      const dlg2 = document.querySelector('[role="alertdialog"]');
      Array.from(dlg2.querySelectorAll("button")).find((b) => (b.textContent || "").includes("Reset circuit"))?.click();
      await wait(700);
      return {
        ok: true,
        dialogClosed: !document.querySelector('[role="alertdialog"]'),
        healthyMsg: document.body.innerText.includes("All upstream circuits are closed and healthy"),
      };
    })()`);
    assert.deepEqual(circuitResetFlow, { ok: true, dialogClosed: true, healthyMsg: true });

    // 4. Large screen (1920x1080)
    await cdp.setViewport(1920, 1080, false);
    await cdp.eval(`localStorage.setItem('momken-locale', 'ar'); localStorage.setItem('momken-theme', 'dark');`);
    for (const route of ["/", "/users", "/fleet", "/gateways"]) {
      await cdp.navigate(`${BASE}${route}`, 550);
      assertCleanLayout(await inspectLayout(cdp, "large-ar-dark", route), {
        expectCharts: route === "/",
      });
    }

    assert.equal(cdp.consoleErrors.length, 0, `Console errors: ${cdp.consoleErrors.join(" | ")}`);
    assert.equal(cdp.pageErrors.length, 0, `Page errors: ${cdp.pageErrors.join(" | ")}`);

    console.log("PASS: apps/admin E2E verified across mobile, tablet, desktop, large, RTL/LTR, dark/light, drawer, and confirm dialogs.");
  } finally {
    cdp?.close();
    chrome?.kill("SIGTERM");
    adminServer.kill("SIGTERM");
    await sleep(250);
    fs.rmSync(DB_PATH, { force: true });
    fs.rmSync(`${DB_PATH}-wal`, { force: true });
    fs.rmSync(`${DB_PATH}-shm`, { force: true });
  }
}

run().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});
