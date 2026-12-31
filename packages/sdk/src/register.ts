// node --import @wevna/sdk/register app.js
//
// Starts Wevna before the application loads, without touching its code.
// Configured through the environment, since there is no call to pass options to.
import { isMainThread } from "node:worker_threads";
import { runtime } from "./shared-runtime.js";

function report(error: unknown): void {
  const reason = error instanceof Error ? error.message : String(error);
  console.error(`[wevna] The application is running without Wevna. ${reason}`);
}

function portFromEnvironment(): number | undefined {
  const value = process.env.WEVNA_PORT;
  if (!value) {
    return undefined;
  }
  const port = Number(value);
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new Error(`WEVNA_PORT is not a port number: ${value}`);
  }
  return port;
}

// Worker threads load this file again, and the process already has its runtime.
if (isMainThread) {
  try {
    await runtime.start(
      { port: portFromEnvironment(), host: process.env.WEVNA_HOST || undefined },
      // A script that has finished should still exit on its own.
      { keepProcessAlive: false },
    );
    if (process.env.WEVNA_RECORD) {
      await runtime.startRecording(process.env.WEVNA_RECORD);
      process.once("beforeExit", () => {
        runtime.stopRecording().catch(report);
      });
    }
  } catch (error) {
    // Most often the port is taken, by another application or by a sibling
    // process of this one. Not a reason to stop the application.
    report(error);
  }
}
