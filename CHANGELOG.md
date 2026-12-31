# Changelog

All notable changes to Wevna are documented here. This project follows
[semver](https://semver.org/); see [STABILITY.md](STABILITY.md) for exactly
what each version number covers.

## Unreleased — `@wevna/sdk`

### Security

- **Redis arguments could be recorded in an error.** Redis quotes the first
  arguments of a command it does not know in its error message, and the message
  was recorded. That part is now removed from command
  events and captured exceptions, in the Node and the Python SDK.
- **A web page you visit could read the dashboard's event stream.** Browsers
  do not apply the same-origin policy to WebSockets, so any site could open
  `ws://localhost:4123/ws` and receive every SQL query, request and log line
  Wevna captured (cross-site WebSocket hijacking), and a page that rebinds its
  own hostname to `127.0.0.1` could reach every route the same way (DNS
  rebinding). The server now refuses a foreign `Host` on every route and a
  foreign `Origin` on the WebSocket. Non-browser clients (which send no
  `Origin`) and the dashboard itself are unaffected. Binding to
  `0.0.0.0`/`::` is treated as an explicit decision to be reachable and allows
  any host. **Affects every published `@wevna/sdk` version before this one.**

- **Secrets in incoming URLs are hidden.** `http.request` events recorded the
  query string as it arrived, so password-reset tokens and signed-URL
  signatures reached the live stream and recording files. Values of parameters
  that look sensitive are now replaced with `[redacted]`, by the same rules
  `@wevna/plugin-fetch` uses for outgoing requests. Your handlers still see the
  original URL.

### Added

- **Logs from NestJS's logger**: `wevna.instrumentNestLogger(logger)`. It writes
  to the terminal directly, so until now none of its lines were captured.
- **Start Wevna without changing your code:**
  `node --import @wevna/sdk/register app.js`. `WEVNA_PORT`, `WEVNA_HOST` and
  `WEVNA_RECORD` configure it. Requests, console output and exceptions are
  captured; a database client still has to be handed over with
  `instrumentPg()` and the like. If Wevna can't start, your app runs without it.
- **`npx @wevna/sdk open session.jsonl`** opens a recording in the dashboard.
- **The official `redis` package.** `wevna.instrumentRedis()` now takes a client
  from `redis` (v4, v5 and v6), or a client pool, as well as one from `ioredis`.
  Before, it recorded nothing for one. A transaction or pipeline is recorded as one `multi` or
  `pipeline` operation with its size. `new Redis(url)` from `ioredis` also
  type-checks now.
- **`@wevna/plugin-fetch` sees axios, got and anything else on `node:http`.** It
  only saw the global `fetch`. Same events, same URL redaction, same
  `ignoreHosts`; nothing to change in your code.
- **`console.info`, `warn`, `error` and `debug` are captured**, each as its own
  kind (`console.error`, …). Only `console.log` was. Wevna's own `[wevna]`
  messages are left out.
- **Logs from pino and winston**, as `log.record` events under the request that
  wrote them. pino 9.10+ (and so Fastify's own logger) needs no setup; for
  winston, call `wevna.instrumentWinston(logger)`. Only the message, level,
  logger name and an error's type and message are recorded, never other fields.
- **Background jobs.** Wrap a BullMQ or Bull processor with
  `wevna.wrapJobProcessor()`, or run anything else with `wevna.runJob(name, fn)`,
  and each job gets a row beside your requests: what it did, how long it took,
  and whether it completed, failed or was postponed. Payloads and results are
  never recorded. `examples/bullmq` is now a worker you can run.
- **Hono and Koa.** `wevnaHonoEnrichment(matchedRoutes)` and
  `wevnaKoaEnrichment` add the route pattern to each request and capture what
  your handlers throw. An answer sent by throwing, such as a 401, is not
  recorded as an exception.
- **Filter the request list** by method, route or status, or to only the failed
  or slow ones. `J`/`K` move through what is listed.
- **`@wevna/plugin-mysql`** (`0.1.0`) — MySQL / MariaDB queries through
  `mysql2/promise`, as `sql.query` events, so N+1 detection and SQL timing
  work unchanged. Parameter values are never read.
- **`@wevna/plugin-mongodb` and `@wevna/plugin-prisma`** (`0.1.0`) — MongoDB
  commands (via the driver's command monitoring) and Prisma Client operations
  (via a client extension), as `mongodb.command` / `prisma.query` events.
  Neither records filters, arguments or values.
- **A `database` event category** for datastores that are neither SQL nor
  Redis: its own colour, a Database filter on the session timeline, a
  Database Operations stat, inclusion in the Multiple Database Calls insight,
  and a Repeated Database Operation insight (the N+1 shape, on
  `collection.operation`).
- **Keyboard shortcuts** in the dashboard — `J`/`K` between requests, `/` to
  search, `T` theme, `P` pause, `Esc` to clear — a `?` help overlay, and a
  **command palette** (`Ctrl/⌘ K`) to jump to any request or run an action. A
  shortcut never claims a modifier chord or a key typed into a text field, and
  an open overlay owns the keyboard.
- **Compare two requests** — a Compare tab in the request inspector sets a
  request against another call to the same endpoint and lists the time spent in
  each category, plus the queries, commands and outgoing calls that only one of
  them made or that took longer.
- **Resizable panes** — drag the lines between the request list, the timeline
  and the inspector, or focus one and use the arrow keys. The layout is
  remembered; double-click a line to reset it.
- **Endpoint ranking** — a cross-request view that ranks every endpoint in the
  session by latency and error rate, rather than showing one request at a time.
- **Replay bookmarks** — mark a point in a recording with the Bookmark button
  or `B`, name it, and jump back to it from the list or the command palette.
  Marks also show on the seek slider. They are kept in the browser, per
  recording; the recording file is not changed.
- **Virtualized event list** — with more than 200 events, All Events renders
  only the rows near the viewport, so a full session (10,000 events) stays
  quick to scroll and update.
- **Error boundary** — a plugin emitting an unexpected event shape now shows a
  message in the dashboard instead of unmounting the whole UI.

### Fixed

- An application that loads the SDK with both `import` and `require` gets one
  Wevna, not two that compete for the port.
- **`require("@wevna/sdk")` works.** It failed with
  `ERR_PACKAGE_PATH_NOT_EXPORTED` in every CommonJS project, which includes a
  default NestJS one. The plugins and `@wevna/protocol` can be loaded with
  `require` now too. **Affects every published version before this one.**
- `app.useGlobalInterceptors(new WevnaNestInterceptor())` compiles. TypeScript
  rejected it, although it worked when run.
- **A failed `ioredis` command that nobody handled was hidden** once the client
  was instrumented. Node now reports it as an unhandled rejection again, exactly
  as it does without Wevna.
- An `ioredis` command sent before the connection was ready, or sent again after
  the connection dropped, was recorded twice.
- The route stays readable in the request list when the pane is narrow.
- **Routes in a mounted Express router were recorded without their mount point.**
  With `app.use("/users", users)`, a request for `/users` was recorded as `/`, so
  different routers' endpoints were mixed together in the endpoint ranking. The
  route and the URL are now complete.
- `@wevna/plugin-mysql` captures queries on connections from
  `pool.getConnection()`. Queries inside a transaction used to be missing.
- `@wevna/plugin-mongodb` reports a rejected write (a duplicate key, a failed
  validation) as an error. MongoDB answers these with `ok: 1`, so they used to
  look like successes.
- Inspector stat grid keeps each label next to its own value; the timeline
  axis no longer overlaps its last two tick labels on narrow tracks. ([#54](https://github.com/wevna/wevna/issues/54))
- The "dashboard assets not found" warning is now actually printed (it was
  routed to a disabled logger), so a missing bundle no longer fails silently.
- `startServer().url` prints `localhost` when bound to `0.0.0.0`/`::`.
- `@wevna/plugin-fetch` reports its real version to `wevna.plugins`.
- URL sanitizing no longer redacts `?author=…` (`auth` is now matched as a
  whole word, not a substring).

## Unreleased — Python SDK (`wevna`, alpha)

### Added — Phase 2: databases and outgoing HTTP

- **PyMongo.** Pass `WevnaCommandListener()` to `MongoClient` or
  `AsyncMongoClient` to see each command's operation, collection, duration and
  error name. Filters, documents and results are never recorded, and a rejected
  write such as a duplicate key is reported as an error.
- **SQLAlchemy** (`wevna.sqlalchemy.instrument`) — sync and async engines, ORM
  and Core alike, via SQLAlchemy's own event system rather than by wrapping
  anything. Records statement text, duration and row count; never the bound
  parameters.
- **redis-py** (`wevna.redis.instrument`) — sync and async clients. Records the
  command name and duration only. Pipelines are a documented gap.
- **Outgoing HTTP** (`wevna.httpx.instrument`) — `httpx`, sync and async, with
  `ignore_hosts`. Records method, sanitized URL, status and duration; never
  headers or bodies.
- **Shared URL-redaction fixtures.** `sanitize_url` is a port of the Node
  plugin's, and both languages now assert against a fixture generated from the
  TypeScript — so redaction cannot diverge by language without a suite going
  red.
- Each integration is an optional extra: `pip install "wevna[sqlalchemy,redis,httpx]"`.

### Fixed — Phase 2

- `wevna.start()` returns at once and says so when its port is taken, as it is
  for the second worker of `gunicorn -w 2`. It used to hold up the worker for
  over 5 seconds and then print "Wevna running".
- A record logged with `exc_info=False` is captured. It was dropped, with a
  traceback on stderr, because `False` was treated as an exception.
- The analyzer counts `log.record` as log output. Python requests previously
  reported "Console Events 0" regardless of how much they logged, and log output
  was missing from the category breakdown. The insight label is now "log output"
  rather than "console output", which was wrong for half the users.


Wevna now runs on Python. `python/wevna` is at `0.1.0`, not published to PyPI,
and its API is not covered by [STABILITY.md](STABILITY.md) — but its *protocol*
is: a Python-produced event stream is held to the same schema and conformance
fixtures as a Node-produced one, so both languages feed the same dashboard and
write the same recording format.

### Added

- **ASGI middleware** (`wevna.asgi.WevnaMiddleware`) — HTTP capture for
  FastAPI, Starlette and anything ASGI. Written against raw ASGI, so it wraps a
  callable rather than patching a global.
- **Per-request correlation** via `contextvars`, the direct equivalent of the
  Node SDK's `AsyncLocalStorage`. Handlers pass nothing.
- **`logging` capture** — message, level, logger name and exceptions. Attached
  as a handler, so an application's own formatters and levels are untouched.
- **The dashboard, served from Python** — the same React bundle the Node SDK
  ships, copied into the wheel at build time and served on its own thread.
- **A runnable FastAPI example** with a deliberate N+1 in it, needing no
  database or containers. Every integration in it is the real one; only the
  server on the other end is substituted.
- **`packages/protocol/schema/`** — the protocol as JSON Schema, plus
  `fixtures/` holding the cases every implementation must accept and reject.
  Both SDKs' test suites read the same files, which is what stops them
  drifting.

### Fixed

- The dashboard now summarizes `log.record` events, so Python log output is
  readable in the event list and matched by free-text search. It previously
  rendered as blank rows.

## 1.1.2 — `@wevna/sdk`

### Fixed

- **Repeated-query detection no longer collapses Postgres quoted
  identifiers.** `normalizeSqlShape` treated a double-quoted run as a string
  literal, so `select * from "Users" where "orgId" = $1` and
  `select * from "Orders" where "orgId" = $1` both became
  `select * from ? where ? = ?` — two tables reported as one repeated query,
  with a signature too generic to act on. Mixed-case identifiers are the
  default for Prisma, TypeORM and Sequelize, so this was the common case.
  Values are still replaced; only identifiers survive. ([#43](https://github.com/wevna/wevna/issues/43))

### Added

- **A runnable example.** `examples/express` is now a real app — an N+1, a
  Redis lookup, console logs, an outgoing `fetch`, and a route that throws —
  runnable with no database or containers installed.

## 1.1.1 — `@wevna/sdk`

No code changes. Publishes the rewritten README so the npm landing page shows
the dashboard rather than describing it — npm only refreshes a package's
readme on publish, and the rewrite landed after `1.1.0` went out.

## 1.1.0 — `@wevna/sdk`

A redesigned dashboard. `@wevna/protocol` and `@wevna/plugin-fetch` are
unchanged and stay at `1.0.0` — the UI is compiled into the SDK at build
time, so it is the only package whose contents moved.

### Added

- **Session timeline** — every request in the session on one shared time
  axis, so you can see how requests overlap rather than only what happened
  inside one of them.
- **Design system** — a token layer (`design-system.css`) behind the whole
  UI, and Archivo as the interface typeface.
- **Theme toggle** — light and dark, with the choice remembered.
- **Tabbed request inspector** — Overview, Attributes and Performance,
  instead of one long scrolling column.
- **Kind filters** on both timelines — All, SQL, Redis, Errors.

### Changed

- Failed requests are now visually distinct in the request list and on both
  timelines, rather than differing only by status code text.

### Note on provenance

This is the first release published through npm's trusted publishing
(OIDC), so it carries a provenance attestation. `1.0.0` does not: it was
published before the trusted publisher existed, and pnpm fell back to a
token without failing the build. See the comment in `release.yml`.

## 1.0.0

First stable release. `PROTOCOL_VERSION` and `PLUGIN_API_VERSION` are frozen
at `1` for the 1.x line.

> **The SDK publishes as `@wevna/sdk`, not `wevna`.** npm's automated
> similar-name check rejects `wevna` as too close to the existing `levn` and
> `lerna`, so the flagship package is scoped like the other two. Only the
> package name changed — the import binding is still `wevna`:
>
> ```ts
> import { wevna } from "@wevna/sdk";
> ```

### Added

- **Plugin SDK** — `wevna.use()`, a versioned plugin api, lifecycle tied to the
  runtime's, declarative capability discovery via `wevna.plugins`, and fault
  isolation so a failing plugin cannot take down the application observing it.
- **`@wevna/plugin-fetch`** — outgoing HTTP capture, correlated to the request
  that triggered it, with credentials stripped from recorded URLs.
- **Execution graph** — a real dependency DAG derived from interval
  containment, rendered flame-chart style with proportional bars.
- **Time attribution** — per-category answer to "where did this request's time
  go", instead of a duration alone.
- **Repeated-operation detection** — the same query shape run N times in one
  request, normalized so interpolated literals still group: the observable
  signature of an N+1.
- **`@wevna/protocol` is now published**, so plugin authors and anything
  reading a recording file can depend on the event shapes directly.
- `WevnaStartOptions`, `STABILITY.md`, and this changelog.
- A release workflow that publishes on a pushed `v*.*.*` tag, running the full
  build/check/test/lint gate first and attaching npm provenance.

### Changed

- **`wevna.start()` accepts a narrower options type.** It previously accepted
  `@wevna/server`'s `StartServerOptions`, which also carried `eventSource` and
  `session` — internal wiring that, if passed, would silently detach the
  dashboard from the runtime's event bus. It now takes `WevnaStartOptions`:
  `port`, `host`, `dashboardDir`. Anyone passing only those is unaffected.
- Built-in PostgreSQL and Redis instrumentation are now implemented as
  plugins, so they appear in `wevna.plugins` and their events carry
  `source: "wevna:pg"` / `"wevna:redis"`. `instrumentPg()` and
  `instrumentRedis()` are unchanged for callers.
- Request construction, timelines and replay snapshots moved into the
  internal intelligence layer, so the dashboard no longer owns what a request
  *is*. No public API change.
- Replay distinguishes `finished` (playback ran to the end) from `paused`
  (something stopped it). `PlaybackState` gained a third value.

### Fixed

- A CI-affecting build race: `build` and `check` shared one `tsbuildinfo`
  while `tsup` wiped `dist/` between them, and the loser left a partial set of
  declaration files that turbo then cached as a success.
- `CapturedEvent` gained an optional `source`, recording which plugin produced
  an event. Built-in always-on producers omit it, so existing recordings stay
  byte-identical.
- Published type declarations no longer reference internal packages, so
  `wevna`'s types resolve standalone.
- A React duplicate-key warning in the performance panel once more than one
  insight of a type could fire.
- Test declaration files are no longer included in published tarballs.
- **Unbounded dashboard memory growth.** Both the event and request stores grew
  for as long as the dashboard stayed open. They now retain the most recent
  10,000 events and 1,000 requests, oldest evicted first. Requests are capped
  too because a request holds references to its own events, so capping the
  event list alone would not have released them.
- **Quadratic event ingestion.** Every append copied the entire event history,
  making a session O(n²) — the dashboard got slower exactly when traffic picked
  up. Appends are now amortized O(1), with the immutable snapshot React needs
  rebuilt once per read after a change instead of once per event.

### Removed

- `@wevna/shared` — an unreferenced placeholder exporting a `noop()`.

### Publishing

Wevna was previously unpublishable: every package was marked `private: true`,
so the documented `npm install` could not work. The three public
packages are now published, at `1.0.0`, from CI on a version tag.
