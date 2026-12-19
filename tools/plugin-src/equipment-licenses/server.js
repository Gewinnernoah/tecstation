const STORE_KEY = "records";
const KINDS = ["license", "instruction"];
const MAX_RECORDS = 500;
const MAX_ITEM_ID = 100;
const MAX_ITEM_NAME = 160;
const MAX_INV_NO = 60;
const MAX_CATEGORY = 80;
const MAX_USER_ID = 100;
const MAX_USER_NAME = 120;
const MAX_ISSUER = 120;
const MAX_NOTE = 240;
const MAX_STORE_CHARS = 230000;
const ID_PATTERN = /^[A-Za-z0-9._:-]+$/;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export default function activate(api) {
  const fail = (ctx, status, error) => ctx.json({ error }, status);
  const userName = (user) => user?.display_name || user?.username || "Unbekannt";
  const kindLabel = (kind) => (kind === "instruction" ? "Einweisung" : "Geräteführerschein");
  const parseList = (value) => {
    try {
      const parsed = typeof value === "string" ? JSON.parse(value || "[]") : value;
      return Array.isArray(parsed) ? parsed.filter((entry) => typeof entry === "string") : [];
    } catch {
      return [];
    }
  };
  // Mirrors the core permission check for roles visible in the plugin:
  // inventory.manage is granted by staff/admin defaults, explicit permissions
  // and denied_permissions, while admin always keeps access.
  const canManage = (user) => {
    if (!user) return false;
    if (user.role === "admin") return true;
    if (parseList(user.denied_permissions).includes("inventory.manage")) return false;
    if (user.role === "staff") return true;
    return parseList(user.permissions).includes("inventory.manage");
  };
  const requireManager = (ctx) => {
    if (canManage(ctx.user)) return null;
    return fail(ctx, 403, "Fehlende Berechtigung: inventory.manage");
  };
  const viewerInfo = (user) => ({
    id: user.id,
    username: user.username,
    display_name: userName(user),
    role: user.role,
    can_manage: canManage(user),
  });

  const isValidDate = (value) => {
    const match = DATE_PATTERN.exec(String(value || ""));
    if (!match) return false;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (year < 2000 || year > 2100) return false;
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  };
  const isValidId = (value, maxLength) =>
    typeof value === "string" && value.length > 0 && value.length <= maxLength && ID_PATTERN.test(value);

  const isReadableRecord = (record) => {
    if (!record || typeof record.id !== "string" || !record.id) return false;
    if (!KINDS.includes(record.kind)) return false;
    if (!isValidId(record.item_id, MAX_ITEM_ID) || !isValidId(record.user_id, MAX_USER_ID)) return false;
    if (typeof record.issued_on !== "string" || !isValidDate(record.issued_on)) return false;
    if (record.valid_until !== undefined && record.valid_until !== null && record.valid_until !== "") {
      if (typeof record.valid_until !== "string" || !isValidDate(record.valid_until)) return false;
      if (record.valid_until < record.issued_on) return false;
    }
    return true;
  };

  const readRecords = () => {
    const raw = api.store.get(STORE_KEY, []);
    if (!Array.isArray(raw)) return [];
    return raw.filter(isReadableRecord).map((record) => {
      const validUntil = typeof record.valid_until === "string" && record.valid_until ? record.valid_until : null;
      const revokedAt = Number(record.revoked_at);
      const revoked = Number.isFinite(revokedAt) && revokedAt > 0;
      return {
        id: record.id,
        kind: record.kind,
        item_id: record.item_id,
        item_name: String(record.item_name || "").trim().slice(0, MAX_ITEM_NAME) || "Unbekanntes Gerät",
        item_inv_no: String(record.item_inv_no || "").trim().slice(0, MAX_INV_NO),
        item_category: String(record.item_category || "").trim().slice(0, MAX_CATEGORY),
        user_id: record.user_id,
        user_name: String(record.user_name || "").trim().slice(0, MAX_USER_NAME) || "Unbekannt",
        issued_on: record.issued_on,
        valid_until: validUntil,
        issuer: String(record.issuer || "").trim().slice(0, MAX_ISSUER),
        note: String(record.note || "").trim().slice(0, MAX_NOTE),
        revoked_at: revoked ? Math.trunc(revokedAt) : null,
        revoked_by: revoked && typeof record.revoked_by === "string" ? record.revoked_by : null,
        revoked_by_name:
          revoked && record.revoked_by_name ? String(record.revoked_by_name).trim().slice(0, MAX_USER_NAME) : null,
        created_by: typeof record.created_by === "string" ? record.created_by : null,
        created_by_name: String(record.created_by_name || "").trim().slice(0, MAX_USER_NAME),
        created_at: Number(record.created_at) || 0,
        updated_at: Number(record.updated_at) || Number(record.created_at) || 0,
      };
    });
  };

  const persist = (records) => {
    if (JSON.stringify(records).length > MAX_STORE_CHARS) return false;
    api.store.set(STORE_KEY, records);
    return true;
  };

  const sortRecords = (records) =>
    records.sort(
      (a, b) =>
        a.item_name.localeCompare(b.item_name, "de") ||
        a.user_name.localeCompare(b.user_name, "de") ||
        a.kind.localeCompare(b.kind) ||
        String(a.valid_until || "9999-12-31").localeCompare(String(b.valid_until || "9999-12-31")) ||
        a.created_at - b.created_at
    );

  const duplicateOf = (records, candidate, excludeId = null) =>
    records.find(
      (record) =>
        record.id !== excludeId &&
        record.kind === candidate.kind &&
        record.item_id === candidate.item_id &&
        record.user_id === candidate.user_id
    ) || null;

  const validatePayload = (body, existing = null) => {
    const raw = body && typeof body === "object" ? body : {};
    if (existing) {
      const nextItemId = raw.item_id === undefined ? existing.item_id : String(raw.item_id ?? "").trim();
      if (nextItemId !== existing.item_id && (raw.item_name === undefined || raw.item_inv_no === undefined || raw.item_category === undefined)) {
        return { error: "Beim Wechsel des Geräts müssen Name, Inventarnummer und Kategorie übergeben werden." };
      }
      const nextUserId = raw.user_id === undefined ? existing.user_id : String(raw.user_id ?? "").trim();
      if (nextUserId !== existing.user_id && raw.user_name === undefined) {
        return { error: "Beim Wechsel der Person muss der Name der Person übergeben werden." };
      }
    }
    const field = (key, fallback) => (raw[key] === undefined && existing ? existing[key] : raw[key]);

    const kind = String(field("kind", "") ?? "").trim();
    if (!KINDS.includes(kind)) return { error: "Bitte die Art des Nachweises auswählen." };

    const itemId = String(field("item_id", "") ?? "").trim();
    if (!itemId) return { error: "Bitte ein Gerät auswählen." };
    if (!isValidId(itemId, MAX_ITEM_ID)) return { error: "Die Geräte-Kennung ist ungültig." };
    const itemName = String(field("item_name", "") ?? "").trim();
    if (!itemName) return { error: "Bitte einen Gerätenamen übergeben." };
    if (itemName.length > MAX_ITEM_NAME) {
      return { error: `Der Gerätename darf höchstens ${MAX_ITEM_NAME} Zeichen enthalten.` };
    }
    const itemInvNo = String(field("item_inv_no", "") ?? "").trim();
    if (itemInvNo.length > MAX_INV_NO) {
      return { error: `Die Inventarnummer darf höchstens ${MAX_INV_NO} Zeichen enthalten.` };
    }
    const itemCategory = String(field("item_category", "") ?? "").trim();
    if (itemCategory.length > MAX_CATEGORY) {
      return { error: `Die Kategorie darf höchstens ${MAX_CATEGORY} Zeichen enthalten.` };
    }

    const userId = String(field("user_id", "") ?? "").trim();
    if (!userId) return { error: "Bitte eine Person auswählen." };
    if (!isValidId(userId, MAX_USER_ID)) return { error: "Die Personen-Kennung ist ungültig." };
    const userLabel = String(field("user_name", "") ?? "").trim();
    if (!userLabel) return { error: "Bitte einen Namen für die Person übergeben." };
    if (userLabel.length > MAX_USER_NAME) {
      return { error: `Der Name der Person darf höchstens ${MAX_USER_NAME} Zeichen enthalten.` };
    }

    const issuedOn = String(field("issued_on", "") ?? "").trim();
    if (!issuedOn) return { error: "Bitte ein Ausstellungsdatum eingeben." };
    if (!isValidDate(issuedOn)) {
      return { error: "Bitte ein gültiges Ausstellungsdatum im Format JJJJ-MM-TT eingeben." };
    }

    const rawValidUntil = field("valid_until", null);
    const validUntilText = rawValidUntil === null || rawValidUntil === undefined ? "" : String(rawValidUntil).trim();
    let validUntil = null;
    if (validUntilText) {
      if (!isValidDate(validUntilText)) {
        return { error: "Bitte ein gültiges Ablaufdatum im Format JJJJ-MM-TT eingeben." };
      }
      if (validUntilText < issuedOn) {
        return { error: "Das Ablaufdatum muss am oder nach dem Ausstellungsdatum liegen." };
      }
      validUntil = validUntilText;
    }

    const issuer = String(field("issuer", "") ?? "").trim();
    if (issuer.length > MAX_ISSUER) {
      return { error: `Die Angabe zur ausstellenden Stelle darf höchstens ${MAX_ISSUER} Zeichen enthalten.` };
    }
    const note = String(field("note", "") ?? "").trim();
    if (note.length > MAX_NOTE) {
      return { error: `Die Notiz darf höchstens ${MAX_NOTE} Zeichen enthalten.` };
    }

    return {
      value: {
        kind,
        item_id: itemId,
        item_name: itemName,
        item_inv_no: itemInvNo,
        item_category: itemCategory,
        user_id: userId,
        user_name: userLabel,
        issued_on: issuedOn,
        valid_until: validUntil,
        issuer,
        note,
      },
    };
  };

  api.get("/records", (ctx) => {
    return ctx.json({
      records: sortRecords(readRecords()),
      viewer: viewerInfo(ctx.user),
      limits: {
        max_records: MAX_RECORDS,
        max_item_name: MAX_ITEM_NAME,
        max_inv_no: MAX_INV_NO,
        max_category: MAX_CATEGORY,
        max_user_name: MAX_USER_NAME,
        max_issuer: MAX_ISSUER,
        max_note: MAX_NOTE,
      },
    });
  });

  api.post("/records", async (ctx) => {
    const denied = requireManager(ctx);
    if (denied) return denied;
    const body = await ctx.body();
    const validated = validatePayload(body);
    if (validated.error) return fail(ctx, 400, validated.error);

    const records = readRecords();
    const duplicate = duplicateOf(records, validated.value);
    if (duplicate) {
      return fail(
        ctx,
        409,
        `Für diese Person und dieses Gerät ist bereits ein ${kindLabel(validated.value.kind)} gespeichert. Bitte den vorhandenen Nachweis bearbeiten.`
      );
    }
    if (records.length >= MAX_RECORDS) {
      return fail(
        ctx,
        409,
        `Es sind bereits ${MAX_RECORDS} Nachweise gespeichert. Bitte zuerst alte oder nicht mehr benötigte Nachweise löschen.`
      );
    }

    const timestamp = Date.now();
    const record = {
      id: crypto.randomUUID(),
      ...validated.value,
      revoked_at: null,
      revoked_by: null,
      revoked_by_name: null,
      created_by: ctx.user.id,
      created_by_name: userName(ctx.user),
      created_at: timestamp,
      updated_at: timestamp,
    };
    records.push(record);
    if (!persist(records)) {
      return fail(ctx, 413, "Der Nachweisspeicher ist voll. Bitte zuerst alte Nachweise löschen.");
    }
    api.changed();
    api.log("info", "equipment record created", {
      id: record.id,
      kind: record.kind,
      item_id: record.item_id,
      user_id: record.user_id,
      by: ctx.user.username,
    });
    return ctx.json({ ok: true, record }, 201);
  });

  api.patch("/records/:id", async (ctx) => {
    const denied = requireManager(ctx);
    if (denied) return denied;
    const records = readRecords();
    const record = records.find((candidate) => candidate.id === ctx.params.id);
    if (!record) return fail(ctx, 404, "Nachweis nicht gefunden.");
    const body = await ctx.body();
    const validated = validatePayload(body, record);
    if (validated.error) return fail(ctx, 400, validated.error);

    const duplicate = duplicateOf(records, validated.value, record.id);
    if (duplicate) {
      return fail(
        ctx,
        409,
        `Für diese Person und dieses Gerät ist bereits ein ${kindLabel(validated.value.kind)} gespeichert. Bitte den vorhandenen Nachweis bearbeiten.`
      );
    }
    Object.assign(record, validated.value, { updated_at: Date.now() });
    if (!persist(records)) return fail(ctx, 413, "Die Änderung konnte nicht gespeichert werden.");
    api.changed();
    api.log("info", "equipment record updated", {
      id: record.id,
      kind: record.kind,
      item_id: record.item_id,
      user_id: record.user_id,
      by: ctx.user.username,
    });
    return ctx.json({ ok: true, record });
  });

  api.post("/records/:id/revoke", (ctx) => {
    const denied = requireManager(ctx);
    if (denied) return denied;
    const records = readRecords();
    const record = records.find((candidate) => candidate.id === ctx.params.id);
    if (!record) return fail(ctx, 404, "Nachweis nicht gefunden.");
    if (record.revoked_at) return fail(ctx, 409, "Dieser Nachweis ist bereits widerrufen.");
    record.revoked_at = Date.now();
    record.revoked_by = ctx.user.id;
    record.revoked_by_name = userName(ctx.user);
    record.updated_at = record.revoked_at;
    if (!persist(records)) return fail(ctx, 413, "Die Änderung konnte nicht gespeichert werden.");
    api.changed();
    api.log("info", "equipment record revoked", {
      id: record.id,
      kind: record.kind,
      by: ctx.user.username,
    });
    return ctx.json({ ok: true, record });
  });

  api.del("/records/:id/revoke", (ctx) => {
    const denied = requireManager(ctx);
    if (denied) return denied;
    const records = readRecords();
    const record = records.find((candidate) => candidate.id === ctx.params.id);
    if (!record) return fail(ctx, 404, "Nachweis nicht gefunden.");
    if (!record.revoked_at) return fail(ctx, 404, "Für diesen Nachweis ist kein Widerruf eingetragen.");
    record.revoked_at = null;
    record.revoked_by = null;
    record.revoked_by_name = null;
    record.updated_at = Date.now();
    if (!persist(records)) return fail(ctx, 413, "Die Änderung konnte nicht gespeichert werden.");
    api.changed();
    api.log("info", "equipment record restored", { id: record.id, kind: record.kind, by: ctx.user.username });
    return ctx.json({ ok: true, record });
  });

  api.del("/records/:id", (ctx) => {
    const denied = requireManager(ctx);
    if (denied) return denied;
    const records = readRecords();
    const record = records.find((candidate) => candidate.id === ctx.params.id);
    if (!record) return fail(ctx, 404, "Nachweis nicht gefunden.");
    const next = records.filter((candidate) => candidate.id !== record.id);
    if (!persist(next)) return fail(ctx, 413, "Die Änderung konnte nicht gespeichert werden.");
    api.changed();
    api.log("info", "equipment record deleted", {
      id: record.id,
      kind: record.kind,
      item_id: record.item_id,
      user_id: record.user_id,
      by: ctx.user.username,
    });
    return ctx.json({ ok: true });
  });
}
