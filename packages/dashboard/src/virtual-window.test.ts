import { describe, expect, it } from "vitest";
import { computeVirtualWindow } from "./virtual-window.ts";

const base = { count: 1000, rowHeight: 30, viewportHeight: 300, scrollTop: 0, overscan: 5 };

describe("computeVirtualWindow", () => {
  it("renders the first screen plus overscan at the top", () => {
    expect(computeVirtualWindow(base)).toEqual({
      start: 0,
      end: 16,
      paddingTop: 0,
      paddingBottom: 984 * 30,
    });
  });

  it("covers everything on screen at an arbitrary scroll offset", () => {
    const { start, end } = computeVirtualWindow({ ...base, scrollTop: 4567 });
    expect(start * 30).toBeLessThanOrEqual(4567);
    expect(end * 30).toBeGreaterThanOrEqual(4567 + 300);
  });

  it("reaches the last row at the bottom", () => {
    const window = computeVirtualWindow({ ...base, scrollTop: 1000 * 30 - 300 });
    expect(window.end).toBe(1000);
    expect(window.paddingBottom).toBe(0);
  });

  it("still shows rows when the list shrank below the scroll offset", () => {
    const window = computeVirtualWindow({ ...base, count: 20, scrollTop: 20_000 });
    expect(window.end).toBe(20);
    expect(window.end - window.start).toBeGreaterThanOrEqual(11);
  });

  it("keeps the total height constant wherever it is scrolled", () => {
    for (const scrollTop of [0, 15, 3000, 29_700, 99_999]) {
      const w = computeVirtualWindow({ ...base, scrollTop });
      expect(w.paddingTop + (w.end - w.start) * 30 + w.paddingBottom).toBe(30_000);
    }
  });
});
