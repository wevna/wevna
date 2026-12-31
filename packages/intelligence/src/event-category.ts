// This package's own event-kind classification — deliberately separate
// from the dashboard's event-kind-category.ts (a presentation concern:
// which CSS treatment a kind gets) rather than shared across the package
// boundary this package isn't allowed to cross. "console" is its own
// category here (unlike the dashboard's, which folds it into "other")
// because the analyzer reports an explicit console event count as one of
// its metrics, so it needs its own bucket in the same breakdown every
// other category goes through.
//
// The "console" category covers log output from any producer, not just
// console.log: the Node SDK emits "console.log" and the Python SDK emits
// "log.record", which are the same idea named for the mechanism each
// language actually uses. Both map here so a Python request reports a log
// count rather than always reporting zero.
// "httpClient" (outgoing requests this application made) is deliberately
// separate from "http" (the incoming request being served). They are not
// variations on one thing: http.request's duration *contains* the whole
// request, while an http.client call is one operation inside it. Summing
// both into one bucket would make categoryBreakdown's http total exceed the
// request's own duration, which is nonsense rather than merely imprecise.
//
// This is also why "http" cannot simply be prefix-matched anymore — see the
// ordering note below.
export type EventCategory =
  | "http"
  | "job"
  | "httpClient"
  | "sql"
  | "redis"
  | "database"
  | "exception"
  | "console"
  | "other";

// Scanned in order, first match wins, so more specific prefixes must come
// before the general ones they'd otherwise be swallowed by: "http.client."
// and the exact "http.client" both have to be tested before "http.".
const PREFIX_CATEGORIES: readonly (readonly [prefix: string, category: EventCategory])[] = [
  ["http.client", "httpClient"],
  ["http.", "http"],
  ["job.", "job"],
  ["sql.", "sql"],
  ["redis.", "redis"],
  // Datastores that are not SQL or Redis: MongoDB, and ORMs whose operations
  // are model-level rather than a query string (Prisma).
  ["mongodb.", "database"],
  ["prisma.", "database"],
  ["exception.", "exception"],
  ["console.", "console"],
  ["log.", "console"],
];

export function categorizeEvent(kind: string): EventCategory {
  for (const [prefix, category] of PREFIX_CATEGORIES) {
    if (kind.startsWith(prefix)) {
      return category;
    }
  }
  return "other";
}

// The kinds that stand for a whole unit of work rather than something done
// inside one: they carry its total duration, and everything else in the same
// correlation happened within it.
const CONTAINER_KINDS: ReadonlySet<string> = new Set(["http.request", "job.run"]);

export function isContainerKind(kind: string): boolean {
  return CONTAINER_KINDS.has(kind);
}
