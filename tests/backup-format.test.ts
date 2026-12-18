import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { backupKeyPath } from "../src/server/backup-verification";
import {
  backupBundlePaths,
  hasBackupBundle,
  hashFile,
  manifestFiles,
  safeBundlePath,
  verifyBackupBundle,
} from "../src/server/backup-format";

const directory = mkdtempSync(join(import.meta.dir, "backup-format-"));

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

describe("backup bundle format", () => {
  test("derives manifest and files paths from the database name", () => {
    expect(backupBundlePaths(join(directory, "backup-1.sqlite"))).toEqual({
      base: join(directory, "backup-1"),
      manifestPath: join(directory, "backup-1.manifest.json"),
      filesDir: join(directory, "backup-1.files"),
    });
  });

  test("requires both manifest and files directory", () => {
    const backup = join(directory, "backup-2.sqlite");
    const paths = backupBundlePaths(backup);
    expect(hasBackupBundle(backup)).toBe(false);
    writeFileSync(paths.manifestPath, "{}");
    expect(hasBackupBundle(backup)).toBe(false);
    mkdirSync(paths.filesDir);
    expect(hasBackupBundle(backup)).toBe(true);
  });

  test("lists files with stable relative paths, sizes and SHA-256 checksums", async () => {
    const filesDir = join(directory, "bundle.files");
    mkdirSync(join(filesDir, "uploads", "rooms"), { recursive: true });
    mkdirSync(join(filesDir, "signatures"), { recursive: true });
    writeFileSync(join(filesDir, "uploads", "rooms", "plan.txt"), "plan");
    writeFileSync(join(filesDir, "signatures", "handover.txt"), "signature");

    const files = await manifestFiles(filesDir);
    expect(files.map((file) => file.path)).toEqual([
      "signatures/handover.txt",
      "uploads/rooms/plan.txt",
    ]);
    expect(files[0].size).toBe(9);
    expect(files[0].sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(files[1].sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  test("verifies a complete bundle and detects a changed upload file", async () => {
    const backup = join(directory, "bundle-test.sqlite");
    const database = new Database(backup);
    database.exec("CREATE TABLE vault_entries (id TEXT PRIMARY KEY, secret_enc TEXT, notes_enc TEXT)");
    database.close();
    const keyPath = backupKeyPath(backup);
    writeFileSync(keyPath, `${Buffer.alloc(32, 5).toString("base64")}\n`);
    const paths = backupBundlePaths(backup);
    mkdirSync(join(paths.filesDir, "uploads"), { recursive: true });
    writeFileSync(join(paths.filesDir, "uploads", "a.txt"), "original");
    const files = await manifestFiles(paths.filesDir);
    const manifest = {
      version: 1 as const,
      name: "bundle-test.sqlite",
      created_at: Date.now(),
      database: { name: "bundle-test.sqlite", size: statSync(backup).size, sha256: await hashFile(backup) },
      key: { name: "bundle-test.key", size: statSync(keyPath).size, sha256: await hashFile(keyPath) },
      files,
    };
    writeFileSync(paths.manifestPath, `${JSON.stringify(manifest)}\n`);

    const ok = await verifyBackupBundle(backup);
    expect(ok.ok).toBe(true);
    expect(ok.verification?.checks.manifest).toBe(true);
    expect(ok.verification?.checks.files).toBe(true);

    writeFileSync(join(paths.filesDir, "uploads", "a.txt"), "tampered");
    const bad = await verifyBackupBundle(backup);
    expect(bad.ok).toBe(false);
    expect(bad.error).toContain("Prüfsumme der Datei");
    expect(bad.verification?.checks.files).toBe(false);
  });

  test("rejects manifest paths that could escape the staging directory", () => {
    expect(safeBundlePath("uploads/rooms/plan.txt")).toBe("uploads/rooms/plan.txt");
    expect(safeBundlePath("../vault.key")).toBeNull();
    expect(safeBundlePath("uploads/../../vault.key")).toBeNull();
    expect(safeBundlePath("/absolute/file")).toBeNull();
    expect(safeBundlePath("C:/absolute/file")).toBeNull();
    expect(safeBundlePath("uploads\\..\\vault.key")).toBeNull();
    expect(safeBundlePath("")).toBeNull();
  });
});
