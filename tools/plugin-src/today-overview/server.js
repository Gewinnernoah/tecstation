const MAX_USER_ID = 100;
const MAX_NAME = 120;
const MAX_TITLE = 80;
const MAX_ITEM_NAME = 160;
const MAX_TEXT = 1000;
const MAX_NOTE = 240;
const MAX_ITEM_TEXT = 140;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const ORDER_STATUSES = ["ordered", "receiving", "delivered"];

export default function activate(api) {
  const text = (value, max) => String(value ?? "").slice(0, max);
  const userName = (user) => user?.display_name || user?.username || "Unbekannt";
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

  const readFrom = (pluginId, key) => {
    if (typeof api.store?.getFrom !== "function") return [];
    try {
      const value = api.store.getFrom(pluginId, key, []);
      return Array.isArray(value) ? value : [];
    } catch {
      return [];
    }
  };

  const parseList = (value) => {
    try {
      const parsed = typeof value === "string" ? JSON.parse(value || "[]") : value;
      return Array.isArray(parsed) ? parsed.filter((entry) => typeof entry === "string") : [];
    } catch {
      return [];
    }
  };

  // Fallback only used when the host does not provide api.can (the normal runtime always does).
  const hasPermission = (user, permission) => {
    if (!user) return false;
    if (typeof api.can === "function") return Boolean(api.can(user, permission));
    if (user.role === "admin") return true;
    if (parseList(user.denied_permissions).includes(permission)) return false;
    if (user.role === "staff") return true;
    if (user.role === "teacher" && permission === "inventory.view") return true;
    return parseList(user.permissions).includes(permission);
  };

  const readDutyEntries = () =>
    readFrom("duty-roster", "entries")
      .filter(
        (entry) =>
          entry &&
          typeof entry.id === "string" &&
          entry.id &&
          typeof entry.date === "string" &&
          isValidDate(entry.date) &&
          typeof entry.start === "string" &&
          TIME_PATTERN.test(entry.start) &&
          typeof entry.end === "string" &&
          TIME_PATTERN.test(entry.end) &&
          entry.end > entry.start &&
          typeof entry.user_id === "string" &&
          entry.user_id
      )
      .map((entry) => {
        const userId = text(entry.user_id, MAX_USER_ID);
        const substituteCandidate =
          typeof entry.substitute_user_id === "string" ? text(entry.substitute_user_id, MAX_USER_ID) : "";
        const substituteId = substituteCandidate && substituteCandidate !== userId ? substituteCandidate : null;
        return {
          id: entry.id,
          date: entry.date,
          start: entry.start,
          end: entry.end,
          title: text(entry.title || "Dienst", MAX_TITLE) || "Dienst",
          user_id: userId,
          user_name: text(entry.user_name || "Unbekannt", MAX_NAME) || "Unbekannt",
          note: text(entry.note || "", MAX_NOTE),
          substitute_user_id: substituteId,
          substitute_name: substituteId ? text(entry.substitute_name || "", MAX_NAME) || null : null,
          substitute_note: substituteId ? text(entry.substitute_note || "", MAX_NOTE) : "",
          created_at: Number(entry.created_at) || 0,
        };
      });

  const readOpenHandovers = () =>
    readFrom("shift-handover", "notes")
      .filter((note) => note && typeof note.id === "string" && note.id && typeof note.text === "string")
      .map((note) => ({
        id: note.id,
        text: text(note.text, MAX_TEXT),
        important: Boolean(note.important),
        done: Boolean(note.done),
        created_by_name: text(note.created_by_name || "", MAX_NAME),
        created_at: Number(note.created_at) || 0,
      }))
      .filter((note) => !note.done)
      .sort((a, b) => Number(b.important) - Number(a.important) || b.created_at - a.created_at);

  const readLicenseRecords = () =>
    readFrom("equipment-licenses", "records")
      .filter(
        (record) =>
          record &&
          typeof record.id === "string" &&
          record.id &&
          (record.kind === "license" || record.kind === "instruction") &&
          typeof record.item_id === "string" &&
          record.item_id &&
          typeof record.user_id === "string" &&
          record.user_id &&
          typeof record.issued_on === "string" &&
          isValidDate(record.issued_on)
      )
      .map((record) => ({
        id: record.id,
        kind: record.kind,
        item_id: text(record.item_id, MAX_USER_ID),
        item_name: text(record.item_name || "Unbekanntes Gerät", MAX_ITEM_NAME) || "Unbekanntes Gerät",
        item_inv_no: text(record.item_inv_no || "", 60),
        item_category: text(record.item_category || "", 80),
        user_id: text(record.user_id, MAX_USER_ID),
        user_name: text(record.user_name || "Unbekannt", MAX_NAME) || "Unbekannt",
        issued_on: record.issued_on,
        valid_until:
          typeof record.valid_until === "string" && isValidDate(record.valid_until) && record.valid_until >= record.issued_on
            ? record.valid_until
            : null,
        revoked_at: Number(record.revoked_at) > 0 ? Number(record.revoked_at) : null,
      }));

  const readOpenOrders = () =>
    readFrom("consumable-orders", "orders")
      .filter((order) => order && typeof order.id === "string" && order.id && typeof order.consumable_id === "string" && order.consumable_id)
      .map((order) => {
        const status = ORDER_STATUSES.includes(order.status) ? order.status : "ordered";
        const quantity = Number(order.quantity);
        return {
          id: order.id,
          name: text(order.name || "Unbekannter Artikel", MAX_NAME) || "Unbekannter Artikel",
          unit: text(order.unit || "Stück", 24) || "Stück",
          supplier: text(order.supplier || "", MAX_NAME),
          quantity: Number.isFinite(quantity) ? Math.max(1, Math.min(1000000, Math.trunc(quantity))) : 1,
          status,
          ordered_by_name: text(order.ordered_by_name || "", MAX_NAME),
          ordered_at: Number(order.ordered_at) || 0,
          delivery_started_at: status === "receiving" ? Number(order.delivery_started_at) || null : null,
          delivery_by_name: status === "receiving" && order.delivery_by_name ? text(order.delivery_by_name, MAX_NAME) : null,
        };
      })
      .filter((order) => order.status !== "delivered")
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === "receiving" ? -1 : 1;
        if (a.status === "receiving") return (a.delivery_started_at || 0) - (b.delivery_started_at || 0);
        return a.ordered_at - b.ordered_at || a.name.localeCompare(b.name, "de");
      });

  const readOpenChecklists = () =>
    readFrom("checklists", "lists")
      .filter((list) => list && typeof list.id === "string" && list.id && typeof list.title === "string" && Array.isArray(list.items))
      .map((list) => ({
        id: list.id,
        title: text(list.title || "Checkliste", 60) || "Checkliste",
        created_at: Number(list.created_at) || 0,
        updated_at: Number(list.updated_at) || Number(list.created_at) || 0,
        items: list.items
          .filter((item) => item && typeof item.id === "string" && typeof item.text === "string")
          .slice(0, 80)
          .map((item) => ({ id: item.id, text: text(item.text, MAX_ITEM_TEXT), done: Boolean(item.done) })),
      }))
      .filter((list) => list.items.some((item) => !item.done))
      .sort((a, b) => b.updated_at - a.updated_at || a.title.localeCompare(b.title, "de"));

  api.get("/overview", (ctx) => {
    const user = ctx.user;
    const inventory = hasPermission(user, "inventory.view");
    return ctx.json({
      viewer: {
        id: user.id,
        username: user.username,
        display_name: userName(user),
        role: user.role,
      },
      permissions: { inventory },
      duty: { entries: readDutyEntries() },
      handovers: { notes: readOpenHandovers() },
      licenses: { available: inventory, records: inventory ? readLicenseRecords() : [] },
      orders: { available: inventory, orders: inventory ? readOpenOrders() : [] },
      checklists: { lists: readOpenChecklists() },
    });
  });
}
