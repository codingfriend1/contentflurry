#!/usr/bin/env node
import { argv, env, exit, stderr, version } from "node:process";
import { createLogger, logCrashes, logFormatFor } from "@contentflurry/core";
import { main } from "./index.ts";

// An error nothing expected goes to the log with its stack and secrets hidden, then the command stops.
logCrashes(createLogger(logFormatFor(env, stderr.isTTY === true)));
exit(await main(argv.slice(2), env, version));
