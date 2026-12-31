import { randomUUID } from "node:crypto";
import { format } from "node:util";
import type { CapturedEvent } from "@wevna/protocol";

export type PublishCapturedEvent = (event: CapturedEvent) => void;

const METHODS = ["log", "info", "warn", "error", "debug"] as const;
type ConsoleMethod = (typeof METHODS)[number];

// Wevna's first producer: wraps the console's logging methods so every call
// also publishes a CapturedEvent, without changing what gets printed. The kind
// is the method's own name: "console.log", "console.error", and so on. This
// only ever emits the raw event — Runtime remains solely responsible for
// turning it into an Envelope and handing it to the Event Bus.
export class ConsoleInstrumentation {
  readonly #publish: PublishCapturedEvent;
  readonly #originals = new Map<ConsoleMethod, typeof console.log>();
  #publishing = false;

  constructor(publish: PublishCapturedEvent) {
    this.#publish = publish;
  }

  start(): void {
    if (this.#originals.size > 0) {
      return;
    }

    for (const method of METHODS) {
      // Not bound: Node's global console methods are already bound to the
      // console instance, and storing the exact reference (rather than a new
      // bound wrapper) is what lets stop() restore each method to precisely
      // what it was before.
      const original = console[method];
      this.#originals.set(method, original);

      console[method] = (...args: unknown[]): void => {
        original(...args);
        this.#capture(method, args);
      };
    }
  }

  stop(): void {
    for (const [method, original] of this.#originals) {
      console[method] = original;
    }
    this.#originals.clear();
  }

  #capture(method: ConsoleMethod, args: unknown[]): void {
    // Wevna reports its own problems with console.warn and console.error, and
    // those are not the application's output. Some are reported from inside
    // publish() (a listener threw, a dashboard could not be reached), where
    // capturing the report would publish again, fail again, and never end.
    const first = args[0];
    if (this.#publishing || (typeof first === "string" && first.startsWith("[wevna]"))) {
      return;
    }

    this.#publishing = true;
    try {
      this.#publish({
        id: randomUUID(),
        kind: `console.${method}`,
        occurredAt: Date.now(),
        attributes: {
          // Only the formatted string, never the raw argument objects. Two
          // reasons, and either alone would be sufficient. First, the raw
          // values are user-controlled and reach JSON.stringify on the way
          // to a dashboard client: console.log(req) in Express passes a
          // circular object (req.res.req), and console.log(10n) passes a
          // BigInt — both throw from the serializer, which is a throw out
          // of the developer's own console.log() call. Second, they were
          // the one capture surface in Wevna with no redaction of any kind,
          // and nothing ever read them; util.format has already flattened
          // everything a consumer actually displays into `message`.
          message: format(...args),
        },
      });
    } finally {
      this.#publishing = false;
    }
  }
}
