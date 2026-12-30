import { describe, expect, it } from "vitest";
import { DEFAULT_PANE_WEIGHTS, moveDivider, parsePaneWeights } from "./pane-widths.ts";

describe("moveDivider", () => {
  it("moves width between the two panes beside the divider only", () => {
    const [requests, timeline, inspector] = moveDivider([1, 1, 1], 0, 600, 1000);

    expect(requests).toBeCloseTo(1.2);
    expect(timeline).toBeCloseTo(0.8);
    expect(inspector).toBe(1);
  });

  it("moves the second divider without touching the first pane", () => {
    const [requests, timeline, inspector] = moveDivider([1, 1, 1], 1, 400, 1000);

    expect(requests).toBe(1);
    expect(timeline).toBeCloseTo(0.8);
    expect(inspector).toBeCloseTo(1.2);
  });

  it("stops at each pane's minimum width", () => {
    expect(moveDivider([1, 1, 1], 0, 0, 1000)[0]).toBeCloseTo(2 * 0.26);
    expect(moveDivider([1, 1, 1], 0, 5000, 1000)[1]).toBeCloseTo(2 * 0.3);
  });

  it("changes nothing when both panes are already at their minimum", () => {
    expect(moveDivider(DEFAULT_PANE_WEIGHTS, 0, 400, 560)).toBe(DEFAULT_PANE_WEIGHTS);
    expect(moveDivider(DEFAULT_PANE_WEIGHTS, 0, 0, 0)).toBe(DEFAULT_PANE_WEIGHTS);
  });
});

describe("parsePaneWeights", () => {
  it("reads back what was stored", () => {
    expect(parsePaneWeights("[1,2,3]")).toEqual([1, 2, 3]);
  });

  it.each([null, "", "nope", "{}", "[1,2]", "[1,2,-3]", "[1,2,null]", '[1,2,"3"]'])(
    "ignores %s",
    (stored) => {
      expect(parsePaneWeights(stored)).toBeUndefined();
    },
  );
});
