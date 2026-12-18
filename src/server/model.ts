/** Lightweight 3D model inspection used to validate uploads server-side. */

export type ModelInfo = {
  triangles: number | null;
  dims: { x: number; y: number; z: number } | null;
  format: string;
  notes: string[];
};

export type BuildVolume = { x: number; y: number; z: number };
export type PrintEstimate = {
  grams: number;
  minutes: number;
  volume_cm3: number;
  infill: number;
  layer_height: number;
  copies: number;
};

/** Parse a printer bed specification like "250x210x210" or "250 × 210 × 210 mm". */
export function parseBuildVolume(value?: string | null): BuildVolume {
  const match = String(value || "").match(
    /(\d+(?:[.,]\d+)?)\s*(?:mm)?\s*[x×*]\s*(\d+(?:[.,]\d+)?)\s*(?:mm)?\s*[x×*]\s*(\d+(?:[.,]\d+)?)/i,
  );
  if (!match) return { x: 250, y: 210, z: 210 };
  const parse = (raw: string) => Number(raw.replace(",", "."));
  return {
    x: Math.max(1, parse(match[1])),
    y: Math.max(1, parse(match[2])),
    z: Math.max(1, parse(match[3])),
  };
}

/** Check whether a model's dimensions fit a printer bed, allowing rotation in the XY plane. */
export function printerFitsDims(dims: { x: number; y: number; z: number } | null | undefined, bed: BuildVolume): boolean {
  if (!dims) return true;
  const model = [Number(dims.x) || 0, Number(dims.y) || 0].sort((a, b) => a - b);
  const build = [bed.x, bed.y].sort((a, b) => a - b);
  return model[0] <= build[0] + 0.5 && model[1] <= build[1] + 0.5 && (Number(dims.z) || 0) <= bed.z + 0.5;
}

/**
 * Rough filament and time estimate from the bounding box and slicer settings.
 * This is a pre-check only; the slicer value stays authoritative and staff can
 * report the actual consumption when the job finishes.
 */
export function estimatePrint(
  dims: { x: number; y: number; z: number } | null | undefined,
  opts: { infill?: number; layerHeight?: number; copies?: number } = {},
): PrintEstimate | null {
  if (!dims || !Number.isFinite(dims.x) || !Number.isFinite(dims.y) || !Number.isFinite(dims.z)) return null;
  const copies = Math.max(1, Math.floor(Number(opts.copies) || 1));
  const infill = Math.max(0, Math.min(100, Number(opts.infill ?? 20)));
  const layerHeight = Math.max(0.05, Math.min(1, Number(opts.layerHeight) || 0.2));
  const volumeCm3 = (Math.max(0, dims.x) * Math.max(0, dims.y) * Math.max(0, dims.z)) / 1000;
  // Shell plus infill as a share of the bounding volume; PLA density ~1.24 g/cm3.
  const fillFactor = Math.min(1, 0.18 + (infill / 100) * 0.82);
  const singleGrams = volumeCm3 * fillFactor * 1.24;
  const layers = Math.max(1, Math.ceil(Math.max(0.1, dims.z) / layerHeight));
  const singleMinutes = Math.max(5, layers * 0.55 + singleGrams * 1.1);
  return {
    grams: Math.max(1, Math.round(singleGrams * copies * 10) / 10),
    minutes: Math.max(5, Math.round(singleMinutes * copies)),
    volume_cm3: Math.round(volumeCm3 * copies * 10) / 10,
    infill,
    layer_height: layerHeight,
    copies,
  };
}

export function inspectModel(buf: Buffer, ext: string): ModelInfo {
  const e = ext.toLowerCase();
  if (e === "stl") return inspectStl(buf);
  if (e === "obj") return inspectObj(buf);
  if (e === "3mf") {
    if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) {
      throw new Error("3MF file is not a valid ZIP container.");
    }
    return { triangles: null, dims: null, format: "3mf", notes: [] };
  }
  if (e === "gcode") {
    const text = buf.toString("utf8", 0, Math.min(buf.length, 8_000_000));
    const layers = (text.match(/^;LAYER:/gm) || []).length || (text.match(/^; layer/gi) || []).length;
    return { triangles: null, dims: null, format: "gcode", notes: layers ? [`${layers} layers detected`] : [] };
  }
  throw new Error(`Unsupported format .${ext}`);
}

function inspectStl(buf: Buffer): ModelInfo {
  const notes: string[] = [];
  const binarySize = buf.length >= 84 ? 84 + buf.readUInt32LE(80) * 50 : -1;
  const looksBinary = Math.abs(buf.length - binarySize) <= 4;
  const head = buf.toString("utf8", 0, Math.min(200, buf.length));

  if (looksBinary) {
    const count = buf.readUInt32LE(80);
    if (count === 0) throw new Error("STL contains no triangles.");
    if (count > 8_000_000) throw new Error("STL has too many triangles (limit 8 million).");
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    const scan = Math.min(count, 400_000);
    for (let i = 0; i < scan; i++) {
      const base = 84 + i * 50 + 12;
      for (let v = 0; v < 3; v++) {
        for (let axis = 0; axis < 3; axis++) {
          const value = buf.readFloatLE(base + (v * 3 + axis) * 4);
          if (Number.isFinite(value)) {
            if (value < min[axis]) min[axis] = value;
            if (value > max[axis]) max[axis] = value;
          }
        }
      }
    }
    if (scan < count) notes.push(`Dimensions measured on the first ${scan.toLocaleString()} triangles`);
    return {
      triangles: count,
      dims: {
        x: round(max[0] - min[0]),
        y: round(max[1] - min[1]),
        z: round(max[2] - min[2]),
      },
      format: "stl",
      notes,
    };
  }

  if (!/solid/i.test(head) || !/facet/i.test(buf.toString("utf8", 0, Math.min(2000, buf.length)))) {
    throw new Error("STL file is not a valid binary or ASCII STL.");
  }
  const text = buf.toString("utf8");
  const facets = (text.match(/facet\s+normal/gi) || []).length;
  if (!facets) throw new Error("STL contains no facets.");
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const regex = /vertex\s+(-?[\d.eE+-]+)\s+(-?[\d.eE+-]+)\s+(-?[\d.eE+-]+)/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text))) {
    for (let axis = 0; axis < 3; axis++) {
      const value = Number(m[axis + 1]);
      if (!Number.isFinite(value)) continue;
      if (value < min[axis]) min[axis] = value;
      if (value > max[axis]) max[axis] = value;
    }
  }
  return {
    triangles: facets,
    dims: Number.isFinite(min[0]) ? { x: round(max[0] - min[0]), y: round(max[1] - min[1]), z: round(max[2] - min[2]) } : null,
    format: "stl-ascii",
    notes,
  };
}

function inspectObj(buf: Buffer): ModelInfo {
  const text = buf.toString("utf8");
  const faceCount = (text.match(/^f\s+/gm) || []).length;
  const vertexCount = (text.match(/^v\s+/gm) || []).length;
  if (!faceCount || !vertexCount) throw new Error("OBJ file has no polygon faces.");
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const regex = /^v\s+(-?[\d.eE+-]+)\s+(-?[\d.eE+-]+)\s+(-?[\d.eE+-]+)/gm;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text))) {
    for (let axis = 0; axis < 3; axis++) {
      const value = Number(m[axis + 1]);
      if (!Number.isFinite(value)) continue;
      if (value < min[axis]) min[axis] = value;
      if (value > max[axis]) max[axis] = value;
    }
  }
  return {
    triangles: faceCount,
    dims: Number.isFinite(min[0]) ? { x: round(max[0] - min[0]), y: round(max[1] - min[1]), z: round(max[2] - min[2]) } : null,
    format: "obj",
    notes: [`${vertexCount.toLocaleString()} vertices`],
  };
}

function round(n: number) {
  return Math.round(n * 10) / 10;
}
