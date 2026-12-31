import { ConsoleLogger, Logger, type LoggerService } from "@nestjs/common";
import type { CapturedEvent } from "@wevna/protocol";
import { pino } from "pino";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import winston from "winston";
import Transport from "winston-transport";
import { currentCorrelation, startCorrelation } from "./correlation-context.js";
import { LogInstrumentation } from "./log-instrumentation.js";

let events: CapturedEvent[];
let instrumentation: LogInstrumentation;

beforeEach(() => {
  events = [];
  instrumentation = new LogInstrumentation((event) => events.push(event));
  instrumentation.start();
});
afterEach(() => {
  instrumentation.stop();
});

describe("pino", () => {
  const discard = { write: () => {} };

  it("records the formatted message, level and logger name with no setup", () => {
    pino({ name: "api" }, discard).warn("low on %s", "disk");

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: "log.record",
      attributes: { message: "low on disk", level: "WARN", logger: "api" },
    });
  });

  it("never records the fields logged with the message, or a child's bindings", () => {
    const logger = pino({}, discard).child({ session: "abc123" });
    logger.info({ headers: { authorization: "Bearer s3cr3t" } }, "request completed");

    expect(events[0]?.attributes).toEqual({ message: "request completed", level: "INFO" });
  });

  it("records an error's type and message", () => {
    pino({}, discard).error(new TypeError("boom"), "charge failed");

    expect(events[0]?.attributes).toEqual({
      message: "charge failed",
      level: "ERROR",
      exception: { type: "TypeError", message: "boom" },
    });
  });

  it("records a message passed as a field, and an empty one when there is none", () => {
    const logger = pino({}, discard);
    logger.info({ msg: "in a field" });
    logger.info({ userId: 7 });

    expect(events.map((event) => event.attributes.message)).toEqual(["in a field", ""]);
  });

  it("leaves out a level that is turned off", () => {
    pino({ level: "info" }, discard).debug("hidden");

    expect(events).toEqual([]);
  });

  it("records the request the line was written in", () => {
    startCorrelation(() => {
      pino({}, discard).info("x");
      expect(events[0]?.correlation).toEqual(currentCorrelation());
    });
  });

  it("records nothing once stopped, and once per line when started twice", () => {
    instrumentation.start();
    pino({}, discard).info("one");
    instrumentation.stop();
    pino({}, discard).info("two");

    expect(events.map((event) => event.attributes.message)).toEqual(["one"]);
  });
});

describe("winston", () => {
  // A transport that takes a while over each line, as one that ships logs over
  // the network does. It makes winston queue everything behind it.
  class SlowTransport extends Transport {
    readonly lines: string[] = [];
    override log(info: { message: string }, next: () => void): void {
      this.lines.push(info.message);
      setTimeout(next, 1);
    }
  }

  function createLogger(options: winston.LoggerOptions = {}): {
    logger: winston.Logger;
    transport: SlowTransport;
  } {
    const transport = new SlowTransport();
    const logger = winston.createLogger({ transports: [transport], ...options });
    instrumentation.instrumentWinston(logger);
    return { logger, transport };
  }

  it("records the message, level and label", () => {
    const { logger, transport } = createLogger({
      format: winston.format.combine(
        winston.format.label({ label: "api" }),
        winston.format.splat(),
      ),
    });
    logger.warn("low on %s", "disk");

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: "log.record",
      attributes: { message: "low on disk", level: "WARN", logger: "api" },
    });
    expect(transport.lines).toEqual(["low on disk"]);
  });

  it("records the text after the application's own format has masked it", () => {
    const mask = winston.format((info) => {
      info.message = String(info.message).replace(/\d{4,}/g, "****");
      return info;
    });
    const { logger } = createLogger({
      format: winston.format.combine(mask(), winston.format.colorize({ all: true })),
    });
    logger.info("card 42424242");

    expect(events[0]?.attributes).toEqual({ message: "card ****", level: "INFO" });
  });

  it("never records metadata", () => {
    const { logger } = createLogger({ defaultMeta: { region: "eu" } });
    logger.info("signed in", { token: "s3cr3t" });

    expect(events[0]?.attributes).toEqual({ message: "signed in", level: "INFO" });
  });

  it("leaves out lines no transport would print, and lines a format drops", () => {
    const drop = winston.format((info) => (info.message === "drop" ? false : info));
    const { logger } = createLogger({ level: "info", format: drop() });
    logger.debug("hidden");
    logger.info("drop");
    logger.info("kept");

    expect(events.map((event) => event.attributes.message)).toEqual(["kept"]);
  });

  it("files every line under its own request, even behind a slow transport", async () => {
    const { logger, transport } = createLogger();
    const expected = new Map<string, string | undefined>();
    for (let i = 0; i < 60; i += 1) {
      startCorrelation(() => {
        expected.set(`line ${i}`, currentCorrelation()?.id);
        logger.info(`line ${i}`);
      });
    }
    await vi.waitFor(() => expect(transport.lines).toHaveLength(60));

    expect(new Map(events.map((e) => [e.attributes.message, e.correlation?.id]))).toEqual(expected);
  });

  it("records a child's lines once, whichever logger was handed over", () => {
    const { logger } = createLogger();
    const child = logger.child({ requestId: "r1" });
    expect(() => instrumentation.instrumentWinston(child)).not.toThrow();
    child.info("from the child");

    expect(events.map((event) => event.attributes)).toEqual([
      { message: "from the child", level: "INFO" },
    ]);
  });

  it("records nothing once stopped, and keeps logging", () => {
    const { logger, transport } = createLogger();
    instrumentation.stop();
    logger.info("after");

    expect(events).toEqual([]);
    expect(transport.lines).toEqual(["after"]);
  });
});

describe("NestJS", () => {
  let printed: string;
  let restore: () => void;

  beforeEach(() => {
    printed = "";
    const out = vi.spyOn(process.stdout, "write").mockImplementation((text) => {
      printed += text;
      return true;
    });
    const err = vi.spyOn(process.stderr, "write").mockImplementation((text) => {
      printed += text;
      return true;
    });
    restore = () => {
      out.mockRestore();
      err.mockRestore();
      Logger.overrideLogger(new ConsoleLogger());
    };
  });
  afterEach(() => restore());

  // The way an application gets it: NestFactory.create(AppModule, { logger })
  // makes every `new Logger(...)` in the application write through it.
  function useLogger(logger: LoggerService): void {
    instrumentation.instrumentNestLogger(logger);
    Logger.overrideLogger(logger);
  }
  const attributes = () => events.map((event) => event.attributes);

  it("records the message, level and context, and still prints the line", () => {
    useLogger(new ConsoleLogger());
    new Logger("UsersService").warn("slow lookup");

    expect(attributes()).toEqual([
      { message: "slow lookup", level: "WARN", logger: "UsersService" },
    ]);
    expect(printed).toContain("slow lookup");
  });

  it("records one line per message, as Nest prints them", () => {
    useLogger(new ConsoleLogger());
    new Logger("Boot").log("first", "second");

    expect(attributes()).toEqual([
      { message: "first", level: "INFO", logger: "Boot" },
      { message: "second", level: "INFO", logger: "Boot" },
    ]);
  });

  it("keeps a stack trace and an object's fields out of the record", () => {
    useLogger(new ConsoleLogger());
    const logger = new Logger("Orders");
    logger.error("payment failed", "Error: boom\n    at pay (orders.ts:1:1)");
    logger.log({ token: "s3cr3t" });

    expect(attributes()).toEqual([
      { message: "payment failed", level: "ERROR", logger: "Orders" },
      { message: "[Object]", level: "INFO", logger: "Orders" },
    ]);
    expect(printed).toContain("s3cr3t");
  });

  it("does not record a line the logger's level filters out", () => {
    useLogger(new ConsoleLogger({ logLevels: ["warn", "error"] }));
    const logger = new Logger("Quiet");
    logger.debug("not shown");
    logger.error("shown");

    expect(attributes()).toEqual([{ message: "shown", level: "ERROR", logger: "Quiet" }]);
  });

  it("links a line to the request that wrote it", () => {
    useLogger(new ConsoleLogger());
    startCorrelation(() => {
      new Logger("Api").log("in a request");
      expect(events[0]?.correlation).toEqual(currentCorrelation());
    });
  });

  it("records a logger once, however often it is handed over", () => {
    const logger = new ConsoleLogger();
    useLogger(logger);
    useLogger(logger);
    new Logger("Once").log("hello");

    expect(events).toHaveLength(1);
  });

  it("works with a logger that is not Nest's own", () => {
    const lines: unknown[][] = [];
    const custom: LoggerService = {
      log: (...args: unknown[]) => lines.push(args),
      error: (...args: unknown[]) => lines.push(args),
      warn: (...args: unknown[]) => lines.push(args),
    };
    useLogger(custom);
    new Logger("Custom").error("went wrong");

    expect(attributes()).toEqual([{ message: "went wrong", level: "ERROR", logger: "Custom" }]);
    // Passed on exactly as Nest gave it: message, no stack, context.
    expect(lines).toEqual([["went wrong", undefined, "Custom"]]);
  });

  it("records nothing once stopped, and the line is still printed", () => {
    useLogger(new ConsoleLogger());
    instrumentation.stop();
    new Logger("Late").log("after stop");

    expect(events).toEqual([]);
    expect(printed).toContain("after stop");
  });
});
