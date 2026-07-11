#!/usr/bin/env node

import { pbkdf2Sync, randomBytes } from "node:crypto";
import { createInterface } from "node:readline";
import { resolve } from "node:path";
import { stderr, stdin, stdout } from "node:process";
import { fileURLToPath } from "node:url";

export const PBKDF2_SCHEME = "pbkdf2-sha256";
export const DEFAULT_ITERATIONS = 50_000;
export const DEFAULT_SALT_BYTES = 16;
export const DEFAULT_KEY_BYTES = 32;

const SCRIPT_PATH = fileURLToPath(import.meta.url);

const USAGE = `Usage: node scripts/hash-password.mjs [--password <passphrase>]

Prompts for an owner passphrase without echo when the terminal supports raw
input. --password is intended for automation and emits a visible warning.
`;

function asBuffer(value, name) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  throw new TypeError(`${name} must be a Buffer or Uint8Array`);
}

function validateIterations(iterations) {
  if (!Number.isSafeInteger(iterations) || iterations < 1) {
    throw new RangeError("iterations must be a positive safe integer");
  }
}

export function encodePbkdf2Record({ iterations, salt, hash }) {
  validateIterations(iterations);
  const saltBytes = asBuffer(salt, "salt");
  const hashBytes = asBuffer(hash, "hash");

  if (saltBytes.length === 0) throw new RangeError("salt must not be empty");
  if (hashBytes.length === 0) throw new RangeError("hash must not be empty");

  return [
    PBKDF2_SCHEME,
    iterations,
    saltBytes.toString("base64url"),
    hashBytes.toString("base64url"),
  ].join("$");
}

export function hashPassphrase(
  passphrase,
  {
    iterations = DEFAULT_ITERATIONS,
    salt = randomBytes(DEFAULT_SALT_BYTES),
    keyBytes = DEFAULT_KEY_BYTES,
  } = {},
) {
  if (typeof passphrase !== "string" || passphrase.length === 0) {
    throw new TypeError("passphrase must be a non-empty string");
  }
  validateIterations(iterations);
  if (!Number.isSafeInteger(keyBytes) || keyBytes < 1) {
    throw new RangeError("keyBytes must be a positive safe integer");
  }

  const saltBytes = asBuffer(salt, "salt");
  const hash = pbkdf2Sync(passphrase, saltBytes, iterations, keyBytes, "sha256");
  return encodePbkdf2Record({ iterations, salt: saltBytes, hash });
}

function removeLastCodePoint(value) {
  const codePoints = Array.from(value);
  codePoints.pop();
  return codePoints.join("");
}

function readRawPassphrase({ input, output, prompt }) {
  return new Promise((resolve, reject) => {
    let passphrase = "";
    let settled = false;

    const cleanup = () => {
      input.removeListener("data", onData);
      input.removeListener("error", onError);
      input.pause();
      input.setRawMode(false);
    };

    const finish = (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      output.write("\n");
      if (error) reject(error);
      else resolve(passphrase);
    };

    const onError = (error) => finish(error);
    const onData = (chunk) => {
      for (const character of chunk) {
        if (character === "\u0003") {
          finish(new Error("Input cancelled"));
          return;
        }
        if (character === "\u0004") {
          finish(new Error("Input closed before the passphrase was entered"));
          return;
        }
        if (character === "\r" || character === "\n") {
          finish();
          return;
        }
        if (character === "\u0008" || character === "\u007f") {
          passphrase = removeLastCodePoint(passphrase);
        } else {
          passphrase += character;
        }
      }
    };

    input.on("data", onData);
    input.on("error", onError);
    input.setRawMode(true);
    input.setEncoding("utf8");
    input.resume();
    output.write(prompt);
  });
}

function readLinePassphrase({ input, output, prompt }) {
  return new Promise((resolve, reject) => {
    const lineReader = createInterface({ input, output, terminal: Boolean(input.isTTY) });
    lineReader.question(prompt, (answer) => {
      lineReader.close();
      resolve(answer);
    });
    lineReader.on("error", reject);
  });
}

export async function readPassphrase({ input = stdin, output = stdout, prompt = "Passphrase: " } = {}) {
  if (input.isTTY && typeof input.setRawMode === "function") {
    return readRawPassphrase({ input, output, prompt });
  }

  if (input.isTTY) {
    stderr.write("Warning: hidden terminal input is unavailable; the passphrase may be visible.\n");
  }
  return readLinePassphrase({ input, output, prompt });
}

export function parseArgs(argv) {
  let password;
  let passwordProvided = false;

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--help" || argument === "-h") {
      return { help: true, password, passwordProvided };
    }
    if (argument === "--password") {
      if (index + 1 >= argv.length) throw new Error("--password requires a value");
      password = argv[index + 1];
      passwordProvided = true;
      index += 1;
      continue;
    }
    if (argument.startsWith("--password=")) {
      password = argument.slice("--password=".length);
      passwordProvided = true;
      continue;
    }
    throw new Error(`Unknown argument: ${argument}`);
  }

  return { help: false, password, passwordProvided };
}

export async function main(argv = process.argv.slice(2)) {
  try {
    const options = parseArgs(argv);
    if (options.help) {
      stdout.write(USAGE);
      return 0;
    }

    let passphrase = options.password;
    if (options.passwordProvided) {
      stderr.write("Warning: --password exposes the passphrase to shell history and process inspection.\n");
    } else {
      passphrase = await readPassphrase();
    }

    if (typeof passphrase !== "string" || passphrase.length === 0) {
      throw new Error("Passphrase must not be empty");
    }

    stdout.write(`${hashPassphrase(passphrase)}\n`);
    return 0;
  } catch (error) {
    stderr.write(`Error: ${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}

if (resolve(process.argv[1] ?? "") === SCRIPT_PATH) {
  process.exitCode = await main();
}
