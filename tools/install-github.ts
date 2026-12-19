/**
 * Installer helper: downloads the newest app files from GitHub and applies
 * them to the local app folder before dependencies are installed and the
 * server is built. Only managed app paths are replaced; .git, data,
 * node_modules and .build stay untouched.
 */

import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  extractGitHubSourceArchive,
  fetchUpdateBytes,
  isValidVersion,
  packageInfo,
  replaceManagedApp,
  restoreManagedApp,
  snapshotManagedApp,
  UPDATE_ARCHIVE_MAX_BYTES,
} from "../src/server/update-format";

export const GITHUB_SOURCE_REPO = "Gewinnernoah/tecstation";
export const GITHUB_SOURCE_REF = "main";
export const GITHUB_SOURCE_URL = `https://github.com/${GITHUB_SOURCE_REPO}/archive/refs/heads/${GITHUB_SOURCE_REF}.tar.gz`;

export type SourceSyncResult = {
  version: string;
  files: number;
  bytes: number;
  /** Present when keepSnapshot is set: previous managed app files for a later rollback. */
  rollbackDir?: string;
};

export async function applyLatestSource(options: {
  appRoot: string;
  archiveUrl?: string;
  timeoutMs?: number;
  keepSnapshot?: boolean;
}): Promise<SourceSyncResult> {
  const archiveUrl = options.archiveUrl || GITHUB_SOURCE_URL;
  const { data } = await fetchUpdateBytes(archiveUrl, UPDATE_ARCHIVE_MAX_BYTES, options.timeoutMs ?? 120_000);
  const staging = mkdtempSync(join(tmpdir(), "tecstation-source-"));
  let snapshotDir = "";
  let keepSnapshot = false;
  try {
    const extracted = extractGitHubSourceArchive(data, staging);
    if (extracted.files <= 0) throw new Error("GitHub-Archiv enthält keine passenden Programmdateien.");
    for (const required of ["package.json", "bun.lock", "src/server/index.ts", "src/server/update-format.ts"]) {
      if (!existsSync(join(staging, required))) {
        throw new Error(`Pflichtdatei fehlt im GitHub-Archiv: ${required}`);
      }
    }
    const pkg = packageInfo(staging);
    if (pkg.name !== "tecstation") throw new Error("Das GitHub-Archiv gehört nicht zu TEC Station.");
    if (!isValidVersion(pkg.version)) throw new Error("Die Version im GitHub-Archiv ist ungültig.");

    snapshotDir = mkdtempSync(join(tmpdir(), "tecstation-source-backup-"));
    snapshotManagedApp(options.appRoot, snapshotDir);
    try {
      replaceManagedApp(options.appRoot, staging);
    } catch (error) {
      try {
        restoreManagedApp(options.appRoot, snapshotDir);
      } catch (restoreError: any) {
        keepSnapshot = true;
        throw new Error(
          `Programmdateien konnten nicht ersetzt werden (${String((error as any)?.message || error)}). ` +
            `Wiederherstellen fehlgeschlagen: ${String(restoreError?.message || restoreError)}. ` +
            `Sicherung der vorherigen Programmdateien: ${snapshotDir}`
        );
      }
      throw error;
    }
    const result: SourceSyncResult = { version: pkg.version, files: extracted.files, bytes: extracted.bytes };
    if (options.keepSnapshot) {
      keepSnapshot = true;
      result.rollbackDir = snapshotDir;
    }
    return result;
  } finally {
    try {
      rmSync(staging, { recursive: true, force: true });
    } catch {
      /* temp cleanup is best effort */
    }
    if (snapshotDir && !keepSnapshot) {
      try {
        rmSync(snapshotDir, { recursive: true, force: true });
      } catch {
        /* temp cleanup is best effort */
      }
    }
  }
}
