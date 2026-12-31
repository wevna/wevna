import { once } from "node:events";
import http from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import type { StartedServer } from "./start.js";
import { startServer } from "./start.js";

// Real sockets, real handshakes. The unit tests in server.test.ts cover the
// guard with injected requests; this is the check that a *browser-shaped*
// connection — an Origin header on a real upgrade — is actually refused, which
// is the attack, and that the event stream a hostile page would have wanted
// never reaches it.

interface Probe {
  socket: WebSocket;
  messages: string[];
  opened: Promise<unknown>;
  closeCode: Promise<number>;
}

function connect(url: string, origin: string | undefined): Probe {
  const messages: string[] = [];
  const socket = new WebSocket(url, origin ? { headers: { Origin: origin } } : {});
  socket.on("message", (data) => messages.push(String(data)));
  return {
    socket,
    messages,
    opened: once(socket, "open"),
    closeCode: once(socket, "close").then(([code]) => code as number),
  };
}

describe("cross-site access to a running server", () => {
  let started: StartedServer | undefined;

  afterEach(async () => {
    await started?.stop();
    started = undefined;
  });

  async function startWithSource() {
    let emit: ((payload: string) => void) | undefined;
    started = await startServer({
      port: 0,
      eventSource: {
        subscribe: (listener) => {
          emit = (kind) =>
            listener({
              version: 1,
              sessionId: "s",
              sequence: 1,
              payload: { id: "e", kind, occurredAt: Date.now(), attributes: { sql: "secret" } },
            });
          return () => {};
        },
      },
    });
    return { wsUrl: `ws://localhost:${started.port}/ws`, publish: () => emit?.("sql.query") };
  }

  it("refuses a WebSocket from a foreign Origin and leaks nothing to it", async () => {
    const { wsUrl, publish } = await startWithSource();
    const probe = connect(wsUrl, "https://evil.example.com");
    await probe.opened;
    publish();

    expect(await probe.closeCode).toBe(1008);
    expect(probe.messages).toEqual([]);
  });

  it("still streams to the dashboard's own origin and to a client with no Origin", async () => {
    const { wsUrl, publish } = await startWithSource();
    const fromDashboard = connect(wsUrl, `http://localhost:${started?.port}`);
    const fromScript = connect(wsUrl, undefined);
    const probes = [fromDashboard, fromScript];
    await Promise.all(probes.map((probe) => probe.opened));

    const received = Promise.all(probes.map((probe) => once(probe.socket, "message")));
    publish();
    await received;

    expect(fromDashboard.messages).toHaveLength(1);
    expect(fromScript.messages).toHaveLength(1);
    for (const probe of probes) {
      probe.socket.close();
    }
  });

  it("refuses an HTTP request that arrives under a rebound hostname", async () => {
    await startWithSource();

    // node:http, not fetch: fetch silently ignores a Host override. This is the
    // request a rebinding page's browser sends once its own name resolves here.
    const status = await new Promise<number>((resolve, reject) => {
      const request = http.request(
        {
          host: "127.0.0.1",
          port: started?.port,
          path: "/health",
          headers: { host: "evil.example.com" },
        },
        (response) => {
          response.resume();
          resolve(response.statusCode ?? 0);
        },
      );
      request.on("error", reject);
      request.end();
    });

    expect(status).toBe(403);
  });
});
