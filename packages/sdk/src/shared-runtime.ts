import { Runtime } from "./runtime.js";
import { shared } from "./shared-state.js";

export const runtime = shared("runtime", () => new Runtime());
