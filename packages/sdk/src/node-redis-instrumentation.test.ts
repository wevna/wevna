import { type AddressInfo, createServer, type Server, type Socket } from "node:net";
import { createClient, createClientPool } from "redis";
import { createClient as createClientV4 } from "redis-v4";
import { createClientPool as createClientPoolV5, createClient as createClientV5 } from "redis-v5";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PluginEvent } from "./plugin.js";
import { type RedisClientLike, RedisInstrumentation } from "./redis-instrumentation.js";

// These run against the real client packages, because the thing under test is
// how they are built inside: v4, v5 and v6 each route commands differently.
// The server is a stand-in that speaks just enough of the Redis protocol, so no
// Redis is needed to run the suite.
function reply(command: string[], socket: Socket, state: { queued: number | undefined }): string {
  const name = command[0]?.toUpperCase();
  if (name === "MULTI") {
    state.queued = 0;
    return "+OK\r\n";
  }
  if (name === "EXEC") {
    const size = state.queued ?? 0;
    state.queued = undefined;
    return `*${size}\r\n${"+OK\r\n".repeat(size)}`;
  }
  if (state.queued !== undefined) {
    state.queued += 1;
    return "+QUEUED\r\n";
  }
  switch (name) {
    case "HELLO":
      return "%1\r\n+proto\r\n:3\r\n";
    case "GET":
      return "$8\r\nsent-val\r\n";
    case "HSET":
      return ":1\r\n";
    case "LPUSH":
      return "-WRONGTYPE Operation against a key holding the wrong kind of value\r\n";
    case "QUIT":
      setImmediate(() => socket.end());
      return "+OK\r\n";
    default:
      return "+OK\r\n";
  }
}

function startFakeRedis(): Promise<Server> {
  const server = createServer((socket) => {
    const state = { queued: undefined };
    let buffer = "";
    socket.on("error", () => {});
    socket.on("data", (chunk) => {
      buffer += chunk.toString();
      for (;;) {
        const lines = buffer.split("\r\n");
        const count = Number(lines[0]?.slice(1));
        const needed = 1 + count * 2;
        if (!lines[0]?.startsWith("*") || lines.length <= needed) {
          return;
        }
        const command = Array.from({ length: count }, (_, i) => lines[2 + i * 2] ?? "");
        buffer = lines.slice(needed).join("\r\n");
        socket.write(reply(command, socket, state));
      }
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

// The part of the client these tests use, which all three versions share.
interface Client extends RedisClientLike {
  connect(): Promise<unknown>;
  on(event: "error", listener: () => void): unknown;
  quit(): Promise<unknown>;
  get(key: string): Promise<unknown>;
  set(key: string, value: string): Promise<unknown>;
  hSet(key: string, field: string, value: string): Promise<unknown>;
  lPush(key: string, value: string): Promise<unknown>;
  multi(): Batch;
}
interface Batch {
  set(key: string, value: string): Batch;
  get(key: string): Batch;
  exec(): Promise<unknown>;
  execAsPipeline(): Promise<unknown>;
}
type CreateClient = (options: { url: string }) => unknown;

let server: Server;
beforeAll(async () => {
  server = await startFakeRedis();
});
afterAll(() => {
  server.close();
});

describe.each<[string, CreateClient]>([
  ["v4", createClientV4 as CreateClient],
  ["v5", createClientV5 as CreateClient],
  ["v6", createClient as CreateClient],
])("node-redis %s", (_version, create) => {
  let client: Client;
  let events: PluginEvent[];
  let instrumentation: RedisInstrumentation;
  const commands = (): unknown[] => events.map((event) => event.attributes.command);

  beforeEach(async () => {
    const { port } = server.address() as AddressInfo;
    client = create({ url: `redis://127.0.0.1:${port}` }) as Client;
    client.on("error", () => {});
    await client.connect();
    events = [];
    instrumentation = new RedisInstrumentation((event) => events.push(event));
    instrumentation.instrument(client);
  });

  afterEach(async () => {
    await client.quit();
  });

  it("records each command once, with its name and duration", async () => {
    expect(await client.get("k")).toBe("sent-val");
    await client.hSet("h", "field", "v");

    expect(commands()).toEqual(["get", "hset"]);
    expect(events[0]?.kind).toBe("redis.command");
    expect(events[0]?.attributes.durationMs).toBeTypeOf("number");
  });

  it("never records a key, a value or a reply", async () => {
    await client.set("session:abc", "s3cr3t");
    await client.get("session:abc");

    expect(JSON.stringify(events)).not.toMatch(/session:abc|s3cr3t|sent-val/);
  });

  it("records a rejected command's error and still rejects", async () => {
    await expect(client.lPush("k", "v")).rejects.toThrow("WRONGTYPE");

    expect(events[0]?.attributes).toMatchObject({
      command: "lpush",
      error: "WRONGTYPE Operation against a key holding the wrong kind of value",
    });
  });

  it("records a transaction and a pipeline as one operation each, with their size", async () => {
    expect(await client.multi().set("a", "1").get("a").exec()).toHaveLength(2);
    await client.multi().get("a").execAsPipeline();

    expect(events.map((event) => event.attributes)).toEqual([
      { command: "multi", commandCount: 2, durationMs: expect.any(Number) },
      { command: "pipeline", commandCount: 1, durationMs: expect.any(Number) },
    ]);
  });

  it("records a command sent through sendCommand directly", async () => {
    await (client as unknown as { sendCommand(args: string[]): Promise<unknown> }).sendCommand([
      "PING",
    ]);

    expect(commands()).toEqual(["ping"]);
  });

  it("still lets Node report a failure nobody handled", async () => {
    // Vitest listens too, and would fail the run.
    const others = process.listeners("unhandledRejection");
    process.removeAllListeners("unhandledRejection");
    const reported = new Promise((resolve) => process.once("unhandledRejection", resolve));
    void client.lPush("k", "v");

    expect(String(await reported)).toContain("WRONGTYPE");
    for (const listener of others) {
      process.on("unhandledRejection", listener);
    }
  });

  it("does not record twice when instrumented twice", async () => {
    instrumentation.instrument(client);
    await client.get("k");

    expect(commands()).toEqual(["get"]);
  });
});

describe("node-redis derived clients", () => {
  it("keeps the options of the client a command was called on", async () => {
    const { port } = server.address() as AddressInfo;
    const client = createClient({ url: `redis://127.0.0.1:${port}` });
    client.on("error", () => {});
    await client.connect();
    const events: PluginEvent[] = [];
    new RedisInstrumentation((event) => events.push(event)).instrument(client);

    const buffers = client.withTypeMapping({ 36: Buffer });
    expect(await buffers.get("k")).toEqual(Buffer.from("sent-val"));
    expect(await client.get("k")).toBe("sent-val");

    expect(events).toHaveLength(2);
    await client.quit();
  });
});

describe.each([
  ["v5", createClientPoolV5 as unknown as typeof createClientPool],
  ["v6", createClientPool],
])("node-redis %s pool", (_version, createPool) => {
  it("records commands from every client the pool opens, once each", async () => {
    const { port } = server.address() as AddressInfo;
    const pool = createPool({ url: `redis://127.0.0.1:${port}` }, { minimum: 1, maximum: 3 });
    pool.on("error", () => {});
    await pool.connect();
    const events: PluginEvent[] = [];
    const instrumentation = new RedisInstrumentation((event) => events.push(event));
    instrumentation.instrument(pool);
    instrumentation.instrument(pool);

    const replies = await Promise.all([1, 2, 3, 4, 5].map(() => pool.get("k")));
    await pool.multi().get("k").exec();

    expect(replies).toEqual(Array(5).fill("sent-val"));
    const commands = events.map((event) => event.attributes.command);
    expect(commands.filter((command) => command === "get")).toHaveLength(5);
    expect(commands.filter((command) => command === "multi")).toHaveLength(1);
    pool.destroy();
  });
});
