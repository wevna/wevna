#!/usr/bin/env node
import { parseArgs } from "node:util";
import { openRecording } from "./open-recording.js";
import { SDK_VERSION } from "./shared-state.js";

const HELP = `Usage: wevna open <recording.jsonl> [--port <port>] [--host <host>]

Opens a recording in the dashboard. The application that made it does not have
to be running.

To start Wevna with an application, without changing its code:

  node --import @wevna/sdk/register app.js

  WEVNA_PORT    dashboard port (default 4123)
  WEVNA_HOST    interface to listen on (default localhost)
  WEVNA_RECORD  also record the session to this file
`;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function parse() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        port: { type: "string" },
        host: { type: "string" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "v" },
      },
    });
  } catch (error) {
    return fail(`${error instanceof Error ? error.message : error}\n\n${HELP}`);
  }
}

const { values, positionals } = parse();
const [command, file, ...extra] = positionals;

if (values.version) {
  console.log(SDK_VERSION);
} else if (values.help || command === undefined) {
  console.log(HELP);
} else if (command !== "open" || file === undefined || extra.length > 0) {
  fail(HELP);
} else {
  const port = values.port === undefined ? undefined : Number(values.port);
  if (port !== undefined && !(Number.isInteger(port) && port >= 0 && port <= 65_535)) {
    fail(`Not a port number: ${values.port}`);
  }
  try {
    const result = await openRecording(file, { port, host: values.host });
    if (!result.ok) {
      fail(`Could not open ${file}: ${result.error.message}`);
    }
    console.log(`${file} is open at ${result.recording.url}\nPress Ctrl+C to close it.`);
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
}
