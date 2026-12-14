#!/usr/bin/env node
import { argv, env, exit, version } from "node:process";
import { main } from "./index.ts";

exit(await main(argv.slice(2), env, version));
