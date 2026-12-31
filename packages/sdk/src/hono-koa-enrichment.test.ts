import type http from "node:http";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import Router from "@koa/router";
import type { CapturedEvent } from "@wevna/protocol";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { matchedRoutes } from "hono/route";
import { Hono as HonoV4 } from "hono-v4";
import { HTTPException as HTTPExceptionV4 } from "hono-v4/http-exception";
import { matchedRoutes as matchedRoutesV4 } from "hono-v4/route";
import Koa from "koa";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExceptionInstrumentation } from "./exception-instrumentation.js";
import { wevnaHonoEnrichment } from "./hono-enrichment.js";
import { HttpInstrumentation } from "./http-instrumentation.js";
import { wevnaKoaEnrichment } from "./koa-enrichment.js";

function honoV5(): Promise<http.Server> {
  const users = new Hono().get("/me", (c) => c.text("me")).get("/:id", (c) => c.text("user"));
  const app = new Hono();
  app.use(wevnaHonoEnrichment(matchedRoutes));
  // Middleware that only some requests run into, after the route's own.
  app.use("/users/*", async (_c, next) => next());
  app.route("/users", users);
  app.get("/boom", () => {
    throw new Error("boom");
  });
  app.get("/private", () => {
    throw new HTTPException(401);
  });
  app.onError((error, c) =>
    error instanceof HTTPException ? error.getResponse() : c.text("oops", 500),
  );
  return serveHono(app.fetch);
}

function honoV4(): Promise<http.Server> {
  const users = new HonoV4().get("/me", (c) => c.text("me")).get("/:id", (c) => c.text("user"));
  const app = new HonoV4();
  app.use(wevnaHonoEnrichment(matchedRoutesV4));
  // Middleware that only some requests run into, after the route's own.
  app.use("/users/*", async (_c, next) => next());
  app.route("/users", users);
  app.get("/boom", () => {
    throw new Error("boom");
  });
  app.get("/private", () => {
    throw new HTTPExceptionV4(401);
  });
  app.onError((error, c) =>
    error instanceof HTTPExceptionV4 ? error.getResponse() : c.text("oops", 500),
  );
  return serveHono(app.fetch);
}

function serveHono(fetch: Parameters<typeof serve>[0]["fetch"]): Promise<http.Server> {
  return new Promise((resolve) => {
    const server = serve({ fetch, port: 0, hostname: "localhost" }, () =>
      resolve(server as http.Server),
    );
  });
}

function koa(): Promise<http.Server> {
  const router = new Router()
    .get("/users/me", (ctx) => {
      ctx.body = "me";
    })
    .get("/users/:id", (ctx) => {
      ctx.body = "user";
    })
    .get("/boom", () => {
      throw new Error("boom");
    })
    .get("/private", (ctx) => {
      ctx.throw(401);
    });
  const app = new Koa();
  app.silent = true;
  app.use(wevnaKoaEnrichment);
  app.use(router.routes());
  return new Promise((resolve) => {
    const server = app.listen(0, "localhost", () => resolve(server));
  });
}

describe.each([
  ["hono", "Hono 5", honoV5],
  ["hono", "Hono 4", honoV4],
  ["koa", "Koa", koa],
])("%s enrichment (%s)", (framework, _name, createServer) => {
  let server: http.Server;
  let events: CapturedEvent[];
  let instrumentations: { stop(): void }[];

  beforeEach(async () => {
    events = [];
    const publish = (event: CapturedEvent): number => events.push(event);
    const requests = new HttpInstrumentation(publish);
    const exceptions = new ExceptionInstrumentation(publish);
    requests.start();
    exceptions.start();
    instrumentations = [requests, exceptions];
    server = await createServer();
  });
  afterEach(() => {
    for (const instrumentation of instrumentations) {
      instrumentation.stop();
    }
    server.closeAllConnections();
    server.close();
  });

  async function request(path: string): Promise<{ status: number; body: string }> {
    const { port } = server.address() as AddressInfo;
    const response = await fetch(`http://localhost:${port}${path}`);
    const body = await response.text();
    await vi.waitFor(() =>
      expect(events.some((event) => event.kind === "http.request")).toBe(true),
    );
    return { status: response.status, body };
  }
  const captured = (kind: string) => events.filter((event) => event.kind === kind);

  it("records the pattern of the route that answered, and leaves the answer alone", async () => {
    expect(await request("/users/7")).toEqual({ status: 200, body: "user" });

    expect(captured("http.request")[0]?.attributes).toMatchObject({
      framework,
      route: "/users/:id",
      url: "/users/7",
      statusCode: 200,
    });
  });

  it("picks the first of two routes that both match", async () => {
    expect((await request("/users/me")).body).toBe("me");

    expect(captured("http.request")[0]?.attributes.route).toBe("/users/me");
  });

  it("records no route when none matched", async () => {
    expect((await request("/nowhere")).status).toBe(404);

    expect(captured("http.request")[0]?.attributes).toMatchObject({ framework, url: "/nowhere" });
    expect(captured("http.request")[0]?.attributes).not.toHaveProperty("route");
  });

  it("captures an error, and the framework still answers", async () => {
    expect((await request("/boom")).status).toBe(500);

    expect(captured("exception.captured")).toHaveLength(1);
    expect(captured("exception.captured")[0]?.attributes).toMatchObject({
      message: "boom",
      framework,
    });
  });

  it("does not call an answer sent by throwing an exception", async () => {
    expect((await request("/private")).status).toBe(401);

    expect(captured("exception.captured")).toEqual([]);
  });
});
