import test from "node:test";
import assert from "node:assert/strict";
import {
  getLoginRedirectPath,
  hasSessionCookie,
  isAuthEntryPath,
  resolveSetupRedirect,
} from "./auth-proxy.ts";

test("requires a non-empty session cookie before rendering the dashboard", () => {
  assert.equal(hasSessionCookie(undefined), false);
  assert.equal(hasSessionCookie(""), false);
  assert.equal(hasSessionCookie("   "), false);
  assert.equal(hasSessionCookie("session-token"), true);
});

test("preserves the requested dashboard location when redirecting to login", () => {
  assert.equal(
    getLoginRedirectPath("/", "?section=hosts"),
    "/login?next=%2F%3Fsection%3Dhosts",
  );
});

test("redirects to /setup whenever initial admin setup is still required", () => {
  assert.equal(
    resolveSetupRedirect({ pathname: "/", setupRequired: true, hasSession: false }),
    "/setup",
  );
  assert.equal(
    resolveSetupRedirect({ pathname: "/login", setupRequired: true, hasSession: false }),
    "/setup",
  );
  assert.equal(
    resolveSetupRedirect({ pathname: "/register", setupRequired: true, hasSession: false }),
    "/setup",
  );
  assert.equal(
    resolveSetupRedirect({ pathname: "/setup", setupRequired: true, hasSession: false }),
    null,
  );
  assert.equal(
    resolveSetupRedirect({
      pathname: "/.well-known/oauth-authorization-server",
      setupRequired: true,
      hasSession: false,
    }),
    null,
  );
});

test("redirects away from /setup once an admin account exists", () => {
  assert.equal(
    resolveSetupRedirect({ pathname: "/setup", setupRequired: false, hasSession: false }),
    "/login",
  );
  assert.equal(
    resolveSetupRedirect({ pathname: "/setup", setupRequired: false, hasSession: true }),
    "/",
  );
  assert.equal(
    resolveSetupRedirect({ pathname: "/login", setupRequired: false, hasSession: false }),
    null,
  );
});

test("identifies public auth entry paths", () => {
  assert.equal(isAuthEntryPath("/login"), true);
  assert.equal(isAuthEntryPath("/register"), true);
  assert.equal(isAuthEntryPath("/setup"), true);
  assert.equal(isAuthEntryPath("/devices"), false);
});
