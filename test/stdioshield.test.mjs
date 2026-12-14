import test from "node:test";
import assert from "node:assert/strict";
import {
  shieldStdio,
  getActiveShield,
  isJsonRpcObject,
  isValidJsonRpc,
  optionsFromEnv,
  StdioPollutionError
} from "../dist/index.mjs";

function captureStreams(fn) {
  const stdoutChunks = [];
  const stderrChunks = [];
  const origOut = process.stdout.write;
  const origErr = process.stderr.write;

  process.stdout.write = (chunk, enc, cb) => {
    if (typeof enc === "function") {
      cb = enc;
      enc = undefined;
    }
    stdoutChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), enc));
    if (cb) cb();
    return true;
  };
  process.stderr.write = (chunk, enc, cb) => {
    if (typeof enc === "function") {
      cb = enc;
      enc = undefined;
    }
    stderrChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), enc));
    if (cb) cb();
    return true;
  };

  try {
    fn({
      stdout: () => Buffer.concat(stdoutChunks).toString("utf8"),
      stderr: () => Buffer.concat(stderrChunks).toString("utf8")
    });
  } finally {
    const active = getActiveShield();
    if (active) active.restore();
    process.stdout.write = origOut;
    process.stderr.write = origErr;
  }
}

test("isJsonRpcObject and isValidJsonRpc validate JSON-RPC 2.0 strictly", () => {
  assert.equal(isJsonRpcObject({ jsonrpc: "2.0", id: 1, method: "tools/list" }), true);
  assert.equal(isJsonRpcObject({ jsonrpc: "2.0", method: "notifications/initialized" }), true);
  assert.equal(isJsonRpcObject({ jsonrpc: "2.0", id: 1, result: { tools: [] } }), true);
  assert.equal(isJsonRpcObject({ jsonrpc: "2.0", id: 1, error: { code: -32600, message: "Invalid" } }), true);
  assert.equal(isJsonRpcObject({ jsonrpc: "2.0", id: 1 }), false);
  assert.equal(isJsonRpcObject({ jsonrpc: "1.0", id: 1, method: "ping" }), false);
  assert.equal(isJsonRpcObject({ debug: true }), false);
  assert.equal(isValidJsonRpc([{ jsonrpc: "2.0", id: 1, method: "a" }, { jsonrpc: "2.0", id: 2, result: null }]), true);
  assert.equal(isValidJsonRpc([]), false);
  assert.equal(isValidJsonRpc([{ jsonrpc: "2.0", id: 1, method: "a" }, { bad: true }]), false);
});

test("passes valid NDJSON JSON-RPC frames and reroutes stray stdout banners", () => {
  captureStreams(({ stdout, stderr }) => {
    const guard = shieldStdio({ mode: "reroute", tagRerouted: "[stdout->stderr]" });
    process.stdout.write("[dotenv@16.4.5] injecting env (12) from .env\n");
    process.stdout.write('{"jsonrpc":"2.0","id":1,"result":{"ok":true}}\n');
    process.stdout.write("Connected to PostgreSQL\n");
    process.stdout.write('{"debug":true}\n');
    process.stdout.write("[2026-12-14] server ready\n");
    guard.restore();

    assert.equal(stdout(), '{"jsonrpc":"2.0","id":1,"result":{"ok":true}}\n');
    const err = stderr();
    assert.ok(err.includes("[stdout->stderr] [dotenv@16.4.5] injecting env (12) from .env"));
    assert.ok(err.includes("[stdout->stderr] Connected to PostgreSQL"));
    assert.ok(err.includes('[stdout->stderr] {"debug":true}'));
    assert.ok(err.includes("[stdout->stderr] [2026-12-14] server ready"));
    const s = guard.stats();
    assert.equal(s.passed, 1);
    assert.equal(s.rerouted, 4);
    assert.equal(s.violations, 4);
    assert.equal(s.active, false);
  });
});

test("isolates console.log/info/debug/dir/table even for JSON-RPC strings", () => {
  captureStreams(({ stdout, stderr }) => {
    const guard = shieldStdio();
    console.log("hello from log");
    console.info("hello from info");
    console.debug("hello from debug");
    console.dir({ a: 1 });
    console.table([{ k: "v" }]);
    console.log('{"jsonrpc":"2.0","id":99,"method":"should/not/leak"}');
    guard.restore();

    assert.equal(stdout(), "");
    const err = stderr();
    assert.ok(err.includes("[stdout->stderr] hello from log"));
    assert.ok(err.includes("[stdout->stderr] hello from info"));
    assert.ok(err.includes("[stdout->stderr] hello from debug"));
    assert.ok(err.includes("should/not/leak"));
  });
});

test("reassembles chunked Buffers and split multi-byte UTF-8 sequences cleanly", () => {
  captureStreams(({ stdout, stderr }) => {
    const guard = shieldStdio();
    const full = Buffer.from('{"jsonrpc":"2.0","id":2,"result":{"emoji":"🚀✨","lang":"日本語"}}\n', "utf8");
    const emojiIdx = full.indexOf(0xf0);
    process.stdout.write(full.subarray(0, emojiIdx + 2));
    process.stdout.write(new Uint8Array(full.subarray(emojiIdx + 2, emojiIdx + 5)));
    process.stdout.write(full.subarray(emojiIdx + 5));
    guard.restore();

    assert.equal(stdout(), '{"jsonrpc":"2.0","id":2,"result":{"emoji":"🚀✨","lang":"日本語"}}\n');
    assert.equal(stderr(), "");
  });
});

test("compacts pretty-printed multi-line JSON-RPC messages and reroutes non-JSON-RPC objects", () => {
  captureStreams(({ stdout, stderr }) => {
    const guard = shieldStdio({ compactMultilineJson: true });
    const prettyRpc = JSON.stringify(
      {
        jsonrpc: "2.0",
        id: 7,
        result: { text: 'braces } { "quoted"' }
      },
      null,
      2
    );
    const prettyNoise = JSON.stringify({ env: "dev", port: 3000 }, null, 2);

    process.stdout.write(`${prettyRpc}\n`);
    process.stdout.write(`${prettyNoise}\n`);
    guard.restore();

    assert.equal(stdout(), '{"jsonrpc":"2.0","id":7,"result":{"text":"braces } { \\"quoted\\""}}\n');
    assert.ok(stderr().includes('"env": "dev"'));
    assert.equal(guard.stats().compacted, 1);
    assert.equal(guard.stats().passed, 1);
    assert.equal(guard.stats().rerouted, 1);
  });
});

test("supports drop mode, strict mode, and onViolation callback", () => {
  captureStreams(({ stdout, stderr }) => {
    const events = [];
    const guard = shieldStdio({
      mode: "drop",
      onViolation: (ev) => events.push(ev)
    });
    process.stdout.write("dropped banner\n");
    assert.equal(stdout(), "");
    assert.equal(stderr(), "");
    assert.equal(guard.stats().dropped, 1);
    assert.equal(events.length, 1);
    assert.equal(events[0].reason, "non-json");
    guard.restore();
  });

  captureStreams(({ stdout }) => {
    const guard = shieldStdio({ mode: "strict", traceOffenders: true });
    assert.throws(
      () => process.stdout.write("forbidden banner\n"),
      (err) => {
        assert.ok(err instanceof StdioPollutionError);
        assert.equal(err.raw, "forbidden banner");
        assert.equal(err.reason, "non-json");
        assert.ok(typeof err.offender === "string" && err.offender.includes("stdioshield.test.mjs"));
        return true;
      }
    );
    assert.equal(stdout(), "");
    guard.restore();
  });
});

test("traces offender file and line when traceOffenders is enabled", () => {
  captureStreams(({ stderr }) => {
    const guard = shieldStdio({ traceOffenders: true });
    process.stdout.write("noisy dependency output\n");
    guard.restore();

    const err = stderr();
    assert.ok(err.includes("(offender:"));
    assert.ok(err.includes("stdioshield.test.mjs"));
  });
});

test("supports LSP Content-Length framing and reroutes stray inter-frame logs", () => {
  captureStreams(({ stdout, stderr }) => {
    const guard = shieldStdio({ protocol: "lsp" });
    const body = '{"jsonrpc":"2.0","id":3,"result":{"hover":"⚡ fast"}}';
    const len = Buffer.byteLength(body, "utf8");

    process.stdout.write("stray startup log\n");
    process.stdout.write(`Content-Length: ${len}\r\nContent-Type: application/vscode-jsonrpc; charset=utf-8\r\n\r\n`);
    const bodyBuf = Buffer.from(body, "utf8");
    process.stdout.write(bodyBuf.subarray(0, 10));
    process.stdout.write(bodyBuf.subarray(10));
    process.stdout.write("stray trailing log\n");
    guard.restore();

    assert.equal(
      stdout(),
      `Content-Length: ${len}\r\nContent-Type: application/vscode-jsonrpc; charset=utf-8\r\n\r\n${body}`
    );
    assert.ok(stderr().includes("stray startup log"));
    assert.ok(stderr().includes("stray trailing log"));
  });
});

test("supports writeProtocol, allowRaw, callbacks, encodings, and singleton reconfiguration", () => {
  captureStreams(({ stdout, stderr }) => {
    const g1 = shieldStdio({ mode: "drop" });
    const g2 = shieldStdio({
      mode: "reroute",
      tagRerouted: "[reconfigured]",
      allowRaw: (line) => line === "PING"
    });
    assert.strictEqual(g1, g2);
    assert.strictEqual(getActiveShield(), g1);

    let cbCalled = 0;
    const b64 = Buffer.from('{"jsonrpc":"2.0","method":"ping"}\n', "utf8").toString("base64");
    process.stdout.write(b64, "base64", () => {
      cbCalled++;
    });
    process.stdout.write("PING\n", () => {
      cbCalled++;
    });
    process.stdout.write("noise\n");
    g1.writeProtocol({ jsonrpc: "2.0", id: 10, result: "direct" });
    g1.restore();

    assert.equal(cbCalled, 2);
    assert.equal(
      stdout(),
      '{"jsonrpc":"2.0","method":"ping"}\nPING\n{"jsonrpc":"2.0","id":10,"result":"direct"}\n'
    );
    assert.equal(stderr(), "[reconfigured] noise\n");
    assert.equal(getActiveShield(), null);
  });
});

test("optionsFromEnv parses environment variables accurately", () => {
  const opts = optionsFromEnv({
    STDIOSHIELD_MODE: "strict",
    STDIOSHIELD_PROTOCOL: "auto",
    STDIOSHIELD_TAG: "[custom]",
    STDIOSHIELD_COMPACT: "false",
    STDIOSHIELD_TRACE: "1",
    STDIOSHIELD_PATCH_CONSOLE: "0",
    STDIOSHIELD_MAX_BUFFER: "4096"
  });
  assert.deepEqual(opts, {
    mode: "strict",
    protocol: "auto",
    tagRerouted: "[custom]",
    compactMultilineJson: false,
    traceOffenders: true,
    patchConsole: false,
    maxBufferBytes: 4096
  });
});
