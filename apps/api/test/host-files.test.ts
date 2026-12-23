import assert from "node:assert/strict";
import test from "node:test";

async function loadHostFiles() {
  // @ts-expect-error Compiled JS output has declarations disabled
  return (await import("../dist/modules/host-files.controller.js")) as typeof import("../src/modules/host-files.controller");
}

test("normalizeRemoteFileEntries filters unsafe entries and sorts directories first", async () => {
  const { normalizeRemoteFileEntries } = await loadHostFiles();
  const entries = normalizeRemoteFileEntries("/var/log", [
    { name: "syslog", is_dir: false, size: 2048, mode: "-rw-r--r--" },
    { name: "..", is_dir: true, size: 0 },
    { name: "evil/name", is_dir: false, size: 12 },
    { name: "nginx", is_dir: true, size: 4096, mode: "drwxr-xr-x" },
    { name: "auth.log", is_dir: false, size: 1024 },
  ]);

  assert.equal(entries.length, 3);
  assert.equal(entries[0]?.name, "nginx");
  assert.equal(entries[0]?.is_dir, true);
  assert.equal(entries[0]?.path, "/var/log/nginx");
  assert.equal(entries[1]?.name, "auth.log");
  assert.equal(entries[2]?.name, "syslog");
});

test("parseFileReadPayload decodes UTF-8 text and detects binary content", async () => {
  const { parseFileReadPayload } = await loadHostFiles();
  const textPayload = JSON.stringify({
    content_base64: Buffer.from("hello world\n", "utf8").toString("base64"),
    sha256: "abc123",
  });
  const textResult = parseFileReadPayload("/etc/motd", textPayload);
  assert.equal(textResult.content, "hello world\n");
  assert.equal(textResult.is_binary, false);
  assert.equal(textResult.size_bytes, 12);
  assert.equal(textResult.sha256, "abc123");

  const binaryPayload = JSON.stringify({
    content_base64: Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x00, 0x01]).toString("base64"),
    sha256: "bin456",
  });
  const binaryResult = parseFileReadPayload("/bin/ls", binaryPayload);
  assert.equal(binaryResult.content, "");
  assert.equal(binaryResult.is_binary, true);
  assert.equal(binaryResult.size_bytes, 6);
});
