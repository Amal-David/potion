import { describe, expect, it } from "vitest";

import {
  DEFAULT_ITERATIONS,
  encodePbkdf2Record,
  hashPassphrase,
} from "./hash-password.mjs";

describe("hash-password helpers", () => {
  it("encodes the backend password record without base64 padding", () => {
    const record = encodePbkdf2Record({
      iterations: DEFAULT_ITERATIONS,
      salt: Uint8Array.from([0, 1, 2]),
      hash: Uint8Array.from([253, 254, 255]),
    });

    expect(record).toBe("pbkdf2-sha256$50000$AAEC$_f7_");
  });

  it("matches the PBKDF2-HMAC-SHA256 test vector", () => {
    const record = hashPassphrase("password", {
      iterations: 1,
      salt: Buffer.from("salt"),
      keyBytes: 32,
    });
    const [, iterations, encodedSalt, encodedHash] = record.split("$");

    expect(iterations).toBe("1");
    expect(encodedSalt).toBe("c2FsdA");
    expect(Buffer.from(encodedHash, "base64url").toString("hex")).toBe(
      "120fb6cffcf8b32c43e7225256c4f837a86548c92ccc35480805987cb70be17b",
    );
    expect(record).not.toContain("password");
  });

  it("uses a fresh salt for normal hashes", () => {
    const first = hashPassphrase("fixture passphrase");
    const second = hashPassphrase("fixture passphrase");

    expect(first).toMatch(/^pbkdf2-sha256\$50000\$[^$]+\$[^$]+$/);
    expect(second).toMatch(/^pbkdf2-sha256\$50000\$[^$]+\$[^$]+$/);
    expect(first).not.toBe(second);
    expect(first).not.toContain("fixture passphrase");
    expect(second).not.toContain("fixture passphrase");
  });
});
