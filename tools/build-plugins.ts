import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { deflateRawSync } from "node:zlib";
import {
  PLUGIN_MANIFEST_NAME,
  allowedPluginFileExtension,
  readPluginPackage,
  safePluginRelativePath,
  validatePluginManifest,
} from "../src/server/plugin-format";

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

type ZipInput = { name: string; data: Buffer };

function makeZip(entries: ZipInput[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const raw = entry.data;
    const compressed = deflateRawSync(raw);
    const checksum = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x031e, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(((0o100644 << 16) >>> 0) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    localParts.push(local, name, compressed);
    centralParts.push(central, name);
    offset += local.length + name.length + compressed.length;
  }
  const central = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(central.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, central, eocd]);
}

function collectFiles(dir: string, base = dir): ZipInput[] {
  const files: ZipInput[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith(".")) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectFiles(full, base));
      continue;
    }
    if (!entry.isFile()) continue;
    const relativePath = relative(base, full).split(sep).join("/");
    const safePath = safePluginRelativePath(relativePath, `Datei "${relativePath}"`);
    if (!allowedPluginFileExtension(safePath)) {
      throw new Error(`Nicht erlaubter Dateityp im Plugin-Ordner: ${relativePath}`);
    }
    files.push({ name: safePath, data: readFileSync(full) });
  }
  return files;
}

export function buildPlugins(sourceRoot: string, outDir: string): { id: string; version: string; file: string; bytes: number }[] {
  const source = resolve(sourceRoot);
  const target = resolve(outDir);
  mkdirSync(target, { recursive: true, mode: 0o700 });
  const results: { id: string; version: string; file: string; bytes: number }[] = [];
  for (const entry of readdirSync(source, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const pluginDir = join(source, entry.name);
    const manifestPath = join(pluginDir, PLUGIN_MANIFEST_NAME);
    if (!existsSync(manifestPath) || !statSync(manifestPath).isFile()) continue;
    const manifest = validatePluginManifest(JSON.parse(readFileSync(manifestPath, "utf8")));
    if (manifest.id !== entry.name) {
      throw new Error(`Ordner "${entry.name}" passt nicht zur Plugin-Kennung "${manifest.id}".`);
    }
    const files = collectFiles(pluginDir);
    const zip = makeZip(files);
    readPluginPackage(zip);
    const fileName = `${manifest.id}-${manifest.version}.zip`;
    const stalePattern = new RegExp(`^${manifest.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-.*\\.zip$`);
    for (const existing of readdirSync(target)) {
      if (existing !== fileName && stalePattern.test(existing)) unlinkSync(join(target, existing));
    }
    writeFileSync(join(target, fileName), zip, { mode: 0o600 });
    results.push({ id: manifest.id, version: manifest.version, file: fileName, bytes: zip.length });
  }
  return results;
}

if (import.meta.main) {
  const root = resolve(import.meta.dir, "..");
  const outDir = resolve(process.argv[2] || join(root, "data", "plugins"));
  const sourceDir = resolve(process.argv[3] || join(root, "tools", "plugin-src"));
  const built = buildPlugins(sourceDir, outDir);
  if (!built.length) {
    console.error("Keine Plugins in tools/plugin-src gefunden.");
    process.exit(1);
  }
  for (const plugin of built) {
    console.log(`${plugin.file}  (${plugin.id} v${plugin.version}, ${Math.round(plugin.bytes / 1024)} KB)`);
  }
  console.log(`${built.length} Plugin-Pakete nach ${outDir} geschrieben.`);
}
