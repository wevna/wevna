import { wevna } from "@wevna/sdk";
import { Queue, Worker } from "bullmq";

const connection = {
  host: process.env.REDIS_HOST ?? "localhost",
  port: Number(process.env.REDIS_PORT ?? 6379),
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

await wevna.start();

interface Email {
  to: string;
}

const queue = new Queue<Email>("emails", { connection });

// Wrapping the processor is the whole integration.
const worker = new Worker<Email>(
  "emails",
  wevna.wrapJobProcessor(async (job) => {
    console.log(`sending the ${job.name} email`);
    await sleep(40 + Math.random() * 80);
    // Fails on its first attempt, so there is a retry to look at.
    if (job.name === "invoice" && job.attemptsMade === 0) {
      throw new Error("the mail server did not answer");
    }
  }),
  { connection },
);
worker.on("error", (error) => {
  console.error(`Is Redis running on ${connection.host}:${connection.port}?`, error.message);
});

// Work that has no queue gets the same treatment from runJob().
const cleanup = setInterval(() => {
  void wevna.runJob("cleanup", async () => {
    console.log("removing expired sessions");
    await sleep(15);
  });
}, 5_000);

const producer = setInterval(async () => {
  await queue.add("welcome", { to: "ada@example.com" });
  await queue.add("invoice", { to: "ada@example.com" }, { attempts: 2, backoff: 500 });
}, 3_000);

process.once("SIGINT", async () => {
  clearInterval(cleanup);
  clearInterval(producer);
  await worker.close();
  await queue.close();
  await wevna.stop();
});
