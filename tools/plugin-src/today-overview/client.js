export default function register(host) {
  const esc = host.esc;
  const KIND_LABELS = { license: "Geräteführerschein", instruction: "Einweisung" };
  const ORDER_STATUS_LABELS = { ordered: "Bestellt", receiving: "Wird gebucht" };
  const EXPIRY_SOON_DAYS = 30;
  const MAX_DUTY_ROWS = 8;
  const MAX_NOTES = 6;
  const MAX_LICENSE_ROWS = 8;
  const MAX_ORDER_ROWS = 8;
  const MAX_CHECKLISTS = 6;
  const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
  const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

  const pad2 = (value) => String(value).padStart(2, "0");
  const parseDateKey = (key) => {
    const match = DATE_KEY_PATTERN.exec(String(key || ""));
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
    return date;
  };
  const dateKeyFromUtcDate = (date) =>
    `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
  const deviceClock = () => {
    const now = new Date();
    return {
      dateKey: `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`,
      minutes: now.getHours() * 60 + now.getMinutes(),
    };
  };
  const schoolClock = (schedule, nowMs) => {
    if (!schedule || typeof schedule !== "object") return null;
    const baseDate = parseDateKey(schedule.local_date);
    if (!baseDate) return null;
    const timeMatch = TIME_PATTERN.exec(String(schedule.local_time || ""));
    const hours = timeMatch ? Number(timeMatch[0].slice(0, 2)) : 12;
    const minutes = timeMatch ? Number(timeMatch[0].slice(3, 5)) : 0;
    const baseline = Date.UTC(baseDate.getUTCFullYear(), baseDate.getUTCMonth(), baseDate.getUTCDate(), hours, minutes);
    const receivedAt = Number(schedule.received_at);
    const elapsed = Number.isFinite(receivedAt) ? Math.max(0, nowMs - receivedAt) : 0;
    const current = new Date(baseline + elapsed);
    return {
      dateKey: dateKeyFromUtcDate(current),
      minutes: current.getUTCHours() * 60 + current.getUTCMinutes(),
    };
  };
  const clockFor = (data, nowMs = Date.now()) => schoolClock(data?.schedule, nowMs) || deviceClock();
  const formatDateKey = (key) => {
    const match = DATE_KEY_PATTERN.exec(String(key || ""));
    return match ? `${match[3]}.${match[2]}.${match[1]}` : "—";
  };
  const formatTimestamp = (value) => {
    const numeric = Number(value);
    if (!Number.isFinite(numeric) || numeric <= 0) return "—";
    try {
      return new Intl.DateTimeFormat("de-DE", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(numeric));
    } catch {
      return "—";
    }
  };
  const formatDay = (value) => {
    const numeric = Number(value);
    if (!Number.isFinite(numeric) || numeric <= 0) return "—";
    try {
      return new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(numeric));
    } catch {
      return "—";
    }
  };
  const dayNumber = (key) => {
    const date = parseDateKey(key);
    return date ? Math.floor(date.getTime() / 86400000) : NaN;
  };
  const timeToMinutes = (value) => {
    const match = TIME_PATTERN.exec(String(value || ""));
    if (!match) return NaN;
    return Number(match[0].slice(0, 2)) * 60 + Number(match[0].slice(3, 5));
  };
  const isCurrentDuty = (start, end, minutes) => {
    const startMinutes = timeToMinutes(start);
    const endMinutes = timeToMinutes(end);
    return Number.isFinite(startMinutes) && Number.isFinite(endMinutes) && minutes >= startMinutes && minutes < endMinutes;
  };
  const expiryLabel = (diff) => {
    if (!Number.isFinite(diff)) return "";
    if (diff < 0) return diff === -1 ? "Abgelaufen seit 1 Tag" : `Abgelaufen seit ${Math.abs(diff)} Tagen`;
    if (diff === 0) return "Läuft heute ab";
    if (diff === 1) return "Läuft morgen ab";
    return `Läuft in ${diff} Tagen ab`;
  };
  const statCard = (label, value, badgeText, tone) => `<div class="card"><div class="card-body">
    <div class="faint tiny" style="text-transform:uppercase;letter-spacing:.06em">${esc(label)}</div>
    <div class="row" style="align-items:center;gap:8px;margin-top:6px;flex-wrap:wrap">
      <span style="font-size:26px;font-weight:700;line-height:1">${esc(value)}</span>
      ${tone ? `<span class="badge badge--${tone}">${esc(badgeText)}</span>` : badgeText ? `<span class="faint tiny">${esc(badgeText)}</span>` : ""}
    </div>
  </div></div>`;
  const readJsonResponse = async (response, fallbackMessage) => {
    const type = response.headers?.get?.("content-type") || "";
    let payload = null;
    if (type.includes("application/json")) {
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
    }
    if (!response.ok) throw new Error(payload?.error || fallbackMessage);
    return payload;
  };

  const buildViewModel = (data, nowMs = Date.now()) => {
    const clock = clockFor(data, nowMs);
    const today = clock.dateKey;
    const users = (Array.isArray(data?.users) ? data.users : [])
      .filter((user) => user && user.id)
      .map((user) => ({
        id: String(user.id),
        display_name: String(user.display_name || user.username || "Unbekannt"),
      }));
    const usersById = new Map(users.map((user) => [user.id, user]));
    const liveName = (id, fallback) => usersById.get(String(id))?.display_name || String(fallback || "Unbekannt");
    const inventory = Boolean(data?.permissions?.inventory ?? data?.licenses?.available);

    const dutyEntries = (Array.isArray(data?.duty?.entries) ? data.duty.entries : [])
      .filter((entry) => entry && entry.id && entry.date === today)
      .map((entry) => {
        const substituteId = entry.substitute_user_id ? String(entry.substitute_user_id) : "";
        return {
          id: String(entry.id),
          start: String(entry.start || ""),
          end: String(entry.end || ""),
          title: String(entry.title || "Dienst") || "Dienst",
          personName: substituteId ? liveName(substituteId, entry.substitute_name) : liveName(entry.user_id, entry.user_name),
          originalName: substituteId ? liveName(entry.user_id, entry.user_name) : null,
          isSubstitute: Boolean(substituteId),
          note: String(entry.note || ""),
          substituteNote: String(entry.substitute_note || ""),
          current: isCurrentDuty(entry.start, entry.end, clock.minutes),
        };
      })
      .sort(
        (a, b) =>
          a.start.localeCompare(b.start) ||
          a.end.localeCompare(b.end) ||
          a.title.localeCompare(b.title, "de") ||
          a.id.localeCompare(b.id)
      );

    const handovers = (Array.isArray(data?.handovers?.notes) ? data.handovers.notes : [])
      .filter((note) => note && note.id && !note.done && typeof note.text === "string")
      .map((note) => ({
        id: String(note.id),
        text: String(note.text),
        important: Boolean(note.important),
        createdByName: String(note.created_by_name || ""),
        createdAt: Number(note.created_at) || 0,
      }))
      .sort((a, b) => Number(b.important) - Number(a.important) || b.createdAt - a.createdAt);

    const licenses = inventory && Array.isArray(data?.licenses?.records) ? data.licenses.records : [];
    const expiringLicenses = [];
    for (const record of licenses) {
      if (
        !record ||
        !record.id ||
        !KIND_LABELS[record.kind] ||
        record.revoked_at ||
        !record.valid_until
      ) {
        continue;
      }
      const diff = dayNumber(record.valid_until) - dayNumber(today);
      if (!Number.isFinite(diff) || diff > EXPIRY_SOON_DAYS) continue;
      expiringLicenses.push({
        id: String(record.id),
        kind: record.kind,
        kindLabel: KIND_LABELS[record.kind],
        personName: liveName(record.user_id, record.user_name),
        itemName: String(record.item_name || "Unbekanntes Gerät"),
        itemInvNo: String(record.item_inv_no || ""),
        validUntil: String(record.valid_until),
        diff,
        status: diff < 0 ? "expired" : "expiring",
        detail: expiryLabel(diff),
      });
    }
    expiringLicenses.sort(
      (a, b) =>
        a.diff - b.diff ||
        a.personName.localeCompare(b.personName, "de") ||
        a.itemName.localeCompare(b.itemName, "de") ||
        a.id.localeCompare(b.id)
    );

    const orders = inventory && Array.isArray(data?.orders?.orders) ? data.orders.orders : [];
    const openOrders = orders
      .filter((order) => order && order.id && order.status !== "delivered")
      .map((order) => {
        const status = order.status === "receiving" ? "receiving" : "ordered";
        const quantity = Number(order.quantity);
        return {
          id: String(order.id),
          name: String(order.name || "Unbekannter Artikel"),
          unit: String(order.unit || "Stück"),
          quantity: Number.isFinite(quantity) && quantity > 0 ? Math.trunc(quantity) : 1,
          supplier: String(order.supplier || ""),
          status,
          statusLabel: ORDER_STATUS_LABELS[status],
          orderedByName: String(order.ordered_by_name || ""),
          orderedAt: Number(order.ordered_at) || 0,
          deliveryStartedAt: Number(order.delivery_started_at) || 0,
          deliveryByName: String(order.delivery_by_name || ""),
        };
      })
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === "receiving" ? -1 : 1;
        if (a.status === "receiving") return a.deliveryStartedAt - b.deliveryStartedAt;
        return a.orderedAt - b.orderedAt || a.name.localeCompare(b.name, "de");
      });

    const openChecklists = (Array.isArray(data?.checklists?.lists) ? data.checklists.lists : [])
      .filter((list) => list && list.id && Array.isArray(list.items))
      .map((list) => {
        const items = list.items.filter((item) => item && item.id && typeof item.text === "string");
        const openItems = items.filter((item) => !item.done);
        return {
          id: String(list.id),
          title: String(list.title || "Checkliste") || "Checkliste",
          total: items.length,
          openCount: openItems.length,
          nextItem: openItems[0]?.text ? String(openItems[0].text) : "",
          updatedAt: Number(list.updated_at) || 0,
        };
      })
      .filter((list) => list.openCount > 0)
      .sort((a, b) => b.updatedAt - a.updatedAt || a.title.localeCompare(b.title, "de"));

    return {
      clock,
      today,
      inventory,
      dutyEntries,
      handovers,
      expiringLicenses,
      openOrders,
      openChecklists,
    };
  };

  const dutyCard = (vm) => {
    const total = vm.dutyEntries.length;
    const visible = vm.dutyEntries.slice(0, MAX_DUTY_ROWS);
    const rows = visible
      .map((entry) => {
        const details = [];
        if (entry.note) details.push(entry.note);
        if (entry.substituteNote) details.push(`Grund: ${entry.substituteNote}`);
        const person = entry.isSubstitute
          ? `<b>${esc(entry.personName)}</b> <span class="badge badge--warn">Vertretung für ${esc(entry.originalName || "Unbekannt")}</span>`
          : `<b>${esc(entry.personName)}</b>`;
        return `<tr data-today-duty="${esc(entry.id)}">
          <td><b>${esc(entry.start)}–${esc(entry.end)}</b>${entry.current ? `<div style="margin-top:4px"><span class="badge badge--ok">Jetzt im Dienst</span></div>` : ""}</td>
          <td><b>${esc(entry.title)}</b></td>
          <td>${person}</td>
          <td class="small" style="overflow-wrap:anywhere">${details.length ? esc(details.join(" · ")) : "—"}</td>
        </tr>`;
      })
      .join("");
    return `<div class="card" id="today-duty-card">
      <div class="card-head" style="gap:6px;flex-wrap:wrap">
        <h3>Heute im Dienst</h3>
        <span class="badge ${total ? "badge--ok" : "badge--neutral"}">${total} ${total === 1 ? "Dienst" : "Dienste"}</span>
        <span class="grow"></span>
        <span class="faint tiny">${esc(formatDateKey(vm.today))}</span>
        <a class="btn btn--sm btn--soft" href="#/plugins/duty-roster">Dienstplan öffnen</a>
      </div>
      <div class="card-body card-body--flush">
        ${
          total
            ? `<div class="table-wrap"><table class="table table-compact">
                <thead><tr><th>Zeit</th><th>Dienst</th><th>Person</th><th>Notiz</th></tr></thead>
                <tbody>${rows}</tbody>
              </table></div>${total > MAX_DUTY_ROWS ? `<div class="faint tiny" style="padding:8px 12px">… und ${total - MAX_DUTY_ROWS} weitere ${total - MAX_DUTY_ROWS === 1 ? "Dienst" : "Dienste"} heute.</div>` : ""}`
            : `<div class="empty"><p class="faint">Heute sind keine Dienste eingetragen.</p></div>`
        }
      </div>
    </div>`;
  };

  const handoverCard = (vm) => {
    const total = vm.handovers.length;
    const important = vm.handovers.filter((note) => note.important).length;
    const visible = vm.handovers.slice(0, MAX_NOTES);
    const items = visible
      .map(
        (note) => `<div class="list-item" data-today-handover="${esc(note.id)}">
          <div class="list-main">
            <div class="list-title" style="white-space:pre-wrap;overflow-wrap:anywhere">${note.important ? `<span class="badge badge--warn">Wichtig</span> ` : ""}${esc(note.text)}</div>
            <div class="list-sub">${esc(note.createdByName || "Unbekannt")} · ${esc(formatTimestamp(note.createdAt))}</div>
          </div>
        </div>`
      )
      .join("");
    return `<div class="card" id="today-handover-card">
      <div class="card-head" style="gap:6px;flex-wrap:wrap">
        <h3>Offene Übergaben</h3>
        <span class="badge ${total ? "badge--warn" : "badge--ok"}">${total} offen</span>
        ${important ? `<span class="badge badge--crit">${important} wichtig</span>` : ""}
        <span class="grow"></span>
        <a class="btn btn--sm btn--soft" href="#/plugins/shift-handover">Übergabebuch öffnen</a>
      </div>
      <div class="card-body">
        ${
          total
            ? `<div class="list">${items}</div>${total > MAX_NOTES ? `<div class="faint tiny" style="margin-top:8px">… und ${total - MAX_NOTES} weitere offene ${total - MAX_NOTES === 1 ? "Übergabe" : "Übergaben"}.</div>` : ""}`
            : `<p class="faint">Keine offenen Übergaben.</p>`
        }
      </div>
    </div>`;
  };

  const licenseCard = (vm) => {
    const total = vm.expiringLicenses.length;
    const expired = vm.expiringLicenses.filter((entry) => entry.status === "expired").length;
    const expiring = total - expired;
    const visible = vm.expiringLicenses.slice(0, MAX_LICENSE_ROWS);
    const rows = visible
      .map((entry) => {
        const itemSub = [entry.itemInvNo, entry.kindLabel].filter(Boolean).join(" · ");
        const tone = entry.status === "expired" ? "crit" : "warn";
        const label = entry.status === "expired" ? "Abgelaufen" : "Läuft bald ab";
        return `<tr data-today-license="${esc(entry.id)}" data-today-license-status="${esc(entry.status)}">
          <td><b>${esc(entry.personName)}</b></td>
          <td><b>${esc(entry.itemName)}</b>${itemSub ? `<div class="cell-sub">${esc(itemSub)}</div>` : ""}</td>
          <td>${esc(formatDateKey(entry.validUntil))}</td>
          <td><span class="badge badge--${tone}">${esc(label)}</span><div class="cell-sub">${esc(entry.detail)}</div></td>
        </tr>`;
      })
      .join("");
    return `<div class="card" id="today-licenses-card">
      <div class="card-head" style="gap:6px;flex-wrap:wrap">
        <h3>Nachweise mit Frist</h3>
        <span class="badge ${expired ? "badge--crit" : "badge--neutral"}">${expired} abgelaufen</span>
        <span class="badge ${expiring ? "badge--warn" : "badge--neutral"}">${expiring} ${expiring === 1 ? "läuft" : "laufen"} bald ab</span>
        <span class="grow"></span>
        <a class="btn btn--sm btn--soft" href="#/plugins/equipment-licenses">Nachweise öffnen</a>
      </div>
      <div class="card-body card-body--flush">
        ${
          total
            ? `<div class="table-wrap"><table class="table table-compact">
                <thead><tr><th>Person</th><th>Gerät</th><th>Gültig bis</th><th>Status</th></tr></thead>
                <tbody>${rows}</tbody>
              </table></div>${total > MAX_LICENSE_ROWS ? `<div class="faint tiny" style="padding:8px 12px">… und ${total - MAX_LICENSE_ROWS} weitere ${total - MAX_LICENSE_ROWS === 1 ? "Nachweis" : "Nachweise"} mit Frist.</div>` : ""}`
            : `<div class="empty"><p class="faint">Keine abgelaufenen oder bald ablaufenden Nachweise.</p></div>`
        }
      </div>
    </div>`;
  };

  const orderCard = (vm) => {
    const total = vm.openOrders.length;
    const visible = vm.openOrders.slice(0, MAX_ORDER_ROWS);
    const items = visible
      .map((order) => {
        const subParts = [];
        if (order.supplier) subParts.push(order.supplier);
        subParts.push(`${order.status === "receiving" && order.deliveryByName ? `Gebucht von ${order.deliveryByName}` : `Bestellt von ${order.orderedByName || "Unbekannt"}`} · ${formatDay(order.orderedAt)}`);
        return `<div class="list-item" data-today-order="${esc(order.id)}">
          <div class="list-main">
            <div class="list-title"><b>${esc(order.name)}</b> · ${esc(order.quantity)} ${esc(order.unit)}</div>
            <div class="list-sub">${esc(subParts.join(" · "))}</div>
          </div>
          <div class="list-side"><span class="badge ${order.status === "receiving" ? "badge--warn" : "badge--info"}">${esc(order.statusLabel)}</span></div>
        </div>`;
      })
      .join("");
    return `<div class="card" id="today-orders-card">
      <div class="card-head" style="gap:6px;flex-wrap:wrap">
        <h3>Offene Bestellungen</h3>
        <span class="badge ${total ? "badge--info" : "badge--ok"}">${total} offen</span>
        <span class="grow"></span>
        <a class="btn btn--sm btn--soft" href="#/plugins/consumable-orders">Nachbestellungen öffnen</a>
      </div>
      <div class="card-body">
        ${
          total
            ? `<div class="list">${items}</div>${total > MAX_ORDER_ROWS ? `<div class="faint tiny" style="margin-top:8px">… und ${total - MAX_ORDER_ROWS} weitere offene ${total - MAX_ORDER_ROWS === 1 ? "Bestellung" : "Bestellungen"}.</div>` : ""}`
            : `<p class="faint">Keine offenen Bestellungen.</p>`
        }
      </div>
    </div>`;
  };

  const checklistCard = (vm) => {
    const total = vm.openChecklists.length;
    const visible = vm.openChecklists.slice(0, MAX_CHECKLISTS);
    const items = visible
      .map(
        (list) => `<div class="list-item" data-today-checklist="${esc(list.id)}">
          <div class="list-main">
            <div class="list-title"><b>${esc(list.title)}</b></div>
            <div class="list-sub">${list.nextItem ? `Nächster Punkt: ${esc(list.nextItem)}` : "Offene Punkte vorhanden"}</div>
          </div>
          <div class="list-side"><span class="badge badge--info">${list.openCount} von ${list.total} offen</span></div>
        </div>`
      )
      .join("");
    return `<div class="card" id="today-checklists-card">
      <div class="card-head" style="gap:6px;flex-wrap:wrap">
        <h3>Offene Checklisten</h3>
        <span class="badge ${total ? "badge--info" : "badge--ok"}">${total} offen</span>
        <span class="grow"></span>
        <a class="btn btn--sm btn--soft" href="#/plugins/checklists">Checklisten öffnen</a>
      </div>
      <div class="card-body">
        ${
          total
            ? `<div class="list">${items}</div>${total > MAX_CHECKLISTS ? `<div class="faint tiny" style="margin-top:8px">… und ${total - MAX_CHECKLISTS} weitere offene ${total - MAX_CHECKLISTS === 1 ? "Checkliste" : "Checklisten"}.</div>` : ""}`
            : `<p class="faint">Keine offenen Checklisten.</p>`
        }
      </div>
    </div>`;
  };

  host.registerNav({ label: "Tagesübersicht", icon: "activity" });
  const overviewPage = {
    title: "Tagesübersicht",
    refreshOn: [
      "plugin:today-overview",
      "plugin:duty-roster",
      "plugin:shift-handover",
      "plugin:equipment-licenses",
      "plugin:consumable-orders",
      "plugin:checklists",
      "users",
      "inventory",
    ],
    async load(ctx) {
      const options = {
        credentials: "same-origin",
        cache: "no-store",
        headers: { accept: "application/json" },
        signal: ctx?.signal,
      };
      const [overview, refsResponse] = await Promise.all([host.api.get("/overview"), fetch("/api/refs", options)]);
      const refs = await readJsonResponse(refsResponse, "Die Benutzerliste konnte nicht geladen werden.");
      const refsSchedule =
        refs?.schedule && typeof refs.schedule === "object"
          ? {
              timezone: String(refs.schedule.timezone || ""),
              local_date: String(refs.schedule.local_date || ""),
              local_time: String(refs.schedule.local_time || ""),
              received_at: Date.now(),
            }
          : null;
      return {
        viewer: overview?.viewer || {},
        permissions: { inventory: Boolean(overview?.permissions?.inventory) },
        duty: { entries: Array.isArray(overview?.duty?.entries) ? overview.duty.entries : [] },
        handovers: { notes: Array.isArray(overview?.handovers?.notes) ? overview.handovers.notes : [] },
        licenses: {
          available: Boolean(overview?.licenses?.available),
          records: Array.isArray(overview?.licenses?.records) ? overview.licenses.records : [],
        },
        orders: {
          available: Boolean(overview?.orders?.available),
          orders: Array.isArray(overview?.orders?.orders) ? overview.orders.orders : [],
        },
        checklists: { lists: Array.isArray(overview?.checklists?.lists) ? overview.checklists.lists : [] },
        users: Array.isArray(refs?.users) ? refs.users : [],
        schedule: refsSchedule,
      };
    },
    render(data) {
      const vm = buildViewModel(data);
      const { inventory } = vm;
      const expiredCount = vm.expiringLicenses.filter((entry) => entry.status === "expired").length;
      const expiringCount = vm.expiringLicenses.length - expiredCount;
      const importantHandovers = vm.handovers.filter((note) => note.important).length;
      const stats = [
        statCard("Heute im Dienst", vm.dutyEntries.length, vm.dutyEntries.length ? "eingetragen" : "keine Dienste", vm.dutyEntries.length ? "ok" : "neutral"),
        statCard(
          "Offene Übergaben",
          vm.handovers.length,
          importantHandovers ? `${importantHandovers} wichtig` : vm.handovers.length ? "offen" : "keine",
          importantHandovers ? "warn" : vm.handovers.length ? "info" : "ok"
        ),
      ];
      if (inventory) {
        stats.push(
          statCard(
            "Nachweise mit Frist",
            vm.expiringLicenses.length,
            expiredCount ? `${expiredCount} abgelaufen` : expiringCount ? `${expiringCount} ${expiringCount === 1 ? "läuft" : "laufen"} bald ab` : "keine",
            expiredCount ? "crit" : expiringCount ? "warn" : "ok"
          )
        );
        stats.push(
          statCard("Offene Bestellungen", vm.openOrders.length, vm.openOrders.length ? "offen" : "keine", vm.openOrders.length ? "info" : "ok")
        );
      }
      stats.push(
        statCard("Offene Checklisten", vm.openChecklists.length, vm.openChecklists.length ? "offen" : "keine", vm.openChecklists.length ? "info" : "ok")
      );
      return `<div class="page" id="today-overview-page">
        <div class="page-head">
          <div class="page-head-main">
            <div class="page-title">Tagesübersicht</div>
            <div class="page-sub">Alles für heute auf einen Blick: Dienst, offene Übergaben, Nachweise mit Frist, Bestellungen und Checklisten aus allen Erweiterungen.</div>
          </div>
          <div class="page-actions">
            <span class="faint tiny">${esc(formatDateKey(vm.today))}</span>
            <a class="btn btn--soft" href="#/dashboard">Übersicht</a>
            <a class="btn btn--soft" href="#/plugins/today-overview/display" target="_blank" rel="noopener">Auf eigenem Display öffnen</a>
            <button class="btn btn--soft" type="button" id="today-refresh">Aktualisieren</button>
          </div>
        </div>

        <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:12px">
          ${stats.join("")}
        </div>

        ${dutyCard(vm)}

        <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:12px;align-items:start">
          ${handoverCard(vm)}
          ${inventory ? licenseCard(vm) : ""}
          ${inventory ? orderCard(vm) : ""}
          ${checklistCard(vm)}
        </div>
      </div>`;
    },
    mount(root, data, ctx) {
      const page = root.querySelector("#today-overview-page");
      if (!page) return undefined;
      const vm = buildViewModel(data);
      const onClick = (event) => {
        const target = event?.target;
        const button = target && typeof target.closest === "function" ? target.closest("#today-refresh") : null;
        if (button) ctx.refresh();
      };
      page.addEventListener("click", onClick);
      let refreshRequested = false;
      const timer = setInterval(() => {
        if (refreshRequested) return;
        const clock = clockFor(data);
        const currentIds = (minutes) =>
          vm.dutyEntries
            .filter((entry) => isCurrentDuty(entry.start, entry.end, minutes))
            .map((entry) => entry.id)
            .join("|");
        if (clock.dateKey !== vm.today || currentIds(clock.minutes) !== currentIds(vm.clock.minutes)) {
          refreshRequested = true;
          ctx.refresh();
        }
      }, 60000);
      if (timer && typeof timer === "object" && typeof timer.unref === "function") timer.unref();
      return () => {
        clearInterval(timer);
        page.removeEventListener("click", onClick);
      };
    },
  };
  host.registerPage(overviewPage);
  host.registerPage({
    ...overviewPage,
    title: "Tagesübersicht (Display)",
    path: "/plugins/today-overview/display",
  });
}
