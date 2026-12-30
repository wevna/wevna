import type { AnalyzableRequest } from "./analyzable-request.js";
import { attributeRequestTime } from "./attribute-time.js";
import { detectRepeatedOperations, type RepeatedOperation } from "./detect-repetition.js";
import type { EventCategory } from "./event-category.js";

export interface CategoryComparison {
  category: EventCategory;
  baselineMs: number;
  currentMs: number;
  deltaMs: number;
}

export interface OperationComparison {
  kind: string;
  // The same normalized signature repetition detection uses, with the same limit:
  // a value MySQL allows in double quotes is not recognized as one, so such
  // queries only line up when the values are equal.
  signature: string;
  baselineCount: number;
  currentCount: number;
  baselineMs: number;
  currentMs: number;
  deltaMs: number;
}

export interface RequestComparison {
  // Undefined when either request is still running: there is no difference to
  // state yet, and 0 would claim there was none.
  durationDeltaMs: number | undefined;
  // Largest change first, in either direction. Includes unchanged categories.
  categories: readonly CategoryComparison[];
  // Only what differs in count or time, largest change first.
  operations: readonly OperationComparison[];
}

// Outgoing calls, grouped by method and address without the query string. Not
// part of repetition detection, where a repeated call to one address is often
// deliberate, but "this request called the payments API and the other did not"
// is exactly what a comparison is for.
function outgoingCalls(request: AnalyzableRequest): readonly RepeatedOperation[] {
  const groups = new Map<string, RepeatedOperation>();
  for (const entry of request.timeline) {
    if (entry.kind !== "http.client") {
      continue;
    }
    const { method, url } = entry.event.payload.attributes;
    if (typeof url !== "string" || url.length === 0) {
      continue;
    }
    const address = url.replace(/[?#].*$/s, "");
    const signature = typeof method === "string" ? `${method} ${address}` : address;
    const existing = groups.get(signature);
    if (existing) {
      existing.count += 1;
      existing.totalDurationMs += entry.durationMs ?? 0;
    } else {
      groups.set(signature, {
        kind: entry.kind,
        signature,
        count: 1,
        totalDurationMs: entry.durationMs ?? 0,
      });
    }
  }
  return [...groups.values()];
}

function compareOperations(
  baseline: AnalyzableRequest,
  current: AnalyzableRequest,
): readonly OperationComparison[] {
  const byKey = new Map<string, OperationComparison>();

  const add = (request: AnalyzableRequest, side: "baseline" | "current"): void => {
    // A minimum of 1 asks for every operation, not only the repeated ones.
    for (const group of [...detectRepeatedOperations(request, 1), ...outgoingCalls(request)]) {
      const key = JSON.stringify([group.kind, group.signature]);
      const row = byKey.get(key) ?? {
        kind: group.kind,
        signature: group.signature,
        baselineCount: 0,
        currentCount: 0,
        baselineMs: 0,
        currentMs: 0,
        deltaMs: 0,
      };
      row[`${side}Count`] = group.count;
      row[`${side}Ms`] = group.totalDurationMs;
      row.deltaMs = row.currentMs - row.baselineMs;
      byKey.set(key, row);
    }
  };
  add(baseline, "baseline");
  add(current, "current");

  return [...byKey.values()]
    .filter((row) => row.deltaMs !== 0 || row.baselineCount !== row.currentCount)
    .sort(
      (a, b) =>
        Math.abs(b.deltaMs) - Math.abs(a.deltaMs) ||
        a.kind.localeCompare(b.kind) ||
        a.signature.localeCompare(b.signature),
    );
}

// Answers "why was this call slow when the last one was not": what one request
// did that another did not, and which operations took longer.
//
// Compares any two requests. Whether they are worth comparing, usually because
// they hit the same endpoint, is for the caller to decide.
//
// Reports differences, not causes. Two calls to one endpoint never take exactly
// the same time, so every operation carries some difference, and the ordering
// is what separates the 400ms one from the noise.
export function compareRequests(
  baseline: AnalyzableRequest,
  current: AnalyzableRequest,
): RequestComparison {
  const baselineTime = new Map(
    attributeRequestTime(baseline).map((item) => [item.category, item.totalDurationMs]),
  );
  const currentTime = new Map(
    attributeRequestTime(current).map((item) => [item.category, item.totalDurationMs]),
  );

  const categories = [...new Set([...baselineTime.keys(), ...currentTime.keys()])]
    .map((category) => {
      const baselineMs = baselineTime.get(category) ?? 0;
      const currentMs = currentTime.get(category) ?? 0;
      return { category, baselineMs, currentMs, deltaMs: currentMs - baselineMs };
    })
    .sort(
      (a, b) => Math.abs(b.deltaMs) - Math.abs(a.deltaMs) || a.category.localeCompare(b.category),
    );

  return {
    durationDeltaMs:
      baseline.durationMs !== undefined && current.durationMs !== undefined
        ? current.durationMs - baseline.durationMs
        : undefined,
    categories,
    operations: compareOperations(baseline, current),
  };
}
