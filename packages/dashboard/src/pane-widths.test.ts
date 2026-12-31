import { describe, expect, it } from "vitest";
import { moveDivider, parsePaneWeights } from "./pane-widths.ts";

describe("moveDivider", () => {
  it("moves width between the two panes beside the divider only", () => {
    expect(moveDivider([400, 480, 560], 0, 500)).toEqual([500, 380, 560]);
    expect(moveDivider([400, 480, 560], 1, 580)).toEqual([400, 580, 460]);
  });

  it("stops at each pane's minimum width", () => {
    expect(moveDivider([400, 480, 560], 0, 0)).toEqual([260, 620, 560]);
    expect(moveDivider([400, 480, 560], 0, 5000)).toEqual([580, 300, 560]);
  });

  it("changes nothing when both panes are already at their minimum", () => {
    const narrow = [260, 300, 340] as const;

    expect(moveDivider(narrow, 0, 400)).toBe(narrow);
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
