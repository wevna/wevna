import http from "node:http";
import type { AddressInfo } from "node:net";
import type { CapturedEvent } from "@wevna/protocol";
import express from "express";
import { afterEach, describe, expect, it, vi } from "vitest";
import { detectExpressEnrichment } from "./express-enrichment.js";
import { HttpInstrumentation } from "./http-instrumentation.js";

describe("detectExpressEnrichment", () => {
  it("returns undefined for a plain request with no route", () => {
    const req = { method: "GET", url: "/" } as unknown as http.IncomingMessage;

    expect(detectExpressEnrichment(req)).toBeUndefined();
  });

  it("returns undefined when route.path isn't a string", () => {
    const req = { route: { path: 42 } } as unknown as http.IncomingMessage;

    expect(detectExpressEnrichment(req)).toBeUndefined();
  });

  it("reads the matched route path and last handler name off req.route", () => {
    const req = {
      route: { path: "/widgets/:id", stack: [{ name: "getWidget" }] },
    } as unknown as http.IncomingMessage;

    expect(detectExpressEnrichment(req)).toEqual({
      framework: "express",
      route: "/widgets/:id",
      handler: "getWidget",
    });
  });

  it("omits handler when the layer name is anonymous or missing", () => {
    const req = {
      route: { path: "/widgets", stack: [{ name: "<anonymous>" }] },
    } as unknown as http.IncomingMessage;

    expect(detectExpressEnrichment(req)).toEqual({ framework: "express", route: "/widgets" });
  });
});

describe("detectExpressEnrichment against a real Express app", () => {
  const servers: http.Server[] = [];

  afterEach(async () => {
    await Promise.all(
      servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))),
    );
  });

  it("finds the matched route on the raw request once the response finishes", async () => {
    const app = express();
    app.get("/widgets/:id", function getWidget(_req, res) {
      res.json({ ok: true });
    });

    const server = http.createServer(app);
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const port = (server.address() as AddressInfo).port;

    const enrichmentPromise = new Promise((resolve) => {
      server.on("request", (req, res) => {
        res.once("finish", () => resolve(detectExpressEnrichment(req)));
      });
    });
    await fetch(`http://localhost:${port}/widgets/42`);

    expect(await enrichmentPromise).toEqual({
      framework: "express",
      route: "/widgets/:id",
      handler: "getWidget",
    });
  });
});

describe("a mounted Express router", () => {
  it("records the whole route and the URL as it was requested", async () => {
    const users = express.Router();
    users.get("/", (_req, res) => {
      res.send("ok");
    });
    users.get("/:id", (_req, res) => {
      res.send("ok");
    });
    const app = express();
    app.use("/users", users);
    app.get("/health", (_req, res) => {
      res.send("ok");
    });

    const seen: CapturedEvent[] = [];
    const instrumentation = new HttpInstrumentation((event) => seen.push(event));
    instrumentation.start();
    const server = app.listen(0);
    try {
      const { port } = server.address() as AddressInfo;
      for (const path of ["/users?page=1", "/users/42", "/health"]) {
        await fetch(`http://localhost:${port}${path}`);
      }
      await vi.waitFor(() => expect(seen).toHaveLength(3));
    } finally {
      instrumentation.stop();
      await new Promise((resolve) => server.close(resolve));
    }

    expect(seen.map(({ attributes }) => [attributes.route, attributes.url])).toEqual([
      ["/users", "/users?page=1"],
      ["/users/:id", "/users/42"],
      ["/health", "/health"],
    ]);
  });
});
