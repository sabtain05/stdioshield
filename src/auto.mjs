import { shieldStdio, optionsFromEnv } from "./core.mjs";

export const guard = shieldStdio(optionsFromEnv());
export default guard;
