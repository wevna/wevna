import { AsyncLocalStorage } from "node:async_hooks";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import type { ClientRequest, IncomingMessage } from "node:http";
import { performance } from "node:perf_hooks";
import type { PluginContext } from "@wevna/sdk";
import { sanitizeUrl } from "./sanitize-url.js";

interface RequestMessage {
  request: ClientRequest;
}
interface ResponseMessage extends RequestMessage {
  response: IncomingMessage;
}
interface ErrorMessage extends RequestMessage {
  error: unknown;
}

interface InFlight {
  method: string;
  url: string;
  startedAt: number;
  // Runs a function in the async context the request was made in. A request
  // cancelled from elsewhere (a shared AbortSignal) fails in the canceller's
  // context, and publishing from there would file it under the wrong request.
  inContext: <T>(fn: () => T) => T;
}

// Observes requests made through node:http and node:https, which is what
// axios, got, node-fetch, superagent and most vendor SDKs use underneath.
//
// Node announces every client request on diagnostics channels, so nothing is
// patched. The global fetch does not go through node:http, so a request is
// never reported by both producers.
export function observeNodeHttp(
  context: PluginContext,
  isIgnored: (url: string) => boolean,
): () => void {
  const inFlight = new WeakMap<ClientRequest, InFlight>();

  const onStart = (message: unknown): void => {
    const { request } = message as RequestMessage;
    if (inFlight.has(request)) {
      return;
    }
    const url = describeUrl(request);
    if (url === undefined || isIgnored(url)) {
      return;
    }
    inFlight.set(request, {
      method: request.method,
      url,
      startedAt: performance.now(),
      inContext: AsyncLocalStorage.snapshot(),
    });
  };

  const finish = (request: ClientRequest, outcome: Record<string, unknown>): void => {
    const entry = inFlight.get(request);
    if (!entry) {
      return;
    }
    // An error can still follow a response (a body cut short). The request has
    // been reported by then, the same way fetch reports it.
    inFlight.delete(request);
    const { method, url, startedAt, inContext } = entry;
    const durationMs = performance.now() - startedAt;
    inContext(() =>
      context.publish({ kind: "http.client", attributes: { method, url, durationMs, ...outcome } }),
    );
  };

  const onResponse = (message: unknown): void => {
    const { request, response } = message as ResponseMessage;
    finish(request, { statusCode: response.statusCode });
  };
  const onError = (message: unknown): void => {
    const { request, error } = message as ErrorMessage;
    finish(request, { error: describeError(error) });
  };

  const channels = [
    // "created" is the accurate start, but only exists from Node 22.12.
    // "start" fires once the request has been written, on every version.
    ["http.client.request.created", onStart],
    ["http.client.request.start", onStart],
    ["http.client.response.finish", onResponse],
    ["http.client.request.error", onError],
  ] as const;
  for (const [name, listener] of channels) {
    subscribe(name, listener);
  }
  return () => {
    for (const [name, listener] of channels) {
      unsubscribe(name, listener);
    }
  };
}

function describeUrl(request: ClientRequest): string | undefined {
  // The tunnel a proxied https request opens first, not a request of its own.
  if (request.method === "CONNECT") {
    return undefined;
  }
  // Through a plain http proxy, the path is the whole target URL.
  if (/^https?:\/\//.test(request.path)) {
    return sanitizeUrl(request.path);
  }
  // The Host header carries the port; request.host does not.
  const host = request.getHeader("host") ?? request.host;
  return sanitizeUrl(`${request.protocol}//${host}${request.path}`);
}

// Connecting to a name with several addresses fails with an AggregateError
// whose message is empty; its code says what happened.
function describeError(error: unknown): string {
  if (error instanceof Error) {
    return error.message || (error as NodeJS.ErrnoException).code || error.name;
  }
  return String(error);
}
