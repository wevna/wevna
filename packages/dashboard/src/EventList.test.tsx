import { fireEvent, render, screen } from "@testing-library/react";
import type { CapturedEvent, Envelope } from "@wevna/protocol";
import { describe, expect, it, vi } from "vitest";
import { EventList, VIRTUALIZE_ABOVE } from "./EventList.tsx";

function makeEnvelope(
  overrides: Partial<CapturedEvent> = {},
  sequence = 1,
): Envelope<CapturedEvent> {
  return {
    version: 1,
    sessionId: "session-1",
    sequence,
    payload: {
      id: `event-${sequence}`,
      kind: "console.log",
      occurredAt: Date.now(),
      attributes: { message: `message ${sequence}` },
      ...overrides,
    },
  };
}

describe("EventList", () => {
  it("shows a placeholder when there are no events yet", () => {
    render(<EventList events={[]} selectedId={undefined} onSelect={vi.fn()} />);

    expect(screen.getByText(/waiting for events/i)).toBeInTheDocument();
  });

  it("renders received events in the order they were given", () => {
    const events = [makeEnvelope({}, 1), makeEnvelope({}, 2), makeEnvelope({}, 3)];

    render(<EventList events={events} selectedId={undefined} onSelect={vi.fn()} />);

    const rows = screen.getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining("message 1"),
      expect.stringContaining("message 2"),
      expect.stringContaining("message 3"),
    ]);
  });

  it("renders every received event", () => {
    const events = [
      makeEnvelope({}, 1),
      makeEnvelope({}, 2),
      makeEnvelope({}, 3),
      makeEnvelope({}, 4),
    ];

    render(<EventList events={events} selectedId={undefined} onSelect={vi.fn()} />);

    expect(screen.getAllByRole("listitem")).toHaveLength(4);
    expect(screen.getByText("message 1")).toBeInTheDocument();
    expect(screen.getByText("message 4")).toBeInTheDocument();
  });

  it("uses each event's id as its React key", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const duplicateId = { id: "duplicate-id" };
    const events = [makeEnvelope(duplicateId, 1), makeEnvelope(duplicateId, 2)];

    render(<EventList events={events} selectedId={undefined} onSelect={vi.fn()} />);

    const warnedAboutDuplicateKeys = consoleError.mock.calls.some(
      (call) => typeof call[0] === "string" && call[0].includes("same key"),
    );
    expect(warnedAboutDuplicateKeys).toBe(true);

    consoleError.mockRestore();
  });

  it("calls onSelect with the clicked event's id", () => {
    const events = [makeEnvelope({}, 1), makeEnvelope({}, 2)];
    const onSelect = vi.fn();

    render(<EventList events={events} selectedId={undefined} onSelect={onSelect} />);
    fireEvent.click(screen.getByText("message 2"));

    expect(onSelect).toHaveBeenCalledExactlyOnceWith("event-2");
  });

  it("marks the selected row and leaves the others unmarked", () => {
    const events = [makeEnvelope({}, 1), makeEnvelope({}, 2)];

    render(<EventList events={events} selectedId="event-2" onSelect={vi.fn()} />);
    const rows = screen.getAllByRole("listitem");

    expect(rows[0]?.className).not.toContain("event-row--selected");
    expect(rows[1]?.className).toContain("event-row--selected");
  });

  describe("long lists", () => {
    const many = (count: number, from = 1) =>
      Array.from({ length: count }, (_, index) => makeEnvelope({}, from + index));

    const scroller = () => screen.getByRole("list").parentElement as HTMLElement;

    it("renders every row up to the threshold", () => {
      render(
        <EventList events={many(VIRTUALIZE_ABOVE)} selectedId={undefined} onSelect={vi.fn()} />,
      );

      expect(screen.getAllByRole("listitem")).toHaveLength(VIRTUALIZE_ABOVE);
    });

    it("renders only the rows near the viewport above it", () => {
      render(<EventList events={many(10_000)} selectedId={undefined} onSelect={vi.fn()} />);

      expect(screen.getAllByRole("listitem").length).toBeLessThan(60);
      expect(screen.getByText("message 1")).toBeInTheDocument();
      expect(screen.queryByText("message 5000")).not.toBeInTheDocument();
    });

    it("shows and selects the rows that are scrolled to", () => {
      const onSelect = vi.fn();
      render(<EventList events={many(10_000)} selectedId={undefined} onSelect={onSelect} />);

      fireEvent.scroll(scroller(), { target: { scrollTop: 30 * 4999 } });
      fireEvent.click(screen.getByText("message 5000"));

      expect(onSelect).toHaveBeenCalledExactlyOnceWith("event-5000");
      expect(screen.queryByText("message 1")).not.toBeInTheDocument();
    });

    it("tells assistive technology a row's place in the whole list", () => {
      render(<EventList events={many(10_000)} selectedId={undefined} onSelect={vi.fn()} />);

      const first = screen.getAllByRole("listitem")[0];
      expect(first).toHaveAttribute("aria-posinset", "1");
      expect(first).toHaveAttribute("aria-setsize", "10000");
    });

    it("keeps the scroll position when the list grows past the threshold", () => {
      const { rerender } = render(
        <EventList events={many(VIRTUALIZE_ABOVE)} selectedId={undefined} onSelect={vi.fn()} />,
      );
      const list = scroller();
      fireEvent.scroll(list, { target: { scrollTop: 30 * 100 } });

      rerender(
        <EventList events={many(VIRTUALIZE_ABOVE + 1)} selectedId={undefined} onSelect={vi.fn()} />,
      );

      expect(scroller()).toBe(list);
      expect(screen.getByText("message 101")).toBeInTheDocument();
      expect(screen.queryByText("message 1")).not.toBeInTheDocument();
    });

    it("holds the reader's place when old events are evicted", () => {
      const { rerender } = render(
        <EventList events={many(1000)} selectedId={undefined} onSelect={vi.fn()} />,
      );
      const list = scroller();
      fireEvent.scroll(list, { target: { scrollTop: 30 * 500 } });

      rerender(<EventList events={many(1000, 4)} selectedId={undefined} onSelect={vi.fn()} />);

      expect(list.scrollTop).toBe(30 * 497);
      expect(screen.getByText("message 501")).toBeInTheDocument();
    });
  });

  describe("exception rows", () => {
    it("tags an exception.captured row with the exception kind category", () => {
      const events = [
        makeEnvelope({
          kind: "exception.captured",
          attributes: { name: "TypeError", message: "boom" },
        }),
      ];

      render(<EventList events={events} selectedId={undefined} onSelect={vi.fn()} />);

      expect(screen.getByRole("listitem")).toHaveAttribute("data-kind-category", "exception");
    });

    it("leaves a console.log row tagged as 'other', not 'exception'", () => {
      render(<EventList events={[makeEnvelope()]} selectedId={undefined} onSelect={vi.fn()} />);

      expect(screen.getByRole("listitem")).toHaveAttribute("data-kind-category", "other");
    });

    it("shows the exception's name and message as the row's visible summary", () => {
      const events = [
        makeEnvelope({
          kind: "exception.captured",
          attributes: { name: "TypeError", message: "cannot read property of undefined" },
        }),
      ];

      render(<EventList events={events} selectedId={undefined} onSelect={vi.fn()} />);

      expect(screen.getByText("TypeError: cannot read property of undefined")).toBeInTheDocument();
    });
  });
});
