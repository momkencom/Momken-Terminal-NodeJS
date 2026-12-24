import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.resolve(__dirname, "..");
const PORT = Number(process.env.WEB_E2E_PORT || "3098");
const CDP_PORT = Number(process.env.WEB_E2E_CDP_PORT || "9336");
const BASE = `http://127.0.0.1:${PORT}`;
const ROUTES = [
  "/",
  "/devices",
  "/operations/jobs",
  "/operations/alerts",
  "/agents/gateway",
  "/marketplace",
  "/admin",
  "/settings",
];

const FALLBACK_CHROME =
  "/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell";
const CHROME_BIN =
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
  (fs.existsSync(FALLBACK_CHROME) ? FALLBACK_CHROME : "");

if (!CHROME_BIN) {
  throw new Error(
    "Chromium executable not found. Set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH to run web E2E checks.",
  );
}

const NEXT_BIN = path.join(WEB_DIR, "node_modules/.bin/next");
const DB_PATH = path.join(os.tmpdir(), `momken-web-e2e-${process.pid}-${Date.now()}.sqlite`);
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

  async navigate(url, waitMs = 800) {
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
    return {
      label: ${JSON.stringify(label)},
      route: ${JSON.stringify(route)},
      path: location.pathname,
      origin: location.origin,
      dir: docEl.dir,
      lang: docEl.lang,
      dark: docEl.classList.contains('dark'),
      scrollW: docEl.scrollWidth,
      innerW: window.innerWidth,
      overflow: docEl.scrollWidth > window.innerWidth + 1,
      stickyPct: Number(((stickyHeight / window.innerHeight) * 100).toFixed(1)),
      bodyLen: (document.body.innerText || '').trim().length,
    };
  })()`);
}

function assertCleanLayout(info, { checkMobile = false } = {}) {
  assert.equal(info.origin, BASE, `Unexpected cross-origin redirect on ${info.label} ${info.route}: ${info.origin}`);
  assert.equal(info.path, info.route, `Unexpected route redirect on ${info.label}: expected ${info.route}, got ${info.path}`);
  assert.equal(info.overflow, false, `Horizontal overflow on ${info.label} ${info.route}: ${info.scrollW}/${info.innerW}`);
  assert.ok(info.bodyLen > 20, `Page rendered empty body on ${info.label} ${info.route}`);
  if (checkMobile) {
    assert.ok(info.stickyPct <= 15, `Sticky chrome exceeds 15% on ${info.label} ${info.route}: ${info.stickyPct}%`);
  }
}

async function run() {
  const webServer = spawn(NEXT_BIN, ["start", "-p", String(PORT), "-H", "127.0.0.1"], {
    cwd: WEB_DIR,
    env: {
      ...process.env,
      NODE_ENV: "production",
      SQLITE_DB_PATH: DB_PATH,
      DB_DIALECT: "sqlite",
      PORT: String(PORT),
    },
    stdio: "ignore",
  });

  let chrome;
  let cdp;
  const setupEmail = "web-e2e-admin@example.local";
  const setupPassword = `WebE2E!${crypto.randomBytes(12).toString("base64url")}`;

  try {
    await waitForUrl(`${BASE}/login`);

    const setupRes = await fetch(`${BASE}/api/v1/auth/setup`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: BASE },
      body: JSON.stringify({
        email: setupEmail,
        password: setupPassword,
        confirm_password: setupPassword,
        display_name: "Web E2E Admin",
      }),
    });
    assert.equal(setupRes.status, 201, `Initial admin setup failed with HTTP ${setupRes.status}`);
    const setupData = await setupRes.json();
    const userId = setupData.id || setupData.user?.id;
    const cookie = setupRes.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

    // Ensure default MCP gateway + built-in upstream are initialized
    const gwRes = await fetch(`${BASE}/api/v1/mcp/gateway/overview`, { headers: { cookie } });
    assert.equal(gwRes.status, 200, "Gateway overview initialization failed");

    // Seed two hosts and trip the built-in upstream circuit for critical dialog tests
    const db = new Database(DB_PATH);
    const now = new Date().toISOString();
    for (const name of ["e2e-alpha", "e2e-beta"]) {
      db.prepare(
        `INSERT INTO hosts (id, user_id, name, hostname, port, username, auth_type, connection_type, tags, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, 22, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(crypto.randomUUID(), userId, name, `${name}.internal`, "root", "agent", "agent", "[]", "", now, now);
    }
    const tripped = db
      .prepare(`UPDATE mcp_gateway_upstreams SET circuit_state = ?, consecutive_failures = ? WHERE user_id = ?`)
      .run("open", 5, userId);
    assert.ok(tripped.changes >= 1, "Expected at least one upstream to trip");
    db.close();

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

    // 1. Mobile (390x844) — login, AR RTL dark across all routes, EN LTR light check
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

    async function setPrefs(locale, theme) {
      const res = await fetch(`${BASE}/api/v1/settings/preferences`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Origin: BASE, cookie },
        body: JSON.stringify({ locale, theme }),
      });
      assert.ok(res.ok, `Updating preferences to ${locale}/${theme} failed with HTTP ${res.status}`);
      await cdp.eval(
        `localStorage.setItem('momken-locale', ${JSON.stringify(locale)});
         localStorage.setItem('momken-theme', ${JSON.stringify(theme)});
         sessionStorage.setItem('momken-preferences-session', JSON.stringify({ locale: ${JSON.stringify(locale)}, theme: ${JSON.stringify(theme)} }));`,
      );
    }

    await setPrefs("ar", "dark");
    for (const route of ROUTES) {
      await cdp.navigate(`${BASE}${route}`, 750);
      const info = await inspectLayout(cdp, "mobile-ar-dark", route);
      assertCleanLayout(info, { checkMobile: true });
      assert.equal(info.dir, "rtl", `Expected RTL dir on ${route}`);
      assert.equal(info.dark, true, `Expected dark theme on ${route}`);
    }

    await setPrefs("en", "light");
    await cdp.navigate(`${BASE}/agents/gateway`, 750);
    const mobileEn = await inspectLayout(cdp, "mobile-en-light", "/agents/gateway");
    assertCleanLayout(mobileEn, { checkMobile: true });
    assert.equal(mobileEn.dir, "ltr");
    assert.equal(mobileEn.dark, false);

    // 2. Tablet (768x1024) — AR RTL dark
    await cdp.setViewport(768, 1024, false);
    await setPrefs("ar", "dark");
    for (const route of ["/", "/devices", "/agents/gateway", "/marketplace", "/admin"]) {
      await cdp.navigate(`${BASE}${route}`, 700);
      assertCleanLayout(await inspectLayout(cdp, "tablet-ar-dark", route));
    }

    // 3. Desktop (1440x900) — EN LTR light + critical interactive flows
    await cdp.setViewport(1440, 900, false);
    await setPrefs("en", "light");
    for (const route of ROUTES) {
      await cdp.navigate(`${BASE}${route}`, 700);
      assertCleanLayout(await inspectLayout(cdp, "desktop-en-light", route));
    }

    // Critical flow A: bulk host removal ConfirmActionDialog cancel + confirm
    await cdp.navigate(`${BASE}/`, 900);
    const bulkDeleteFlow = await cdp.eval(`(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const cbs = Array.from(document.querySelectorAll('[role="checkbox"]')).filter((el) => {
        const label = el.getAttribute('aria-label') || '';
        return label.includes('e2e-alpha') || label.includes('e2e-beta');
      });
      if (cbs.length < 2) return { ok: false, step: 'missing_checkboxes', count: cbs.length };
      cbs[0].click();
      cbs[1].click();
      await wait(250);
      const rmBtn = Array.from(document.querySelectorAll('button')).find((b) =>
        (b.textContent || '').includes('Remove selected'),
      );
      if (!rmBtn) return { ok: false, step: 'missing_remove_btn' };
      rmBtn.click();
      await wait(250);
      const dlg = document.querySelector('[role="alertdialog"]');
      if (!dlg) return { ok: false, step: 'missing_confirm_dialog' };
      const hasNames = dlg.innerText.includes('e2e-alpha') && dlg.innerText.includes('e2e-beta');
      const cancelBtn = Array.from(dlg.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Cancel',
      );
      cancelBtn.click();
      await wait(250);
      const keptAfterCancel =
        document.body.innerText.includes('e2e-alpha') &&
        document.body.innerText.includes('e2e-beta');
      rmBtn.click();
      await wait(250);
      const dlg2 = document.querySelector('[role="alertdialog"]');
      const confirmBtn = Array.from(dlg2.querySelectorAll('button')).find((b) =>
        (b.textContent || '').includes('Remove devices'),
      );
      confirmBtn.click();
      await wait(900);
      const removedAfterConfirm =
        !document.body.innerText.includes('e2e-alpha') &&
        !document.body.innerText.includes('e2e-beta');
      return { ok: hasNames && keptAfterCancel && removedAfterConfirm, hasNames, keptAfterCancel, removedAfterConfirm };
    })()`);
    assert.deepEqual(bulkDeleteFlow, {
      ok: true,
      hasNames: true,
      keptAfterCancel: true,
      removedAfterConfirm: true,
    });

    // Critical flow B: gateway circuit reset ConfirmActionDialog cancel + confirm
    await cdp.navigate(`${BASE}/agents/gateway`, 900);
    const circuitResetFlow = await cdp.eval(`(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const resetBtn = Array.from(document.querySelectorAll('button')).find(
        (b) => (b.textContent || '').includes('Reset Circuit') || b.textContent?.trim() === 'Reset',
      );
      if (!resetBtn) return { ok: false, step: 'missing_reset_btn' };
      resetBtn.click();
      await wait(250);
      const dlg = document.querySelector('[role="alertdialog"]');
      if (!dlg) return { ok: false, step: 'missing_confirm_dialog' };
      const cancelBtn = Array.from(dlg.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Cancel',
      );
      cancelBtn.click();
      await wait(250);
      const keptTripped = /tripped/i.test(document.body.innerText);
      resetBtn.click();
      await wait(250);
      const dlg2 = document.querySelector('[role="alertdialog"]');
      const confirmBtn = Array.from(dlg2.querySelectorAll('button')).find((b) =>
        (b.textContent || '').includes('Reset circuit'),
      );
      confirmBtn.click();
      await wait(900);
      const healthyAfterConfirm =
        document.body.innerText.includes('Healthy') &&
        !document.body.innerText.includes('consecutive failures.');
      return { ok: keptTripped && healthyAfterConfirm, keptTripped, healthyAfterConfirm };
    })()`);
    assert.deepEqual(circuitResetFlow, {
      ok: true,
      keptTripped: true,
      healthyAfterConfirm: true,
    });

    // 4. Large screen (1920x1080) — AR RTL dark
    await cdp.setViewport(1920, 1080, false);
    await setPrefs("ar", "dark");
    for (const route of ["/", "/agents/gateway", "/marketplace", "/admin"]) {
      await cdp.navigate(`${BASE}${route}`, 700);
      assertCleanLayout(await inspectLayout(cdp, "large-ar-dark", route));
    }

    assert.equal(cdp.consoleErrors.length, 0, `Console errors: ${cdp.consoleErrors.join(" | ")}`);
    assert.equal(cdp.pageErrors.length, 0, `Page errors: ${cdp.pageErrors.join(" | ")}`);

    console.log(
      "PASS: apps/web E2E verified across mobile, tablet, desktop, large, RTL/LTR, dark/light, embedded /admin, bulk host removal modal, and circuit reset modal.",
    );
  } finally {
    cdp?.close();
    chrome?.kill("SIGTERM");
    webServer.kill("SIGTERM");
    await sleep(250);
    for (const ext of ["", "-wal", "-shm"]) {
      fs.rmSync(`${DB_PATH}${ext}`, { force: true });
    }
  }
}

run().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});
