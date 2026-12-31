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
