import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";

/**
 * Points the app at a fresh embedded Postgres in a temp folder, never the real database.
 * Call before importing anything that touches the database; each test file runs in its own
 * process, so each gets its own.
 */
export function withTempDb() {
  const dir = mkdtempSync(join(tmpdir(), "pulse-test-"));
  process.env.PGLITE_DIR = dir;
  delete process.env.DATABASE_URL;
  delete process.env.VERCEL;
  after(() => rmSync(dir, { recursive: true, force: true }));
}
