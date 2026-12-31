import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import type { CapturedEvent } from "@wevna/protocol";
import { startCorrelation } from "./correlation-context.js";
import { captureException } from "./exception-instrumentation.js";
import { describeInstrumentationError } from "./instrumentation-error.js";

export type PublishCapturedEvent = (event: CapturedEvent) => void;

export type JobOutcome = "completed" | "failed" | "postponed";

// What a queue hands its processor, in BullMQ and in Bull. The payload is left
// out on purpose: it is never read.
interface QueueJobLike {
  id?: unknown;
  name?: unknown;
  queueName?: unknown;
  queue?: { name?: unknown };
  attemptsMade?: unknown;
  attemptsStarted?: unknown;
}

// biome-ignore lint/suspicious/noExplicitAny: has to accept any processor's parameters
type AnyProcessor = (...args: any[]) => unknown;

// BullMQ processors throw these to put a job back, not because it failed.
const POSTPONING_ERRORS = new Set([
  "DelayedError",
  "RateLimitError",
  "WaitingChildrenError",
  "WaitingError",
]);

// Gives work that no HTTP request started the same treatment a request gets:
// its own correlation, so everything it does is grouped, and one closing event
// with how long it took and how it ended.
export class JobInstrumentation {
  readonly #publish: PublishCapturedEvent;

  constructor(publish: PublishCapturedEvent) {
    this.#publish = publish;
  }

  runJob<T>(name: string, fn: () => T): T {
    return this.#run({ name }, fn);
  }

  wrapJobProcessor<F extends AnyProcessor>(processor: F): F {
    const run = this.#run.bind(this);
    const wrapped = function (this: unknown, ...args: unknown[]): unknown {
      return run(describeJob(args[0]), () => processor.apply(this, args));
    };
    // BullMQ looks at how many parameters a processor takes to decide whether
    // to pass it an abort signal.
    Object.defineProperty(wrapped, "length", { value: processor.length });
    return wrapped as F;
  }

  #run<T>(job: Record<string, unknown>, fn: () => T): T {
    // Always a new correlation: a job started from a request outlives it, and
    // is a separate piece of work to look at.
    return startCorrelation(() => {
      const startedAt = performance.now();
      const finish = (outcome: JobOutcome, error?: unknown): void => {
        this.#publish({
          id: randomUUID(),
          kind: "job.run",
          occurredAt: Date.now(),
          attributes: {
            ...job,
            outcome,
            durationMs: performance.now() - startedAt,
            ...(outcome === "failed" ? describeInstrumentationError(error) : {}),
          },
        });
      };
      const fail = (error: unknown): never => {
        if (error instanceof Error && POSTPONING_ERRORS.has(error.name)) {
          finish("postponed");
        } else {
          // A queue catches this to mark the job as failed, so nothing else
          // would ever show where it came from.
          captureException(error, { origin: "job" });
          finish("failed", error);
        }
        throw error;
      };

      let result: T;
      try {
        result = fn();
      } catch (error) {
        return fail(error);
      }
      if (!(result instanceof Promise)) {
        finish("completed");
        return result;
      }
      return result.then((value) => {
        finish("completed");
        return value;
      }, fail) as T;
    });
  }
}

function describeJob(given: unknown): Record<string, unknown> {
  const job = (typeof given === "object" && given !== null ? given : {}) as QueueJobLike;
  const queue = job.queueName ?? job.queue?.name;
  return {
    name: typeof job.name === "string" ? job.name : "job",
    ...(typeof queue === "string" ? { queue } : {}),
    ...(job.id !== undefined && job.id !== null ? { jobId: String(job.id) } : {}),
    // Before BullMQ 5 attemptsMade already counted the current attempt. Only
    // versions that also have attemptsStarted are known to leave it out.
    ...(typeof job.attemptsStarted === "number" && typeof job.attemptsMade === "number"
      ? { attempt: job.attemptsMade + 1 }
      : {}),
  };
}
