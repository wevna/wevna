import type http from "node:http";
import type { HttpEnrichment } from "./http-instrumentation.js";

interface ExpressRouteLayer {
  name?: unknown;
}

interface ExpressRoute {
  path?: unknown;
  stack?: ExpressRouteLayer[];
}

interface ExpressRequest extends http.IncomingMessage {
  route?: ExpressRoute;
  // Where the router that handled this was mounted, as it was requested.
  baseUrl?: unknown;
}

// Express mutates the same raw request object Node's http.Server hands to
// HttpInstrumentation (it doesn't wrap it, unlike Fastify), so by the time
// a response finishes, whatever route Express matched is already sitting
// on req.route — no separate hook or plugin needed. Never throws: if the
// shape isn't what's expected (a different framework, or an Express
// version that changed internals), enrichment is simply skipped and the
// base http.request event still publishes with just
// method/url/statusCode/durationMs.
export function detectExpressEnrichment(req: http.IncomingMessage): HttpEnrichment | undefined {
  try {
    const { route, baseUrl } = req as ExpressRequest;
    if (!route || typeof route.path !== "string") {
      return undefined;
    }

    const handlerName = route.stack?.at(-1)?.name;
    const enrichment: HttpEnrichment = {
      framework: "express",
      route: fullRoute(baseUrl, route.path),
    };
    if (
      typeof handlerName === "string" &&
      handlerName.length > 0 &&
      handlerName !== "<anonymous>"
    ) {
      enrichment.handler = handlerName;
    }
    return enrichment;
  } catch {
    return undefined;
  }
}

// A route inside a mounted router only knows its own part of the path: with
// `app.use("/users", users)`, `users.get("/")` is just "/". Without the mount
// point, that is indistinguishable from "/" on every other router.
//
// Express keeps the mount point as the text that was requested and not as the
// pattern, so a parameter in it (`app.use("/teams/:id", ...)`) shows its value.
function fullRoute(baseUrl: unknown, path: string): string {
  if (typeof baseUrl !== "string" || baseUrl === "") {
    return path;
  }
  return path === "/" ? baseUrl : `${baseUrl}${path}`;
}
