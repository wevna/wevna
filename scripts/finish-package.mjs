#!/usr/bin/env node
// The last build step of every published package. Run from its directory.
//
// 1. Writes dist/index.d.cts. TypeScript decides whether a declaration file
//    describes an ES module or a CommonJS one by its extension, so without this
//    a CommonJS project is told it cannot require() a package that it can. The
//    declarations themselves are shared; TypeScript's "node16" mode objects to
//    that, although only types cross over, hence the @ts-ignore.
// 2. Loads the package by its own name, with require() and with import. That
//    goes through "exports" exactly as it does for someone who installed it, and
//    nothing else in the repository does: every other test imports source files.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const { name } = JSON.parse(readFileSync("package.json", "utf8"));

writeFileSync("dist/index.d.cts", '// @ts-ignore\nexport * from "./index.js";\n');

for (const [type, code] of [
  ["commonjs", `require(${JSON.stringify(name)})`],
  ["module", `await import(${JSON.stringify(name)})`],
]) {
  try {
    execFileSync(process.execPath, [`--input-type=${type}`, "--eval", code], { stdio: "pipe" });
  } catch (error) {
    console.error(`${name} cannot be loaded with: ${code}\n\n${error.stderr}`);
    process.exit(1);
  }
}
