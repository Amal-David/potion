#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_PATH = fileURLToPath(import.meta.url);

export const FORBIDDEN_BINDINGS = Object.freeze({
  kv_namespaces: "KV Namespace",
  r2_buckets: "R2",
  durable_objects: "Durable Objects",
  queues: "Queues",
  ai: "Workers AI",
  analytics_engine_datasets: "Analytics Engine",
  vectorize: "Vectorize",
  hyperdrive: "Hyperdrive",
  browser: "Browser Rendering",
  browser_rendering: "Browser Rendering",
  services: "Service",
  dispatch_namespaces: "Dispatch Namespace",
  send_email: "Email Service",
  mtls_certificates: "mTLS Certificate",
  pipelines: "Pipelines",
  unsafe: "Custom unsafe",
});

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function stripJsonComments(source) {
  if (typeof source !== "string") throw new TypeError("JSONC source must be a string");

  let output = "";
  let inString = false;
  let escaped = false;

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    const nextCharacter = source[index + 1];

    if (inString) {
      output += character;
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') inString = false;
      continue;
    }

    if (character === '"') {
      inString = true;
      output += character;
      continue;
    }

    if (character === "/" && nextCharacter === "/") {
      output += "  ";
      index += 2;
      while (index < source.length && source[index] !== "\n" && source[index] !== "\r") {
        output += " ";
        index += 1;
      }
      index -= 1;
      continue;
    }

    if (character === "/" && nextCharacter === "*") {
      output += "  ";
      index += 2;
      while (index < source.length) {
        if (source[index] === "*" && source[index + 1] === "/") {
          output += "  ";
          index += 2;
          break;
        }
        output += source[index] === "\n" || source[index] === "\r" ? source[index] : " ";
        index += 1;
      }
      index -= 1;
      continue;
    }

    output += character;
  }

  return output;
}

export function removeTrailingCommas(source) {
  let output = "";
  let inString = false;
  let escaped = false;

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];

    if (inString) {
      output += character;
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') inString = false;
      continue;
    }

    if (character === '"') {
      inString = true;
      output += character;
      continue;
    }

    if (character === ",") {
      let lookahead = index + 1;
      while (lookahead < source.length && /\s/.test(source[lookahead])) lookahead += 1;
      if (source[lookahead] === "}" || source[lookahead] === "]") continue;
    }

    output += character;
  }

  return output;
}

export function parseJsonc(source) {
  try {
    const normalized = removeTrailingCommas(stripJsonComments(source));
    return JSON.parse(normalized);
  } catch (error) {
    throw new Error(`Invalid JSONC: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function scopeLabel(prefix, key) {
  return prefix ? `${prefix}.${key}` : key;
}

function addForbiddenBindingErrors(scope, prefix, errors) {
  for (const [key, label] of Object.entries(FORBIDDEN_BINDINGS)) {
    if (Object.prototype.hasOwnProperty.call(scope, key)) {
      errors.push(`${scopeLabel(prefix, key)} declares ${label}, which is not allowed in Potion's free-tier lane.`);
    }
  }
}

export function validateFreeTierConfig(config) {
  const errors = [];
  if (!isRecord(config)) {
    return { ok: false, errors: ["The Wrangler config root must be a JSON object."] };
  }

  const hasPagesAssets = typeof config.pages_build_output_dir === "string" && config.pages_build_output_dir.trim() !== "";
  if (!Object.prototype.hasOwnProperty.call(config, "assets") && !hasPagesAssets) {
    errors.push("Missing Static Assets: expected an `assets` configuration or `pages_build_output_dir`.");
  } else if (Object.prototype.hasOwnProperty.call(config, "assets") && !isRecord(config.assets)) {
    errors.push("Invalid Static Assets: `assets` must be an object.");
  } else if (isRecord(config.assets) && (typeof config.assets.binding !== "string" || config.assets.binding.trim() === "")) {
    errors.push("Invalid Static Assets: `assets.binding` must be a non-empty binding name.");
  }

  if (!Array.isArray(config.d1_databases)) {
    errors.push("Missing D1 binding: expected exactly one entry in `d1_databases`.");
  } else if (config.d1_databases.length !== 1) {
    errors.push(
      "Invalid D1 bindings: expected exactly one entry in `d1_databases`, found " +
        config.d1_databases.length +
        ".",
    );
  } else if (!isRecord(config.d1_databases[0])) {
    errors.push("Invalid D1 binding: the single `d1_databases` entry must be an object.");
  } else if (typeof config.d1_databases[0].binding !== "string" || config.d1_databases[0].binding.trim() === "") {
    errors.push("Invalid D1 binding: `d1_databases[0].binding` must be a non-empty binding name.");
  }

  addForbiddenBindingErrors(config, "", errors);

  if (Object.prototype.hasOwnProperty.call(config, "env")) {
    if (!isRecord(config.env)) {
      errors.push("Invalid environments: `env` must be an object when present.");
    } else {
      for (const [environment, environmentConfig] of Object.entries(config.env)) {
        if (!isRecord(environmentConfig)) {
          errors.push("Invalid environment: `env." + environment + "` must be an object.");
          continue;
        }
        addForbiddenBindingErrors(environmentConfig, `env.${environment}`, errors);
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

export function formatValidationErrors(errors) {
  return errors.map((error) => `- ${error}`).join("\n");
}

export async function main(argv = process.argv.slice(2), cwd = process.cwd()) {
  if (argv.length > 1) {
    console.error("Usage: node scripts/check-free-tier.mjs [wrangler.jsonc path]");
    return 1;
  }

  const configPath = resolve(cwd, argv[0] ?? "wrangler.jsonc");
  let source;
  try {
    source = await readFile(configPath, "utf8");
  } catch (error) {
    console.error(`Unable to read ${configPath}: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }

  let config;
  try {
    config = parseJsonc(source);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }

  const result = validateFreeTierConfig(config);
  if (!result.ok) {
    console.error("Potion free-tier config check failed:");
    console.error(formatValidationErrors(result.errors));
    return 1;
  }

  console.log("Potion free-tier config OK: Static Assets + 1 D1 binding; no paid/non-required bindings detected.");
  return 0;
}

if (resolve(process.argv[1] ?? "") === SCRIPT_PATH) {
  process.exitCode = await main();
}
