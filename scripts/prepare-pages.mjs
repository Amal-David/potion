#!/usr/bin/env node

import { copyFile, stat } from "node:fs/promises";
import { resolve } from "node:path";

const workerBundle = resolve("dist/potion/index.js");
const pagesWorker = resolve("dist/client/_worker.js");

await stat(workerBundle);
await stat(resolve("dist/client/index.html"));
await copyFile(workerBundle, pagesWorker);

console.log("Prepared Potion Pages bundle with the Worker entry at dist/client/_worker.js.");
