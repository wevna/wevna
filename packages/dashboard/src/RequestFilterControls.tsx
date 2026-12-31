import type { RequestFilter, RequestShow } from "./request-filter.ts";

const OPTIONS: readonly { value: RequestShow; label: string }[] = [
  { value: "all", label: "All" },
  { value: "errors", label: "Errors" },
  { value: "slow", label: "Slow" },
];

export interface RequestFilterControlsProps {
  filter: RequestFilter;
  onChange: (filter: RequestFilter) => void;
}

export function RequestFilterControls({ filter, onChange }: RequestFilterControlsProps) {
  return (
    <div className="request-filter">
      <input
        type="search"
        className="input"
        placeholder="Method, route or status"
        aria-label="Filter requests"
        value={filter.query}
        onChange={(event) => onChange({ ...filter, query: event.target.value })}
      />
      <fieldset className="seg">
        <legend className="visually-hidden">Which requests to list</legend>
        {OPTIONS.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            className="seg-opt"
            data-active={filter.show === value}
            aria-pressed={filter.show === value}
            onClick={() => onChange({ ...filter, show: value })}
          >
            {label}
          </button>
        ))}
      </fieldset>
    </div>
  );
}
