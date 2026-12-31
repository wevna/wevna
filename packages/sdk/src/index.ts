import type { NestLoggerLike, WinstonLoggerLike } from "./log-instrumentation.js";
import type { PgQueryable } from "./pg-instrumentation.js";
import type { PluginDescriptor, WevnaPlugin } from "./plugin.js";
import type { RedisClientLike } from "./redis-instrumentation.js";
import { runtime } from "./shared-runtime.js";
import type { WevnaStartOptions } from "./start-options.js";

// A single shared Runtime instance is intentional: Wevna mirrors tools like
// Prisma Studio and Storybook, where one local dev server is started per
// process. The SDK is just a thin public-facing wrapper — Runtime owns the
// actual lifecycle.

export const wevna = {
  start(options?: WevnaStartOptions): Promise<void> {
    return runtime.start(options);
  },
  stop(): Promise<void> {
    return runtime.stop();
  },
  // Database instrumentation can't be auto-installed the way console/HTTP
  // are (there's no global "every pg.Pool" to patch), so it's opt-in: pass
  // your own Pool/Client or ioredis instance once, anywhere in your app's
  // startup — before or after start() — and it publishes sql.query /
  // redis.command events for every call from then on.
  instrumentPg(queryable: PgQueryable): void {
    runtime.instrumentPg(queryable);
  },
  instrumentRedis(client: RedisClientLike): void {
    runtime.instrumentRedis(client);
  },
  // Publishes a winston logger's lines as log.record events, correlated to the
  // request that wrote them. Not needed for pino, which is captured without
  // any setup. Safe to call before or after start(), and more than once.
  instrumentWinston(logger: WinstonLoggerLike): void {
    runtime.instrumentWinston(logger);
  },
  // The same for NestJS's logger, which writes to stdout directly:
  //
  //   const logger = new ConsoleLogger();
  //   wevna.instrumentNestLogger(logger);
  //   const app = await NestFactory.create(AppModule, { logger });
  instrumentNestLogger(logger: NestLoggerLike): void {
    runtime.instrumentNestLogger(logger);
  },
  // For a queue worker (BullMQ, or Bull with a promise-returning processor):
  // wrap the processor, and each job shows up like a request does, with
  // everything it did grouped under it.
  //
  //   new Worker("emails", wevna.wrapJobProcessor(async (job) => { ... }));
  //
  // The job's name, queue, id and attempt are recorded, never its payload or
  // what the processor returns.
  // biome-ignore lint/suspicious/noExplicitAny: has to accept any processor's parameters
  wrapJobProcessor<F extends (...args: any[]) => unknown>(processor: F): F {
    return runtime.wrapJobProcessor(processor);
  },
  // The same for any other work that no HTTP request started: a cron task, a
  // message consumer, a script. Returns whatever fn returns.
  runJob<T>(name: string, fn: () => T): T {
    return runtime.runJob(name, fn);
  },
  // Registers a plugin — the supported way to teach Wevna about anything it
  // doesn't instrument itself (see plugin.ts). Call it anywhere in startup,
  // before or after start(). Never throws: a plugin Wevna can't use is
  // reported through `wevna.plugins` rather than breaking your app.
  use(plugin: WevnaPlugin): void {
    runtime.use(plugin);
  },
  // Every registered plugin and its status — the answer to "is my plugin
  // actually running, and if not, why".
  get plugins(): readonly PluginDescriptor[] {
    return runtime.plugins;
  },
  // Resolves once no plugin setup is still in flight. use() is synchronous
  // by design, so this exists for code that genuinely needs to wait for
  // plugins to be live before continuing.
  pluginsSettled(): Promise<void> {
    return runtime.pluginsSettled();
  },
  // Records the live protocol stream to filePath, in order, as it's
  // published — see session-recorder.ts. Entirely opt-in: a session that
  // never calls this behaves exactly as it did before this existed. This
  // only writes the recording file; openRecording() reads one back.
  startRecording(filePath: string): Promise<void> {
    return runtime.startRecording(filePath);
  },
  stopRecording(): Promise<void> {
    return runtime.stopRecording();
  },
  get isRecording(): boolean {
    return runtime.isRecording;
  },
};

// Exception capture. Process-level uncaughtException/unhandledRejection
// coverage is automatic (no wiring needed, same as console/HTTP), and
// wevnaFastifyEnrichment (below) already captures anything Fastify catches
// internally. Express has no equivalent hook to patch, so this is the one
// piece of exception capture that needs an explicit registration step —
// see exception-instrumentation.ts / express-error-handler.ts for why.
export { type ExpressNextFunction, wevnaExpressErrorHandler } from "./express-error-handler.js";
// Framework enrichment layers a developer wires into their own app to get
// richer http.request attributes (framework/route/handler). Express needs
// none of these — its route data is already readable directly off the raw
// request HttpInstrumentation observes, so it's applied automatically with
// no developer action required.
export { wevnaFastifyEnrichment } from "./fastify-enrichment.js";
export { type HonoContextLike, wevnaHonoEnrichment } from "./hono-enrichment.js";
export { type KoaContextLike, wevnaKoaEnrichment } from "./koa-enrichment.js";
export {
  type NestCallHandlerLike,
  type NestExecutionContextLike,
  WevnaNestInterceptor,
} from "./nest-enrichment.js";
export type {
  OpenedRecording,
  OpenRecordingOptions,
  OpenRecordingResult,
} from "./open-recording.js";
// Session loading — offline inspection of a previously recorded session
// (see startRecording above). Deliberately a standalone function rather
// than part of the `wevna` object above: it starts its own local server
// against a recording file, independent of (and not requiring) a live
// Runtime, so it doesn't share that object's "one live session per
// process" lifecycle. The recording is served through the same dashboard
// the live path uses, which owns replay (play, pause, step, seek).
export { openRecording } from "./open-recording.js";
// The plugin authoring surface. Everything a plugin needs to be written
// against lives here and nowhere else — a plugin that only imports these
// types keeps working across any Wevna release that doesn't bump
// PLUGIN_API_VERSION.
export {
  PLUGIN_API_VERSION,
  type PluginContext,
  type PluginDescriptor,
  type PluginEvent,
  type PluginLogger,
  type PluginSetupResult,
  type PluginStatus,
  type PluginTeardown,
  type WevnaPlugin,
} from "./plugin.js";
export type {
  OpenSessionResult,
  ReadEventResult,
  RecordedEvent,
  SessionLoaderError,
  SessionLoaderErrorType,
  SessionLoaderIssue,
  SessionMetadata,
} from "./session-loader.js";
export { SessionLoader } from "./session-loader.js";
export type { WevnaStartOptions } from "./start-options.js";
