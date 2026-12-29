#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// FluidForge Headless CLI entrypoint.

import { runCli } from './index.ts';

const result = await runCli(process.argv.slice(2));
if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
process.exitCode = result.exitCode;
