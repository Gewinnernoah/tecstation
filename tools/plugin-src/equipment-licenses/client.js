export default function register(host) {
  const esc = host.esc;
  const KINDS = ["license", "instruction"];
  const KIND_LABELS = { license: "Geräteführerschein", instruction: "Einweisung" };
  const STATUS_LABELS = {
    valid: "Gültig",
    expiring: "Läuft bald ab",
    expired: "Abgelaufen",
    revoked: "Widerrufen",
  };
  const STATUS_BADGE = {
    valid: "badge--ok",
    expiring: "badge--warn",
    expired: "badge--crit",
    revoked: "badge--neutral",
  };
  const STATUS_RANK = { expired: 0, expiring: 1, valid: 2, revoked: 3 };
  const VIEW_MODES = ["list", "people"];
  const STATUS_FILTERS = ["all", "valid", "expiring", "expired", "revoked"];
  const STATUS_FILTER_LABELS = {
    all: "Alle Status",
    valid: "Gültig",
    expiring: "Läuft bald ab",
    expired: "Abgelaufen",
    revoked: "Widerrufen",
  };
  const ROLE_LABELS = {
    admin: "Administrator",
    staff: "Ausleihteam / AG",
    teacher: "Lehrkraft",
    student: "Schüler/in",
  };
  const MIN_DATE = "2000-01-01";
  const MAX_DATE = "2100-12-31";
  const EXPIRY_SOON_DAYS = 30;
  const DEFAULT_LIMITS = {
    max_records: 500,
    max_item_name: 160,
    max_inv_no: 60,
    max_category: 80,
    max_user_name: 120,
    max_issuer: 120,
    max_note: 240,
  };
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
  const isValidDateKey = (key) => {
    const date = parseDateKey(key);
    if (!date) return false;
    const year = date.getUTCFullYear();
    return year >= 2000 && year <= 2100;
  };
  const dateKeyFromUtcDate = (date) =>
    `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
  const deviceTodayKey = () => {
    const now = new Date();
    return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
  };
  const schoolTodayKey = (schedule, nowMs) => {
    if (!schedule || typeof schedule !== "object") return null;
    const baseDate = parseDateKey(schedule.local_date);
    if (!baseDate) return null;
    const timeMatch = TIME_PATTERN.exec(String(schedule.local_time || ""));
    const hours = timeMatch ? Number(timeMatch[0].slice(0, 2)) : 12;
    const minutes = timeMatch ? Number(timeMatch[0].slice(3, 5)) : 0;
    const baseline = Date.UTC(baseDate.getUTCFullYear(), baseDate.getUTCMonth(), baseDate.getUTCDate(), hours, minutes);
    const receivedAt = Number(schedule.received_at);
    const elapsed = Number.isFinite(receivedAt) ? Math.max(0, nowMs - receivedAt) : 0;
    return dateKeyFromUtcDate(new Date(baseline + elapsed));
  };
  const todayFor = (data, nowMs = Date.now()) => schoolTodayKey(data?.schedule, nowMs) || deviceTodayKey();
  const formatDateKey = (key) => {
    const match = DATE_KEY_PATTERN.exec(String(key || ""));
    if (!match) return "—";
    return `${match[3]}.${match[2]}.${match[1]}`;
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
  const dayNumber = (key) => {
    const date = parseDateKey(key);
    return date ? Math.floor(date.getTime() / 86400000) : NaN;
  };
  const statusFor = (record, today) => {
    if (record.revoked_at) return "revoked";
    if (!record.valid_until) return "valid";
    const until = dayNumber(record.valid_until);
    const now = dayNumber(today);
    if (!Number.isFinite(until) || !Number.isFinite(now)) return "valid";
    const diff = until - now;
    if (diff < 0) return "expired";
    if (diff <= EXPIRY_SOON_DAYS) return "expiring";
    return "valid";
  };
  const validityDetail = (record, today, status) => {
    if (!record.valid_until || status === "revoked") return "";
    const diff = dayNumber(record.valid_until) - dayNumber(today);
    if (!Number.isFinite(diff)) return "";
    if (diff < 0) return diff === -1 ? "abgelaufen seit 1 Tag" : `abgelaufen seit ${Math.abs(diff)} Tagen`;
    if (diff === 0) return "läuft heute ab";
    if (diff <= EXPIRY_SOON_DAYS) return diff === 1 ? "läuft morgen ab" : `läuft in ${diff} Tagen ab`;
    return "";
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
  const confirmAction = (message) => {
    if (typeof window !== "undefined" && typeof window.confirm === "function") return window.confirm(message);
    return true;
  };
  const positiveLimit = (value, fallback) => {
    const numeric = Number(value);
    return Number.isFinite(numeric) && numeric > 0 ? Math.floor(numeric) : fallback;
  };
  const normalizeLimits = (raw) => ({
    max_records: positiveLimit(raw?.max_records, DEFAULT_LIMITS.max_records),
    max_item_name: positiveLimit(raw?.max_item_name, DEFAULT_LIMITS.max_item_name),
    max_inv_no: positiveLimit(raw?.max_inv_no, DEFAULT_LIMITS.max_inv_no),
    max_category: positiveLimit(raw?.max_category, DEFAULT_LIMITS.max_category),
    max_user_name: positiveLimit(raw?.max_user_name, DEFAULT_LIMITS.max_user_name),
    max_issuer: positiveLimit(raw?.max_issuer, DEFAULT_LIMITS.max_issuer),
    max_note: positiveLimit(raw?.max_note, DEFAULT_LIMITS.max_note),
  });
  const roleLabel = (role) => ROLE_LABELS[role] || role || "Mitglied";
  const itemLabel = (item) => `${item.name}${item.inv_no ? ` · ${item.inv_no}` : ""}`;
  const itemHintText = (item, fallbackRecord = null) => {
    if (!item) {
      return fallbackRecord
        ? "Gerät nicht mehr im Inventar gefunden. Die gespeicherten Angaben bleiben erhalten."
        : "Gerät nicht im Inventar gefunden.";
    }
    const parts = [];
    if (item.inv_no) parts.push(`Inventarnr. ${item.inv_no}`);
    if (item.category) parts.push(`Kategorie: ${item.category}`);
    if (item.archived) parts.push("archiviert");
    return parts.join(" · ") || "Keine weiteren Gerätedaten hinterlegt.";
  };

  let editingId = null;
  let editingResetTimer = null;
  let viewMode = "list";
  let statusFilter = "all";

  const compareRows = (a, b) => {
    const rank = STATUS_RANK[a.status] - STATUS_RANK[b.status];
    if (rank) return rank;
    if (a.status === "expiring" || a.status === "expired") {
      const byDate = String(a.valid_until || "").localeCompare(String(b.valid_until || ""));
      if (byDate) return byDate;
    }
    if (a.status === "valid") {
      const av = a.valid_until || "9999-12-31";
      const bv = b.valid_until || "9999-12-31";
      const byDate = av.localeCompare(bv);
      if (byDate) return byDate;
    }
    return (
      a.itemDisplayName.localeCompare(b.itemDisplayName, "de") ||
      a.userDisplayName.localeCompare(b.userDisplayName, "de") ||
      a.kind.localeCompare(b.kind) ||
      String(a.id).localeCompare(String(b.id))
    );
  };

  const buildViewModel = (data) => {
    const users = (Array.isArray(data?.users) ? data.users : [])
      .filter((user) => user && user.id)
      .map((user) => ({
        id: String(user.id),
        display_name: String(user.display_name || user.username || "Unbekannt"),
        username: String(user.username || ""),
        role: String(user.role || ""),
      }))
      .sort((a, b) => a.display_name.localeCompare(b.display_name, "de"));
    const usersById = new Map(users.map((user) => [user.id, user]));
    const items = (Array.isArray(data?.items) ? data.items : [])
      .filter((item) => item && item.id)
      .map((item) => ({
        id: String(item.id),
        name: String(item.name || "Unbenanntes Gerät"),
        inv_no: String(item.inv_no || ""),
        category: String(item.category || ""),
        archived: Boolean(item.archived),
      }))
      .sort((a, b) => a.name.localeCompare(b.name, "de"));
    const itemsById = new Map(items.map((item) => [item.id, item]));
    const activeItems = items.filter((item) => !item.archived);
    const today = todayFor(data);
    const records = (Array.isArray(data?.records) ? data.records : [])
      .filter((record) => record && record.id && KINDS.includes(record.kind))
      .map((record) => {
        const normalized = {
          ...record,
          id: String(record.id),
          kind: record.kind,
          item_id: String(record.item_id || ""),
          item_name: String(record.item_name || "Unbekanntes Gerät"),
          item_inv_no: String(record.item_inv_no || ""),
          item_category: String(record.item_category || ""),
          user_id: String(record.user_id || ""),
          user_name: String(record.user_name || "Unbekannt"),
          issued_on: String(record.issued_on || ""),
          valid_until: record.valid_until ? String(record.valid_until) : null,
          issuer: String(record.issuer || ""),
          note: String(record.note || ""),
          revoked_at: Number(record.revoked_at) > 0 ? Number(record.revoked_at) : null,
          revoked_by_name: record.revoked_by_name ? String(record.revoked_by_name) : null,
          created_at: Number(record.created_at) || 0,
          updated_at: Number(record.updated_at) || Number(record.created_at) || 0,
        };
        const liveItem = itemsById.get(normalized.item_id);
        const liveUser = usersById.get(normalized.user_id);
        return {
          ...normalized,
          status: statusFor(normalized, today),
          itemDisplayName: liveItem?.name || normalized.item_name,
          itemDisplayInvNo: liveItem?.inv_no || normalized.item_inv_no,
          itemDisplayCategory: liveItem?.category || normalized.item_category,
          userDisplayName: liveUser?.display_name || normalized.user_name,
          hasLiveItem: Boolean(liveItem),
        };
      });
    const sortedRecords = [...records].sort(compareRows);
    const counts = {
      total: records.length,
      licenseCount: records.filter((record) => record.kind === "license").length,
      instructionCount: records.filter((record) => record.kind === "instruction").length,
      validCount: records.filter((record) => record.status === "valid").length,
      expiringCount: records.filter((record) => record.status === "expiring").length,
      expiredCount: records.filter((record) => record.status === "expired").length,
      revokedCount: records.filter((record) => record.status === "revoked").length,
    };
    counts.currentCount = counts.validCount + counts.expiringCount;
    return {
      users,
      usersById,
      items,
      itemsById,
      activeItems,
      records,
      sortedRecords,
      today,
      counts,
      limits: normalizeLimits(data?.limits),
      canManage: Boolean(data?.viewer?.can_manage),
    };
  };

  const bestRecordFor = (vm, userId, itemId, kind) => {
    const matches = vm.records.filter(
      (record) => record.user_id === userId && record.item_id === itemId && record.kind === kind
    );
    if (!matches.length) return null;
    return [...matches].sort((a, b) => {
      const rank = STATUS_RANK[a.status] - STATUS_RANK[b.status];
      if (rank) return rank;
      if (a.status === "valid") {
        const av = a.valid_until || "9999-12-31";
        const bv = b.valid_until || "9999-12-31";
        const byExpiry = bv.localeCompare(av);
        if (byExpiry) return byExpiry;
      }
      const byIssued = String(b.issued_on || "").localeCompare(String(a.issued_on || ""));
      if (byIssued) return byIssued;
      return (Number(b.created_at) || 0) - (Number(a.created_at) || 0);
    })[0];
  };

  const quickCheckHtml = (vm, userId, itemId) => {
    const user = vm.usersById.get(userId);
    const item = vm.itemsById.get(itemId);
    if (!user || !item) return `<span class="faint small">Bitte Person und Gerät auswählen.</span>`;
    const license = bestRecordFor(vm, userId, itemId, "license");
    const instruction = bestRecordFor(vm, userId, itemId, "instruction");
    const usable = (record) => Boolean(record && (record.status === "valid" || record.status === "expiring"));
    const anyUsable = usable(license) || usable(instruction);
    const anyRecord = Boolean(license || instruction);
    const overall = anyUsable
      ? { code: "ok", text: "Gültiger Nachweis vorhanden", tone: "ok" }
      : anyRecord
        ? { code: "none-valid", text: "Kein gültiger Nachweis", tone: "crit" }
        : { code: "none", text: "Keine Nachweise vorhanden", tone: "warn" };
    const kindRow = (kind) => {
      const record = kind === "license" ? license : instruction;
      if (!record) {
        return `<tr data-check-kind="${kind}"><td>${esc(KIND_LABELS[kind])}</td><td><span class="badge badge--neutral">Nicht vorhanden</span></td><td class="small faint">—</td></tr>`;
      }
      const details = [];
      if (record.status === "revoked") {
        details.push(
          `Widerrufen${record.revoked_by_name ? ` von ${record.revoked_by_name}` : ""}${record.revoked_at ? ` am ${formatTimestamp(record.revoked_at)}` : ""}`
        );
      } else if (record.valid_until) {
        details.push(`Gültig bis ${formatDateKey(record.valid_until)}`);
        const hint = validityDetail(record, vm.today, record.status);
        if (hint) details.push(hint);
      } else {
        details.push("Unbefristet");
      }
      details.push(`ausgestellt am ${formatDateKey(record.issued_on)}`);
      return `<tr data-check-kind="${kind}"><td>${esc(KIND_LABELS[kind])}</td><td><span class="badge ${STATUS_BADGE[record.status]}">${esc(STATUS_LABELS[record.status])}</span></td><td class="small">${esc(details.join(" · "))}</td></tr>`;
    };
    return `<div class="row" id="license-check-summary" data-check-result="${overall.code}" style="align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
        <b>${esc(user.display_name)}</b><span class="faint">·</span><b>${esc(item.name)}</b>${item.inv_no ? `<span class="faint tiny mono">${esc(item.inv_no)}</span>` : ""}
        <span class="grow"></span>
        <span class="badge badge--${overall.tone}">${esc(overall.text)}</span>
      </div>
      <div class="table-wrap"><table class="table table-compact">
        <thead><tr><th>Nachweis</th><th>Status</th><th>Details</th></tr></thead>
        <tbody>${kindRow("license")}${kindRow("instruction")}</tbody>
      </table></div>`;
  };

  const kindOptionsHtml = (selected) =>
    KINDS.map(
      (kind) => `<option value="${esc(kind)}"${kind === selected ? " selected" : ""}>${esc(KIND_LABELS[kind])}</option>`
    ).join("");
  const userCandidates = (users, fallbackRecord = null) => {
    const candidates = users.map((user) => ({
      id: user.id,
      label: `${user.display_name} · ${roleLabel(user.role)}`,
      sub: user.username ? `@${user.username}` : "",
      search: `${user.display_name} ${user.username} ${roleLabel(user.role)}`,
    }));
    if (fallbackRecord?.user_id && !candidates.some((candidate) => candidate.id === fallbackRecord.user_id)) {
      const label = `${fallbackRecord.user_name || "Unbekannte Person"} (nicht in der Benutzerliste)`;
      candidates.unshift({
        id: fallbackRecord.user_id,
        label,
        sub: "Gespeicherte Angabe",
        search: `${fallbackRecord.user_name || ""} ${label}`,
      });
    }
    return candidates;
  };
  const itemCandidates = (items, fallbackRecord = null) => {
    const candidates = items
      .filter((item) => !item.archived)
      .map((item) => ({
        id: item.id,
        label: itemLabel(item),
        sub: item.category || "",
        search: `${item.name} ${item.inv_no || ""} ${item.category || ""}`,
      }));
    if (fallbackRecord?.item_id && !candidates.some((candidate) => candidate.id === fallbackRecord.item_id)) {
      const live = items.find((item) => item.id === fallbackRecord.item_id) || null;
      const label = live
        ? `${itemLabel(live)} (archiviert)`
        : `${fallbackRecord.item_name || "Unbekanntes Gerät"} (nicht im Inventar)`;
      candidates.unshift({
        id: fallbackRecord.item_id,
        label,
        sub: fallbackRecord.item_inv_no || "",
        search: `${live?.name || fallbackRecord.item_name || ""} ${fallbackRecord.item_inv_no || ""} ${live?.category || fallbackRecord.item_category || ""} archiviert`,
      });
    }
    return candidates;
  };
  const selectedUserLabel = (users, userId, fallbackRecord = null) => {
    const selected = String(userId || "");
    if (!selected) return "";
    const user = users.find((entry) => entry.id === selected) || null;
    if (user) return `${user.display_name} · ${roleLabel(user.role)}`;
    if (fallbackRecord?.user_id === selected) return `${fallbackRecord.user_name || "Unbekannte Person"} (nicht in der Benutzerliste)`;
    return "";
  };
  const selectedItemLabel = (items, itemId, fallbackRecord = null) => {
    const selected = String(itemId || "");
    if (!selected) return "";
    const item = items.find((entry) => entry.id === selected) || null;
    if (item) return `${itemLabel(item)}${item.archived ? " (archiviert)" : ""}`;
    if (fallbackRecord?.item_id === selected) return `${fallbackRecord.item_name || "Unbekanntes Gerät"} (nicht im Inventar)`;
    return "";
  };
  const comboHtml = ({ hiddenId, inputId, candidates, selectedId = "", selectedLabel = "", placeholder, label }) => {
    const listId = `${inputId}-list`;
    const options = (candidates || [])
      .map(
        (candidate) => `<button type="button" class="combo-option" role="option" data-combo-option data-value="${esc(candidate.id)}" data-label="${esc(candidate.label)}" data-search="${esc(candidate.search || candidate.label)}" aria-selected="false" hidden>${esc(candidate.label)}${candidate.sub ? `<span class="combo-option-sub">${esc(candidate.sub)}</span>` : ""}</button>`
      )
      .join("");
    return `<div class="combo" data-combo>
      <input type="hidden" id="${esc(hiddenId)}" value="${esc(selectedId)}" data-combo-value data-selected-label="${esc(selectedLabel)}" />
      <input class="input combo-input" id="${esc(inputId)}" type="text" value="${esc(selectedLabel)}" placeholder="${esc(placeholder)}" autocomplete="off" spellcheck="false" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${esc(listId)}" aria-label="${esc(label)}" data-combo-search />
      <div class="combo-list" id="${esc(listId)}" role="listbox" hidden>
        ${options}
        <div class="combo-empty" hidden>Keine Treffer vorhanden.</div>
      </div>
    </div>`;
  };

  const personKey = (record) => record.user_id || `name:${record.user_name}`;
  const filterRecordsByStatus = (records, filter) =>
    filter === "all" ? records : records.filter((record) => record.status === filter);

  const recordRowHtml = (record, vm, showPerson) => {
    const itemLink = record.hasLiveItem
      ? `<a href="#/inventory/${encodeURIComponent(record.item_id)}"><b>${esc(record.itemDisplayName)}</b></a>`
      : `<b>${esc(record.itemDisplayName)}</b>`;
    const itemSub = [record.itemDisplayInvNo, record.itemDisplayCategory].filter(Boolean).join(" · ");
    const issuedSub = [
      `Ausgestellt ${formatDateKey(record.issued_on)}`,
      record.issuer ? `von ${record.issuer}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    const effectiveStatus = record.status;
    const validDetail = validityDetail(record, vm.today, effectiveStatus);
    const revokedDetail =
      effectiveStatus === "revoked"
        ? `Widerrufen${record.revoked_by_name ? ` von ${record.revoked_by_name}` : ""}${record.revoked_at ? ` am ${formatTimestamp(record.revoked_at)}` : ""}`
        : "";
    const actions = vm.canManage
      ? `<td class="right"><div class="row" style="gap:4px;justify-content:flex-end;flex-wrap:wrap">
          <button class="btn btn--sm btn--ghost" type="button" data-license-edit="${esc(record.id)}">Bearbeiten</button>
          ${
            effectiveStatus === "revoked"
              ? `<button class="btn btn--sm btn--ghost" type="button" data-license-restore="${esc(record.id)}">Widerruf aufheben</button>`
              : `<button class="btn btn--sm btn--ghost" type="button" data-license-revoke="${esc(record.id)}">Widerrufen</button>`
          }
          <button class="btn btn--sm btn--ghost" type="button" data-license-delete="${esc(record.id)}">Löschen</button>
        </div></td>`
      : "";
    return `<tr data-license-row="${esc(record.id)}" data-license-status="${esc(effectiveStatus)}">
      ${showPerson ? `<td><b>${esc(record.userDisplayName)}</b></td>` : ""}
      <td>${itemLink}${itemSub ? `<div class="cell-sub">${esc(itemSub)}</div>` : ""}</td>
      <td><b>${esc(KIND_LABELS[record.kind])}</b>
        <div class="cell-sub">${esc(issuedSub)}</div>
        ${record.note ? `<div class="cell-sub" style="overflow-wrap:anywhere">${esc(record.note)}</div>` : ""}
      </td>
      <td>${record.valid_until ? esc(formatDateKey(record.valid_until)) : "Unbefristet"}${validDetail ? `<div class="cell-sub">${esc(validDetail)}</div>` : ""}</td>
      <td><span class="badge ${STATUS_BADGE[effectiveStatus] || "badge--neutral"}">${esc(STATUS_LABELS[effectiveStatus] || effectiveStatus)}</span>${revokedDetail ? `<div class="cell-sub">${esc(revokedDetail)}</div>` : ""}</td>
      ${actions}
    </tr>`;
  };

  const printStatusText = (record, vm) => {
    const label = STATUS_LABELS[record.status] || record.status;
    let extra = "";
    if (record.status === "revoked") {
      extra = `Widerrufen${record.revoked_by_name ? ` von ${record.revoked_by_name}` : ""}`;
    } else {
      extra = validityDetail(record, vm.today, record.status);
    }
    return extra ? `${label} (${extra})` : label;
  };

  const personPrintDocument = (vm, key) => {
    const personRecords = vm.sortedRecords.filter((record) => personKey(record) === key);
    if (!personRecords.length) return null;
    const name = personRecords[0].userDisplayName;
    const usable = personRecords.filter((record) => record.status === "valid" || record.status === "expiring").length;
    const invalid = personRecords.filter((record) => record.status === "expired" || record.status === "revoked").length;
    const rows = personRecords
      .map((record) => {
        const itemMeta = [record.itemDisplayInvNo, record.itemDisplayCategory].filter(Boolean).join(" · ");
        return `<tr class="avoid">
          <td><b>${esc(record.itemDisplayName)}</b>${itemMeta ? `<br><small>${esc(itemMeta)}</small>` : ""}</td>
          <td>${esc(KIND_LABELS[record.kind])}</td>
          <td>${esc(formatDateKey(record.issued_on))}</td>
          <td>${record.valid_until ? esc(formatDateKey(record.valid_until)) : "Unbefristet"}</td>
          <td>${esc(printStatusText(record, vm))}</td>
          <td>${esc(record.issuer || "—")}${record.note ? `<br><small>${esc(record.note)}</small>` : ""}</td>
        </tr>`;
      })
      .join("");
    return {
      title: `Nachweise ${name}`,
      body: `<div class="head">
          <div><h1>Nachweisübersicht</h1><div class="school">Nachweise</div></div>
          <div class="school" style="text-align:right"><b>${esc(name)}</b><br>Stand: ${esc(formatDateKey(vm.today))}</div>
        </div>
        <div class="meta">
          <div><b>Person</b><span>${esc(name)}</span></div>
          <div><b>Nachweise</b><span>${personRecords.length}</span></div>
          <div><b>Einsatzbereit</b><span>${usable}</span></div>
          <div><b>Nicht gültig</b><span>${invalid}</span></div>
        </div>
        <table>
          <thead><tr><th>Gerät</th><th>Nachweis</th><th>Ausgestellt am</th><th>Gültig bis</th><th>Status</th><th>Ausgestellt von / Notiz</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
        <p class="muted">Einsatzbereit umfasst gültige und bald ablaufende Nachweise. Abgelaufene und widerrufene Nachweise gelten nicht als Nachweis.</p>
        <div class="sig-row"><div class="sig">Datum, Unterschrift TEC-Team</div><div class="sig">Kenntnisnahme der Person</div></div>`,
    };
  };

  const overviewPrintDocument = (vm, records, filter) => {
    const filterLabel = STATUS_FILTER_LABELS[filter] || STATUS_FILTER_LABELS.all;
    const rows = records
      .map((record) => {
        const itemMeta = [record.itemDisplayInvNo, record.itemDisplayCategory].filter(Boolean).join(" · ");
        return `<tr class="avoid">
          <td><b>${esc(record.userDisplayName)}</b></td>
          <td>${esc(record.itemDisplayName)}${itemMeta ? `<br><small>${esc(itemMeta)}</small>` : ""}</td>
          <td>${esc(KIND_LABELS[record.kind])}</td>
          <td>${esc(formatDateKey(record.issued_on))}</td>
          <td>${record.valid_until ? esc(formatDateKey(record.valid_until)) : "Unbefristet"}</td>
          <td>${esc(printStatusText(record, vm))}</td>
        </tr>`;
      })
      .join("");
    return {
      title: "Nachweisübersicht",
      body: `<div class="head">
          <div><h1>Nachweisübersicht</h1><div class="school">Nachweise</div></div>
          <div class="school" style="text-align:right">Stand: ${esc(formatDateKey(vm.today))}<br>Filter: ${esc(filterLabel)}</div>
        </div>
        <p class="muted">${records.length} ${records.length === 1 ? "Nachweis" : "Nachweise"}${filter !== "all" ? ` · Status: ${esc(filterLabel)}` : ""}</p>
        ${
          records.length
            ? `<table><thead><tr><th>Person</th><th>Gerät</th><th>Nachweis</th><th>Ausgestellt am</th><th>Gültig bis</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table>`
            : `<p class="muted">Keine Nachweise für diesen Filter.</p>`
        }
        <p class="muted">Einsatzbereit umfasst gültige und bald ablaufende Nachweise. Abgelaufene und widerrufene Nachweise gelten nicht als Nachweis.</p>`,
    };
  };

  const peopleViewHtml = (vm, records) => {
    const groups = new Map();
    for (const record of records) {
      const key = personKey(record);
      if (!groups.has(key)) groups.set(key, { key, name: record.userDisplayName, records: [] });
      groups.get(key).records.push(record);
    }
    const sortedGroups = [...groups.values()].sort(
      (a, b) => a.name.localeCompare(b.name, "de") || a.key.localeCompare(b.key)
    );
    return sortedGroups
      .map((group) => {
        const count = (status) => group.records.filter((record) => record.status === status).length;
        const valid = count("valid") + count("expiring");
        const expiring = count("expiring");
        const expired = count("expired");
        const revoked = count("revoked");
        const badges = [
          valid ? `<span class="badge badge--ok">${valid} gültig</span>` : "",
          expiring ? `<span class="badge badge--warn">${expiring} läuft bald ab</span>` : "",
          expired ? `<span class="badge badge--crit">${expired} abgelaufen</span>` : "",
          revoked ? `<span class="badge badge--neutral">${revoked} widerrufen</span>` : "",
        ]
          .filter(Boolean)
          .join("");
        return `<div class="card" data-license-person="${esc(group.key)}" style="margin:0">
          <div class="card-head" style="gap:6px;flex-wrap:wrap">
            <h3>${esc(group.name)}</h3>
            <span class="faint tiny">${group.records.length} ${group.records.length === 1 ? "Nachweis" : "Nachweise"}</span>
            <span class="grow"></span>
            ${badges}
            <button class="btn btn--sm btn--soft" type="button" data-license-print-person="${esc(group.key)}">Drucken</button>
          </div>
          <div class="card-body card-body--flush">
            <div class="table-wrap"><table class="table table-compact">
              <thead><tr><th>Gerät</th><th>Nachweis</th><th>Gültig bis</th><th>Status</th>${vm.canManage ? "<th></th>" : ""}</tr></thead>
              <tbody>${group.records.map((record) => recordRowHtml(record, vm, false)).join("")}</tbody>
            </table></div>
          </div>
        </div>`;
      })
      .join("");
  };

  host.registerNav({ label: "Nachweise", icon: "shield" });
  host.registerPage({
    title: "Nachweise",
    refreshOn: ["plugin:equipment-licenses", "users", "inventory"],
    async load(ctx) {
      const options = {
        credentials: "same-origin",
        cache: "no-store",
        headers: { accept: "application/json" },
        signal: ctx?.signal,
      };
      const [recordData, itemsResponse, refsResponse] = await Promise.all([
        host.api.get("/records"),
        fetch("/api/inventory/items?limit=500&archived=1", options),
        fetch("/api/refs", options),
      ]);
      const itemsData = await readJsonResponse(itemsResponse, "Die Gerätedaten konnten nicht geladen werden.");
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
        records: Array.isArray(recordData?.records) ? recordData.records : [],
        viewer: recordData?.viewer || { can_manage: false },
        limits: recordData?.limits || null,
        items: Array.isArray(itemsData?.items) ? itemsData.items : [],
        users: Array.isArray(refs?.users) ? refs.users : [],
        schedule: refsSchedule,
      };
    },
    render(data) {
      const vm = buildViewModel(data);
      const {
        users,
        items,
        activeItems,
        records,
        sortedRecords,
        today,
        counts,
        limits,
        canManage,
      } = vm;
      const editing = editingId ? records.find((record) => record.id === editingId) || null : null;
      if (editingId && !editing) editingId = null;

      if (!VIEW_MODES.includes(viewMode)) viewMode = "list";
      if (!STATUS_FILTERS.includes(statusFilter)) statusFilter = "all";
      const filteredRecords = filterRecordsByStatus(sortedRecords, statusFilter);
      const filteredPeopleCount = new Set(filteredRecords.map(personKey)).size;
      const tableHead = `<tr><th>Person</th><th>Gerät</th><th>Nachweis</th><th>Gültig bis</th><th>Status</th>${canManage ? "<th></th>" : ""}</tr>`;

      const quickCheckAvailable = users.length > 0 && activeItems.length > 0;
      const quickUserId = quickCheckAvailable ? users[0].id : "";
      const quickItemId = quickCheckAvailable ? activeItems[0].id : "";
      const quickCheckCard = `<div class="card" id="license-check-card">
        <div class="card-head"><h3>Schnellprüfung: Person und Gerät</h3><span class="grow"></span><span class="faint tiny">Prüft Geräteführerschein und Einweisung</span></div>
        <div class="card-body">
          ${
            quickCheckAvailable
              ? `<div class="form-grid" style="margin-bottom:10px">
                  <div class="field">
                    <label for="license-check-user-search">Person</label>
                    ${comboHtml({
                      hiddenId: "license-check-user",
                      inputId: "license-check-user-search",
                      candidates: userCandidates(users),
                      selectedId: quickUserId,
                      selectedLabel: selectedUserLabel(users, quickUserId),
                      placeholder: "Name eingeben und aus Treffern wählen…",
                      label: "Person suchen",
                    })}
                  </div>
                  <div class="field">
                    <label for="license-check-item-search">Gerät</label>
                    ${comboHtml({
                      hiddenId: "license-check-item",
                      inputId: "license-check-item-search",
                      candidates: itemCandidates(activeItems),
                      selectedId: quickItemId,
                      selectedLabel: selectedItemLabel(activeItems, quickItemId),
                      placeholder: "Gerät suchen (Name, Inventarnr., Kategorie)…",
                      label: "Gerät suchen",
                    })}
                  </div>
                </div>
                <div id="license-check-result">${quickCheckHtml(vm, quickUserId, quickItemId)}</div>`
              : `<div class="note"><div>Für die Schnellprüfung werden mindestens ein aktives Gerät im Inventar und eine Person benötigt.</div></div>`
          }
        </div>
      </div>`;

      const formDefaults = editing
        ? {
            kind: editing.kind,
            item_id: editing.item_id,
            user_id: editing.user_id,
            issued_on: editing.issued_on,
            valid_until: editing.valid_until || "",
            issuer: editing.issuer || "",
            note: editing.note || "",
          }
        : {
            kind: "license",
            item_id: "",
            user_id: "",
            issued_on: today,
            valid_until: "",
            issuer: "",
            note: "",
          };
      const formHasChoices = Boolean(editing) || (users.length > 0 && activeItems.length > 0);
      const formItem = items.find((item) => item.id === formDefaults.item_id) || null;
      const formItemHint = formDefaults.item_id
        ? itemHintText(formItem, editing)
        : "Bitte ein Gerät eingeben und aus den Treffern auswählen.";
      const formCard = !canManage
        ? ""
        : formHasChoices
          ? `<div class="card" id="license-create-card">
              <div class="card-head">
                <h3 id="license-form-title">${editing ? "Nachweis bearbeiten" : "Neuer Nachweis"}</h3>
                ${editing ? `<span class="badge badge--info">Bearbeitung</span>` : ""}
                <span class="grow"></span>
                <span class="faint tiny">${editing ? `Zuletzt geändert ${esc(formatTimestamp(editing.updated_at))}` : "Ohne Ablaufdatum gilt der Nachweis unbefristet"}</span>
              </div>
              <div class="card-body">
                ${editing?.revoked_at ? `<div class="note note--warn" style="margin-bottom:10px"><div>Dieser Nachweis ist widerrufen. Der Widerruf bleibt beim Speichern bestehen. Zum Freigeben „Widerruf aufheben“ verwenden.</div></div>` : ""}
                <form id="license-entry-form" class="form-grid">
                  <div class="field">
                    <label for="license-kind">Art des Nachweises</label>
                    <select class="select" id="license-kind" required>${kindOptionsHtml(formDefaults.kind)}</select>
                  </div>
                  <div class="field">
                    <label for="license-issued">Ausgestellt am</label>
                    <input class="input" id="license-issued" type="date" value="${esc(formDefaults.issued_on)}" min="${MIN_DATE}" max="${MAX_DATE}" required />
                  </div>
                  <div class="field span-2">
                    <label for="license-item-search">Gerät</label>
                    ${comboHtml({
                      hiddenId: "license-item",
                      inputId: "license-item-search",
                      candidates: itemCandidates(items, editing),
                      selectedId: formDefaults.item_id,
                      selectedLabel: selectedItemLabel(items, formDefaults.item_id, editing),
                      placeholder: "Gerät suchen (Name, Inventarnr., Kategorie)…",
                      label: "Gerät suchen",
                    })}
                    <div class="hint" id="license-item-hint">${esc(formItemHint)}</div>
                  </div>
                  <div class="field span-2">
                    <label for="license-user-search">Person</label>
                    ${comboHtml({
                      hiddenId: "license-user",
                      inputId: "license-user-search",
                      candidates: userCandidates(users, editing),
                      selectedId: formDefaults.user_id,
                      selectedLabel: selectedUserLabel(users, formDefaults.user_id, editing),
                      placeholder: "Name eingeben und aus Treffern wählen…",
                      label: "Person suchen",
                    })}
                  </div>
                  <div class="field">
                    <label for="license-valid-until">Gültig bis <span class="faint tiny">(optional)</span></label>
                    <input class="input" id="license-valid-until" type="date" value="${esc(formDefaults.valid_until)}" min="${MIN_DATE}" max="${MAX_DATE}" />
                  </div>
                  <div class="field">
                    <label for="license-issuer">Ausgestellt / eingewiesen von <span class="faint tiny">(optional)</span></label>
                    <input class="input" id="license-issuer" maxlength="${limits.max_issuer}" value="${esc(formDefaults.issuer)}" placeholder="z. B. Herr Müller / TEC-Team" />
                  </div>
                  <div class="field span-2">
                    <label for="license-note">Notiz <span class="faint tiny">(optional)</span></label>
                    <input class="input" id="license-note" maxlength="${limits.max_note}" value="${esc(formDefaults.note)}" placeholder="z. B. Sicherheitsunterweisung, Bedienung geprüft" />
                  </div>
                  <div class="field span-all row" style="gap:8px;flex-wrap:wrap">
                    ${editing ? `<button class="btn" type="button" id="license-cancel-edit">Abbrechen</button>` : ""}
                    <button class="btn btn--primary" type="submit" id="license-save">${editing ? "Änderungen speichern" : "Nachweis eintragen"}</button>
                  </div>
                </form>
              </div>
            </div>`
          : `<div class="card" id="license-form-unavailable"><div class="card-body"><div class="note"><div>Zum Anlegen eines Nachweises werden mindestens ein aktives Gerät im Inventar und eine Person benötigt.</div></div></div></div>`;

      return `<div class="page" id="equipment-licenses-page">
        <style>
          #equipment-licenses-page .combo { position: relative; }
          #equipment-licenses-page .combo-input { width: 100%; }
          #equipment-licenses-page .combo-list { position: absolute; z-index: 40; left: 0; right: 0; top: calc(100% + 4px); max-height: 260px; overflow: auto; padding: 4px; background: var(--surface, #fff); border: 1px solid var(--border, #d0d7de); border-radius: 10px; box-shadow: 0 10px 28px rgba(15, 23, 42, 0.16); }
          #equipment-licenses-page .combo-option { display: block; width: 100%; padding: 8px 10px; border: 0; border-radius: 8px; background: transparent; color: inherit; cursor: pointer; font: inherit; text-align: left; }
          #equipment-licenses-page .combo-option:hover, #equipment-licenses-page .combo-option--active { background: var(--accent-soft, #eef2ff); }
          #equipment-licenses-page .combo-option-sub { display: block; margin-top: 2px; color: var(--muted, #64748b); font-size: 11px; }
          #equipment-licenses-page .combo-empty { padding: 8px 10px; color: var(--muted, #64748b); font-size: 12px; }
          #equipment-licenses-page .combo-option[hidden], #equipment-licenses-page .combo-list[hidden], #equipment-licenses-page .combo-empty[hidden] { display: none !important; }
        </style>
        <div class="page-head">
          <div class="page-head-main">
            <div class="page-title">Nachweise</div>
            <div class="page-sub">Nachweise für Geräte im Inventar: Wer ist eingewiesen, welcher Führerschein gilt, und welche Frist läuft bald ab?</div>
          </div>
          <div class="page-actions">
            <a class="btn btn--soft" href="#/inventory">Inventar</a>
            <button class="btn btn--soft" type="button" id="license-refresh">Aktualisieren</button>
          </div>
        </div>

        ${canManage ? "" : `<div class="note"><div>Nur zur Ansicht. Zum Anlegen, Bearbeiten und Widerrufen von Nachweisen wird die Berechtigung „Inventar und Verbrauchsmaterial verwalten“ benötigt.</div></div>`}

        <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(185px,1fr));gap:12px">
          ${statCard("Nachweise gesamt", counts.total, `${counts.licenseCount} Geräteführerscheine · ${counts.instructionCount} Einweisungen`, "")}
          ${statCard("Gültig", counts.currentCount, "einsatzbereit", counts.currentCount ? "ok" : "neutral")}
          ${statCard("Läuft bald ab", counts.expiringCount, counts.expiringCount ? "prüfen" : "keine", counts.expiringCount ? "warn" : "ok")}
          ${statCard("Abgelaufen", counts.expiredCount, counts.expiredCount ? "Handlungsbedarf" : "keine", counts.expiredCount ? "crit" : "ok")}
          ${statCard("Widerrufen", counts.revokedCount, counts.revokedCount ? "gesperrt" : "keine", counts.revokedCount ? "neutral" : "ok")}
        </div>

        ${quickCheckCard}

        ${formCard}

        <div class="card" id="license-table-card">
          <div class="card-head" style="gap:6px;flex-wrap:wrap">
            <h3>${viewMode === "people" ? "Nachweise pro Person" : "Nachweise"}</h3>
            <span class="faint tiny">${
              filteredRecords.length === counts.total
                ? `${counts.total} ${counts.total === 1 ? "Nachweis" : "Nachweise"}`
                : `${filteredRecords.length} von ${counts.total} ${counts.total === 1 ? "Nachweis" : "Nachweisen"}`
            }${viewMode === "people" && filteredRecords.length ? ` · ${filteredPeopleCount} ${filteredPeopleCount === 1 ? "Person" : "Personen"}` : ""}</span>
            <span class="grow"></span>
            <div class="row" role="group" aria-label="Ansicht" style="gap:4px">
              <button class="btn btn--sm ${viewMode === "list" ? "btn--primary" : "btn--ghost"}" type="button" data-license-view="list" aria-pressed="${viewMode === "list"}">Liste</button>
              <button class="btn btn--sm ${viewMode === "people" ? "btn--primary" : "btn--ghost"}" type="button" data-license-view="people" aria-pressed="${viewMode === "people"}">Personen</button>
            </div>
            <label class="sr-only" for="license-status-filter">Nach Status filtern</label>
            <select class="select" id="license-status-filter" style="width:auto;min-height:32px;padding:4px 26px 4px 10px">
              ${STATUS_FILTERS.map((filter) => `<option value="${esc(filter)}"${filter === statusFilter ? " selected" : ""}>${esc(STATUS_FILTER_LABELS[filter])}</option>`).join("")}
            </select>
            <button class="btn btn--sm btn--soft" type="button" id="license-print-overview"${filteredRecords.length ? "" : " disabled"}>Übersicht drucken</button>
          </div>
          ${
            !sortedRecords.length
              ? `<div class="card-body card-body--flush"><div class="empty"><p class="faint">Noch keine Nachweise eingetragen.</p>${canManage ? `<p class="faint small">Legen Sie oben den ersten Nachweis an.</p>` : ""}</div></div>`
              : !filteredRecords.length
                ? `<div class="card-body card-body--flush"><div class="empty"><p class="faint">Keine Nachweise für diesen Filter.</p></div></div>`
                : viewMode === "people"
                  ? `<div class="card-body" id="license-people-view"><div class="grid" style="gap:12px">${peopleViewHtml(vm, filteredRecords)}</div></div>`
                  : `<div class="card-body card-body--flush"><div class="table-wrap"><table class="table table-compact">
                      <thead>${tableHead}</thead>
                      <tbody>${filteredRecords.map((record) => recordRowHtml(record, vm, true)).join("")}</tbody>
                    </table></div></div>`
          }
        </div>
      </div>`;
    },
    mount(root, data, ctx) {
      if (editingResetTimer !== null) {
        clearTimeout(editingResetTimer);
        editingResetTimer = null;
      }
      const page = root.querySelector("#equipment-licenses-page");
      if (!page) return undefined;
      const vm = buildViewModel(data);
      if (editingId && !vm.records.some((record) => record.id === editingId)) editingId = null;
      const findRecord = (id) => vm.records.find((record) => record.id === id) || null;
      const closestFromEvent = (event, selector) => {
        const target = event?.target;
        return target && typeof target.closest === "function" ? target.closest(selector) : null;
      };
      const updateQuickCheck = () => {
        const result = page.querySelector("#license-check-result");
        if (!result) return;
        const userId = String(page.querySelector("#license-check-user")?.value || "");
        const itemId = String(page.querySelector("#license-check-item")?.value || "");
        result.innerHTML = quickCheckHtml(vm, userId, itemId);
      };
      const refreshItemHint = () => {
        const hint = page.querySelector("#license-item-hint");
        if (!hint) return;
        const selectedValue = String(page.querySelector("#license-item")?.value || "");
        const selected = vm.itemsById.get(selectedValue) || null;
        const editingRecord = editingId ? findRecord(editingId) : null;
        hint.textContent = selectedValue
          ? itemHintText(selected, editingRecord)
          : "Bitte ein Gerät eingeben und aus den Treffern auswählen.";
      };
      const filterCombo = (combo, query) => {
        if (!combo || typeof combo.querySelector !== "function") return;
        const input = combo.querySelector("[data-combo-search]");
        const list = combo.querySelector(".combo-list");
        if (!input || !list) return;
        const raw = String(query ?? "").trim().toLowerCase();
        const options = [...list.querySelectorAll("[data-combo-option]")];
        if (!raw) {
          for (const option of options) {
            option.hidden = true;
            option.classList?.remove("combo-option--active");
            option.setAttribute?.("aria-selected", "false");
          }
          list.hidden = true;
          input.setAttribute("aria-expanded", "false");
          return;
        }
        let matches = 0;
        for (const option of options) {
          const haystack = String(option.getAttribute("data-search") || option.getAttribute("data-label") || "").toLowerCase();
          const matched = haystack.includes(raw);
          option.hidden = !matched;
          option.classList?.remove("combo-option--active");
          option.setAttribute?.("aria-selected", "false");
          if (matched) matches += 1;
        }
        const empty = list.querySelector(".combo-empty");
        if (empty) empty.hidden = matches > 0;
        list.hidden = false;
        input.setAttribute("aria-expanded", "true");
      };
      const pickComboOption = (combo, option) => {
        if (!combo || !option || typeof combo.querySelector !== "function") return;
        const hidden = combo.querySelector("[data-combo-value]");
        const input = combo.querySelector("[data-combo-search]");
        const list = combo.querySelector(".combo-list");
        if (!hidden || !input) return;
        const label = String(option.getAttribute("data-label") || option.textContent || "").trim();
        hidden.value = String(option.getAttribute("data-value") || "");
        hidden.setAttribute("data-selected-label", label);
        input.value = label;
        input.setAttribute("aria-expanded", "false");
        if (list) list.hidden = true;
        if (hidden.id === "license-item") refreshItemHint();
        if (hidden.id === "license-check-user" || hidden.id === "license-check-item") updateQuickCheck();
        if (typeof input.focus === "function") input.focus();
      };
      const onComboInput = (event) => {
        const input = closestFromEvent(event, "[data-combo-search]");
        if (!input || typeof input.closest !== "function") return;
        const combo = input.closest("[data-combo]");
        if (!combo) return;
        const hidden = combo.querySelector("[data-combo-value]");
        const selectedLabel = hidden?.getAttribute("data-selected-label") || "";
        if (hidden && input.value !== selectedLabel) {
          hidden.value = "";
          hidden.removeAttribute("data-selected-label");
          if (hidden.id === "license-item") refreshItemHint();
          if (hidden.id === "license-check-user" || hidden.id === "license-check-item") updateQuickCheck();
        }
        filterCombo(combo, input.value);
      };
      const onComboKeydown = (event) => {
        const input = closestFromEvent(event, "[data-combo-search]");
        if (!input || typeof input.closest !== "function") return;
        const combo = input.closest("[data-combo]");
        if (!combo) return;
        const list = combo.querySelector(".combo-list");
        if (!list) return;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          let visible = [...list.querySelectorAll("[data-combo-option]")].filter((option) => !option.hidden);
          if (!visible.length) {
            filterCombo(combo, input.value);
            visible = [...list.querySelectorAll("[data-combo-option]")].filter((option) => !option.hidden);
          }
          if (!visible.length) return;
          event.preventDefault?.();
          let index = visible.findIndex((option) => option.classList?.contains("combo-option--active"));
          if (event.key === "ArrowDown") index = index < 0 ? 0 : (index + 1) % visible.length;
          else index = index <= 0 ? visible.length - 1 : index - 1;
          visible.forEach((option, optionIndex) => {
            const active = optionIndex === index;
            option.classList?.toggle("combo-option--active", active);
            option.setAttribute?.("aria-selected", active ? "true" : "false");
          });
          if (typeof visible[index].scrollIntoView === "function") visible[index].scrollIntoView({ block: "nearest" });
          return;
        }
        if (event.key === "Enter") {
          const active = list.querySelector(".combo-option--active");
          if (active && !active.hidden) {
            event.preventDefault?.();
            pickComboOption(combo, active);
          }
          return;
        }
        if (event.key === "Escape") {
          list.hidden = true;
          input.setAttribute("aria-expanded", "false");
        }
      };
      const onSubmit = async (event) => {
        const form = event?.target;
        if (!form || form.id !== "license-entry-form") return;
        event.preventDefault();
        const kind = String(page.querySelector("#license-kind")?.value || "");
        if (!KINDS.includes(kind)) {
          host.toast("Bitte die Art des Nachweises auswählen.", "warn");
          return;
        }
        const editingRecord = editingId ? findRecord(editingId) : null;
        const itemId = String(page.querySelector("#license-item")?.value || "");
        const item = vm.itemsById.get(itemId) || null;
        if (!itemId || (!item && !editingRecord)) {
          host.toast("Bitte ein Gerät auswählen.", "warn");
          return;
        }
        const userId = String(page.querySelector("#license-user")?.value || "");
        const user = vm.usersById.get(userId) || null;
        if (!userId || (!user && !editingRecord)) {
          host.toast("Bitte eine Person auswählen.", "warn");
          return;
        }
        const issuedOn = String(page.querySelector("#license-issued")?.value || "").trim();
        if (!isValidDateKey(issuedOn)) {
          host.toast("Bitte ein gültiges Ausstellungsdatum auswählen.", "warn");
          return;
        }
        const validUntilRaw = String(page.querySelector("#license-valid-until")?.value || "").trim();
        if (validUntilRaw && !isValidDateKey(validUntilRaw)) {
          host.toast("Bitte ein gültiges Ablaufdatum auswählen.", "warn");
          return;
        }
        if (validUntilRaw && validUntilRaw < issuedOn) {
          host.toast("Das Ablaufdatum muss am oder nach dem Ausstellungsdatum liegen.", "warn");
          return;
        }
        const issuer = String(page.querySelector("#license-issuer")?.value || "").trim();
        if (issuer.length > vm.limits.max_issuer) {
          host.toast(`Die Angabe zur ausstellenden Stelle darf höchstens ${vm.limits.max_issuer} Zeichen enthalten.`, "warn");
          return;
        }
        const note = String(page.querySelector("#license-note")?.value || "").trim();
        if (note.length > vm.limits.max_note) {
          host.toast(`Die Notiz darf höchstens ${vm.limits.max_note} Zeichen enthalten.`, "warn");
          return;
        }
        const itemSnapshot = item
          ? {
              item_id: item.id,
              item_name: item.name,
              item_inv_no: item.inv_no || "",
              item_category: item.category || "",
            }
          : editingRecord
            ? {
                item_id: editingRecord.item_id,
                item_name: editingRecord.item_name,
                item_inv_no: editingRecord.item_inv_no || "",
                item_category: editingRecord.item_category || "",
              }
            : null;
        const userSnapshot = user
          ? { user_id: user.id, user_name: user.display_name || user.username || "Unbekannt" }
          : editingRecord
            ? { user_id: editingRecord.user_id, user_name: editingRecord.user_name }
            : null;
        if (!itemSnapshot || !userSnapshot) {
          host.toast("Bitte Gerät und Person auswählen.", "warn");
          return;
        }
        const body = {
          kind,
          ...itemSnapshot,
          ...userSnapshot,
          issued_on: issuedOn,
          valid_until: validUntilRaw || null,
          issuer,
          note,
        };
        const button = typeof form.querySelector === "function" ? form.querySelector('button[type="submit"]') : null;
        if (button) button.disabled = true;
        try {
          if (editingRecord) {
            await host.api.patch(`/records/${encodeURIComponent(editingRecord.id)}`, body);
            host.toast("Nachweis gespeichert");
            editingId = null;
          } else {
            await host.api.post("/records", body);
            host.toast("Nachweis eingetragen");
          }
          ctx.refresh();
        } catch (error) {
          if (button) button.disabled = false;
          host.toast(error?.message || "Nachweis konnte nicht gespeichert werden.", "error");
        }
      };
      const onChange = (event) => {
        const filterSelect = closestFromEvent(event, "#license-status-filter");
        if (filterSelect) {
          const nextFilter = String(page.querySelector("#license-status-filter")?.value || "all");
          if (STATUS_FILTERS.includes(nextFilter) && nextFilter !== statusFilter) {
            statusFilter = nextFilter;
            ctx.refresh();
          }
          return;
        }
        if (closestFromEvent(event, "#license-check-user") || closestFromEvent(event, "#license-check-item")) {
          updateQuickCheck();
          return;
        }
        const itemSelect = closestFromEvent(event, "#license-item");
        if (itemSelect) refreshItemHint();
      };
      const onClick = async (event) => {
        const comboOption = closestFromEvent(event, "[data-combo-option]");
        if (comboOption) {
          const combo = typeof comboOption.closest === "function" ? comboOption.closest("[data-combo]") : null;
          if (combo) {
            pickComboOption(combo, comboOption);
            return;
          }
        }
        const clickedInsideCombo = Boolean(event?.target && typeof event.target.closest === "function" && event.target.closest("[data-combo]"));
        if (!clickedInsideCombo && typeof page.querySelectorAll === "function") {
          page.querySelectorAll(".combo-list").forEach((list) => {
            list.hidden = true;
          });
        }
        const refreshButton = closestFromEvent(event, "#license-refresh");
        if (refreshButton) {
          ctx.refresh();
          return;
        }
        const viewButton = closestFromEvent(event, "[data-license-view]");
        if (viewButton) {
          const nextView = viewButton.getAttribute("data-license-view");
          if (VIEW_MODES.includes(nextView) && nextView !== viewMode) {
            viewMode = nextView;
            ctx.refresh();
          }
          return;
        }
        const printPersonButton = closestFromEvent(event, "[data-license-print-person]");
        if (printPersonButton) {
          const printable = personPrintDocument(vm, printPersonButton.getAttribute("data-license-print-person") || "");
          if (!printable) {
            host.toast("Keine Nachweise für diese Person gefunden.", "warn");
            return;
          }
          if (typeof host.printDocument === "function") host.printDocument(printable.title, printable.body);
          else host.toast("Drucken ist in dieser Ansicht nicht verfügbar.", "warn");
          return;
        }
        const printOverviewButton = closestFromEvent(event, "#license-print-overview");
        if (printOverviewButton) {
          const records = filterRecordsByStatus(vm.sortedRecords, statusFilter);
          const printable = overviewPrintDocument(vm, records, statusFilter);
          if (typeof host.printDocument === "function") host.printDocument(printable.title, printable.body);
          else host.toast("Drucken ist in dieser Ansicht nicht verfügbar.", "warn");
          return;
        }
        const cancelButton = closestFromEvent(event, "#license-cancel-edit");
        if (cancelButton) {
          editingId = null;
          ctx.refresh();
          return;
        }
        const editButton = closestFromEvent(event, "[data-license-edit]");
        if (editButton) {
          const id = editButton.getAttribute("data-license-edit");
          if (findRecord(id)) {
            editingId = id;
            ctx.refresh();
          }
          return;
        }
        const revokeButton = closestFromEvent(event, "[data-license-revoke]");
        if (revokeButton) {
          if (
            !confirmAction(
              "Nachweis widerrufen? Die Person gilt danach über diesen Nachweis nicht mehr als eingewiesen oder freigegeben."
            )
          ) {
            return;
          }
          const id = revokeButton.getAttribute("data-license-revoke");
          revokeButton.disabled = true;
          try {
            await host.api.post(`/records/${encodeURIComponent(id)}/revoke`, {});
            host.toast("Nachweis widerrufen");
            ctx.refresh();
          } catch (error) {
            revokeButton.disabled = false;
            host.toast(error?.message || "Widerruf fehlgeschlagen.", "error");
          }
          return;
        }
        const restoreButton = closestFromEvent(event, "[data-license-restore]");
        if (restoreButton) {
          if (!confirmAction("Widerruf aufheben? Der Nachweis gilt wieder, sofern er nicht abgelaufen ist.")) return;
          const id = restoreButton.getAttribute("data-license-restore");
          restoreButton.disabled = true;
          try {
            await host.api.del(`/records/${encodeURIComponent(id)}/revoke`);
            host.toast("Widerruf aufgehoben");
            ctx.refresh();
          } catch (error) {
            restoreButton.disabled = false;
            host.toast(error?.message || "Widerruf konnte nicht aufgehoben werden.", "error");
          }
          return;
        }
        const deleteButton = closestFromEvent(event, "[data-license-delete]");
        if (deleteButton) {
          if (!confirmAction("Diesen Nachweis endgültig löschen? Das lässt sich nicht rückgängig machen.")) return;
          const id = deleteButton.getAttribute("data-license-delete");
          deleteButton.disabled = true;
          try {
            await host.api.del(`/records/${encodeURIComponent(id)}`);
            host.toast("Nachweis gelöscht");
            ctx.refresh();
          } catch (error) {
            deleteButton.disabled = false;
            host.toast(error?.message || "Nachweis konnte nicht gelöscht werden.", "error");
          }
        }
      };
      page.addEventListener("submit", onSubmit);
      page.addEventListener("change", onChange);
      page.addEventListener("click", onClick);
      page.addEventListener("input", onComboInput);
      page.addEventListener("keydown", onComboKeydown);
      let refreshRequested = false;
      const timer = setInterval(() => {
        if (refreshRequested) return;
        if (todayFor(data) !== vm.today) {
          refreshRequested = true;
          ctx.refresh();
        }
      }, 60000);
      if (timer && typeof timer === "object" && typeof timer.unref === "function") timer.unref();
      return () => {
        clearInterval(timer);
        page.removeEventListener("submit", onSubmit);
        page.removeEventListener("change", onChange);
        page.removeEventListener("click", onClick);
        page.removeEventListener("input", onComboInput);
        page.removeEventListener("keydown", onComboKeydown);
        if (editingResetTimer !== null) clearTimeout(editingResetTimer);
        editingResetTimer = setTimeout(() => {
          editingId = null;
          viewMode = "list";
          statusFilter = "all";
          editingResetTimer = null;
        }, 0);
        if (
          editingResetTimer &&
          typeof editingResetTimer === "object" &&
          typeof editingResetTimer.unref === "function"
        ) {
          editingResetTimer.unref();
        }
      };
    },
  });
}
