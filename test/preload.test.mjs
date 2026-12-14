import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const autoEsmUrl = pathToFileURL(resolve(rootDir, "dist/auto.mjs")).href;
const autoCjsPath = resolve(rootDir, "dist/auto.cjs");

const noisyServerScript = `
process.stdout.write("[dotenv] Loaded .env\\n");
console.log("Database pool ready");
process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { status: "green" } }, null, 2) + "\\n");
const frame = Buffer.from('{"jsonrpc":"2.0","id":2,"result":{"ok":"🔥"}}\\n', "utf8");
process.stdout.write(frame.subarray(0, 12));
process.stdout.write(frame.subarray(12));
`;

test("zero-code ESM preload via node --import isolates real subprocess stdout", () => {
  const result = execFileSync(
    process.execPath,
    ["--import", autoEsmUrl, "--input-type=module", "-e", noisyServerScript],
    { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }
  );
  const lines = result.trim().split("\n");
  assert.equal(lines.length, 2);
  assert.deepEqual(JSON.parse(lines[0]), { jsonrpc: "2.0", id: 1, result: { status: "green" } });
  assert.deepEqual(JSON.parse(lines[1]), { jsonrpc: "2.0", id: 2, result: { ok: "🔥" } });
});

test("zero-code CJS preload via node -r isolates real subprocess stdout and tags stderr", () => {
  const proc = execFileSync(
    process.execPath,
    [
      "-e",
      `
      const { spawnSync } = require("node:child_process");
      const r = spawnSync(process.execPath, ["-r", ${JSON.stringify(autoCjsPath)}, "-e", ${JSON.stringify(noisyServerScript)}], {
        encoding: "utf8",
        env: { ...process.env, STDIOSHIELD_TAG: "[mcp-stderr]" }
      });
      process.stdout.write(JSON.stringify({ status: r.status, stdout: r.stdout, stderr: r.stderr }));
      `
    ],
    { encoding: "utf8" }
  );
  const out = JSON.parse(proc);
  assert.equal(out.status, 0);
  const lines = out.stdout.trim().split("\n");
  assert.equal(lines.length, 2);
  assert.deepEqual(JSON.parse(lines[0]), { jsonrpc: "2.0", id: 1, result: { status: "green" } });
  assert.deepEqual(JSON.parse(lines[1]), { jsonrpc: "2.0", id: 2, result: { ok: "🔥" } });
  assert.ok(out.stderr.includes("[mcp-stderr] [dotenv] Loaded .env"));
  assert.ok(out.stderr.includes("[mcp-stderr] Database pool ready"));
});
