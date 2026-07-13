#!/usr/bin/env node

import { spawn } from "node:child_process";
import { rm } from "node:fs/promises";
import { resolve } from "node:path";

await rm(resolve(".wrangler", "deploy", "config.json"), { force: true });

const executable = resolve("node_modules", ".bin", process.platform === "win32" ? "wrangler.cmd" : "wrangler");
const child = spawn(executable, ["pages", "deploy"], {
  cwd: resolve("cloudflare-pages"),
  stdio: "inherit",
});

child.once("error", (error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});

child.once("exit", (code, signal) => {
  if (signal) {
    console.error(`Wrangler exited after receiving ${signal}.`);
    process.exitCode = 1;
    return;
  }
  process.exitCode = code ?? 1;
});
