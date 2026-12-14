const test = require("node:test");
const assert = require("node:assert/strict");
const {
  shieldStdio,
  getActiveShield,
  isJsonRpcObject,
  isValidJsonRpc,
  optionsFromEnv,
  StdioPollutionError
} = require("../dist/index.cjs");

test("CommonJS entry exports full API and isolates stdout cleanly", () => {
  assert.equal(typeof shieldStdio, "function");
  assert.equal(typeof getActiveShield, "function");
  assert.equal(typeof isJsonRpcObject, "function");
  assert.equal(typeof isValidJsonRpc, "function");
  assert.equal(typeof optionsFromEnv, "function");
  assert.equal(typeof StdioPollutionError, "function");

  const out = [];
  const err = [];
  const origOut = process.stdout.write;
  const origErr = process.stderr.write;

  process.stdout.write = (c, e, cb) => {
    if (typeof e === "function") cb = e;
    out.push(Buffer.isBuffer(c) ? c.toString("utf8") : String(c));
    if (cb) cb();
    return true;
  };
  process.stderr.write = (c, e, cb) => {
    if (typeof e === "function") cb = e;
    err.push(Buffer.isBuffer(c) ? c.toString("utf8") : String(c));
    if (cb) cb();
    return true;
  };

  try {
    const guard = shieldStdio({ tagRerouted: "[cjs-shield]" });
    process.stdout.write("Loaded .env\n");
    process.stdout.write('{"jsonrpc":"2.0","id":1,"result":"ok"}\n');
    guard.restore();

    assert.equal(out.join(""), '{"jsonrpc":"2.0","id":1,"result":"ok"}\n');
    assert.equal(err.join(""), "[cjs-shield] Loaded .env\n");
  } finally {
    const active = getActiveShield();
    if (active) active.restore();
    process.stdout.write = origOut;
    process.stderr.write = origErr;
  }
});
