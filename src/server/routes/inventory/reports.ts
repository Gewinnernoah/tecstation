import { now, q, requirePerm } from "../../db";
import { csvResponse, GET } from "../../http";
import { decorateItems } from "../../domain";

GET(
  "/api/inventory/export",
  async (ctx) => {
    requirePerm(ctx.user, "export.data");
    requirePerm(ctx.user, "inventory.view");
    const rows = q<any>(
      `SELECT i.inv_no, i.name, i.category, i.manufacturer, i.model, i.serial, i.barcode, i.nfc_uid, i.status, i.condition,
              s.building, s.room, s.cabinet, coalesce(s.compartment, s.shelf) AS shelf, i.value_cents, i.purchase_date, i.warranty_end, i.audience, i.notes
       FROM items i LEFT JOIN storages s ON s.id = i.storage_id WHERE i.archived = 0 ORDER BY i.inv_no`
    ).all();
    return csvResponse(rows, `inventory-${new Date().toISOString().slice(0, 10)}.csv`);
  },
  { permission: "export.data" }
);

/* ------------------------------------------------------------------ charging */

GET(
  "/api/inventory/needs-charging",
  async (ctx) => {
    requirePerm(ctx.user, "inventory.view");
    const rows = q<any>(
      "SELECT * FROM items WHERE archived = 0 AND requires_charge = 1 AND (last_charged_at IS NULL OR last_charged_at < ?) ORDER BY last_charged_at ASC LIMIT 100"
    ).all(now() - 20 * 3600000);
    return ctx.json({ items: decorateItems(rows) });
  },
  { permission: "inventory.view" }
);
