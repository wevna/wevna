import { AsyncLocalStorage } from "node:async_hooks";
import http, { type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { PluginContext, PluginEvent } from "@wevna/sdk";
import axios from "axios";
import got from "got";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createFetchPlugin } from "./fetch-plugin.js";

let server: Server;
let origin: string;
beforeAll(async () => {
  server = http.createServer((req, res) => {
    const path = req.url ?? "";
    if (path.startsWith("/redirect")) {
      res.writeHead(302, { location: "/final" }).end();
    } else if (path.startsWith("/missing")) {
      res.writeHead(404).end("nope");
    } else if (!path.startsWith("/hang")) {
      setTimeout(() => res.end("reply-body"), 10);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "localhost", resolve));
  origin = `http://localhost:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

// Stands in for the SDK's own correlation: whatever is active at publish time.
const active = new AsyncLocalStorage<string>();
let published: (PluginEvent & { during: string | undefined })[];
let teardown: () => void;

function setup(options?: Parameters<typeof createFetchPlugin>[0]): void {
  const context: PluginContext = {
    pluginName: "@wevna/plugin-fetch",
    publish: (event) => {
      published.push({ ...event, during: active.getStore() });
    },
    currentCorrelation: () => undefined,
    startCorrelation: (fn) => fn(),
    runWithCorrelation: (_correlation, fn) => fn(),
    logger: { warn: vi.fn(), error: vi.fn() },
  };
  teardown = createFetchPlugin(options).setup(context) as () => void;
}

beforeEach(() => {
  published = [];
});
afterEach(() => {
  teardown();
});

describe("outgoing requests through node:http", () => {
  it("records an axios request with the same attributes as a fetch", async () => {
    setup();
    const response = await axios.post(`${origin}/orders?page=2`, { ssn: "000-00-0000" });

    expect(response.data).toBe("reply-body");
    expect(published).toHaveLength(1);
    expect(published[0]?.kind).toBe("http.client");
    expect(published[0]?.attributes).toEqual({
      method: "POST",
      url: `${origin}/orders?page=2`,
      statusCode: 200,
      durationMs: expect.any(Number),
    });
  });

  it("records a got request", async () => {
    setup();
    await got(`${origin}/users`);

    expect(published.map((event) => event.attributes.url)).toEqual([`${origin}/users`]);
  });

  it("records a fetch once, not once per producer", async () => {
    setup();
    await (await fetch(`${origin}/f`)).text();

    expect(published).toHaveLength(1);
  });

  it("redacts secrets in the url and never records headers or bodies", async () => {
    setup();
    await axios.post(
      `${origin}/x?api_key=abc123&page=2`,
      { card: "4242" },
      { headers: { authorization: "Bearer super-secret" }, auth: undefined },
    );

    const serialized = JSON.stringify(published);
    expect(serialized).toContain("page=2");
    expect(serialized).not.toMatch(/abc123|super-secret|4242|reply-body/);
  });

  it("records a 404 as its status, not an error", async () => {
    setup();
    await expect(axios.get(`${origin}/missing`)).rejects.toThrow("404");

    expect(published[0]?.attributes.statusCode).toBe(404);
    expect(published[0]?.attributes).not.toHaveProperty("error");
  });

  it("records both hops of a redirect", async () => {
    setup();
    await axios.get(`${origin}/redirect`);

    expect(published.map(({ attributes }) => [attributes.url, attributes.statusCode])).toEqual([
      [`${origin}/redirect`, 302],
      [`${origin}/final`, 200],
    ]);
  });

  it("records a refused connection, with a reason", async () => {
    setup();
    await expect(axios.get("http://localhost:1/")).rejects.toThrow();

    expect(published).toHaveLength(1);
    expect(published[0]?.attributes.error).toContain("ECONNREFUSED");
    expect(published[0]?.attributes).not.toHaveProperty("statusCode");
  });

  it("records a request that timed out", async () => {
    setup();
    await expect(axios.get(`${origin}/hang`, { timeout: 30 })).rejects.toThrow();

    expect(published).toHaveLength(1);
    expect(published[0]?.attributes.error).toBeTypeOf("string");
  });

  it("records the target, not the proxy, for a request sent through one", async () => {
    setup();
    const { port } = server.address() as AddressInfo;
    await axios.get("http://api.example.com/v1", {
      proxy: { protocol: "http", host: "localhost", port },
    });

    expect(published.map((event) => event.attributes.url)).toEqual(["http://api.example.com/v1"]);
  });

  it("leaves out ignored hosts", async () => {
    setup({ ignoreHosts: ["localhost"] });
    await axios.get(`${origin}/x`);

    expect(published).toEqual([]);
  });

  it("stops observing on teardown", async () => {
    setup();
    teardown();
    await axios.get(`${origin}/x`);

    expect(published).toEqual([]);
  });

  it("files a cancelled request under the context that made it, not the one that cancelled", async () => {
    setup();
    const controller = new AbortController();
    const request = active.run("a", () =>
      expect(axios.get(`${origin}/hang`, { signal: controller.signal })).rejects.toThrow(),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    active.run("b", () => controller.abort());
    await request;

    // Node reports the failure a tick after axios rejects.
    await vi.waitFor(() => expect(published).toHaveLength(1));
    expect(published[0]?.during).toBe("a");
  });
});
