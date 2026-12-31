import { DEFAULT_PERFORMANCE_THRESHOLDS, type RequestModel } from "@wevna/intelligence";
import { isErrorRequest } from "./session-timeline-layout.ts";

export type RequestShow = "all" | "errors" | "slow";

export interface RequestFilter {
  show: RequestShow;
  query: string;
}

export const NO_REQUEST_FILTER: RequestFilter = { show: "all", query: "" };

// Narrows the request list. "Errors" and "slow" mean what they mean everywhere
// else: the rows drawn in red, and the threshold of the Slow Request insight.
export function filterRequests(
  requests: readonly RequestModel[],
  { show, query }: RequestFilter,
): readonly RequestModel[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (show === "all" && words.length === 0) {
    return requests;
  }
  return requests.filter((request) => {
    if (show === "errors" && !isErrorRequest(request)) {
      return false;
    }
    if (show === "slow" && !isSlowRequest(request)) {
      return false;
    }
    const text = [request.method, request.route, request.statusCode].join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

function isSlowRequest({ durationMs }: RequestModel): boolean {
  return durationMs !== undefined && durationMs > DEFAULT_PERFORMANCE_THRESHOLDS.slowRequestMs;
}
