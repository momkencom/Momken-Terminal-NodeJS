export const SETUP_PATH = "/setup";
const AUTH_ENTRY_PATHS = new Set(["/login", "/register", SETUP_PATH]);

export function hasSessionCookie(value: string | undefined): boolean {
  return Boolean(value?.trim());
}

export function getLoginRedirectPath(pathname: string, search: string): string {
  const destination = `${pathname}${search}`;
  return `/login?next=${encodeURIComponent(destination)}`;
}

export function isAuthEntryPath(pathname: string): boolean {
  return AUTH_ENTRY_PATHS.has(pathname);
}

export function resolveSetupRedirect(params: {
  pathname: string;
  setupRequired: boolean;
  hasSession: boolean;
}): string | null {
  const { pathname, setupRequired, hasSession } = params;
  if (pathname.startsWith("/.well-known/")) return null;
  if (setupRequired) {
    return pathname === SETUP_PATH ? null : SETUP_PATH;
  }
  if (pathname === SETUP_PATH) {
    return hasSession ? "/" : "/login";
  }
  return null;
}
