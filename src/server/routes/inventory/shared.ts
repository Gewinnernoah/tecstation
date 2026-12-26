import { parseJson, q } from "../../db";
import { parseForm, type Ctx } from "../../http";

export function toTimestampOrNull(value: any): number | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : null;
}

export function itemEventOut(row: any) {
  return { ...row, photos: parseJson(row.photos, []) };
}


export async function readAnyBody(ctx: Ctx) {
  const ct = ctx.req.headers.get("content-type") || "";
  if (ct.includes("multipart/form-data")) return parseForm(ctx.req);
  return { fields: await ctx.body(), files: [] as { field: string; file: File }[] };
}

export function searchItems(params: {
  q?: string;
  status?: string[];
  category?: string;
  storageId?: string;
  building?: string;
  charge?: boolean;
  includeArchived?: boolean;
  limit?: number;
  offset?: number;
  sort?: string;
}) {
  const where: string[] = [];
  const args: any[] = [];
  if (!params.includeArchived) where.push("i.archived = 0");
  if (params.q) {
    where.push(
      "(lower(i.name) LIKE ? OR lower(i.inv_no) LIKE ? OR lower(coalesce(i.serial,'')) LIKE ? OR lower(coalesce(i.barcode,'')) LIKE ? OR lower(coalesce(i.nfc_uid,'')) LIKE ? OR lower(i.category) LIKE ? OR lower(coalesce(i.manufacturer,'')) LIKE ? OR lower(coalesce(i.model,'')) LIKE ?)"
    );
    const like = `%${params.q.toLowerCase()}%`;
    args.push(like, like, like, like, like, like, like, like);
  }
  if (params.status?.length) {
    where.push(`i.status IN (${params.status.map(() => "?").join(",")})`);
    args.push(...params.status);
  }
  if (params.category) {
    where.push("i.category = ?");
    args.push(params.category);
  }
  if (params.storageId) {
    where.push("i.storage_id = ?");
    args.push(params.storageId);
  }
  if (params.building) {
    where.push("s.building = ?");
    args.push(params.building);
  }
  if (params.charge) where.push("i.requires_charge = 1");

  const base = `FROM items i LEFT JOIN storages s ON s.id = i.storage_id WHERE ${where.length ? where.join(" AND ") : "1=1"}`;
  const total = q<any>(`SELECT count(*) AS c ${base}`).get(...args)?.c || 0;
  const sorts: Record<string, string> = {
    name: "i.name ASC",
    category: "i.category ASC, i.name ASC",
    inv: "i.inv_no ASC",
    status: "i.status ASC, i.name ASC",
    recent: "i.updated_at DESC",
    storage: "s.building ASC, s.room ASC, s.cabinet ASC, coalesce(s.compartment, s.shelf) ASC",
  };
  const order = sorts[params.sort || "name"] || sorts.name;
  const limit = Math.min(500, params.limit ?? 100);
  const rows = q<any>(`SELECT i.*, s.building AS st_building ${base} ORDER BY ${order} LIMIT ? OFFSET ?`).all(
    ...args,
    limit,
    params.offset ?? 0
  );
  return { rows, total };
}

