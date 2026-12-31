import { AsyncLocalStorage } from "node:async_hooks";
import { performance } from "node:perf_hooks";
import { describeInstrumentationError } from "./instrumentation-error.js";
import { instrumentNodeRedis, nodeRedisTarget, watchPool } from "./node-redis-instrumentation.js";
import type { PluginEvent } from "./plugin.js";

// Emits PluginEvent, not CapturedEvent — see pg-instrumentation.ts for why.
export type PublishPluginEvent = (event: PluginEvent) => void;

// Structural, not ioredis's Command class: only the fields this needs. Every ioredis convenience method (get, set, expire, ...)
// ultimately constructs one of these and calls sendCommand() with it, so
// wrapping sendCommand is a single choke point that covers all of them.
export interface RedisCommandLike {
  name?: unknown;
  promise?: Promise<unknown>;
  resolve?: (value: unknown) => void;
  reject?: (error: Error) => void;
}

// Method syntax, not a function-typed property, on purpose. With a property the
// parameter is compared contravariantly, and a real ioredis client is rejected:
// its sendCommand takes its own Command class, which has many members this
// structural stand-in does not. A method's parameters are compared bivariantly,
// so a real `new Redis(url)` type-checks, which is the documented usage.
export interface RedisSendCommandLike {
  sendCommand(command: RedisCommandLike, ...rest: unknown[]): unknown;
}

// Any client instrumentRedis() takes: ioredis, or `redis` (node-redis). The two
// disagree about sendCommand's parameters, so all that is asked is that it exists.
export interface RedisClientLike {
  sendCommand(...args: never[]): unknown;
}

// Starts timing one operation. Call the result once it settles, with the error
// if there was one.
export type RedisReporter = (attributes: Record<string, unknown>) => (error?: unknown) => void;

// Wevna's Redis producer. For ioredis it wraps sendCommand() (for the `redis`
// package, see node-redis-instrumentation.ts) so every command still
// behaves exactly as before, but also publishes a redis.command event once
// it settles (see watch() below).
//
// Deliberately never records command arguments or results — only the
// command *name* (e.g. "get", "set"), timing, and — when the command
// rejects — a description of the failure (see instrumentation-error.ts).
// Redis commands routinely carry the values themselves as plain arguments
// (SET password s3cr3t), unlike parameterized SQL, so there's no safe
// subset of args to keep; the full payload is never captured, per spec.
export class RedisInstrumentation {
  readonly #publish: PublishPluginEvent;
  #wrapped = new WeakSet<object>();

  constructor(publish: PublishPluginEvent) {
    this.#publish = publish;
  }

  instrument(redisClient: RedisClientLike): void {
    const nodeRedis = nodeRedisTarget(redisClient);
    const identity = nodeRedis ?? redisClient;
    if (this.#wrapped.has(identity)) {
      return;
    }
    this.#wrapped.add(identity);

    if (nodeRedis) {
      if (typeof nodeRedis.execute === "function") {
        watchPool(nodeRedis, (client) => this.instrument(client));
      } else {
        instrumentNodeRedis(nodeRedis, this.#report);
      }
      return;
    }

    const client = redisClient as RedisSendCommandLike;

    const originalSendCommand = client.sendCommand.bind(client);

    // ioredis sends a command again if it was waiting for a connection, or if
    // the connection dropped before the answer. It is still one command.
    const seen = new WeakSet<RedisCommandLike>();
    client.sendCommand = (command: RedisCommandLike, ...rest: unknown[]): unknown => {
      if (command && !seen.has(command)) {
        seen.add(command);
        watch(command, this.#report);
      }
      return originalSendCommand(command, ...rest);
    };
  }

  readonly #report: RedisReporter = (attributes) => {
    const startedAt = performance.now();
    return (error) => {
      this.#publish({
        kind: "redis.command",
        attributes: {
          ...attributes,
          durationMs: performance.now() - startedAt,
          ...(error !== undefined ? describeInstrumentationError(error) : {}),
        },
      });
    };
  };
}

// ioredis settles a command by calling its resolve or reject. Those are watched
// rather than its promise, because listening to a promise counts as handling
// it: a failure the application forgot to handle would no longer be reported by
// Node, and passing on a new promise instead would report failures that a
// callback or a pipeline had handled.
function watch(command: RedisCommandLike, report: RedisReporter): void {
  const { promise, resolve, reject } = command;
  // Bound, because the answer arrives on a socket that every request shares.
  const settle = AsyncLocalStorage.bind(
    report({ command: typeof command.name === "string" ? command.name : "" }),
  );
  if (typeof resolve !== "function" || typeof reject !== "function") {
    // Not ioredis itself but something shaped like it, such as a test double.
    promise?.then(
      () => settle(),
      (error: unknown) => settle(error),
    );
    return;
  }
  command.resolve = (value) => {
    settle();
    resolve.call(command, value);
  };
  command.reject = (error) => {
    settle(error);
    reject.call(command, error);
  };
}
