import { Console } from "node:console";

const KEY = Symbol.for("stdioshield.active");
const CMDS = "log info debug dir table count countReset timeLog timeEnd group groupCollapsed groupEnd assert".split(" ");
const SKIP_RE = /node:internal\/|internal\/console|node:console|node:stream|stdioshield[\\/](?:dist|src)[\\/]/;
const CL_RE = /^content-length:\s*(\d+)$/i;
const HDR_RE = /^[a-z0-9-]+:\s*.+$/i;
const ARR_OK = '{["-0123456789tfn]';
const has = Object.prototype.hasOwnProperty;

export class StdioPollutionError extends Error {
  constructor(msg, d) {
    super(msg);
    this.name = "StdioPollutionError";
    Object.assign(this, d);
  }
}

export function isJsonRpcObject(v) {
  if (!v || typeof v !== "object" || Array.isArray(v) || v.jsonrpc !== "2.0") return false;
  const e = v.error;
  return (
    (typeof v.method === "string" && !!v.method) ||
    has.call(v, "result") ||
    (has.call(v, "error") && !!e && typeof e === "object" && !Array.isArray(e) && typeof e.code === "number" && typeof e.message === "string")
  );
}

export function isValidJsonRpc(v) {
  return isJsonRpcObject(v) || (Array.isArray(v) && v.length > 0 && v.every(isJsonRpcObject));
}

function canStartJson(s) {
  const c = s[0];
  if (c !== "{" && c !== "[") return false;
  let i = 1;
  while (i < s.length && s.charCodeAt(i) <= 32) i++;
  return i >= s.length || (c === "{" ? s[i] === '"' || s[i] === "}" : ARR_OK.includes(s[i]));
}

function scanJson(s, st) {
  let { d, q, e, bad } = st;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (q) e ? (e = false) : c === 92 ? (e = true) : c === 34 && (q = false);
    else if (c === 34) q = true;
    else if (c === 123 || c === 91) d++;
    else if ((c === 125 || c === 93) && --d < 0) {
      bad = true;
      break;
    }
  }
  return { d, q, e, bad };
}

function getOffender() {
  for (const raw of (new Error().stack || "").split("\n").slice(1)) {
    const l = raw.trim();
    if (!l.startsWith("at ") || SKIP_RE.test(l)) continue;
    const m = /\((.+)\)$/.exec(l);
    const loc = (m ? m[1] : l.slice(3)).replace(/^file:\/\//, "");
    const nm = loc.indexOf("node_modules");
    return nm !== -1 ? loc.slice(nm) : loc;
  }
}

function norm(o = {}) {
  return {
    mode: /^(drop|strict)$/.test(o.mode) ? o.mode : "reroute",
    protocol: /^(lsp|auto)$/.test(o.protocol) ? o.protocol : "ndjson",
    tagRerouted: typeof o.tagRerouted === "string" ? o.tagRerouted : "[stdout->stderr]",
    compactMultilineJson: o.compactMultilineJson !== false,
    traceOffenders: o.traceOffenders === true,
    patchConsole: o.patchConsole !== false,
    maxBufferBytes: o.maxBufferBytes > 0 ? o.maxBufferBytes : 16777216,
    onViolation: typeof o.onViolation === "function" ? o.onViolation : null,
    allowRaw: typeof o.allowRaw === "function" ? o.allowRaw : null
  };
}

function toBuf(chunk, enc) {
  if (Buffer.isBuffer(chunk)) return chunk;
  if (chunk instanceof Uint8Array) return Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  const s = typeof chunk === "string" ? chunk : String(chunk);
  return enc && !/^(utf-?8|buffer)$/i.test(enc) ? Buffer.from(s, enc) : Buffer.from(s);
}

export function shieldStdio(options = {}) {
  const prev = globalThis[KEY];
  if (prev?.active) {
    prev.configure(options);
    return prev.guard;
  }

  let cfg = norm(options);
  const rawOut = process.stdout.write.bind(process.stdout);
  const rawErr = process.stderr.write.bind(process.stderr);
  const origOut = process.stdout.write;
  const origCon = {};
  const stats = { passed: 0, rerouted: 0, dropped: 0, compacted: 0, violations: 0 };

  let active = true;
  let pending = Buffer.alloc(0);
  let ml = [];
  let mlBytes = 0;
  let mlSt = { d: 0, q: false, e: false, bad: false };
  let lspHdr = null;
  let lspLen = -1;

  const fmtErr = (text, off) => {
    const p = [cfg.tagRerouted, off && `(offender: ${off})`].filter(Boolean).join(" ");
    const body = text.endsWith("\n") ? text.slice(0, -1) : text;
    return `${p ? body.split("\n").map((l) => `${p} ${l}`).join("\n") : body}\n`;
  };

  const fail = (raw, reason) => {
    stats.violations++;
    const offender = cfg.traceOffenders ? getOffender() : undefined;
    cfg.onViolation?.({ raw, reason, mode: cfg.mode, offender, timestamp: Date.now() });
    if (cfg.mode === "strict") {
      rawErr(fmtErr(raw, offender));
      throw new StdioPollutionError(`Blocked stdout pollution (${reason})${offender ? ` at ${offender}` : ""}`, { raw, reason, offender });
    }
    if (cfg.mode === "drop") return void stats.dropped++;
    stats.rerouted++;
    rawErr(fmtErr(raw, offender));
  };

  const resetMl = () => {
    ml = [];
    mlBytes = 0;
    mlSt = { d: 0, q: false, e: false, bad: false };
  };

  const flushMl = (reason) => {
    if (!ml.length) return;
    const raw = ml.join("\n");
    resetMl();
    fail(raw, reason);
  };

  const onLine = (rawLine) => {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    const trim = line.trim();

    if (ml.length) {
      ml.push(line);
      mlBytes += Buffer.byteLength(line) + 1;
      mlSt = scanJson(line, mlSt);
      if (mlSt.bad || mlBytes > cfg.maxBufferBytes) return flushMl(mlBytes > cfg.maxBufferBytes ? "buffer-overflow" : "invalid-json"), true;
      if (mlSt.d === 0 && !mlSt.q) {
        const joined = ml.join("\n").trim();
        resetMl();
        try {
          const parsed = JSON.parse(joined);
          if (isValidJsonRpc(parsed)) return stats.compacted++, stats.passed++, rawOut(`${JSON.stringify(parsed)}\n`);
          fail(joined, "non-jsonrpc");
        } catch {
          fail(joined, "invalid-json");
        }
      }
      return true;
    }

    if (!trim) return true;
    if (cfg.allowRaw?.(line)) return stats.passed++, rawOut(`${line}\n`);

    if (trim[0] === "{" || trim[0] === "[") {
      try {
        if (isValidJsonRpc(JSON.parse(trim))) return stats.passed++, rawOut(`${trim}\n`);
        return fail(line, "non-jsonrpc"), true;
      } catch {
        if (cfg.compactMultilineJson && canStartJson(trim)) {
          const st = scanJson(trim, { d: 0, q: false, e: false, bad: false });
          if (!st.bad && st.d > 0) {
            ml = [line];
            mlBytes = Buffer.byteLength(line) + 1;
            mlSt = st;
            return true;
          }
        }
        return fail(line, "invalid-json"), true;
      }
    }

    return fail(line, "non-json"), true;
  };

  const drain = () => {
    let ok = true;
    while (pending.length) {
      if (lspLen >= 0) {
        if (pending.length < lspLen) break;
        const bodyBuf = pending.subarray(0, lspLen);
        pending = pending.subarray(lspLen);
        const hdrs = lspHdr || [];
        lspHdr = null;
        lspLen = -1;
        const txt = bodyBuf.toString();
        try {
          const parsed = JSON.parse(txt);
          if (isValidJsonRpc(parsed)) {
            const out = cfg.compactMultilineJson && txt.includes("\n") ? Buffer.from(JSON.stringify(parsed)) : bodyBuf;
            if (out !== bodyBuf) stats.compacted++;
            const extra = hdrs.filter((h) => !CL_RE.test(h.trim()));
            const head = Buffer.from(`Content-Length: ${out.length}\r\n${extra.length ? `${extra.join("\r\n")}\r\n` : ""}\r\n`);
            stats.passed++;
            ok = rawOut(Buffer.concat([head, out]));
          } else fail(txt, "non-jsonrpc");
        } catch {
          fail(txt, "invalid-json");
        }
        continue;
      }

      const nl = pending.indexOf(10);
      if (nl === -1) {
        if (pending.length > cfg.maxBufferBytes) {
          const s = pending.toString();
          pending = Buffer.alloc(0);
          fail(s, "buffer-overflow");
        }
        break;
      }

      const rawLine = pending.subarray(0, nl).toString();
      pending = pending.subarray(nl + 1);
      const clean = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;

      if (cfg.protocol !== "ndjson") {
        if (lspHdr) {
          if (!clean) {
            const len = Number(lspHdr.map((h) => CL_RE.exec(h.trim())?.[1]).find(Boolean));
            if (len >= 0 && len <= cfg.maxBufferBytes) {
              lspLen = len;
              continue;
            }
            const bad = lspHdr.join("\n");
            lspHdr = null;
            fail(bad, "lsp-header");
            continue;
          }
          if (HDR_RE.test(clean)) {
            lspHdr.push(clean);
            continue;
          }
          const stray = `${lspHdr.join("\n")}\n${clean}`;
          lspHdr = null;
          fail(stray, "lsp-header");
          continue;
        }
        if (CL_RE.test(clean.trim())) {
          flushMl("incomplete");
          lspHdr = [clean.trim()];
          continue;
        }
        if (cfg.protocol === "lsp") {
          if (clean.trim()) fail(clean, "non-json");
          continue;
        }
      }

      ok = onLine(rawLine);
    }
    return ok;
  };

  function intercept(chunk, enc, cb) {
    if (typeof enc === "function") [enc, cb] = [undefined, enc];
    const buf = toBuf(chunk, enc);
    pending = pending.length ? Buffer.concat([pending, buf]) : buf;
    let res = true;
    try {
      res = drain();
    } catch (err) {
      cb?.(err);
      throw err;
    }
    cb?.();
    return res;
  }

  const patchCon = () => {
    if (!cfg.patchConsole) return;
    const sink = {
      write(chunk, enc, cb) {
        if (typeof enc === "function") [enc, cb] = [undefined, enc];
        fail(toBuf(chunk, enc).toString(), "console");
        cb?.();
        return true;
      }
    };
    const rc = new Console({ stdout: sink, stderr: sink, colorMode: false, ignoreErrors: false });
    for (const m of CMDS) {
      if (typeof console[m] === "function") {
        origCon[m] ??= console[m];
        console[m] = rc[m].bind(rc);
      }
    }
  };

  const restoreCon = () => {
    for (const m of Object.keys(origCon)) {
      console[m] = origCon[m];
      delete origCon[m];
    }
  };

  const flush = () => {
    if (lspHdr) {
      const stray = lspHdr.join("\n");
      lspHdr = null;
      lspLen = -1;
      if (stray) fail(stray, "incomplete");
    }
    if (pending.length) {
      const rest = pending.toString();
      pending = Buffer.alloc(0);
      if (rest.trim()) onLine(rest);
    }
    flushMl("incomplete");
  };

  const writeProtocol = (msg) => {
    const s = typeof msg === "string" ? msg.trim() : JSON.stringify(msg);
    stats.passed++;
    if (cfg.protocol === "lsp") {
      const b = Buffer.from(s);
      return rawOut(Buffer.concat([Buffer.from(`Content-Length: ${b.length}\r\n\r\n`), b]));
    }
    return rawOut(`${s}\n`);
  };

  const onExit = () => active && flush();

  const restore = () => {
    if (!active) return;
    try {
      flush();
    } catch {
      pending = Buffer.alloc(0);
      resetMl();
      lspHdr = null;
      lspLen = -1;
    }
    active = false;
    process.stdout.write = origOut;
    restoreCon();
    process.removeListener("beforeExit", onExit);
    if (globalThis[KEY]?.guard === guard) delete globalThis[KEY];
  };

  const guard = {
    get isActive() {
      return active;
    },
    stats: () => ({ ...stats, active }),
    flush,
    writeProtocol,
    restore
  };

  process.stdout.write = intercept;
  patchCon();
  process.on("beforeExit", onExit);

  globalThis[KEY] = {
    get active() {
      return active;
    },
    configure(next) {
      const had = cfg.patchConsole;
      cfg = norm(next);
      if (had && !cfg.patchConsole) restoreCon();
      else if (!had && cfg.patchConsole) patchCon();
    },
    guard
  };

  return guard;
}

export function getActiveShield() {
  const x = globalThis[KEY];
  return x?.active ? x.guard : null;
}

export function optionsFromEnv(e = process.env) {
  const o = {};
  if (/^(reroute|drop|strict)$/.test(e.STDIOSHIELD_MODE || "")) o.mode = e.STDIOSHIELD_MODE;
  if (/^(ndjson|lsp|auto)$/.test(e.STDIOSHIELD_PROTOCOL || "")) o.protocol = e.STDIOSHIELD_PROTOCOL;
  if (typeof e.STDIOSHIELD_TAG === "string") o.tagRerouted = e.STDIOSHIELD_TAG;
  if (/^(false|0)$/.test(e.STDIOSHIELD_COMPACT || "")) o.compactMultilineJson = false;
  else if (/^(true|1)$/.test(e.STDIOSHIELD_COMPACT || "")) o.compactMultilineJson = true;
  if (/^(true|1)$/.test(e.STDIOSHIELD_TRACE || "")) o.traceOffenders = true;
  if (/^(false|0)$/.test(e.STDIOSHIELD_PATCH_CONSOLE || "")) o.patchConsole = false;
  const n = Number(e.STDIOSHIELD_MAX_BUFFER);
  if (Number.isFinite(n) && n > 0) o.maxBufferBytes = n;
  return o;
}
