import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  fileURLToPath(
    new URL(
      "../../database/migrations/20261223_delivery_addresses.sql",
      import.meta.url,
    ),
  ),
  "utf8",
);

describe("delivery address migration", () => {
  it("adds a profile address and an independent order snapshot", () => {
    expect(migration).toMatch(
      /ALTER TABLE users\s+ADD COLUMN IF NOT EXISTS delivery_address VARCHAR\(500\);/,
    );
    expect(migration).toMatch(
      /ALTER TABLE orders\s+ADD COLUMN IF NOT EXISTS delivery_address VARCHAR\(500\);/,
    );
  });
});
