# Changelog

All notable changes to `stdioshield` are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-14

### Added

- Zero-dependency runtime `process.stdout` firewall (`shieldStdio`) for Node.js MCP, LSP, and JSON-RPC 2.0 stdio servers.
- Zero-code preload entry point (`stdioshield/auto`) supporting `node --import stdioshield/auto` (ESM) and `node -r stdioshield/auto` (CJS) with environment variable configuration.
- True wire isolation capturing raw `process.stdout.write` at boot and redirecting `console.log`, `console.info`, `console.debug`, `console.dir`, `console.table`, `console.count`, `console.countReset`, `console.timeLog`, `console.timeEnd`, `console.group`, `console.groupCollapsed`, `console.groupEnd`, and `console.assert` to `stderr`.
- Stateful `StringDecoder` UTF-8 multi-byte boundary and chunked `Buffer`/`Uint8Array` line framing.
- Strict JSON-RPC 2.0 frame validation for requests, notifications, responses, errors, and batch arrays.
- Automatic multi-line pretty-printed JSON-RPC 2.0 compacting (`compactMultilineJson`) with lexical prefix gating so non-JSON banners starting with `[` or `{` reroute immediately without stalling.
- Optional LSP `Content-Length` framing support (`protocol: "lsp"` and `protocol: "auto"`).
- Three enforcement modes: `"reroute"`, `"drop"`, and `"strict"` (throwing `StdioPollutionError`).
- Optional offender stack tracing (`traceOffenders: true`) to pinpoint the exact file and line attempting to pollute `stdout`.
- Runtime telemetry (`guard.stats()`), direct protocol bypass (`guard.writeProtocol()`), manual buffer flush (`guard.flush()`), and full teardown (`guard.restore()`).
- Dual ESM/CJS builds with TypeScript definitions (`.d.ts` and `.d.cts`).
