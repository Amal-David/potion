const encoder = new TextEncoder();

export const SESSION_COOKIE = "quillflare_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;
export const PBKDF2_FALLBACK_ITERATIONS = 150_000;

export interface PasswordEnvironment {
  OWNER_PASSWORD_HASH?: string;
  OWNER_PASSWORD?: string;
}

interface ParsedPasswordHash {
  iterations: number;
  salt: Uint8Array;
  digest: Uint8Array;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64Decode(value: string): Uint8Array | null {
  try {
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
    const binary = atob(normalized);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  } catch {
    return null;
  }
}

function utf8(value: string): Uint8Array {
  return encoder.encode(value);
}

function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
  let difference = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    difference |= (left[index] ?? 0) ^ (right[index] ?? 0);
  }
  return difference === 0;
}

async function deriveBits(password: string, salt: Uint8Array, iterations: number, length: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", utf8(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    key,
    length * 8,
  );
  return new Uint8Array(bits);
}

function parsePbkdf2Hash(encoded: string): ParsedPasswordHash | null {
  const parts = encoded.split("$");
  let iterationsPart: string | undefined;
  let saltPart: string | undefined;
  let digestPart: string | undefined;
  let saltIsText = false;

  if (parts[0] === "pbkdf2-sha256" && parts.length === 4) {
    [, iterationsPart, saltPart, digestPart] = parts;
  } else if (parts[0] === "pbkdf2_sha256" && parts.length === 4) {
    [, iterationsPart, saltPart, digestPart] = parts;
    saltIsText = true;
  } else if (parts[0] === "pbkdf2" && parts[1] === "sha256" && parts.length === 5) {
    [, , iterationsPart, saltPart, digestPart] = parts;
    saltIsText = true;
  } else {
    return null;
  }

  const iterations = Number(iterationsPart);
  if (!Number.isSafeInteger(iterations) || iterations < 10_000 || iterations > 1_000_000) {
    return null;
  }
  if (!saltPart || !digestPart) {
    return null;
  }

  const salt = saltIsText ? utf8(saltPart) : base64Decode(saltPart);
  const digest = base64Decode(digestPart);
  if (!salt || salt.length < 8 || !digest || digest.length < 16 || digest.length > 64) {
    return null;
  }

  return { iterations, salt, digest };
}

export function encodePbkdf2Hash(password: string, salt: Uint8Array, iterations = 50_000): Promise<string> {
  return deriveBits(password, salt, iterations, 32).then(
    (digest) => `pbkdf2-sha256$${iterations}$${base64UrlEncode(salt)}$${base64UrlEncode(digest)}`,
  );
}

export async function verifyPbkdf2Password(password: string, encoded: string): Promise<boolean> {
  const parsed = parsePbkdf2Hash(encoded);
  if (!parsed) {
    throw new Error("OWNER_PASSWORD_HASH must be a supported PBKDF2-SHA256 value");
  }
  const actual = await deriveBits(password, parsed.salt, parsed.iterations, parsed.digest.length);
  return equalBytes(actual, parsed.digest);
}

function isLocalDevelopmentRequest(request: Request): boolean {
  const hostname = new URL(request.url).hostname.toLowerCase();
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]" || hostname === "::1";
}

export async function verifyConfiguredPassword(
  env: PasswordEnvironment,
  request: Request,
  password: string,
): Promise<boolean> {
  const configuredHash = env.OWNER_PASSWORD_HASH?.trim();
  if (configuredHash) {
    return verifyPbkdf2Password(password, configuredHash);
  }

  const developmentPassword = env.OWNER_PASSWORD;
  if (!developmentPassword || !isLocalDevelopmentRequest(request)) {
    return false;
  }

  const salt = utf8("quillflare-development-password-fallback-v1");
  const expected = await deriveBits(developmentPassword, salt, PBKDF2_FALLBACK_ITERATIONS, 32);
  const actual = await deriveBits(password, salt, PBKDF2_FALLBACK_ITERATIONS, 32);
  return equalBytes(actual, expected);
}

export async function createSessionToken(): Promise<string> {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

export async function hashSessionToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", utf8(token));
  return base64UrlEncode(new Uint8Array(digest));
}

export async function signSessionToken(token: string, secret: string): Promise<string> {
  if (!secret) {
    throw new Error("SESSION_SECRET is not configured");
  }
  const key = await crypto.subtle.importKey("raw", utf8(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, utf8(`quillflare-session-v1:${token}`));
  return `${token}.${base64UrlEncode(new Uint8Array(signature))}`;
}

export async function verifySignedSession(value: string, secret: string): Promise<string | null> {
  const separator = value.lastIndexOf(".");
  if (separator <= 0 || separator === value.length - 1 || !secret) {
    return null;
  }
  const token = value.slice(0, separator);
  const signature = value.slice(separator + 1);
  const expected = await signSessionToken(token, secret);
  const expectedSignature = expected.slice(expected.lastIndexOf(".") + 1);
  const actualBytes = base64Decode(signature);
  const expectedBytes = base64Decode(expectedSignature);
  return actualBytes && expectedBytes && equalBytes(actualBytes, expectedBytes) ? token : null;
}

export function readCookie(header: string | undefined, name = SESSION_COOKIE): string | null {
  if (!header) {
    return null;
  }
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) {
      continue;
    }
    if (part.slice(0, separator).trim() === name) {
      return part.slice(separator + 1).trim() || null;
    }
  }
  return null;
}

export function serializeSessionCookie(value: string, requestUrl: string, maxAge: number): string {
  const secure = new URL(requestUrl).protocol === "https:" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`;
}
