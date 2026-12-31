import { describe, expect, it } from "vitest";
import type { AnalyzableRequest, AnalyzableTimelineEntry } from "./analyzable-request.js";
import { compareRequests } from "./compare-requests.js";

let sequence = 0;

function entry(
  kind: string,
  attributes: Record<string, unknown>,
  durationMs?: number,
): AnalyzableTimelineEntry {
  sequence += 1;
  return {
    kind,
    relativeOffsetMs: sequence,
    durationMs,
    event: {
      version: 1,
      sessionId: "session-1",
      sequence,
      payload: { id: `event-${sequence}`, kind, occurredAt: sequence, attributes },
    },
  };
}

const sql = (query: string, ms: number) => entry("sql.query", { query }, ms);
const call = (url: string, ms: number) => entry("http.client", { method: "GET", url }, ms);

function request(durationMs: number | undefined, ...timeline: AnalyzableTimelineEntry[]) {
  return { durationMs, timeline } satisfies AnalyzableRequest;
}

describe("compareRequests", () => {
  it("finds nothing to report between a request and itself", () => {
    const same = request(10, sql("select 1", 4), entry("console.log", { message: "hi" }));

    const result = compareRequests(same, same);

    expect(result.durationDeltaMs).toBe(0);
    expect(result.operations).toEqual([]);
    expect(result.categories.every((category) => category.deltaMs === 0)).toBe(true);
  });

  it("reports an operation only one of the two performed", () => {
    const fast = request(10, sql("select * from orders where id = $1", 4));
    const slow = request(
      60,
      sql("select * from orders where id = $1", 4),
      sql("select * from audit", 50),
    );

    expect(compareRequests(fast, slow).operations).toEqual([
      {
        kind: "sql.query",
        signature: "select * from audit",
        baselineCount: 0,
        currentCount: 1,
        baselineMs: 0,
        currentMs: 50,
        deltaMs: 50,
      },
    ]);
  });

  it("matches the same query run with different literals, and never shows them", () => {
    const a = request(10, sql("select * from users where email = 'ada@example.com'", 4));
    const b = request(20, sql("select * from users where email = 'bob@example.com'", 9));

    const { operations } = compareRequests(a, b);

    expect(operations).toHaveLength(1);
    expect(operations[0]).toMatchObject({ baselineCount: 1, currentCount: 1, deltaMs: 5 });
    expect(JSON.stringify(operations)).not.toContain("example.com");
  });

  it("reports a query that ran more often even if the total time is equal", () => {
    const once = request(10, sql("select 1", 6));
    const thrice = request(10, sql("select 1", 2), sql("select 1", 2), sql("select 1", 2));

    expect(compareRequests(once, thrice).operations[0]).toMatchObject({
      baselineCount: 1,
      currentCount: 3,
      deltaMs: 0,
    });
  });

  it("puts the largest change first, whichever direction it went", () => {
    const before = request(100, sql("select a", 90), sql("select b", 1));
    const after = request(50, sql("select a", 10), sql("select b", 31));

    expect(compareRequests(before, after).operations.map((row) => row.deltaMs)).toEqual([-80, 30]);
  });

  it("groups outgoing calls by address, ignoring the query string", () => {
    const a = request(10, call("https://api.example.com/rates?page=1", 5));
    const b = request(
      30,
      call("https://api.example.com/rates?page=2", 5),
      call("https://api.example.com/rates?page=3", 20),
    );

    expect(compareRequests(a, b).operations).toMatchObject([
      { signature: "GET https://api.example.com/rates", baselineCount: 1, currentCount: 2 },
    ]);
  });

  it("totals time per category, including one only a single request used", () => {
    const a = request(10, sql("select 1", 4));
    const b = request(40, sql("select 1", 6), entry("redis.command", { command: "GET" }, 25));

    expect(compareRequests(a, b).categories).toEqual([
      { category: "redis", baselineMs: 0, currentMs: 25, deltaMs: 25 },
      { category: "sql", baselineMs: 4, currentMs: 6, deltaMs: 2 },
    ]);
  });

  it("does not state a duration difference while either request is running", () => {
    expect(compareRequests(request(undefined), request(5)).durationDeltaMs).toBeUndefined();
    expect(compareRequests(request(5), request(undefined)).durationDeltaMs).toBeUndefined();
  });
});
