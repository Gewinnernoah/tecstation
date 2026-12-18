import { audit, getSetting, now, q, requirePerm, tx } from "../../db";
import { bad, GET, POST } from "../../http";
import { changed } from "../../realtime";
import { decorateItems, logItemEvent } from "../../domain";

function normalizedWords(value: any): string[] {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((word) => word.length > 1);
}

function itemSimilarity(a: any, b: any): number {
  const left = new Set(normalizedWords(`${a.name} ${a.manufacturer || ""} ${a.model || ""} ${a.serial || ""}`));
  const right = new Set(normalizedWords(`${b.name} ${b.manufacturer || ""} ${b.model || ""} ${b.serial || ""}`));
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  return shared / new Set([...left, ...right]).size;
}


function findDuplicateGroups() {
  const items = q<any>(
    `SELECT i.*, s.building AS st_building FROM items i LEFT JOIN storages s ON s.id = i.storage_id
     WHERE i.archived = 0 ORDER BY i.name LIMIT 1500`
  ).all();
  if (items.length < 2) return [];
  const parent = new Map<string, string>();
  const reasons = new Map<string, Set<string>>();
  for (const item of items) parent.set(item.id, item.id);
  const find = (id: string): string => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root) || root;
    let current = id;
    while (parent.get(current) !== root) {
      const next = parent.get(current) || root;
      parent.set(current, root);
      current = next;
    }
    return root;
  };
  const addReason = (id: string, reason: string) => {
    if (!reasons.has(id)) reasons.set(id, new Set());
    reasons.get(id)!.add(reason);
  };
  const union = (a: any, b: any, reason: string) => {
    const rootA = find(a.id);
    const rootB = find(b.id);
    addReason(a.id, reason);
    addReason(b.id, reason);
    if (rootA !== rootB) parent.set(rootB, rootA);
  };
  const buckets = new Map<string, any[]>();
  const bucket = (key: string, item: any) => {
    if (!key) return;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key)!.push(item);
  };
  for (const item of items) {
    if (item.serial) bucket(`serial:${String(item.serial).trim().toLowerCase()}`, item);
    if (item.barcode) bucket(`barcode:${String(item.barcode).trim().toLowerCase()}`, item);
    if (item.nfc_uid) bucket(`nfc:${String(item.nfc_uid).trim().toUpperCase()}`, item);
    bucket(`name:${String(item.category || "").trim().toLowerCase()}|${String(item.name || "").trim().toLowerCase()}|${String(item.model || "").trim().toLowerCase()}`, item);
  }
  for (const [key, group] of buckets) {
    if (group.length < 2) continue;
    const reason =
      key.startsWith("serial:") ? "Gleiche Seriennummer" : key.startsWith("barcode:") ? "Gleicher Barcode" : key.startsWith("nfc:") ? "Gleicher NFC-Tag" : "Gleicher Name, Kategorie und Modell";
    for (let i = 0; i < group.length; i += 1) for (let j = i + 1; j < group.length; j += 1) union(group[i], group[j], reason);
  }
  const threshold = Math.max(0.5, Math.min(1, Number(getSetting("inventory")?.duplicate_similarity) || 0.82));
  const byCategory = new Map<string, any[]>();
  for (const item of items) {
    const category = String(item.category || "").trim().toLowerCase();
    if (!byCategory.has(category)) byCategory.set(category, []);
    byCategory.get(category)!.push(item);
  }
  for (const group of byCategory.values()) {
    if (group.length < 2 || group.length > 400) continue;
    for (let i = 0; i < group.length; i += 1) {
      for (let j = i + 1; j < group.length; j += 1) {
        if (itemSimilarity(group[i], group[j]) >= threshold) union(group[i], group[j], "Ähnlicher Name oder Modell");
      }
    }
  }
  const groups = new Map<string, any[]>();
  for (const item of items) {
    const root = find(item.id);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root)!.push(item);
  }
  return [...groups.values()]
    .filter((group) => group.length > 1)
    .map((group) => ({
      key: group.map((item: any) => item.id).sort().join("|"),
      reasons: [...new Set(group.flatMap((item: any) => [...(reasons.get(item.id) || [])]))],
      items: decorateItems(group),
    }));
}

GET("/api/inventory/duplicates", async (ctx) => {
  requirePerm(ctx.user, "inventory.view");
  const groups = findDuplicateGroups();
  return ctx.json({ groups, count: groups.reduce((sum, group) => sum + group.items.length - 1, 0) });
}, { permission: "inventory.view" });

POST(
  "/api/inventory/duplicates/merge",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.manage");
    const body = await ctx.body();
    const primaryId = String(body.primary_id || "");
    const duplicateIds = [...new Set((Array.isArray(body.duplicate_ids) ? body.duplicate_ids : []).map(String).filter((id) => id && id !== primaryId))];
    if (!primaryId || !duplicateIds.length) throw bad("Bitte ein Hauptgerät und mindestens ein Duplikat wählen.", 400, "INVALID_MERGE");
    const primary = q<any>("SELECT * FROM items WHERE id = ?").get(primaryId);
    if (!primary) throw bad("Hauptgerät nicht gefunden.", 404, "NOT_FOUND");
    const duplicates = q<any>(`SELECT * FROM items WHERE id IN (${duplicateIds.map(() => "?").join(",")})`).all(...duplicateIds);
    if (duplicates.length !== duplicateIds.length) throw bad("Mindestens ein Duplikat wurde nicht gefunden.", 404, "NOT_FOUND");
    const ts = now();
    const mergedCount = tx(() => {
      let count = 0;
      for (const duplicate of duplicates) {
        for (const table of ["loan_items", "repairs", "kit_items", "event_equipment", "item_events", "tickets"]) {
          try {
            q(`UPDATE ${table} SET item_id = ? WHERE item_id = ?`).run(primary.id, duplicate.id);
          } catch {
            /* table may not exist in an older custom schema */
          }
        }
        q("UPDATE comments SET entity_id = ? WHERE entity_type = 'item' AND entity_id = ?").run(primary.id, duplicate.id);
        q("UPDATE attachments SET entity_id = ? WHERE entity_type = 'item' AND entity_id = ?").run(primary.id, duplicate.id);
        const fill: Record<string, any> = {};
        for (const key of ["manufacturer", "model", "serial", "barcode", "nfc_uid", "notes", "purchase_date", "warranty_end", "photo"]) {
          if (!primary[key] && duplicate[key]) fill[key] = duplicate[key];
        }
        if (!primary.storage_id && duplicate.storage_id) fill.storage_id = duplicate.storage_id;
        if (!Number(primary.value_cents || 0) && Number(duplicate.value_cents || 0)) fill.value_cents = duplicate.value_cents;
        if ((!primary.condition || primary.condition === "good") && duplicate.condition && duplicate.condition !== "good") fill.condition = duplicate.condition;
        if (duplicate.status === "borrowed" && primary.status === "available") fill.status = "borrowed";
        for (const [key, value] of Object.entries(fill)) {
          primary[key] = value;
          q(`UPDATE items SET ${key} = ? WHERE id = ?`).run(value, primary.id);
        }
        q("UPDATE items SET archived = 1, nfc_uid = NULL WHERE id = ?").run(duplicate.id);
        logItemEvent({
          itemId: primary.id,
          kind: "updated",
          title: "Gerät zusammengeführt",
          body: `${duplicate.name} (${duplicate.inv_no}) wurde in dieses Gerät übernommen.`,
          refType: "item",
          refId: primary.id,
          userId: ctx.user.id,
        });
        count += 1;
      }
      q("UPDATE items SET updated_at = ? WHERE id = ?").run(ts, primary.id);
      return count;
    });
    audit(ctx.user.id, "item.merged", "item", primary.id, { duplicates: duplicateIds }, ctx.ip);
    changed("inventory");
    const row = q<any>("SELECT * FROM items WHERE id = ?").get(primary.id);
    return ctx.json({ ok: true, merged: mergedCount, item: decorateItems([row])[0] });
  },
  { permission: "inventory.manage" }
);

