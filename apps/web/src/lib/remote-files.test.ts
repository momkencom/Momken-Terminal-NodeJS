import test from "node:test";
import assert from "node:assert/strict";
import {
  formatFileSize,
  joinRemotePath,
  normalizeClientRemotePath,
  parentRemotePath,
  quotePosixPath,
} from "./remote-files.ts";

test("normalizeClientRemotePath handles dots, absolute paths, and rejects traversal", () => {
  assert.equal(normalizeClientRemotePath(""), ".");
  assert.equal(normalizeClientRemotePath("."), ".");
  assert.equal(normalizeClientRemotePath("/var/log//nginx/"), "/var/log/nginx");
  assert.equal(normalizeClientRemotePath("logs/./app.log"), "logs/app.log");
  assert.throws(() => normalizeClientRemotePath("../etc/passwd"));
  assert.throws(() => normalizeClientRemotePath("foo\\bar"));
  assert.throws(() => normalizeClientRemotePath("foo\0bar"));
});

test("joinRemotePath and parentRemotePath navigate cleanly", () => {
  assert.equal(joinRemotePath(".", "app"), "app");
  assert.equal(joinRemotePath("/", "etc"), "/etc");
  assert.equal(joinRemotePath("/var/log", "syslog"), "/var/log/syslog");
  assert.equal(parentRemotePath("/var/log/nginx"), "/var/log");
  assert.equal(parentRemotePath("/var"), "/");
  assert.equal(parentRemotePath("/"), "/");
  assert.equal(parentRemotePath("logs/app"), "logs");
  assert.equal(parentRemotePath("logs"), ".");
});

test("quotePosixPath safely escapes single quotes for shell insertion", () => {
  assert.equal(quotePosixPath("/var/log/app.log"), "'/var/log/app.log'");
  assert.equal(quotePosixPath("/tmp/bob's file.txt"), "'/tmp/bob'\\''s file.txt'");
});

test("formatFileSize renders compact human sizes", () => {
  assert.equal(formatFileSize(0), "0 B");
  assert.equal(formatFileSize(512), "512 B");
  assert.equal(formatFileSize(1536), "1.5 KB");
  assert.equal(formatFileSize(20 * 1024), "20 KB");
  assert.equal(formatFileSize(2 * 1024 * 1024), "2.0 MB");
});
