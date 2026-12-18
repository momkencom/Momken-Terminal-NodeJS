import test from "node:test";
import assert from "node:assert/strict";
import { formatBytesCompact, resolveOperationHostID } from "./operation-host.ts";

test("resolveOperationHostID handles async host arrival and explicit selection", () => {
  assert.equal(resolveOperationHostID([], "", ""), "");
  const hosts = [{ id: "h1" }, { id: "h2" }, { id: "h3" }];
  assert.equal(resolveOperationHostID(hosts, "", ""), "h1");
  assert.equal(resolveOperationHostID(hosts, "", "h2"), "h2");
  assert.equal(resolveOperationHostID(hosts, "h3", "h2"), "h3");
  assert.equal(resolveOperationHostID(hosts, "missing", "h2"), "h2");
  assert.equal(resolveOperationHostID(hosts, "missing", "missing-pref"), "h1");
});

test("formatBytesCompact formats byte values cleanly", () => {
  assert.equal(formatBytesCompact(0), "0 B");
  assert.equal(formatBytesCompact(1536), "1.5 KB");
  assert.equal(formatBytesCompact(4 * 1024 ** 3), "4.0 GB");
  assert.equal(formatBytesCompact(-1), "—");
});
