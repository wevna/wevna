import { useCallback, useState } from "react";
import {
  DEFAULT_PANE_WEIGHTS,
  type DividerIndex,
  moveDivider,
  type PaneWeights,
  parsePaneWeights,
} from "./pane-widths.ts";

const STORAGE_KEY = "wevna:panes";

export interface UsePaneWidthsResult {
  weights: PaneWeights;
  move: (divider: DividerIndex, leftWidth: number, sharedWidth: number) => void;
  reset: () => void;
}

// Remembered across visits, like the theme. Nothing is stored until a divider
// is moved, so a later change to the default layout still reaches everyone who
// never touched it.
export function usePaneWidths(): UsePaneWidthsResult {
  const [weights, setWeights] = useState<PaneWeights>(
    () => parsePaneWeights(localStorage.getItem(STORAGE_KEY)) ?? DEFAULT_PANE_WEIGHTS,
  );

  const move = useCallback((divider: DividerIndex, leftWidth: number, sharedWidth: number) => {
    setWeights((current) => {
      const next = moveDivider(current, divider, leftWidth, sharedWidth);
      if (next !== current) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      }
      return next;
    });
  }, []);

  const reset = useCallback(() => {
    localStorage.removeItem(STORAGE_KEY);
    setWeights(DEFAULT_PANE_WEIGHTS);
  }, []);

  return { weights, move, reset };
}
