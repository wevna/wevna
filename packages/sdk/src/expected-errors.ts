import { captureException } from "./exception-instrumentation.js";

// In Hono and Koa, throwing is also how a handler answers with a 401 or a 404:
// `throw new HTTPException(401)`, `ctx.throw(404)`. The status code of the
// request already says that, so only what the application did not mean to send
// is captured as an exception.
export function captureUnexpected(error: unknown, framework: string): void {
  const { status } = (error ?? {}) as { status?: unknown };
  if (typeof status === "number" && status < 500) {
    return;
  }
  captureException(error, { framework });
}
