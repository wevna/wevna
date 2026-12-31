import { readFileSync } from "node:fs";
import { defineConfig, type Options } from "tsup";

const { version } = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };

const common: Options = {
  dts: false,
  sourcemap: true,
  define: { __WEVNA_SDK_VERSION__: JSON.stringify(version) },
  // @wevna/server is a private workspace-only package (never published), so
  // its compiled output must be inlined into the published "wevna" bundle.
  // fastify stays external and is declared as a real dependency instead.
  //
  // @wevna/protocol is published, and stays a dependency for its types. Its
  // code is two constants, inlined so that this package loads whichever
  // protocol version is installed: 1.0.0 cannot be loaded with require().
  noExternal: ["@wevna/server", "@wevna/protocol"],
  esbuildOptions(options) {
    // The inlined dashboard path resolution checks `typeof __dirname` before
    // falling back to `import.meta.url`; in the cjs build __dirname always
    // wins, so the import.meta branch is genuinely dead code there. Silence
    // esbuild's static (and here, inapplicable) warning about it.
    options.logOverride = { ...options.logOverride, "empty-import-meta": "silent" };
  },
};

export default defineConfig([
  // register and cli are ES modules only: Node runs both directly, and both use
  // top-level await.
  { ...common, entry: ["src/index.ts", "src/register.ts", "src/cli.ts"], format: ["esm"] },
  { ...common, entry: ["src/index.ts"], format: ["cjs"] },
]);
