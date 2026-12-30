import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PaneDivider } from "./PaneDivider.tsx";
import { usePaneWidths } from "./use-pane-widths.ts";

function Harness() {
  const { weights, move, reset } = usePaneWidths();
  return (
    <div>
      <div data-width="400" />
      <PaneDivider divider={0} label="Resize" weights={weights} onMove={move} onReset={reset} />
      <div data-width="600" />
      <output>{weights.map((weight) => weight.toFixed(2)).join(" ")}</output>
    </div>
  );
}

describe("PaneDivider", () => {
  beforeEach(() => {
    localStorage.clear();
    // jsdom has no layout, so each pane states its own width.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      return new DOMRect(0, 0, Number(this.dataset.width ?? 0), 100);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("moves with the arrow keys, and remembers it", () => {
    const { unmount } = render(<Harness />);
    const before = screen.getByRole("status").textContent;

    fireEvent.keyDown(screen.getByRole("separator"), { key: "ArrowRight" });

    const after = screen.getByRole("status").textContent;
    expect(after).not.toBe(before);
    // 424 of 1000 px, out of the 2.2 the two panes share.
    expect(after).toBe("0.93 1.27 1.40");

    unmount();
    render(<Harness />);
    expect(screen.getByRole("status")).toHaveTextContent("0.93 1.27 1.40");
  });

  it("goes back to the default layout on double-click, and forgets the old one", () => {
    render(<Harness />);
    fireEvent.keyDown(screen.getByRole("separator"), { key: "ArrowRight" });

    fireEvent.doubleClick(screen.getByRole("separator"));

    expect(screen.getByRole("status")).toHaveTextContent("1.00 1.20 1.40");
    expect(localStorage.length).toBe(0);
  });

  it("leaves other keys alone", () => {
    render(<Harness />);

    fireEvent.keyDown(screen.getByRole("separator"), { key: "j" });

    expect(screen.getByRole("status")).toHaveTextContent("1.00 1.20 1.40");
  });
});
