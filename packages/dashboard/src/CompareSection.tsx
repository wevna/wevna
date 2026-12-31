import { compareRequests, type RequestModel } from "@wevna/intelligence";
import { useMemo, useState } from "react";
import { formatDelta, formatRequestDuration, formatResult } from "./request-format.ts";

export interface CompareSectionProps {
  request: RequestModel;
  // Every request in the session, in the order they arrived.
  requests: readonly RequestModel[];
}

function candidateLabel(request: RequestModel): string {
  const time = new Date(request.startedAt).toLocaleTimeString();
  return `${time} · ${formatResult(request)} · ${formatRequestDuration(request.durationMs)}`;
}

// When no framework reports a route, the route is the URL as it was requested.
// `/orders?page=1` and `/orders?page=2` are still the same endpoint.
function pathOf(route: string | undefined): string | undefined {
  return route?.replace(/\?.*$/s, "");
}

// Compares the selected request with another call to the same endpoint. Limited
// to the same endpoint because that is the question people have ("why was this
// one slow?"), and a list of every request in the session would bury the few
// that can answer it.
//
// The comparison itself lives in @wevna/intelligence; this only renders it.
export function CompareSection({ request, requests }: CompareSectionProps) {
  const [chosenId, setChosenId] = useState<string>();

  const candidates = useMemo(
    () =>
      requests.filter(
        (other) =>
          other.id !== request.id &&
          other.status === "complete" &&
          other.route !== undefined &&
          pathOf(other.route) === pathOf(request.route) &&
          other.method === request.method,
      ),
    [requests, request],
  );

  // Falls back to the most recent earlier call: "what changed since last
  // time". A choice that no longer applies, because another endpoint was
  // selected or the request was cleared, simply stops matching.
  const baseline =
    candidates.find((candidate) => candidate.id === chosenId) ??
    candidates.filter((candidate) => candidate.startedAt <= request.startedAt).at(-1) ??
    candidates[0];

  const comparison = useMemo(
    () => (baseline ? compareRequests(baseline, request) : undefined),
    [baseline, request],
  );

  if (!baseline || !comparison) {
    return (
      <p className="compare-section__empty">
        No other completed request to this endpoint yet. Call it again to compare the two.
      </p>
    );
  }

  return (
    <div className="compare-section">
      <label className="compare-section__picker">
        <span>Compare with</span>
        <select value={baseline.id} onChange={(event) => setChosenId(event.target.value)}>
          {candidates.map((candidate) => (
            <option key={candidate.id} value={candidate.id}>
              {candidateLabel(candidate)}
            </option>
          ))}
        </select>
      </label>

      <div className="compare-table__scroll">
        <table className="compare-table">
          <caption>Time</caption>
          <thead>
            <tr>
              <th scope="col">Where</th>
              <th scope="col">Other</th>
              <th scope="col">This</th>
              <th scope="col">Change</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Whole request</th>
              <td>{formatRequestDuration(baseline.durationMs)}</td>
              <td>{formatRequestDuration(request.durationMs)}</td>
              <td>{formatDelta(comparison.durationDeltaMs)}</td>
            </tr>
            {comparison.categories.map((row) => (
              <tr key={row.category}>
                <th scope="row">{row.category}</th>
                <td>{formatRequestDuration(row.baselineMs)}</td>
                <td>{formatRequestDuration(row.currentMs)}</td>
                <td>{formatDelta(row.deltaMs)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {comparison.operations.length === 0 ? (
        <p className="compare-section__empty">Both requests performed the same operations.</p>
      ) : (
        <div className="compare-table__scroll">
          <table className="compare-table">
            <caption>Operations, largest change first</caption>
            <thead>
              <tr>
                <th scope="col">Operation</th>
                <th scope="col">Other</th>
                <th scope="col">This</th>
                <th scope="col">Change</th>
              </tr>
            </thead>
            <tbody>
              {comparison.operations.map((row) => (
                <tr key={`${row.kind} ${row.signature}`}>
                  <th scope="row" className="compare-table__operation">
                    <span className="compare-table__kind">{row.kind}</span> {row.signature}
                  </th>
                  <td>{row.baselineCount === 0 ? "not run" : `${row.baselineCount}×`}</td>
                  <td>{row.currentCount === 0 ? "not run" : `${row.currentCount}×`}</td>
                  <td>{formatDelta(row.deltaMs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
