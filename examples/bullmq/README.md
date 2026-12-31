# Wevna + BullMQ

A worker whose jobs show up in the dashboard the way requests do: one row per
job, with everything it did grouped under it.

## Run it

It needs a Redis. If you don't have one running:

```bash
docker run --rm -p 6379:6379 redis
```

Then, from the repository root:

```bash
pnpm install && pnpm build
pnpm --filter @wevna/example-bullmq dev
```

Open **http://localhost:4123**. Every three seconds two jobs are added:

- `emails/welcome` succeeds.
- `emails/invoice` fails on its first attempt and succeeds on the second. The
  failed attempt is marked, with its exception inside.

Every five seconds `cleanup` runs, which is not a queue job at all.

Set `REDIS_HOST` and `REDIS_PORT` to use a Redis somewhere else.

## The integration

```ts
const worker = new Worker("emails", wevna.wrapJobProcessor(async (job) => { ... }));
```

Recorded: the job's name, queue, id, attempt, duration, and whether it
completed, failed or was postponed. **Never** its payload or its result.

For anything without a queue, such as a cron task or a message consumer:

```ts
await wevna.runJob("cleanup", async () => { ... });
```

A processor given to BullMQ as a file path runs in a process of its own, so
wrapping has to happen inside that file, with its own `wevna.start()`.
