import {
  PLUGIN_API_VERSION,
  type PluginContext,
  type PluginSetupResult,
  type WevnaPlugin,
} from "@wevna/sdk";

// The subset of the driver's command-monitoring events this reads. Structural
// so a real MongoClient satisfies it without this package depending on the
// `mongodb` driver (or pinning a version of it).
export interface MongoCommandStartedEvent {
  requestId: number;
  commandName: string;
  databaseName?: string;
  // Only ever read for the collection name (the first key's value). The rest
  // of the command is where filters, documents and update values live.
  command?: Record<string, unknown>;
}

export interface MongoCommandFinishedEvent {
  requestId: number;
  commandName?: string;
  // Milliseconds, as reported by the driver.
  duration: number;
  failure?: unknown;
  // Present on success. Only ever read for write error codes: the rest of a
  // reply is query results.
  reply?: unknown;
}

// biome-ignore lint/suspicious/noExplicitAny: matches EventEmitter's own listener type, which a real MongoClient (an EventEmitter) must be assignable to.
type Listener = (...args: any[]) => void;

export interface MongoClientLike {
  on(event: string, listener: Listener): unknown;
  off?(event: string, listener: Listener): unknown;
  removeListener?(event: string, listener: Listener): unknown;
}

export interface MongoDbPluginOptions {
  // Additional command names to leave out. The driver's own housekeeping is
  // always left out — see DEFAULT_IGNORED_COMMANDS.
  ignoreCommands?: readonly string[];
}

export interface MongoDbPlugin extends WevnaPlugin {
  // The client must be constructed with `monitorCommands: true`; the driver
  // emits no command events otherwise, and nothing here can turn that on
  // after the fact.
  instrument(client: MongoClientLike): void;
}

// Connection handshakes, heartbeats and session bookkeeping. A request that
// "ran 40 commands" because the driver pinged its servers is noise that
// would drown out the operations the application actually performed.
const DEFAULT_IGNORED_COMMANDS: ReadonlySet<string> = new Set([
  "hello",
  "isMaster",
  "ismaster",
  "ping",
  "saslStart",
  "saslContinue",
  "endSessions",
  "buildInfo",
  "getLastError",
  "killCursors",
]);

function targetOf(event: MongoCommandStartedEvent): string | undefined {
  const value = event.command?.[event.commandName];
  // `find: "users"` carries the collection; admin commands carry `1`.
  if (typeof value === "string" && value.length > 0) {
    return value;
  }
  // `getMore` (the next batch of a cursor) carries the cursor id as its value
  // and names the collection separately.
  const collection = event.command?.collection;
  return typeof collection === "string" && collection.length > 0 ? collection : undefined;
}

// MongoDB instrumentation through the driver's own command monitoring rather
// than by patching Collection methods: it sees every command from every
// collection handle (including ones the application creates later), needs no
// knowledge of which helper called which command, and wrapping nothing means
// there is nothing to un-wrap — teardown just removes two listeners.
//
// Records the operation (`find`, `insert`, `aggregate`...), the collection and
// database it ran against, how long it took, and the failure if there was
// one. Never records the command document: filters, inserted documents and
// update operators are arbitrary user data, the same reasoning that keeps SQL
// parameter values and Redis arguments out of their events.
export function createMongoDbPlugin(options: MongoDbPluginOptions = {}): MongoDbPlugin {
  const ignored = new Set([...DEFAULT_IGNORED_COMMANDS, ...(options.ignoreCommands ?? [])]);
  const clients = new Set<MongoClientLike>();
  let context: PluginContext | undefined;
  let detach: Array<() => void> = [];

  // Command lifecycle events fire from socket callbacks, where the caller's
  // async context is not reliably active. The correlation is therefore read
  // at commandStarted — emitted synchronously on the caller's own path — and
  // carried to the finish event by request id.
  const inFlight = new Map<
    number,
    {
      operation: string;
      target: string | undefined;
      database: string | undefined;
      correlation: ReturnType<PluginContext["currentCorrelation"]>;
    }
  >();

  function attach(client: MongoClientLike): void {
    const onStarted = (event: MongoCommandStartedEvent): void => {
      if (!context || ignored.has(event.commandName)) {
        return;
      }
      inFlight.set(event.requestId, {
        operation: event.commandName,
        target: targetOf(event),
        database: event.databaseName,
        correlation: context.currentCorrelation(),
      });
    };

    const finish = (event: MongoCommandFinishedEvent, error: string | undefined): void => {
      const started = inFlight.get(event.requestId);
      if (!started) {
        return;
      }
      inFlight.delete(event.requestId);
      context?.publish({
        kind: "mongodb.command",
        ...(started.correlation ? { correlation: started.correlation } : {}),
        attributes: {
          operation: started.operation,
          ...(started.target ? { target: started.target } : {}),
          ...(started.database ? { database: started.database } : {}),
          durationMs: event.duration,
          ...(error !== undefined ? { error } : {}),
        },
      });
    };

    const onSucceeded = (event: MongoCommandFinishedEvent): void =>
      finish(event, describeWriteFailure(event.reply));
    const onFailed = (event: MongoCommandFinishedEvent): void =>
      finish(event, describeFailure(event.failure));

    client.on("commandStarted", onStarted);
    client.on("commandSucceeded", onSucceeded);
    client.on("commandFailed", onFailed);

    detach.push(() => {
      const remove = (name: string, listener: Listener): void => {
        (client.off ?? client.removeListener)?.call(client, name, listener);
      };
      remove("commandStarted", onStarted);
      remove("commandSucceeded", onSucceeded);
      remove("commandFailed", onFailed);
    });
  }

  return {
    name: "@wevna/plugin-mongodb",
    version: "0.1.0",
    apiVersion: PLUGIN_API_VERSION,
    eventKinds: ["mongodb.command"],

    setup(ctx: PluginContext): PluginSetupResult {
      context = ctx;
      // Clients handed over before Wevna started.
      for (const client of clients) {
        attach(client);
      }

      return () => {
        for (const remove of detach) {
          remove();
        }
        detach = [];
        inFlight.clear();
        context = undefined;
      };
    },

    instrument(client: MongoClientLike): void {
      if (clients.has(client)) {
        return;
      }
      clients.add(client);
      if (context) {
        attach(client);
      }
    },
  };
}

// The driver's failure is an Error (MongoServerError carries a numeric
// `code` and `codeName`). The code name is stable and safe to show; the
// message can quote the offending document in a duplicate-key error.
function describeFailure(failure: unknown): string {
  if (failure && typeof failure === "object") {
    const { codeName } = failure as { codeName?: unknown };
    if (typeof codeName === "string") {
      return codeName;
    }
    const { name } = failure as { name?: unknown };
    if (typeof name === "string") {
      return name;
    }
  }
  return "CommandFailed";
}

// The write errors worth a name. The server sends a numeric code and a message
// for each failed write but no codeName, and the message quotes the offending
// value. Everything else is reported by number.
const WRITE_ERROR_NAMES: ReadonlyMap<number, string> = new Map([
  [121, "DocumentValidationFailure"],
  [11000, "DuplicateKey"],
]);

// A rejected write is not a failed command: MongoDB answers `ok: 1` and lists
// the failures in the reply, so the driver emits commandSucceeded for an insert
// that inserted nothing. Read here so that it does not look like a success.
//
// Only the first error is reported, matching the one `error` an event carries.
function describeWriteFailure(reply: unknown): string | undefined {
  if (!reply || typeof reply !== "object") {
    return undefined;
  }
  const { writeErrors, writeConcernError, nErrors, cursor } = reply as {
    writeErrors?: unknown;
    writeConcernError?: unknown;
    nErrors?: unknown;
    cursor?: { firstBatch?: unknown };
  };

  // client.bulkWrite() counts its errors and lists each write's outcome in a
  // cursor instead of returning writeErrors.
  if (typeof nErrors === "number" && nErrors > 0) {
    const outcomes: unknown[] = Array.isArray(cursor?.firstBatch) ? cursor.firstBatch : [];
    const failed = outcomes.find((outcome) => (outcome as { ok?: unknown } | null)?.ok === 0);
    return nameWriteError(failed ?? {});
  }

  const first: unknown = Array.isArray(writeErrors) ? writeErrors[0] : undefined;
  if (first && typeof first === "object") {
    return nameWriteError(first);
  }

  // The write was applied but not acknowledged by enough members in time.
  if (writeConcernError && typeof writeConcernError === "object") {
    const { codeName } = writeConcernError as { codeName?: unknown };
    return typeof codeName === "string" ? codeName : "WriteConcernError";
  }
  return undefined;
}

function nameWriteError(error: object): string {
  const { code } = error as { code?: unknown };
  return typeof code === "number"
    ? (WRITE_ERROR_NAMES.get(code) ?? `WriteError ${code}`)
    : "WriteError";
}
