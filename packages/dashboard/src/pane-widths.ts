// How the width of the three-pane row is shared out, as grid `fr` values, so a
// chosen layout keeps its proportions when the window changes size.
export type PaneWeights = readonly [requests: number, timeline: number, inspector: number];

export const DEFAULT_PANE_WEIGHTS: PaneWeights = [1, 1.2, 1.4];

// The same minimums as .dashboard-grid in App.css, which is what enforces them
// when the window shrinks. Repeated here so that dragging past one does not
// store a width the layout then ignores.
export const MIN_PANE_WIDTHS: readonly [number, number, number] = [260, 300, 340];

// The divider between pane 0 and 1, or between 1 and 2.
export type DividerIndex = 0 | 1;

// Moves one divider, given the width of every pane as it is on screen, and
// returns new widths to use as weights. Only the two panes beside it change.
//
// Starts from real widths and not from the previous weights because the two
// disagree once a pane is held at its minimum: moving a divider by the weights
// would then shift the pane on the far side as well.
export function moveDivider(
  widths: PaneWeights,
  divider: DividerIndex,
  // The width wanted for the pane on the divider's left.
  leftWidth: number,
): PaneWeights {
  const [requests, timeline, inspector] = widths;
  const shared = divider === 0 ? requests + timeline : timeline + inspector;
  const minLeft = MIN_PANE_WIDTHS[divider];
  const maxLeft = shared - MIN_PANE_WIDTHS[divider === 0 ? 1 : 2];
  // Both panes already at their minimum: there is nowhere to move to.
  if (!(maxLeft > minLeft)) {
    return widths;
  }

  const left = Math.min(maxLeft, Math.max(minLeft, leftWidth));
  return divider === 0 ? [left, shared - left, inspector] : [requests, left, shared - left];
}

// Anything can be in localStorage, including what an older version put there.
export function parsePaneWeights(stored: string | null): PaneWeights | undefined {
  if (stored === null) {
    return undefined;
  }
  let value: unknown;
  try {
    value = JSON.parse(stored);
  } catch {
    return undefined;
  }
  const valid =
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((weight) => typeof weight === "number" && Number.isFinite(weight) && weight > 0);
  return valid ? (value as unknown as PaneWeights) : undefined;
}
