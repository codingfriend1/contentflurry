#!/usr/bin/env node
import "./small-heap.ts";
import { argv, env, exit, stderr, version } from "node:process";

// Loaded after the line above has run, and not beside it, so reading all this code counts too.
const { createLogger, logCrashes, logFormatFor } = await import("@contentflurry/core");
const { main } = await import("./index.ts");

// An error nothing expected goes to the log with its stack and secrets hidden, then the command stops.
logCrashes(createLogger(logFormatFor(env, stderr.isTTY === true)));
exit(await main(argv.slice(2), env, version));
