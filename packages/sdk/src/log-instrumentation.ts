import { randomUUID } from "node:crypto";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { stripVTControlCharacters } from "node:util";
import type { CapturedEvent, Correlation } from "@wevna/protocol";
import { currentCorrelation } from "./correlation-context.js";
import { withoutQuotedArguments } from "./instrumentation-error.js";

export type PublishCapturedEvent = (event: CapturedEvent) => void;

// The part of a winston logger Wevna uses.
export interface WinstonLoggerLike {
  // biome-ignore lint/suspicious/noExplicitAny: winston's own signatures are loose
  write(...args: any[]): boolean;
  // biome-ignore lint/suspicious/noExplicitAny: as above
  on(event: "data", listener: (info: any) => void): unknown;
}

// pino (9.10 and later) announces every line it writes on this channel.
const PINO_CHANNEL = "tracing:pino_asJson:start";
interface PinoMessage {
  instance: {
    levels: { labels: Record<number, string> };
    bindings(): Record<string, unknown>;
  };
  // [merged object, formatted message, level number, time]
  arguments: ArrayLike<unknown>;
}

// Where winston keeps the level a format such as colorize() cannot change.
const WINSTON_LEVEL = Symbol.for("level");

// Publishes lines from logging libraries as log.record events, in the shape the
// Python SDK already uses for `logging`: message, level, logger and exception.
//
// Only the message is recorded, never the fields logged with it. Those are
// arbitrary objects (pino-http logs whole requests, headers included), and no
// rule here could tell which of them are safe to keep.
export class LogInstrumentation {
  readonly #publish: PublishCapturedEvent;
  readonly #wrapped = new WeakSet<object>();
  #running = false;

  constructor(publish: PublishCapturedEvent) {
    this.#publish = publish;
  }

  // pino needs no setup: listening is enough to see every logger in the process.
  start(): void {
    if (!this.#running) {
      this.#running = true;
      subscribe(PINO_CHANNEL, this.#onPinoLine);
    }
  }

  stop(): void {
    this.#running = false;
    unsubscribe(PINO_CHANNEL, this.#onPinoLine);
  }

  // winston has no equivalent, so a logger has to be handed over.
  instrumentWinston(given: WinstonLoggerLike): void {
    // A child logger writes through the logger it came from, which is the one
    // that owns the stream.
    let logger = given;
    while (!Object.hasOwn(logger, "_readableState")) {
      const parent = Object.getPrototypeOf(logger) as WinstonLoggerLike | null;
      if (!parent) {
        return;
      }
      logger = parent;
    }
    if (this.#wrapped.has(logger)) {
      return;
    }
    this.#wrapped.add(logger);

    // A slow transport makes winston queue lines and hand them on much later,
    // while some other request is running. So the time and the request are
    // noted when a line is written, and its text is read once winston has
    // formatted it, which is after any masking the application does there.
    const written = new WeakMap<object, Pick<CapturedEvent, "occurredAt" | "correlation">>();
    const write = logger.write;
    logger.write = function (this: unknown, ...args: unknown[]): boolean {
      const info = args[0];
      if (typeof info === "object" && info !== null) {
        written.set(info, origin());
      }
      return write.apply(this as WinstonLoggerLike, args);
    };

    logger.on("data", (info: unknown) => {
      if (!this.#running || typeof info !== "object" || info === null) {
        return;
      }
      const { message, label, [WINSTON_LEVEL]: level } = info as Record<string | symbol, unknown>;
      if (typeof level !== "string" || !isLevelEnabled(logger, level)) {
        return;
      }
      this.#record(written.get(info) ?? origin(), {
        message: typeof message === "string" ? stripVTControlCharacters(message) : "",
        level: level.toUpperCase(),
        ...(typeof label === "string" ? { logger: label } : {}),
      });
    });
  }

  readonly #onPinoLine = (data: unknown): void => {
    // An exception thrown in a channel subscriber is rethrown as an uncaught
    // one, which would end the process.
    try {
      const { instance, arguments: args } = data as PinoMessage;
      const fields = (args[0] ?? {}) as Record<string, unknown>;
      const message = args[1] ?? fields.msg;
      const { name } = instance.bindings();
      this.#record(origin(), {
        message: typeof message === "string" ? message : "",
        level: String(instance.levels.labels[args[2] as number] ?? args[2]).toUpperCase(),
        ...(typeof name === "string" ? { logger: name } : {}),
        ...(fields.err instanceof Error
          ? {
              exception: {
                type: fields.err.name,
                message: withoutQuotedArguments(fields.err.message),
              },
            }
          : {}),
      });
    } catch {
      // Not a shape this version of Wevna understands. The line was logged.
    }
  };

  #record(
    from: Pick<CapturedEvent, "occurredAt" | "correlation">,
    attributes: Record<string, unknown>,
  ): void {
    this.#publish({ id: randomUUID(), kind: "log.record", ...from, attributes });
  }
}

function origin(): { occurredAt: number; correlation?: Correlation } {
  const correlation = currentCorrelation();
  return { occurredAt: Date.now(), ...(correlation ? { correlation } : {}) };
}

// winston hands every line on, whatever its level, and leaves the filtering to
// each transport. A line no transport would print is not recorded either.
function isLevelEnabled(logger: WinstonLoggerLike, level: string): boolean {
  const check = (logger as { isLevelEnabled?: (level: string) => boolean }).isLevelEnabled;
  return typeof check !== "function" || check.call(logger, level);
}
