import { describe, expect, it } from "vitest";

import {
  parseJsonc,
  validateFreeTierConfig,
} from "./check-free-tier.mjs";

const validConfig = {
  name: "quillflare",
  main: "worker/index.ts",
  assets: {
    binding: "ASSETS",
    directory: "./dist/client",
  },
  d1_databases: [{ binding: "DB", database_name: "quillflare" }],
};

describe("check-free-tier helpers", () => {
  it("parses comments, trailing commas, and comment-like strings", () => {
    const config = parseJsonc(`
      {
        // The URL must remain inside the string.
        "homepage": "https://example.test/a//b",
        "assets": { "binding": "ASSETS", },
        "d1_databases": [
          { "binding": "DB", "database_name": "quillflare", },
        ], /* block comment */
      }
    `);

    expect(config.homepage).toBe("https://example.test/a//b");
    expect(validateFreeTierConfig(config)).toEqual({ ok: true, errors: [] });
  });

  it("accepts exactly Static Assets and one D1 binding", () => {
    expect(validateFreeTierConfig(validConfig)).toEqual({ ok: true, errors: [] });
  });

  it.each([
    ["r2_buckets", "R2"],
    ["durable_objects", "Durable Objects"],
    ["queues", "Queues"],
    ["ai", "Workers AI"],
    ["analytics_engine_datasets", "Analytics Engine"],
    ["vectorize", "Vectorize"],
    ["hyperdrive", "Hyperdrive"],
    ["browser", "Browser Rendering"],
  ])("rejects the paid/non-required %s binding", (key, label) => {
    const result = validateFreeTierConfig({ ...validConfig, [key]: [{}] });

    expect(result.ok).toBe(false);
    expect(result.errors).toContain(
      `${key} declares ${label}, which is not allowed in the V1 free-tier lane.`,
    );
  });

  it("rejects forbidden bindings nested in an environment", () => {
    const result = validateFreeTierConfig({
      ...validConfig,
      env: { production: { queues: [{ binding: "TASKS" }] } },
    });

    expect(result.ok).toBe(false);
    expect(result.errors).toContain(
      "env.production.queues declares Queues, which is not allowed in the V1 free-tier lane.",
    );
  });

  it("reports missing assets and any D1 count other than one", () => {
    const result = validateFreeTierConfig({
      d1_databases: [validConfig.d1_databases[0], validConfig.d1_databases[0]],
    });

    expect(result.ok).toBe(false);
    expect(result.errors).toEqual([
      "Missing Static Assets: expected an `assets` configuration.",
      "Invalid D1 bindings: expected exactly one entry in `d1_databases`, found 2.",
    ]);
  });

  it("requires a binding name on both required resources", () => {
    const result = validateFreeTierConfig({
      assets: { directory: "./dist/client" },
      d1_databases: [{ database_name: "quillflare" }],
    });

    expect(result.ok).toBe(false);
    expect(result.errors).toEqual([
      "Invalid Static Assets: `assets.binding` must be a non-empty binding name.",
      "Invalid D1 binding: `d1_databases[0].binding` must be a non-empty binding name.",
    ]);
  });
});
