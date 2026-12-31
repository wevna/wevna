import type { RedisClientLike, RedisReporter } from "./redis-instrumentation.js";

type AnyFunction = (this: unknown, ...args: unknown[]) => unknown;
type Target = Record<string, unknown>;

// What createClient() from the `redis` package hands out is not the object
// that runs its commands. In v5 and later it is a thin object whose prototype
// is the real client, reachable as `_self`; replacing sendCommand on the thin
// one is silently ignored by every command method.
//
// v4 has no `_self`, and is recognised by the two methods only it has.
export function nodeRedisTarget(client: object): Target | undefined {
  const candidate = client as Target;
  if (typeof candidate._self === "object" && candidate._self !== null) {
    return candidate._self as Target;
  }
  if (
    typeof candidate.commandsExecutor === "function" &&
    typeof candidate.multiExecutor === "function"
  ) {
    return candidate;
  }
  return undefined;
}

// Observes a client from the `redis` package (node-redis), v4 to v6.
export function instrumentNodeRedis(client: Target, report: RedisReporter): void {
  // Every command method ends up here in v5+, as does sendCommand() called
  // directly in any version. The first argument is [name, ...values]: only the
  // name is ever read.
  observe(client, "sendCommand", report, ([args]) =>
    Array.isArray(args) ? { command: String(args[0]).toLowerCase() } : undefined,
  );

  // A transaction or pipeline skips sendCommand and goes out as one batch, so
  // it is reported as one operation with its size, rather than as commands
  // with made-up individual timings.
  observe(client, "_executeMulti", report, ([commands]) => batch("multi", commands));
  observe(client, "_executePipeline", report, ([commands]) => batch("pipeline", commands));
  observe(client, "multiExecutor", report, ([commands, , chainId]) =>
    batch(chainId === undefined ? "pipeline" : "multi", commands),
  );

  if (typeof client.commandsExecutor === "function") {
    instrumentV4Commands(client, report);
  }
}

// A client pool (v5+) runs everything through execute(), which lends out one of
// its clients. Each client is instrumented the first time it is lent, so
// clients the pool opens later are covered too.
export function watchPool(pool: Target, instrument: (client: RedisClientLike) => void): void {
  const execute = pool.execute as AnyFunction;
  pool.execute = function (this: unknown, task: (client: RedisClientLike) => unknown): unknown {
    return execute.call(this, (client: RedisClientLike) => {
      instrument(client);
      return task(client);
    });
  };
}

// v4 captured its executor in a closure when it built the command methods, so
// there is no shared function to wrap: each method has to be wrapped on the
// instance. They all exist twice, as `HSET` and `hSet`.
function instrumentV4Commands(client: Target, report: RedisReporter): void {
  const names = new Set<string>();
  for (
    let proto = Object.getPrototypeOf(client);
    proto && proto !== Object.prototype;
    proto = Object.getPrototypeOf(proto)
  ) {
    for (const name of Object.keys(proto)) {
      names.add(name);
    }
  }
  const upperCase = new Set([...names].filter((name) => /^[A-Z][A-Z0-9_]*$/.test(name)));
  const collapsed = new Set([...upperCase].map((name) => name.replaceAll("_", "")));
  for (const name of names) {
    if (upperCase.has(name) || collapsed.has(name.toUpperCase())) {
      const command = name.toLowerCase().split("_")[0] ?? "";
      observe(client, name, report, () => ({ command }));
    }
  }
}

function batch(command: string, commands: unknown): Record<string, unknown> {
  return { command, ...(Array.isArray(commands) ? { commandCount: commands.length } : {}) };
}

// Replaces one method with one that calls it and watches the promise it
// returns. `this` is passed through because v5+ reads per-call options from
// whichever derived client the method was called on.
function observe(
  client: Target,
  method: string,
  report: RedisReporter,
  describe: (args: unknown[]) => Record<string, unknown> | undefined,
): void {
  const original = client[method];
  if (typeof original !== "function") {
    return;
  }
  client[method] = function (this: unknown, ...args: unknown[]): unknown {
    const attributes = describe(args);
    const settle = attributes && report(attributes);
    const result = (original as AnyFunction).apply(this, args);
    return settle && result instanceof Promise ? settleWith(result, settle) : result;
  };
}

// Reports a promise's outcome and passes it on. The caller has to be given the
// returned promise, not the original: listening to a promise counts as handling
// it, so a failure the application forgot to handle would no longer be reported
// by Node.
function settleWith(
  promise: Promise<unknown>,
  settle: (error?: unknown) => void,
): Promise<unknown> {
  return promise.then(
    (value) => {
      settle();
      return value;
    },
    (error: unknown) => {
      settle(error);
      throw error;
    },
  );
}
