// Replaced with the package's version when it is built (see tsup.config.ts).
declare const __WEVNA_SDK_VERSION__: string | undefined;
export const SDK_VERSION =
  typeof __WEVNA_SDK_VERSION__ === "string" ? __WEVNA_SDK_VERSION__ : "development";

const KEY = Symbol.for(`@wevna/sdk@${SDK_VERSION}`);
const holder = globalThis as { [KEY]?: Record<string, unknown> };

// One value per process, however many times this module is loaded.
//
// That happens more easily than it sounds: the package ships an ES module and a
// CommonJS build, so `node --import @wevna/sdk/register` starts one of them
// while an application that uses require() talks to the other. With a runtime
// each, the application's calls would go to one that was never started.
//
// Keyed by version, so that two different versions never share an object that
// only one of them understands.
export function shared<T>(name: string, create: () => T): T {
  holder[KEY] ??= {};
  const values = holder[KEY];
  if (!(name in values)) {
    values[name] = create();
  }
  return values[name] as T;
}
