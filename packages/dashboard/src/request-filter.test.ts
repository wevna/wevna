import type { RequestModel } from "@wevna/intelligence";
import type { CapturedEvent, Envelope } from "@wevna/protocol";
import { describe, expect, it } from "vitest";
import { filterRequests, type RequestFilter } from "./request-filter.ts";

function makeRequest(id: string, overrides: Partial<RequestModel> = {}): RequestModel {
  return {
    id,
    correlationId: id,
    method: "GET",
    route: "/users/:id",
    statusCode: 200,
    startedAt: 0,
    endedAt: 10,
    durationMs: 10,
    status: "complete",
    events: [],
    timeline: [],
    ...overrides,
  };
}

const exception: Envelope<CapturedEvent> = {
  version: 1,
  sessionId: "s",
  sequence: 1,
  payload: { id: "e", kind: "exception.captured", occurredAt: 0, attributes: {} },
};

const requests = [
  makeRequest("ok"),
  makeRequest("missing", { method: "POST", route: "/orders", statusCode: 404 }),
  makeRequest("threw", { events: [exception] }),
  makeRequest("slow", { route: "/Reports", durationMs: 1_001 }),
  makeRequest("at-threshold", { durationMs: 1_000 }),
  makeRequest("pending", {
    method: undefined,
    route: undefined,
    statusCode: undefined,
    durationMs: undefined,
  }),
];

function ids(filter: Partial<RequestFilter>): string[] {
  return filterRequests(requests, { show: "all", query: "", ...filter }).map(({ id }) => id);
}

describe("filterRequests", () => {
  it("returns the same array when nothing is filtered", () => {
    expect(filterRequests(requests, { show: "all", query: "  " })).toBe(requests);
  });

  it("keeps requests that failed or threw", () => {
    expect(ids({ show: "errors" })).toEqual(["missing", "threw"]);
  });

  it("keeps requests over the slow request threshold, and not a pending one", () => {
    expect(ids({ show: "slow" })).toEqual(["slow"]);
  });

  it("matches the method, route and status, ignoring case", () => {
    expect(ids({ query: "reports" })).toEqual(["slow"]);
    expect(ids({ query: "post" })).toEqual(["missing"]);
    expect(ids({ query: "404" })).toEqual(["missing"]);
  });

  it("wants every word to match, in any order", () => {
    expect(ids({ query: "orders post" })).toEqual(["missing"]);
    expect(ids({ query: "orders get" })).toEqual([]);
  });

  it("applies both parts together", () => {
    expect(ids({ show: "errors", query: "users" })).toEqual(["threw"]);
  });
});
