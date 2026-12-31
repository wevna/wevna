import { type ChildProcess, spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { type AddressInfo, createServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { CapturedEvent, RecordingLine } from "@wevna/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Runs the built package in real processes, the way someone who installed it
// would. The applications live inside this package so that they can load
// "@wevna/sdk" by name.
const packageDir = fileURLToPath(new URL("..", import.meta.url));

// Starting a process can be slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

let dir: string;
let running: ChildProcess[];

beforeEach(async () => {
  dir = await mkdtemp(path.join(packageDir, "dist", "test-"));
  running = [];
});
afterEach(async () => {
  for (const child of running) {
    child.kill("SIGKILL");
  }
  await rm(dir, { recursive: true, force: true });
});

interface Finished {
  code: number | null;
  stdout: string;
  stderr: string;
}

function start(args: string[], env: Record<string, string> = {}) {
  const child = spawn(process.execPath, args, {
    cwd: dir,
    env: { ...process.env, WEVNA_PORT: "0", ...env },
  });
  running.push(child);
  const output = { stdout: "", stderr: "" };
  child.stdout.on("data", (data) => {
    output.stdout += data;
  });
  child.stderr.on("data", (data) => {
    output.stderr += data;
  });
  const finished = new Promise<Finished>((resolve) => {
    child.on("close", (code) => resolve({ code, ...output }));
  });
  return { child, output, finished };
}

async function writeApp(name: string, source: string): Promise<string> {
  const file = path.join(dir, name);
  await writeFile(file, source);
  return file;
}

async function readEvents(file: string): Promise<CapturedEvent[]> {
  const lines = (await readFile(file, "utf8")).trim().split("\n");
  return lines
    .map((line) => JSON.parse(line) as RecordingLine)
    .flatMap((line) => (line.type === "event" ? [line.envelope.payload] : []));
}

const REGISTER = ["--import", "@wevna/sdk/register"];

// Serves one request with a database call in it, then closes.
const SERVER = `
  const pool = { query: async () => ({ rowCount: 1 }) };
  wevna.instrumentPg(pool);
  const server = http.createServer(async (req, res) => {
    await pool.query("select 1");
    captureLater(() => res.end("ok"));
  });
  const captureLater = (fn) => setTimeout(fn, 1);
  server.listen(0, "localhost", async () => {
    const response = await fetch("http://localhost:" + server.address().port + "/hello");
    process.stdout.write("replied " + (await response.text()) + "\\n");
    setTimeout(() => { server.close(); server.closeAllConnections(); }, 50);
  });
`;

describe("node --import @wevna/sdk/register", () => {
  it.each([
    [
      "an ES module",
      "app.mjs",
      'import http from "node:http"; import { wevna } from "@wevna/sdk";',
    ],
    [
      "a CommonJS",
      "app.cjs",
      'const http = require("node:http"); const { wevna } = require("@wevna/sdk");',
    ],
  ])(
    "captures %s application, sharing one Wevna with it, and lets it exit",
    async (_, name, imports) => {
      const app = await writeApp(name, imports + SERVER);
      const recording = path.join(dir, "session.jsonl");
      const result = await start([...REGISTER, app], { WEVNA_RECORD: recording }).finished;

      expect(result).toMatchObject({ code: 0, stderr: "" });
      expect(result.stdout).toContain("replied ok");
      expect(result.stdout.match(/Wevna running at/g)).toHaveLength(1);

      const events = await readEvents(recording);
      const query = events.find((event) => event.kind === "sql.query");
      const request = events.find((event) => event.kind === "http.request");
      expect(request?.attributes.url).toBe("/hello");
      expect(query?.correlation).toEqual(request?.correlation);
      expect((await readFile(recording, "utf8")).trim().split("\n").at(-1)).toContain("footer");
    },
  );

  it("does nothing extra when the application also calls start()", async () => {
    const app = await writeApp(
      "app.cjs",
      'require("@wevna/sdk").wevna.start().then(() => process.stdout.write("started\\n"));',
    );
    const result = await start([...REGISTER, app]).finished;

    expect(result).toMatchObject({ code: 0, stderr: "" });
    expect(result.stdout).toContain("started");
    expect(result.stdout.match(/Wevna running at/g)).toHaveLength(1);
  });

  it("runs the application without Wevna when the port is taken", async () => {
    const other = createServer();
    await new Promise<void>((resolve) => other.listen(0, "localhost", resolve));
    const { port } = other.address() as AddressInfo;
    const app = await writeApp("app.mjs", 'process.stdout.write("app ran\\n");');
    const result = await start([...REGISTER, app], { WEVNA_PORT: String(port) }).finished;
    other.close();

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("app ran");
    expect(result.stderr).toContain(`port ${port} is already in use`);
  });

  it("says so when WEVNA_PORT is not a port", async () => {
    const app = await writeApp("app.mjs", 'process.stdout.write("app ran\\n");');
    const result = await start([...REGISTER, app], { WEVNA_PORT: "abc" }).finished;

    expect(result.stdout).toContain("app ran");
    expect(result.stderr).toContain("WEVNA_PORT is not a port number: abc");
  });

  it("starts once in a process that uses worker threads", async () => {
    const app = await writeApp(
      "app.mjs",
      `import { isMainThread, Worker } from "node:worker_threads";
       if (isMainThread) new Worker(new URL(import.meta.url));
       else process.stdout.write("worker ran\\n");`,
    );
    const result = await start([...REGISTER, app]).finished;

    expect(result).toMatchObject({ code: 0, stderr: "" });
    expect(result.stdout).toContain("worker ran");
    expect(result.stdout.match(/Wevna running at/g)).toHaveLength(1);
  });
});

describe("wevna open", () => {
  const cli = path.join(packageDir, "dist", "cli.js");

  it("serves a recording until it is stopped", async () => {
    const app = await writeApp("app.mjs", 'console.log("remember me");');
    const recording = path.join(dir, "session.jsonl");
    await start([...REGISTER, app], { WEVNA_RECORD: recording }).finished;

    const { child, output, finished } = start([cli, "open", recording, "--port", "0"]);
    await expect.poll(() => output.stdout, { timeout: 20_000 }).toMatch(/is open at http/);
    const url = output.stdout.match(/http:\/\/\S+/)?.[0];
    const events = await (await fetch(`${url}/api/session/events`)).text();
    expect(events).toContain("remember me");

    child.kill("SIGTERM");
    await finished;
  });

  it.each([
    ["a file that is not there", ["open", "missing.jsonl"], "Could not open missing.jsonl"],
    ["no file", ["open"], "Usage: wevna open"],
    ["an unknown command", ["frobnicate"], "Usage: wevna open"],
    ["an unknown option", ["open", "x", "--prot", "1"], "--prot"],
    ["a bad port", ["open", "x", "--port", "nope"], "Not a port number: nope"],
  ])("explains %s", async (_, args, message) => {
    const result = await start([cli, ...args]).finished;

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(message);
  });

  it("prints its version", async () => {
    const manifest = JSON.parse(await readFile(path.join(packageDir, "package.json"), "utf8"));
    const result = await start([cli, "--version"]).finished;

    expect(result.stdout.trim()).toBe(manifest.version);
  });
});
