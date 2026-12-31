import type { RequestModel } from "@wevna/intelligence";

// Shared between RequestList (navigation rows) and RequestInspector
// (workspace summary) so the two views of the same RequestModel field
// never drift out of sync with each other.
export function formatRequestDuration(durationMs: number | undefined): string {
  return durationMs === undefined ? "…" : `${durationMs.toFixed(1)}ms`;
}

// What a finished request ended with: its status code, or how a job came out.
// Short, because the request list gives it the width of a status code.
export function formatResult(request: Pick<RequestModel, "statusCode" | "outcome">): string {
  switch (request.outcome) {
    case "completed":
      return "ok";
    case "failed":
      return "fail";
    case "postponed":
      return "later";
    default:
      return request.statusCode === undefined ? "—" : String(request.statusCode);
  }
}

export function formatEventCount(count: number): string {
  return `${count} event${count === 1 ? "" : "s"}`;
}

// The sign is always written: a difference of "12.0ms" does not say which of
// the two was slower, and colour alone would not say it to everyone.
// "3 requests", or "1 of 3 requests" when some are filtered out.
export function formatRequestCount(listed: number, total: number): string {
  const count = `${total} request${total === 1 ? "" : "s"}`;
  return listed === total ? count : `${listed} of ${count}`;
}

export function formatDelta(deltaMs: number | undefined): string {
  if (deltaMs === undefined) {
    return "…";
  }
  const rounded = deltaMs.toFixed(1);
  if (Number(rounded) === 0) {
    return "0.0ms";
  }
  return `${deltaMs > 0 ? "+" : ""}${rounded}ms`;
}
