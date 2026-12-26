import { hashPassword } from "./auth";
import { DEFAULT_AVATAR_COLOR } from "../shared/branding.js";
import { audit, can, nextCode, now, q, tx, uid } from "./db";
import { bad } from "./http";
import { log } from "./logger";
import { historyReferenceCounts } from "./user-privacy";
import { ENTITY_LABELS, type ImportEntity } from "./import-templates";
import {
  createStorageLookup,
  MAX_USER_ROWS,
  parseJsonSafe,
  resolveMapping,
  tempPassword,
  validateRows,
  type ImportDataset,
} from "./import-service";

export const ENTITY_PERMISSION: Record<ImportEntity, string> = {
  users: "users.manage",
  rooms: "monitoring.manage",
  devices: "inventory.manage",
  consumables: "inventory.manage",
};

export function allowedImportEntities(actor: any): ImportEntity[] {
  if (!actor) return [];
  return (Object.keys(ENTITY_PERMISSION) as ImportEntity[]).filter((entity) => can(actor, ENTITY_PERMISSION[entity]));
}

export function assertImportPermission(actor: any, entity: ImportEntity): void {
  if (!actor || !can(actor, ENTITY_PERMISSION[entity])) {
    throw bad(
      `Für Importe vom Typ „${ENTITY_LABELS[entity]}“ fehlt die Berechtigung ${ENTITY_PERMISSION[entity]}.`,
      403,
      "FORBIDDEN"
    );
  }
}

export type CommitImportInput = {
  dataset: ImportDataset;
  mapping: Record<string, any>;
  actor: any;
  allowPartial?: boolean;
};

export type CommitImportResult = {
  ok: true;
  entity: ImportEntity;
  entity_label: string;
  created: number;
  skipped: number;
  duplicates: number;
  errors: number;
  item_ids: string[];
  credentials: { username: string; display_name: string; password: string }[];
  batch_id: string;
  summary: { total: number; ready: number; duplicates: number; errors: number; warnings: number };
};

export async function commitImport(input: CommitImportInput): Promise<CommitImportResult> {
  const { dataset, actor } = input;
  if (!actor) throw bad("Für den Import fehlt ein gültiges Benutzerkonto.", 403, "FORBIDDEN");
  assertImportPermission(actor, dataset.entity);
  if (dataset.entity === "users" && dataset.rows.length > MAX_USER_ROWS) {
    throw bad(`Es können höchstens ${MAX_USER_ROWS} Benutzer auf einmal importiert werden, da jedes Passwort gehasht wird.`, 413, "TOO_MANY_USERS");
  }

  const mapping = resolveMapping(dataset.entity, input.mapping, dataset.columns);
  let report = validateRows(dataset, mapping, actor);

  const checkAllowed = () => {
    if (report.summary.errors > 0 && !input.allowPartial) {
      throw bad(
        `${report.summary.errors} Zeile${report.summary.errors === 1 ? " hat" : "n haben"} Prüffehler. Korrigieren Sie die Datei oder verwenden Sie --allow-partial, um nur die gültigen Zeilen zu importieren.`,
        409,
        "IMPORT_HAS_ERRORS",
        { summary: report.summary }
      );
    }
    if (report.summary.ready === 0) {
      throw bad("Es gibt keine gültigen Zeilen zum Importieren.", 409, "NOTHING_TO_IMPORT", { summary: report.summary });
    }
  };
  checkAllowed();

  const passwordHashes = new Map<number, { password: string; hash: string }>();
  if (dataset.entity === "users") {
    for (const row of report.rows.filter((entry) => entry.status === "ready")) {
      const password = tempPassword();
      passwordHashes.set(row.line, { password, hash: await hashPassword(password) });
    }
  }

  // Revalidate after asynchronous password hashing so duplicates created in
  // the meantime are still caught before writing.
  report = validateRows(dataset, mapping, actor);
  checkAllowed();

  const readyRows = report.rows.filter((row) => row.status === "ready");
  const storageLookup = createStorageLookup();
  const ts = now();
  const batchId = uid();
  let result: {
    created: number;
    skipped: number;
    item_ids: string[];
    credentials: { username: string; display_name: string; password: string }[];
    batch_id: string;
  };
  try {
    result = tx(() => {
      const created = {
        created: 0,
        skipped: report.summary.total - readyRows.length,
        item_ids: [] as string[],
        credentials: [] as { username: string; display_name: string; password: string }[],
        batch_id: batchId,
      };
      const ledger: { table: string; itemId: string }[] = [];
      for (const row of readyRows) {
        const values = row.values;
        if (dataset.entity === "users") {
          const prepared = passwordHashes.get(row.line);
          if (!prepared) continue;
          const userId = uid();
          q(
            `INSERT INTO users (id, username, display_name, email, role, password_hash, must_change_password, active, permissions,
              denied_permissions, auto_logout_exempt, idle_minutes, subject, class_code, card_code, avatar_color, created_at)
             VALUES (?,?,?,?,?,?,1,?,?,'[]',0,NULL,?,?,?,?,?)`
          ).run(
            userId,
            values.username,
            values.display_name,
            values.email,
            values.role,
            prepared.hash,
            values.active ? 1 : 0,
            "[]",
            values.subject,
            values.class_code,
            values.card_code,
            DEFAULT_AVATAR_COLOR,
            ts
          );
          ledger.push({ table: "users", itemId: userId });
          created.credentials.push({ username: values.username, display_name: values.display_name, password: prepared.password });
        } else if (dataset.entity === "rooms") {
          const roomId = uid();
          q(
            `INSERT INTO rooms (id, name, building, floor, plan_x, plan_y, seats, tech, connections, status, notes, gateway_ip, requires_adapter, created_at, updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,'ok',?,?,?,?,?)`
          ).run(
            roomId,
            values.name,
            values.building,
            values.floor,
            values.plan_x,
            values.plan_y,
            values.seats,
            JSON.stringify(values.tech || []),
            JSON.stringify(values.connections || []),
            values.notes,
            values.gateway_ip,
            values.requires_adapter,
            ts,
            ts
          );
          ledger.push({ table: "rooms", itemId: roomId });
        } else if (dataset.entity === "devices") {
          const id = uid();
          const invNo = values.inv_no || nextCode("INV", 4);
          const storageId = storageLookup.ensure(values);
          q(
            `INSERT INTO items (id, inv_no, name, category, manufacturer, model, serial, barcode, nfc_uid, status, condition,
              storage_id, value_cents, purchase_date, warranty_end, notes, requires_charge, archived, created_at, updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?)`
          ).run(
            id,
            invNo,
            values.name,
            values.category,
            values.manufacturer,
            values.model,
            values.serial,
            values.barcode || invNo.toUpperCase(),
            values.nfc_uid,
            values.status,
            values.condition,
            storageId,
            values.value_cents || 0,
            values.purchase_date,
            values.warranty_end,
            values.notes,
            values.requires_charge ? 1 : 0,
            ts,
            ts
          );
          ledger.push({ table: "items", itemId: id });
          created.item_ids.push(id);
        } else if (dataset.entity === "consumables") {
          const id = uid();
          const storageId = storageLookup.ensure(values);
          q(
            `INSERT INTO consumables (id, name, category, unit, qty, min_qty, reorder_qty, supplier, storage_id, price_cents, notes, active, created_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,1,?)`
          ).run(
            id,
            values.name,
            values.category,
            values.unit,
            values.qty,
            values.min_qty,
            values.reorder_qty,
            values.supplier,
            storageId,
            values.price_cents || 0,
            values.notes,
            ts
          );
          ledger.push({ table: "consumables", itemId: id });
          if (Number(values.qty) > 0) {
            q(
              "INSERT INTO consumable_moves (id, consumable_id, ts, delta, reason, user_id, balance) VALUES (?,?,?,?,?,?,?)"
            ).run(uid(), id, ts, Number(values.qty), "CSV import", actor.id || null, Number(values.qty));
          }
        }
        created.created += 1;
      }
      for (const storageId of storageLookup.created) ledger.push({ table: "storages", itemId: storageId });
      q(
        "INSERT INTO import_batches (id, entity, filename, user_id, status, summary, created_at) VALUES (?,?,?,?,'done',?,?)"
      ).run(batchId, dataset.entity, dataset.fileName, actor.id || null, JSON.stringify({ ...report.summary, created: created.created, skipped: created.skipped }), ts);
      for (const entry of ledger) {
        q(
          "INSERT INTO import_batch_rows (id, batch_id, table_name, item_id, action, previous) VALUES (?,?,?,?,?,?)"
        ).run(uid(), batchId, entry.table, entry.itemId, "created", null);
      }
      return created;
    });
  } catch (err: any) {
    if (String(err?.message || "").includes("UNIQUE constraint")) {
      throw bad("Die Daten haben sich während des Imports geändert. Bitte den Import erneut prüfen.", 409, "IMPORT_CONFLICT");
    }
    throw err;
  }

  audit(
    actor.id || null,
    "import.completed",
    dataset.entity,
    null,
    {
      created: result.created,
      skipped: result.skipped,
      errors: report.summary.errors,
      duplicates: report.summary.duplicates,
      file: dataset.fileName,
      source: "cli",
    },
    "cli"
  );
  log("info", "CSV import completed", {
    entity: dataset.entity,
    created: result.created,
    skipped: result.skipped,
    by: actor.username || actor.id || "cli",
  });

  return {
    ok: true,
    entity: dataset.entity,
    entity_label: ENTITY_LABELS[dataset.entity],
    created: result.created,
    skipped: result.skipped,
    duplicates: report.summary.duplicates,
    errors: report.summary.errors,
    item_ids: result.item_ids,
    credentials: result.credentials,
    batch_id: result.batch_id,
    summary: report.summary,
  };
}

export function listImportBatches(actor: any, limit = 30) {
  const allowed = allowedImportEntities(actor);
  if (!allowed.length) return [];
  const rows = q<any>(
    `SELECT b.*, u.display_name AS user_name FROM import_batches b LEFT JOIN users u ON u.id = b.user_id
     WHERE b.entity IN (${allowed.map(() => "?").join(",")}) ORDER BY b.created_at DESC LIMIT ?`
  ).all(...allowed, Math.max(1, Math.min(100, limit)));
  return rows.map((row) => ({
    ...row,
    summary: parseJsonSafe(row.summary, null),
    entity_label: ENTITY_LABELS[row.entity as ImportEntity] || row.entity,
  }));
}

export function getUndoableImportBatch(batchId: string, actor: any) {
  if (!actor) throw bad("Für das Rückgängigmachen fehlt ein gültiges Benutzerkonto.", 403, "FORBIDDEN");
  const batch = q<any>("SELECT * FROM import_batches WHERE id = ?").get(String(batchId || ""));
  if (!batch) throw bad("Importvorgang nicht gefunden.", 404, "NOT_FOUND");
  const entity = batch.entity as ImportEntity;
  if (!ENTITY_PERMISSION[entity]) throw bad("Importvorgang nicht gefunden.", 404, "NOT_FOUND");
  if (!can(actor, ENTITY_PERMISSION[entity])) {
    throw bad(`Für das Rückgängigmachen fehlt die Berechtigung ${ENTITY_PERMISSION[entity]}.`, 403, "FORBIDDEN");
  }
  if (batch.status === "undone") throw bad("Dieser Import wurde bereits rückgängig gemacht.", 409, "ALREADY_UNDONE");
  const rows = q<any>("SELECT * FROM import_batch_rows WHERE batch_id = ?").all(batch.id);
  return { batch, entity, rows };
}

export function undoImportBatch(batchId: string, actor: any) {
  const { batch, entity, rows } = getUndoableImportBatch(batchId, actor);
  const checkEmpty = (sql: string, args: any[], message: string) => {
    if (q<any>(sql).get(...args)) throw bad(message, 409, "IMPORT_IN_USE");
  };
  let removed = 0;
  tx(() => {
    for (const entry of rows.filter((row) => row.table_name === "items")) {
      if (!q<any>("SELECT id FROM items WHERE id = ?").get(entry.item_id)) continue;
      checkEmpty("SELECT 1 FROM loan_items WHERE item_id = ? LIMIT 1", [entry.item_id], "Ein importiertes Gerät ist bereits in einer Ausleihe verwendet. Bitte zuerst die Ausleihe entfernen.");
      checkEmpty("SELECT 1 FROM repairs WHERE item_id = ? LIMIT 1", [entry.item_id], "Ein importiertes Gerät hat bereits eine Reparaturmeldung. Bitte zuerst die Meldung entfernen.");
      checkEmpty("SELECT 1 FROM kit_items WHERE item_id = ? LIMIT 1", [entry.item_id], "Ein importiertes Gerät ist bereits in einem Set verwendet. Bitte zuerst aus dem Set entfernen.");
      checkEmpty("SELECT 1 FROM event_equipment WHERE item_id = ? LIMIT 1", [entry.item_id], "Ein importiertes Gerät ist bereits einer Veranstaltung zugeordnet.");
      checkEmpty("SELECT 1 FROM tickets WHERE item_id = ? LIMIT 1", [entry.item_id], "Ein importiertes Gerät ist bereits mit einem Ticket verknüpft.");
      checkEmpty("SELECT 1 FROM audit_entries WHERE item_id = ? LIMIT 1", [entry.item_id], "Ein importiertes Gerät ist bereits in einer Inventur erfasst.");
      checkEmpty("SELECT 1 FROM event_materials WHERE item_id = ? LIMIT 1", [entry.item_id], "Ein importiertes Gerät ist bereits als Veranstaltungsmaterial verwendet.");
      q("DELETE FROM comments WHERE entity_type = 'item' AND entity_id = ?").run(entry.item_id);
      q("DELETE FROM attachments WHERE entity_type = 'item' AND entity_id = ?").run(entry.item_id);
      q("DELETE FROM item_events WHERE item_id = ?").run(entry.item_id);
      q("DELETE FROM items WHERE id = ?").run(entry.item_id);
      removed += 1;
    }
    for (const entry of rows.filter((row) => row.table_name === "consumables")) {
      if (!q<any>("SELECT id FROM consumables WHERE id = ?").get(entry.item_id)) continue;
      q("DELETE FROM consumable_moves WHERE consumable_id = ?").run(entry.item_id);
      q("DELETE FROM consumables WHERE id = ?").run(entry.item_id);
      removed += 1;
    }
    for (const entry of rows.filter((row) => row.table_name === "storages")) {
      if (!q<any>("SELECT id FROM storages WHERE id = ?").get(entry.item_id)) continue;
      checkEmpty("SELECT 1 FROM items WHERE storage_id = ? LIMIT 1", [entry.item_id], "Ein durch den Import angelegter Lagerort wird noch von Geräten verwendet.");
      checkEmpty("SELECT 1 FROM consumables WHERE storage_id = ? LIMIT 1", [entry.item_id], "Ein durch den Import angelegter Lagerort wird noch von Verbrauchsmaterial verwendet.");
      q("DELETE FROM storages WHERE id = ?").run(entry.item_id);
      removed += 1;
    }
    for (const entry of rows.filter((row) => row.table_name === "rooms")) {
      if (!q<any>("SELECT id FROM rooms WHERE id = ?").get(entry.item_id)) continue;
      for (const table of ["storages", "loans", "loan_series", "tickets", "events", "network_samples", "outages"]) {
        checkEmpty(`SELECT 1 FROM ${table} WHERE room_id = ? LIMIT 1`, [entry.item_id], "Ein importierter Raum wird bereits verwendet und kann nicht automatisch entfernt werden.");
      }
      q("DELETE FROM rooms WHERE id = ?").run(entry.item_id);
      removed += 1;
    }
    for (const entry of rows.filter((row) => row.table_name === "users")) {
      const importedUser = q<any>("SELECT id, role, active FROM users WHERE id = ?").get(entry.item_id);
      if (!importedUser) continue;
      if (importedUser.role === "admin" && importedUser.active) {
        const admins = q<any>("SELECT count(*) AS c FROM users WHERE role = 'admin' AND active = 1").get()?.c || 0;
        if (admins <= 1) throw bad("Mindestens ein aktiver Administrator muss erhalten bleiben.", 409, "LAST_ADMIN");
      }
      for (const [sql, label] of [
        ["SELECT 1 FROM loans WHERE teacher_id = ? LIMIT 1", "Ausleihen"],
        ["SELECT 1 FROM tickets WHERE created_by = ? OR assigned_to = ? LIMIT 1", "Tickets"],
        ["SELECT 1 FROM comments WHERE author_id = ? LIMIT 1", "Kommentare"],
      ]) {
        const args = sql.includes("OR assigned_to") ? [entry.item_id, entry.item_id] : [entry.item_id];
        const existing = q<any>(sql).get(...args);
        if (existing) throw bad(`Ein importierter Benutzer hat bereits ${label} und kann nicht automatisch entfernt werden.`, 409, "IMPORT_IN_USE");
      }
      const history = historyReferenceCounts(entry.item_id);
      if (Object.values(history).some((count) => count > 0)) {
        throw bad("Ein importierter Benutzer hat bereits Verlaufseinträge und kann nicht automatisch entfernt werden.", 409, "IMPORT_IN_USE");
      }
      checkEmpty("SELECT 1 FROM logins WHERE user_id = ? LIMIT 1", [entry.item_id], "Ein importierter Benutzer hat bereits Anmeldeeinträge und kann nicht automatisch entfernt werden.");
      checkEmpty("SELECT 1 FROM audit_log WHERE user_id = ? LIMIT 1", [entry.item_id], "Ein importierter Benutzer hat bereits Protokolleinträge und kann nicht automatisch entfernt werden.");
      const linkedNotifications = q<any>("SELECT id FROM notifications WHERE user_id = ?").all(entry.item_id);
      for (const notification of linkedNotifications) q("DELETE FROM external_notifications WHERE notification_id = ?").run(notification.id);
      for (const table of ["sessions", "webauthn_credentials", "webauthn_challenges", "two_factor_challenges", "user_recovery_codes", "calendar_tokens", "user_permission_presets", "saved_views", "task_members", "notification_reads", "notifications"]) {
        if (!q<any>("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)) continue;
        const columns = q<any>(`PRAGMA table_info("${table}")`).all();
        if (columns.some((column: any) => column.name === "user_id")) q(`DELETE FROM "${table}" WHERE user_id = ?`).run(entry.item_id);
      }
      q("DELETE FROM users WHERE id = ?").run(entry.item_id);
      removed += 1;
    }
    q("UPDATE import_batches SET status = 'undone', undone_at = ?, undone_by = ? WHERE id = ?").run(now(), actor.id || null, batch.id);
  });
  audit(actor.id || null, "import.undone", entity, batch.id, { removed, file: batch.filename, source: "cli" }, "cli");
  log("info", "CSV import undone", { entity, removed, file: batch.filename, by: actor.username || actor.id || "cli" });
  return { ok: true, removed, batch_id: batch.id, entity, filename: batch.filename };
}
