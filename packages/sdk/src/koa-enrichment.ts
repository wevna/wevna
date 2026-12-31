import type http from "node:http";
import { captureUnexpected } from "./expected-errors.js";
import { enrichHttpRequest } from "./http-instrumentation.js";

// The part of Koa's Context that is used here. Structural, so that using the
// SDK does not require Koa.
export interface KoaContextLike {
  req: http.IncomingMessage;
}

// Adds the route pattern to a Koa application's requests (with @koa/router),
// and captures what its middleware throws. Register it before anything else:
//
//   app.use(wevnaKoaEnrichment);
export async function wevnaKoaEnrichment(
  context: KoaContextLike,
  next: () => Promise<unknown>,
): Promise<void> {
  try {
    await next();
  } catch (error) {
    captureUnexpected(error, "koa");
    throw error;
  } finally {
    // Left on the context by @koa/router. A pattern, or a RegExp.
    const { _matchedRoute: route } = context as { _matchedRoute?: unknown };
    enrichHttpRequest(context.req, {
      framework: "koa",
      ...(route ? { route: String(route) } : {}),
    });
  }
}
