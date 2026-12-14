import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = resolve(rootDir, "src");
const distDir = resolve(rootDir, "dist");

mkdirSync(distDir, { recursive: true });

function compactSource(src) {
  return src
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n") + "\n";
}

const coreSource = readFileSync(resolve(srcDir, "core.mjs"), "utf8").trim();

const indexEsm = compactSource(coreSource);
writeFileSync(resolve(distDir, "index.mjs"), indexEsm, "utf8");

const autoEsm = `import { shieldStdio, optionsFromEnv } from "./index.mjs";\nexport const guard = shieldStdio(optionsFromEnv());\nexport default guard;\n`;
writeFileSync(resolve(distDir, "auto.mjs"), autoEsm, "utf8");

const coreCjsBody = coreSource
  .replace(
    `import { Console } from "node:console";`,
    `"use strict";\nconst { Console } = require("node:console");`
  )
  .replace(/export class /g, "class ")
  .replace(/export function /g, "function ");

const indexCjs = compactSource(`${coreCjsBody}
module.exports = {
  shieldStdio,
  getActiveShield,
  isJsonRpcObject,
  isValidJsonRpc,
  optionsFromEnv,
  StdioPollutionError
};`);
writeFileSync(resolve(distDir, "index.cjs"), indexCjs, "utf8");

const autoCjs = compactSource(`"use strict";
const { shieldStdio, optionsFromEnv } = require("./index.cjs");
const guard = shieldStdio(optionsFromEnv());
module.exports = guard;
module.exports.guard = guard;
module.exports.default = guard;`);
writeFileSync(resolve(distDir, "auto.cjs"), autoCjs, "utf8");

const indexDts = `export type ShieldMode = "reroute" | "drop" | "strict";

export type ShieldProtocol = "ndjson" | "lsp" | "auto";

export interface ViolationEvent {
  raw: string;
  reason: string;
  mode: ShieldMode;
  offender?: string;
  timestamp: number;
}

export interface ShieldOptions {
  mode?: ShieldMode;
  protocol?: ShieldProtocol;
  tagRerouted?: string;
  compactMultilineJson?: boolean;
  traceOffenders?: boolean;
  patchConsole?: boolean;
  maxBufferBytes?: number;
  onViolation?: (event: ViolationEvent) => void;
  allowRaw?: (line: string) => boolean;
}

export interface ShieldStats {
  passed: number;
  rerouted: number;
  dropped: number;
  compacted: number;
  violations: number;
  active: boolean;
}

export interface StdioShieldGuard {
  readonly isActive: boolean;
  stats(): ShieldStats;
  flush(): void;
  writeProtocol(message: string | Record<string, unknown> | Array<Record<string, unknown>>): boolean;
  restore(): void;
}

export declare class StdioPollutionError extends Error {
  readonly raw: string;
  readonly reason: string;
  readonly offender?: string;
  constructor(
    message: string,
    details: { raw: string; reason: string; offender?: string }
  );
}

export declare function isJsonRpcObject(value: unknown): boolean;
export declare function isValidJsonRpc(value: unknown): boolean;
export declare function optionsFromEnv(env?: NodeJS.ProcessEnv): ShieldOptions;
export declare function shieldStdio(options?: ShieldOptions): StdioShieldGuard;
export declare function getActiveShield(): StdioShieldGuard | null;
`;

writeFileSync(resolve(distDir, "index.d.ts"), indexDts, "utf8");
writeFileSync(resolve(distDir, "index.d.cts"), indexDts, "utf8");

const autoDts = `import type { StdioShieldGuard } from "./index.js";

export declare const guard: StdioShieldGuard;
export default guard;
`;

const autoDcts = `import type { StdioShieldGuard } from "./index.cjs";

export declare const guard: StdioShieldGuard;
export default guard;
`;

writeFileSync(resolve(distDir, "auto.d.ts"), autoDts, "utf8");
writeFileSync(resolve(distDir, "auto.d.cts"), autoDcts, "utf8");

function reportSize(filename) {
  const buf = readFileSync(resolve(distDir, filename));
  const gz = gzipSync(buf, { level: 9 }).length;
  const br = brotliCompressSync(buf).length;
  console.log(`${filename}: raw=${buf.length}B gzip=${gz}B brotli=${br}B`);
}

reportSize("index.mjs");
reportSize("index.cjs");
reportSize("auto.mjs");
reportSize("auto.cjs");
