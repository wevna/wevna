import { fireEvent, render, screen, within } from "@testing-library/react";
import { buildRequestModel, type RequestModel } from "@wevna/intelligence";
import type { CapturedEvent, Envelope } from "@wevna/protocol";
import { describe, expect, it } from "vitest";
import { CompareSection } from "./CompareSection.tsx";

let sequence = 0;

function makeRequest(options: {
  id: string;
  at: number;
  durationMs?: number;
  route?: string;
  queries?: readonly (readonly [query: string, durationMs: number])[];
}): RequestModel {
  const event = (kind: string, attributes: Record<string, unknown>): Envelope<CapturedEvent> => {
    sequence += 1;
    return {
      version: 1,
      sessionId: "session-1",
      sequence,
      payload: { id: `event-${sequence}`, kind, occurredAt: options.at, attributes },
    };
  };
  return buildRequestModel(options.id, [
    ...(options.queries ?? []).map(([query, durationMs]) =>
      event("sql.query", { query, durationMs }),
    ),
    ...(options.durationMs === undefined
      ? []
      : [
          event("http.request", {
            method: "GET",
            route: options.route ?? "/orders/:id",
            statusCode: 200,
            durationMs: options.durationMs,
          }),
        ]),
  ]);
}

const first = makeRequest({ id: "a", at: 1, durationMs: 10, queries: [["select 1", 4]] });
const second = makeRequest({ id: "b", at: 2, durationMs: 20, queries: [["select 1", 4]] });
const slow = makeRequest({
  id: "c",
  at: 3,
  durationMs: 95,
  queries: [
    ["select 1", 4],
    ["select * from audit", 70],
  ],
});

function row(name: string | RegExp): string[] {
  const cells = within(screen.getByRole("row", { name })).getAllByRole("cell");
  return cells.map((cell) => cell.textContent ?? "");
}

describe("CompareSection", () => {
  it("compares with the previous call to the endpoint by default", () => {
    render(<CompareSection request={slow} requests={[first, second, slow]} />);

    expect(screen.getByRole("combobox", { name: /compare with/i })).toHaveValue("b");
    expect(row(/whole request/i)).toEqual(["20.0ms", "95.0ms", "+75.0ms"]);
    expect(row(/select \* from audit/i)).toEqual(["not run", "1×", "+70.0ms"]);
  });

  it("compares with the call that was picked", () => {
    render(<CompareSection request={slow} requests={[first, second, slow]} />);

    fireEvent.change(screen.getByRole("combobox"), { target: { value: "a" } });

    expect(row(/whole request/i)).toEqual(["10.0ms", "95.0ms", "+85.0ms"]);
  });

  it("offers only completed calls to the same endpoint, and not the request itself", () => {
    const elsewhere = makeRequest({ id: "d", at: 1, durationMs: 5, route: "/health" });
    const running = makeRequest({ id: "e", at: 1, queries: [["select 1", 1]] });

    render(<CompareSection request={slow} requests={[elsewhere, running, first, slow]} />);

    expect(screen.getAllByRole("option")).toHaveLength(1);
    expect(screen.getByRole("combobox")).toHaveValue("a");
  });

  it("treats a URL with a different query as the same endpoint", () => {
    const page1 = makeRequest({ id: "p1", at: 1, durationMs: 5, route: "/orders?page=1" });
    const page2 = makeRequest({ id: "p2", at: 2, durationMs: 9, route: "/orders?page=2" });

    render(<CompareSection request={page2} requests={[page1, page2]} />);

    expect(screen.getByRole("combobox")).toHaveValue("p1");
  });

  it("says so when there is nothing to compare with", () => {
    render(<CompareSection request={slow} requests={[slow]} />);

    expect(screen.getByText(/no other completed request/i)).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("says so when the two did the same work", () => {
    render(<CompareSection request={second} requests={[first, second]} />);

    expect(screen.getByText(/performed the same operations/i)).toBeInTheDocument();
  });
});
