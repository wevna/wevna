import type { CapturedEvent } from "@wevna/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { currentCorrelation } from "./correlation-context.js";
import { ExceptionInstrumentation } from "./exception-instrumentation.js";
import { JobInstrumentation } from "./job-instrumentation.js";

let events: CapturedEvent[];
let jobs: JobInstrumentation;
let exceptions: ExceptionInstrumentation;

beforeEach(() => {
  events = [];
  // Runtime attaches the active correlation the same way.
  const publish = (event: CapturedEvent): void => {
    events.push({ ...event, correlation: currentCorrelation() });
  };
  jobs = new JobInstrumentation(publish);
  exceptions = new ExceptionInstrumentation(publish);
  exceptions.start();
});
afterEach(() => {
  exceptions.stop();
});

describe("runJob", () => {
  it("returns what the function returns and records how long it took", async () => {
    await expect(jobs.runJob("nightly-cleanup", async () => 42)).resolves.toBe(42);

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: "job.run",
      attributes: { name: "nightly-cleanup", outcome: "completed", durationMs: expect.any(Number) },
    });
  });

  it("works for a function that is not async", () => {
    expect(jobs.runJob("sync", () => 7)).toBe(7);
    expect(() =>
      jobs.runJob("sync", () => {
        throw new Error("boom");
      }),
    ).toThrow("boom");

    const runs = events.filter((event) => event.kind === "job.run");
    expect(runs.map((event) => event.attributes.outcome)).toEqual(["completed", "failed"]);
  });

  it("rethrows the original error, and records it with the job", async () => {
    const failure = new TypeError("card declined");
    await expect(
      jobs.runJob("charge", async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);

    expect(events.map((event) => event.kind)).toEqual(["exception.captured", "job.run"]);
    expect(events[1]?.attributes).toMatchObject({ outcome: "failed", error: "card declined" });
    expect(events[0]?.correlation).toBeDefined();
    expect(events[0]?.correlation).toEqual(events[1]?.correlation);
  });

  it("gives every job its own correlation, including one started inside another", async () => {
    const ids: (string | undefined)[] = [];
    await jobs.runJob("outer", async () => {
      ids.push(currentCorrelation()?.id);
      await jobs.runJob("inner", async () => {
        await Promise.resolve();
        ids.push(currentCorrelation()?.id);
      });
      ids.push(currentCorrelation()?.id);
    });

    expect(ids[0]).toBe(ids[2]);
    expect(ids[0]).not.toBe(ids[1]);
    expect(events.map((event) => event.correlation?.id)).toEqual([ids[1], ids[0]]);
  });

  it("still lets Node report a failure nobody handled", async () => {
    // Vitest listens too, and would fail the run.
    const others = process.listeners("unhandledRejection");
    process.removeAllListeners("unhandledRejection");
    const reported = new Promise((resolve) => process.once("unhandledRejection", resolve));
    void jobs.runJob("floating", async () => {
      throw new Error("nobody is listening");
    });

    expect(String(await reported)).toContain("nobody is listening");
    for (const listener of others) {
      process.on("unhandledRejection", listener);
    }
  });
});

describe("wrapJobProcessor", () => {
  const job = {
    id: "17",
    name: "welcome",
    queueName: "emails",
    attemptsMade: 1,
    attemptsStarted: 2,
    data: { to: "someone@example.com" },
  };

  it("records the job's queue, name, id and attempt, never its payload or result", async () => {
    const process = jobs.wrapJobProcessor(async (_job: typeof job) => ({ messageId: "s3cr3t" }));
    await process(job);

    expect(events[0]?.attributes).toEqual({
      name: "welcome",
      queue: "emails",
      jobId: "17",
      attempt: 2,
      outcome: "completed",
      durationMs: expect.any(Number),
    });
  });

  it("reads the queue's name from a Bull job", async () => {
    await jobs.wrapJobProcessor(async () => {})(
      // @ts-expect-error the processor above declares no parameters
      { id: 3, name: "resize", queue: { name: "images" }, attemptsMade: 0 },
    );

    expect(events[0]?.attributes).toMatchObject({ queue: "images", name: "resize", jobId: "3" });
    expect(events[0]?.attributes).not.toHaveProperty("attempt");
  });

  it("passes every argument and `this` through, and keeps the parameter count", async () => {
    const processor = vi.fn(async function (this: unknown, _a: unknown, _b: string, _c: number) {
      return this;
    });
    Object.defineProperty(processor, "length", { value: 3 });
    const wrapped = jobs.wrapJobProcessor(processor);
    const worker = {};

    await expect(wrapped.call(worker, job, "token", 1)).resolves.toBe(worker);
    expect(processor).toHaveBeenCalledExactlyOnceWith(job, "token", 1);
    expect(wrapped).toHaveLength(3);
  });

  it("does not call a job that BullMQ puts back a failure", async () => {
    const delayed = Object.assign(new Error("bullmq:movedToDelayed"), { name: "DelayedError" });
    const processor = jobs.wrapJobProcessor(async (_job: typeof job) => {
      throw delayed;
    });
    await expect(processor(job)).rejects.toBe(delayed);

    expect(events.map((event) => event.kind)).toEqual(["job.run"]);
    expect(events[0]?.attributes.outcome).toBe("postponed");
    expect(events[0]?.attributes).not.toHaveProperty("error");
  });

  it("survives being called with something that is not a job", async () => {
    await jobs.wrapJobProcessor(async (_job: unknown) => {})(undefined);

    expect(events[0]?.attributes.name).toBe("job");
  });
});
