import { inflateSync } from "node:zlib";

export type SignatureCheck =
  | { ok: true }
  | {
      ok: false;
      status: number;
      code: "SIGNATURE_REQUIRED" | "SIGNATURE_INVALID" | "SIGNATURE_EMPTY" | "SIGNATURE_TOO_LARGE";
      message: string;
    };

export type PngInkStats = {
  width: number;
  height: number;
  inkPixels: number;
  boxWidth: number;
  boxHeight: number;
};

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const MAX_SIGNATURE_BYTES = 2_000_000;
const MAX_WIDTH = 4096;
const MAX_HEIGHT = 4096;
const MAX_PIXELS = 4_000_000;
// A blank canvas is fully transparent or white. Require a visible stroke with
// a small minimum span so a single accidental tap is not accepted either.
const ALPHA_THRESHOLD = 32;
const WHITE_THRESHOLD = 240;
const MIN_INK_PIXELS = 16;
const MIN_INK_WIDTH = 8;
const MIN_INK_HEIGHT = 3;

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/** Decode a non-interlaced 8-bit PNG and measure its visibly drawn pixels. */
export function analyzePngInk(buffer: Buffer): PngInkStats | null {
  if (buffer.length < 33) return null;
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (buffer[i] !== PNG_SIGNATURE[i]) return null;
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = -1;
  let seenHeader = false;
  let seenEnd = false;
  let palette: Buffer | null = null;
  let transparency: Buffer | null = null;
  const imageData: Buffer[] = [];

  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    const dataStart = offset + 8;
    if (length > buffer.length - dataStart - 4) return null;
    const dataEnd = dataStart + length;
    const data = buffer.subarray(dataStart, dataEnd);

    if (type === "IHDR") {
      if (seenHeader || length !== 13) return null;
      seenHeader = true;
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      const bitDepth = data[8];
      colorType = data[9];
      const compression = data[10];
      const filter = data[11];
      const interlace = data[12];
      if (!width || !height || width > MAX_WIDTH || height > MAX_HEIGHT || width * height > MAX_PIXELS) return null;
      if (bitDepth !== 8 || compression !== 0 || filter !== 0 || interlace !== 0) return null;
    } else if (!seenHeader) {
      return null;
    } else if (type === "PLTE") {
      palette = data;
    } else if (type === "tRNS") {
      transparency = data;
    } else if (type === "IDAT") {
      imageData.push(data);
    } else if (type === "IEND") {
      seenEnd = true;
      break;
    }
    offset = dataEnd + 4;
  }

  if (!seenHeader || !seenEnd || !imageData.length) return null;
  const channels =
    colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 3 ? 1 : colorType === 4 ? 2 : colorType === 6 ? 4 : 0;
  if (!channels) return null;
  if (colorType === 3 && (!palette || palette.length < 3)) return null;

  const rowBytes = width * channels;
  const expected = (rowBytes + 1) * height;
  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(imageData), { maxOutputLength: expected });
  } catch {
    return null;
  }
  if (raw.length !== expected) return null;

  const pixels = Buffer.allocUnsafe(rowBytes * height);
  for (let y = 0; y < height; y++) {
    const sourceRow = y * (rowBytes + 1);
    const filter = raw[sourceRow];
    const source = sourceRow + 1;
    const target = y * rowBytes;
    const previous = target - rowBytes;
    for (let x = 0; x < rowBytes; x++) {
      const value = raw[source + x];
      const left = x >= channels ? pixels[target + x - channels] : 0;
      const up = y > 0 ? pixels[previous + x] : 0;
      const upLeft = y > 0 && x >= channels ? pixels[previous + x - channels] : 0;
      let decoded: number;
      switch (filter) {
        case 0:
          decoded = value;
          break;
        case 1:
          decoded = value + left;
          break;
        case 2:
          decoded = value + up;
          break;
        case 3:
          decoded = value + ((left + up) >> 1);
          break;
        case 4:
          decoded = value + paeth(left, up, upLeft);
          break;
        default:
          return null;
      }
      pixels[target + x] = decoded & 0xff;
    }
  }

  let inkPixels = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = (y * width + x) * channels;
      let red: number;
      let green: number;
      let blue: number;
      let alpha = 255;
      if (colorType === 6) {
        red = pixels[index];
        green = pixels[index + 1];
        blue = pixels[index + 2];
        alpha = pixels[index + 3];
      } else if (colorType === 2) {
        red = pixels[index];
        green = pixels[index + 1];
        blue = pixels[index + 2];
      } else if (colorType === 0) {
        red = green = blue = pixels[index];
      } else if (colorType === 4) {
        red = green = blue = pixels[index];
        alpha = pixels[index + 1];
      } else {
        const paletteIndex = pixels[index];
        const paletteOffset = paletteIndex * 3;
        if (paletteOffset + 2 >= palette!.length) return null;
        red = palette![paletteOffset];
        green = palette![paletteOffset + 1];
        blue = palette![paletteOffset + 2];
        if (transparency && paletteIndex < transparency.length) alpha = transparency[paletteIndex];
      }
      if (alpha < ALPHA_THRESHOLD) continue;
      if (red >= WHITE_THRESHOLD && green >= WHITE_THRESHOLD && blue >= WHITE_THRESHOLD) continue;
      inkPixels += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  return {
    width,
    height,
    inkPixels,
    boxWidth: maxX >= minX ? maxX - minX + 1 : 0,
    boxHeight: maxY >= minY ? maxY - minY + 1 : 0,
  };
}

/**
 * Validate a signature data URL without storing it. A valid signature is a
 * PNG with visible ink; empty canvases and single dots are rejected.
 */
export function inspectSignatureDataUrl(value: unknown): SignatureCheck {
  if (!value || typeof value !== "string") {
    return { ok: false, status: 400, code: "SIGNATURE_REQUIRED", message: "Bitte zuerst unterschreiben." };
  }
  const match = value.match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    return { ok: false, status: 400, code: "SIGNATURE_INVALID", message: "Die Unterschrift muss ein PNG-Bild sein." };
  }
  const buffer = Buffer.from(match[1], "base64");
  if (buffer.length > MAX_SIGNATURE_BYTES) {
    return { ok: false, status: 413, code: "SIGNATURE_TOO_LARGE", message: "Das Unterschriftsbild ist zu groß." };
  }
  const stats = analyzePngInk(buffer);
  if (!stats) {
    return {
      ok: false,
      status: 400,
      code: "SIGNATURE_INVALID",
      message: "Die Unterschrift ist kein gültiges PNG-Bild.",
    };
  }
  if (
    stats.inkPixels < MIN_INK_PIXELS ||
    stats.boxWidth < MIN_INK_WIDTH ||
    stats.boxHeight < MIN_INK_HEIGHT
  ) {
    return {
      ok: false,
      status: 400,
      code: "SIGNATURE_EMPTY",
      message: "Die Unterschrift ist leer. Bitte erneut unterschreiben.",
    };
  }
  return { ok: true };
}
