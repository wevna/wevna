import type http from "node:http";
import { captureUnexpected } from "./expected-errors.js";
import { enrichHttpRequest } from "./http-instrumentation.js";

// The part of Hono's Context that is used here. Structural, so that using the
// SDK does not require Hono.
export interface HonoContextLike {
  // Holds the raw request when served by @hono/node-server.
  env: unknown;
  error: Error | undefined;
}

export interface HonoRouteLike {
  method: string;
  path: string;
  // biome-ignore lint/complexity/noBannedTypes: only its parameter count is read
  handler: Function;
}

// Adds the route pattern to a Hono application's requests, and captures what
// its handlers throw. Register it before any route:
//
//   import { matchedRoutes } from "hono/route";
//   app.use(wevnaHonoEnrichment(matchedRoutes));
//
// matchedRoutes is passed in because it is the only public way to ask Hono
// about a request's route, and it has to come from the application's own copy.
export function wevnaHonoEnrichment<C extends HonoContextLike>(
  // `never` accepts the real helper, whose parameter is Hono's own Context.
  matchedRoutes: (context: never) => readonly HonoRouteLike[],
): (context: C, next: () => Promise<void>) => Promise<void> {
  return async (context, next) => {
    // Hono catches what a handler throws and leaves it on the context, so this
    // never rejects because of the application.
    await next();

    if (context.error) {
      captureUnexpected(context.error, "hono");
    }
    const { incoming } = (context.env ?? {}) as { incoming?: http.IncomingMessage };
    if (!incoming) {
      return;
    }
    // Everything that matched, in the order it runs. Middleware is registered
    // for all methods and takes `next`; the first entry that isn't is the one
    // that answered.
    const route = matchedRoutes(context as never).find(
      ({ method, handler }) => method !== "ALL" || handler.length < 2,
    );
    enrichHttpRequest(incoming, {
      framework: "hono",
      ...(route ? { route: route.path } : {}),
    });
  };
}
