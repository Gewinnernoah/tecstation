export default function register(host) {
  const esc = host.esc;
  const MIN_DATE = "2000-01-01";
  const MAX_DATE = "2100-12-31";
  const DEFAULT_LIMITS = { max_entries: 500, max_title: 80, max_note: 240 };
  const ROLE_LABELS = {
    admin: "Administrator",
    staff: "Ausleihteam / AG",
    teacher: "Lehrkraft",
    student: "Schüler/in",
  };
  const WEEKDAYS = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
  const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
  const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

  const pad2 = (value) => String(value).padStart(2, "0");
  const toDateKey = (date) => `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  const parseDateKey = (key) => {
    const match = DATE_PATTERN.exec(String(key || ""));
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(year, month - 1, day, 12);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
    return date;
  };
  const todayKey = () => toDateKey(new Date());
  const isValidDateKey = (key) => {
    const date = parseDateKey(key);
    if (!date) return false;
    const year = date.getFullYear();
    return year >= 2000 && year <= 2100;
  };
  const deviceMinutes = () => {
    const now = new Date();
    return now.getHours() * 60 + now.getMinutes();
  };
  const schoolClock = (schedule, nowMs = Date.now()) => {
    if (!schedule || typeof schedule !== "object") return null;
    const date = parseDateKey(schedule.local_date);
    const timeMatch = TIME_PATTERN.exec(String(schedule.local_time || ""));
    if (!date || !timeMatch) return null;
    const [hours, minutes] = timeMatch[0].split(":").map(Number);
    const baseline = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), hours, minutes);
    const receivedAt = Number(schedule.received_at);
    const elapsed = Number.isFinite(receivedAt) ? Math.max(0, nowMs - receivedAt) : 0;
    const current = new Date(baseline + elapsed);
    return {
      dateKey: `${current.getUTCFullYear()}-${pad2(current.getUTCMonth() + 1)}-${pad2(current.getUTCDate())}`,
      minutes: current.getUTCHours() * 60 + current.getUTCMinutes(),
    };
  };
  const clockFor = (data, nowMs = Date.now()) =>
    schoolClock(data?.schedule, nowMs) || { dateKey: todayKey(), minutes: deviceMinutes() };
  const addDaysKey = (key, days) => {
    const date = parseDateKey(key) || new Date();
    date.setDate(date.getDate() + days);
    return toDateKey(date);
  };
  const startOfWeekKey = (key = todayKey()) => {
    const date = parseDateKey(key) || new Date();
    const offset = (date.getDay() + 6) % 7;
    date.setDate(date.getDate() - offset);
    return toDateKey(date);
  };
  const weekdayLong = (key) => {
    const date = parseDateKey(key);
    return date ? WEEKDAYS[(date.getDay() + 6) % 7] : "";
  };
  const dayMonth = (key) => {
    const date = parseDateKey(key);
    return date ? `${pad2(date.getDate())}.${pad2(date.getMonth() + 1)}.` : "";
  };
  const formatDateShort = (key) => {
    const date = parseDateKey(key);
    return date ? `${pad2(date.getDate())}.${pad2(date.getMonth() + 1)}.${date.getFullYear()}` : String(key || "");
  };
  const formatFullDate = (key) => {
    const date = parseDateKey(key);
    if (!date) return "";
    try {
      return new Intl.DateTimeFormat("de-DE", {
        weekday: "long",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      }).format(date);
    } catch {
      return formatDateShort(key);
    }
  };
  const formatWeekRange = (startKey, endKey) => `${dayMonth(startKey)} – ${formatDateShort(endKey)}`;
  const timeRange = (entry) => `${entry?.start || ""}–${entry?.end || ""}`;
  const timeToMinutes = (text) => {
    const match = TIME_PATTERN.exec(String(text || ""));
    if (!match) return NaN;
    const [hours, minutes] = match[0].split(":").map(Number);
    return hours * 60 + minutes;
  };
  const isCurrentEntry = (entry, nowMinutes = deviceMinutes()) => {
    const start = timeToMinutes(entry?.start);
    const end = timeToMinutes(entry?.end);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return false;
    return nowMinutes >= start && nowMinutes < end;
  };
  const compareEntries = (a, b) =>
    String(a.date || "").localeCompare(String(b.date || "")) ||
    String(a.start || "").localeCompare(String(b.start || "")) ||
    String(a.end || "").localeCompare(String(b.end || "")) ||
    String(a.title || "").localeCompare(String(b.title || "")) ||
    (Number(a.created_at) || 0) - (Number(b.created_at) || 0);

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

  let selectedWeekStart = null;
  let lastSchoolToday = null;
  const schoolTodayFallback = () => lastSchoolToday || todayKey();
  const currentWeekStart = () => selectedWeekStart || startOfWeekKey(schoolTodayFallback());
  const positiveLimit = (value, fallback) => {
    const numeric = Number(value);
    return Number.isFinite(numeric) && numeric > 0 ? Math.floor(numeric) : fallback;
  };
  const normalizeLimits = (raw) => ({
    max_entries: positiveLimit(raw?.max_entries, DEFAULT_LIMITS.max_entries),
    max_title: positiveLimit(raw?.max_title, DEFAULT_LIMITS.max_title),
    max_note: positiveLimit(raw?.max_note, DEFAULT_LIMITS.max_note),
  });

  const buildViewModel = (data, weekStart = currentWeekStart(), clock = clockFor(data)) => {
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
    const entries = (Array.isArray(data?.entries) ? data.entries : [])
      .filter((entry) => entry && entry.id && entry.date)
      .slice()
      .sort(compareEntries);
    const today = clock.dateKey;
    const nowMinutes = clock.minutes;
    const limits = normalizeLimits(data?.limits);
    const weekDates = Array.from({ length: 7 }, (_, index) => addDaysKey(weekStart, index));
    const weekEnd = weekDates[6];
    const weekEntries = entries.filter((entry) => entry.date >= weekStart && entry.date <= weekEnd);
    const todayEntries = entries.filter((entry) => entry.date === today);
    const seen = new Set();
    const substituteCandidates = [];
    for (const entry of [...weekEntries, ...todayEntries]) {
      if (seen.has(entry.id)) continue;
      seen.add(entry.id);
      substituteCandidates.push(entry);
    }
    substituteCandidates.sort(compareEntries);
    const defaultCandidate = substituteCandidates.find((entry) => !entry.substitute_user_id) || substituteCandidates[0] || null;
    return {
      users,
      usersById,
      entries,
      canManage: Boolean(data?.viewer?.can_manage),
      todayKey: today,
      nowMinutes,
      limits,
      weekStart,
      weekEnd,
      weekDates,
      weekEntries,
      todayEntries,
      substituteCandidates,
      defaultCandidate,
      defaultEntryDate: weekDates.includes(today) ? today : weekStart,
      weekSubstituteCount: weekEntries.filter((entry) => entry.substitute_user_id).length,
    };
  };

  const viewModelFor = (data, nowMs = Date.now()) => {
    const clock = clockFor(data, nowMs);
    const weekStart = selectedWeekStart || startOfWeekKey(clock.dateKey);
    const model = buildViewModel(data, weekStart, clock);
    lastSchoolToday = model.todayKey;
    return model;
  };

  const liveName = (usersById, id, fallback) => {
    const user = usersById.get(String(id));
    return String(user?.display_name || fallback || "Unbekannt");
  };
  const entryEffective = (entry, usersById) => {
    const original = liveName(usersById, entry.user_id, entry.user_name);
    if (entry.substitute_user_id) {
      return {
        name: liveName(usersById, entry.substitute_user_id, entry.substitute_name),
        original,
        isSubstitute: true,
      };
    }
    return { name: original, original, isSubstitute: false };
  };
  const substituteHintText = (entry, usersById) => {
    if (!entry) return "";
    const effective = entryEffective(entry, usersById);
    const parts = [`${formatDateShort(entry.date)} · ${timeRange(entry)}`, `Eingeteilt: ${effective.original}`];
    if (entry.substitute_user_id) parts.push(`Aktuelle Vertretung: ${effective.name}`);
    return parts.join(" · ");
  };
  const selectableUsers = (users) =>
    (Array.isArray(users) ? users : []).filter(
      (user) => user && user.id && String(user.role || "").toLowerCase() !== "teacher"
    );
  const userOptionsHtml = (users) =>
    selectableUsers(users)
      .map(
        (user) =>
          `<option value="${esc(user.id)}">${esc(user.display_name)} · ${esc(ROLE_LABELS[user.role] || user.role || "Mitglied")}</option>`
      )
      .join("");
  const breakSuggestionsFor = (schedule) => {
    const out = [];
    const seen = new Set();
    const add = (label, start, end) => {
      const from = String(start || "");
      const to = String(end || "");
      if (!TIME_PATTERN.test(from) || !TIME_PATTERN.test(to) || to <= from) return;
      const key = `${from}|${to}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ label: String(label || "Pause"), start: from, end: to });
    };
    const periods = Array.isArray(schedule?.periods) ? schedule.periods : [];
    for (const period of periods) {
      if (period && period.break) add(period.label, period.start, period.end);
    }
    if (!out.length) {
      for (const entry of Array.isArray(schedule?.breaks) ? schedule.breaks : []) {
        if (entry) add(entry.label, entry.start, entry.end);
      }
    }
    return out;
  };

  host.registerNav({ label: "TEC-Dienstplan", icon: "calendar" });
  host.registerPage({
    title: "TEC-Dienstplan",
    refreshOn: ["plugin:duty-roster", "users"],
    async load(ctx) {
      const options = {
        credentials: "same-origin",
        cache: "no-store",
        headers: { accept: "application/json" },
        signal: ctx?.signal,
      };
      const [entryData, refsResponse] = await Promise.all([
        host.api.get("/entries"),
        fetch("/api/refs", options),
      ]);
      const refs = await readJsonResponse(refsResponse, "Die Benutzerliste konnte nicht geladen werden.");
      const cleanWindows = (value) =>
        (Array.isArray(value) ? value : [])
          .filter((entry) => entry && typeof entry === "object")
          .map((entry) => ({
            label: String(entry.label || ""),
            start: String(entry.start || ""),
            end: String(entry.end || ""),
            break: Boolean(entry.break),
          }));
      const refsSchedule = refs?.schedule && typeof refs.schedule === "object"
        ? {
            timezone: String(refs.schedule.timezone || ""),
            local_date: String(refs.schedule.local_date || ""),
            local_time: String(refs.schedule.local_time || ""),
            periods: cleanWindows(refs.schedule.periods),
            breaks: cleanWindows(refs.schedule.breaks),
            received_at: Date.now(),
          }
        : null;
      return {
        entries: Array.isArray(entryData?.entries) ? entryData.entries : [],
        viewer: entryData?.viewer || { can_manage: false },
        users: Array.isArray(refs?.users) ? refs.users : [],
        limits: entryData?.limits || null,
        schedule: refsSchedule,
      };
    },
    render(data) {
      const vm = viewModelFor(data);
      const {
        users,
        usersById,
        weekDates,
        weekEntries,
        todayEntries,
        substituteCandidates,
        defaultCandidate,
        defaultEntryDate,
        canManage,
        todayKey: today,
        nowMinutes,
        limits,
        weekStart,
        weekEnd,
        weekSubstituteCount,
      } = vm;
      const weekLabel = formatWeekRange(weekStart, weekEnd);
      const todayLabel = formatFullDate(today);
      const substituteEntryOptions = substituteCandidates
        .map((entry) => {
          const effective = entryEffective(entry, usersById);
          return `<option value="${esc(entry.id)}"${entry.id === defaultCandidate?.id ? " selected" : ""}>${esc(formatDateShort(entry.date))} · ${esc(timeRange(entry))} · ${esc(entry.title)} · ${esc(effective.name)}</option>`;
        })
        .join("");
      const usersOptions = userOptionsHtml(users);
      const breakSuggestions = breakSuggestionsFor(data?.schedule);
      const breakSuggestionsHtml = breakSuggestions.length
        ? `<div class="field span-all" id="duty-break-suggestions">
            <span class="faint tiny">Vorschlag Pausen laut Schulplan (Zeiten bleiben frei änderbar):</span>
            <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:5px">
              ${breakSuggestions
                .map(
                  (entry) =>
                    `<button class="btn btn--sm btn--ghost" type="button" data-duty-time-start="${esc(entry.start)}" data-duty-time-end="${esc(entry.end)}">${esc(entry.label)} · ${esc(entry.start)}–${esc(entry.end)}</button>`
                )
                .join("")}
            </div>
          </div>`
        : "";
      const uniquePeople = new Set(
        weekEntries.map((entry) =>
          entry.substitute_user_id ? String(entry.substitute_user_id) : String(entry.user_id)
        )
      ).size;

      const todayRows = todayEntries
        .map((entry) => {
          const effective = entryEffective(entry, usersById);
          const current = isCurrentEntry(entry, nowMinutes);
          const notes = [];
          if (entry.note) notes.push(`<div>${esc(entry.note)}</div>`);
          if (entry.substitute_note) {
            notes.push(`<div class="faint tiny">Grund der Vertretung: ${esc(entry.substitute_note)}</div>`);
          }
          const person = effective.isSubstitute
            ? `<b>${esc(effective.name)}</b> <span class="badge badge--warn">Vertretung für ${esc(effective.original)}</span>`
            : `<b>${esc(effective.name)}</b>`;
          const actionCell = canManage
            ? `<td class="right"><button class="btn btn--sm btn--ghost" type="button" data-duty-pick-substitute="${esc(entry.id)}">${effective.isSubstitute ? "Vertretung ändern" : "Vertretung"}</button></td>`
            : "";
          return `<tr data-duty-today-entry="${esc(entry.id)}">
            <td><b>${esc(timeRange(entry))}</b>${current ? `<div style="margin-top:4px"><span class="badge badge--ok">Jetzt im Dienst</span></div>` : ""}</td>
            <td><b>${esc(entry.title)}</b></td>
            <td>${person}</td>
            <td class="small" style="overflow-wrap:anywhere">${notes.join("") || "—"}</td>
            ${actionCell}
          </tr>`;
        })
        .join("");

      const weekColumns = weekDates
        .map((dayKey) => {
          const isToday = dayKey === today;
          const dayEntries = weekEntries.filter((entry) => entry.date === dayKey);
          const blocks = dayEntries
            .map((entry) => {
              const effective = entryEffective(entry, usersById);
              const person = effective.isSubstitute
                ? `<div class="small" style="margin-top:3px"><b>${esc(effective.name)}</b></div><div class="faint tiny">Vertretung für ${esc(effective.original)}</div>`
                : `<div class="small" style="margin-top:3px">${esc(effective.name)}</div>`;
              const actions = canManage
                ? `<div class="row" style="gap:4px;margin-top:6px;flex-wrap:wrap">
                    <button class="btn btn--sm btn--ghost" type="button" data-duty-pick-substitute="${esc(entry.id)}">${effective.isSubstitute ? "Vertretung ändern" : "Vertretung"}</button>
                    ${effective.isSubstitute ? `<button class="btn btn--sm btn--ghost" type="button" data-duty-remove-substitute="${esc(entry.id)}">Entfernen</button>` : ""}
                    <button class="btn btn--sm btn--ghost" type="button" data-duty-delete="${esc(entry.id)}">Löschen</button>
                  </div>`
                : "";
              return `<div style="border-top:1px solid var(--border-soft);padding-top:6px;margin-top:6px" data-duty-entry="${esc(entry.id)}">
                <div class="faint tiny">${esc(timeRange(entry))}</div>
                <div class="small"><b>${esc(entry.title)}</b>${effective.isSubstitute ? ` <span class="badge badge--warn">Vertretung</span>` : ""}</div>
                ${person}
                ${entry.note ? `<div class="faint tiny" style="margin-top:3px;overflow-wrap:anywhere">${esc(entry.note)}</div>` : ""}
                ${entry.substitute_note ? `<div class="faint tiny" style="overflow-wrap:anywhere">Grund: ${esc(entry.substitute_note)}</div>` : ""}
                ${actions}
              </div>`;
            })
            .join("");
          return `<div class="card" data-duty-day="${esc(dayKey)}" style="margin:0${isToday ? ";border-color:var(--accent)" : ""}">
            <div class="card-head" style="padding:8px 10px;gap:4px;flex-wrap:wrap">
              <h3 style="font-size:13px">${esc(weekdayLong(dayKey))}</h3><span class="grow"></span>
              <span class="faint tiny">${esc(dayMonth(dayKey))}</span>
              ${isToday ? `<span class="badge badge--info">Heute</span>` : ""}
            </div>
            <div class="card-body" style="padding:8px 10px">${blocks || `<span class="faint tiny">Kein Dienst</span>`}</div>
          </div>`;
        })
        .join("");

      const createCard = canManage
        ? `<div class="card" id="duty-create-card">
            <div class="card-head"><h3>Dienst eintragen</h3></div>
            <div class="card-body">
              <form id="duty-entry-form" class="form-grid">
                <div class="field">
                  <label for="duty-date">Datum</label>
                  <input class="input" id="duty-date" type="date" value="${esc(defaultEntryDate)}" min="${MIN_DATE}" max="${MAX_DATE}" required />
                </div>
                <div class="field">
                  <label for="duty-start">Beginn</label>
                  <input class="input" id="duty-start" type="time" required />
                </div>
                <div class="field">
                  <label for="duty-end">Ende</label>
                  <input class="input" id="duty-end" type="time" required />
                </div>
                ${breakSuggestionsHtml}
                <div class="field">
                  <label for="duty-title">Bezeichnung <span class="faint tiny">(optional)</span></label>
                  <input class="input" id="duty-title" maxlength="${limits.max_title}" placeholder="z. B. Frühdienst, Pause" />
                </div>
                <div class="field span-2">
                  <label for="duty-user">Person</label>
                  <select class="select" id="duty-user" required>
                    <option value="">Bitte auswählen</option>
                    ${usersOptions}
                  </select>
                </div>
                <div class="field span-2">
                  <label for="duty-note">Notiz <span class="faint tiny">(optional)</span></label>
                  <input class="input" id="duty-note" maxlength="${limits.max_note}" placeholder="z. B. Treffpunkt Technikraum" />
                </div>
                <div class="field span-all">
                  <button class="btn btn--primary" type="submit">Dienst eintragen</button>
                </div>
              </form>
            </div>
          </div>`
        : "";

      const substituteCard =
        canManage && substituteCandidates.length
          ? `<div class="card" id="duty-substitute-card">
              <div class="card-head"><h3>Vertretung eintragen</h3></div>
              <div class="card-body">
                <form id="duty-substitute-form" class="form-grid">
                  <div class="field span-2">
                    <label for="duty-substitute-entry">Dienst</label>
                    <select class="select" id="duty-substitute-entry" required>${substituteEntryOptions}</select>
                    <div class="hint" id="duty-substitute-hint">${esc(substituteHintText(defaultCandidate, usersById))}</div>
                  </div>
                  <div class="field">
                    <label for="duty-substitute-user">Vertretung</label>
                    <select class="select" id="duty-substitute-user" required>
                      <option value="">Bitte auswählen</option>
                      ${usersOptions}
                    </select>
                  </div>
                  <div class="field">
                    <label for="duty-substitute-note">Grund <span class="faint tiny">(optional)</span></label>
                    <input class="input" id="duty-substitute-note" maxlength="${limits.max_note}" placeholder="z. B. krank, Fortbildung" />
                  </div>
                  <div class="field span-all">
                    <button class="btn btn--primary" type="submit">Vertretung speichern</button>
                  </div>
                </form>
              </div>
            </div>`
          : "";

      const forms = [createCard, substituteCard].filter(Boolean).join("");
      return `<div class="page" id="duty-roster-page">
        <div class="page-head">
          <div class="page-head-main">
            <div class="page-title">TEC-Dienstplan</div>
            <div class="page-sub">Wochenplan, Vertretungen und die tägliche Übersicht: Wer ist heute im Dienst?</div>
          </div>
          <div class="page-actions">
            <button class="btn btn--soft" type="button" id="duty-today">Heute</button>
            <button class="btn btn--soft" type="button" id="duty-refresh">Aktualisieren</button>
          </div>
        </div>

        ${canManage
          ? ""
          : `<div class="note"><div>Nur zur Ansicht. Dienste und Vertretungen bearbeitet das TEC-Team.</div></div>`}

        <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px">
          ${statCard("Heute im Dienst", todayEntries.length, todayEntries.length ? "besetzt" : "keine Dienste", todayEntries.length ? "ok" : "neutral")}
          ${statCard("Diese Woche", weekEntries.length, "Dienste geplant", "info")}
          ${statCard("Vertretungen", weekSubstituteCount, weekSubstituteCount ? "aktiv" : "keine", weekSubstituteCount ? "warn" : "ok")}
          ${statCard("Personen", uniquePeople, "im Einsatz", "")}
        </div>

        <div class="card" id="duty-today-card">
          <div class="card-head">
            <h3>Heute im Dienst</h3><span class="grow"></span>
            <span class="faint tiny">${esc(todayLabel)}</span>
            <span class="badge ${todayEntries.length ? "badge--ok" : "badge--neutral"}">${todayEntries.length} ${todayEntries.length === 1 ? "Dienst" : "Dienste"}</span>
          </div>
          <div class="card-body card-body--flush">
            ${todayEntries.length
              ? `<div class="table-wrap"><table class="table table-compact">
                  <thead><tr><th>Zeit</th><th>Dienst</th><th>Im Dienst</th><th>Notiz</th>${canManage ? "<th></th>" : ""}</tr></thead>
                  <tbody>${todayRows}</tbody>
                </table></div>`
              : `<div class="empty"><p class="faint">Heute sind keine Dienste eingetragen.</p></div>`}
          </div>
        </div>

        <div class="card" id="duty-week-card">
          <div class="card-head" style="gap:6px;flex-wrap:wrap">
            <h3>Wochenplan</h3><span class="grow"></span>
            <span class="faint tiny" id="duty-week-range">${esc(weekLabel)}</span>
            <button class="btn btn--sm btn--soft" type="button" id="duty-prev-week">‹ Vorherige Woche</button>
            <button class="btn btn--sm btn--ghost" type="button" id="duty-current-week">Diese Woche</button>
            <button class="btn btn--sm btn--soft" type="button" id="duty-next-week">Nächste Woche ›</button>
          </div>
          <div class="card-body">
            <div class="faint small" style="margin-bottom:8px">${weekEntries.length} ${weekEntries.length === 1 ? "Dienst" : "Dienste"} in dieser Woche · ${weekSubstituteCount} ${weekSubstituteCount === 1 ? "Vertretung" : "Vertretungen"}</div>
            <div style="overflow-x:auto">
              <div style="display:grid;grid-template-columns:repeat(7,minmax(140px,1fr));gap:8px;min-width:1030px">${weekColumns}</div>
            </div>
          </div>
        </div>

        ${forms}
      </div>`;
    },
    mount(root, data, ctx) {
      const page = root.querySelector("#duty-roster-page");
      if (!page) return undefined;
      const vm = viewModelFor(data);
      const findEntry = (id) => vm.entries.find((entry) => entry.id === id) || null;
      const closestFromEvent = (event, selector) => {
        const target = event?.target;
        return target && typeof target.closest === "function" ? target.closest(selector) : null;
      };
      const selectedEntryOption = () =>
        findEntry(String(page.querySelector("#duty-substitute-entry")?.value || ""));
      const syncSubstituteHint = (resetUser) => {
        const entry = selectedEntryOption();
        const hint = page.querySelector("#duty-substitute-hint");
        if (hint) hint.textContent = entry ? substituteHintText(entry, vm.usersById) : "";
        if (resetUser) {
          const select = page.querySelector("#duty-substitute-user");
          if (select) select.value = "";
        }
      };
      const onSubmit = async (event) => {
        const form = event?.target;
        if (!form || typeof form.id !== "string") return;
        if (form.id === "duty-entry-form") {
          event.preventDefault();
          const date = String(page.querySelector("#duty-date")?.value || "");
          if (!isValidDateKey(date)) {
            host.toast("Bitte ein gültiges Datum auswählen.", "warn");
            return;
          }
          const start = String(page.querySelector("#duty-start")?.value || "");
          const end = String(page.querySelector("#duty-end")?.value || "");
          if (!TIME_PATTERN.test(start) || !TIME_PATTERN.test(end)) {
            host.toast("Bitte Beginn und Ende eingeben.", "warn");
            return;
          }
          if (end <= start) {
            host.toast("Das Ende muss nach dem Beginn liegen.", "warn");
            return;
          }
          const userId = String(page.querySelector("#duty-user")?.value || "");
          const user = vm.users.find((candidate) => candidate.id === userId);
          if (!user) {
            host.toast("Bitte eine Person auswählen.", "warn");
            return;
          }
          const title = String(page.querySelector("#duty-title")?.value || "").trim();
          if (title.length > vm.limits.max_title) {
            host.toast(`Die Bezeichnung darf höchstens ${vm.limits.max_title} Zeichen enthalten.`, "warn");
            return;
          }
          const note = String(page.querySelector("#duty-note")?.value || "").trim();
          if (note.length > vm.limits.max_note) {
            host.toast(`Die Notiz darf höchstens ${vm.limits.max_note} Zeichen enthalten.`, "warn");
            return;
          }
          const button = typeof form.querySelector === "function" ? form.querySelector('button[type="submit"]') : null;
          if (button) button.disabled = true;
          try {
            await host.api.post("/entries", {
              date,
              start,
              end,
              title,
              user_id: user.id,
              user_name: user.display_name || user.username || "Unbekannt",
              note,
            });
            host.toast("Dienst eingetragen");
            ctx.refresh();
          } catch (error) {
            if (button) button.disabled = false;
            host.toast(error?.message || "Dienst konnte nicht eingetragen werden.", "error");
          }
          return;
        }
        if (form.id === "duty-substitute-form") {
          event.preventDefault();
          const entry = selectedEntryOption();
          if (!entry) {
            host.toast("Bitte einen Dienst auswählen.", "warn");
            return;
          }
          const userId = String(page.querySelector("#duty-substitute-user")?.value || "");
          const user = vm.users.find((candidate) => candidate.id === userId);
          if (!user) {
            host.toast("Bitte eine Vertretung auswählen.", "warn");
            return;
          }
          if (String(user.id) === String(entry.user_id)) {
            host.toast("Bitte eine andere Person als Vertretung auswählen.", "warn");
            return;
          }
          const note = String(page.querySelector("#duty-substitute-note")?.value || "").trim();
          if (note.length > vm.limits.max_note) {
            host.toast(`Der Grund darf höchstens ${vm.limits.max_note} Zeichen enthalten.`, "warn");
            return;
          }
          const button = typeof form.querySelector === "function" ? form.querySelector('button[type="submit"]') : null;
          if (button) button.disabled = true;
          try {
            await host.api.post(`/entries/${encodeURIComponent(entry.id)}/substitute`, {
              substitute_user_id: user.id,
              substitute_name: user.display_name || user.username || "Unbekannt",
              note,
            });
            host.toast("Vertretung eingetragen");
            ctx.refresh();
          } catch (error) {
            if (button) button.disabled = false;
            host.toast(error?.message || "Vertretung konnte nicht gespeichert werden.", "error");
          }
        }
      };
      const onChange = (event) => {
        if (closestFromEvent(event, "#duty-substitute-entry")) syncSubstituteHint(true);
      };
      const onClick = async (event) => {
        const timeChip = closestFromEvent(event, "[data-duty-time-start]");
        if (timeChip) {
          const startInput = page.querySelector("#duty-start");
          const endInput = page.querySelector("#duty-end");
          if (startInput) startInput.value = timeChip.getAttribute("data-duty-time-start") || "";
          if (endInput) endInput.value = timeChip.getAttribute("data-duty-time-end") || "";
          return;
        }
        const refreshButton = closestFromEvent(event, "#duty-refresh");
        if (refreshButton) {
          ctx.refresh();
          return;
        }
        const prevButton = closestFromEvent(event, "#duty-prev-week");
        if (prevButton) {
          selectedWeekStart = addDaysKey(currentWeekStart(), -7);
          ctx.refresh();
          return;
        }
        const nextButton = closestFromEvent(event, "#duty-next-week");
        if (nextButton) {
          selectedWeekStart = addDaysKey(currentWeekStart(), 7);
          ctx.refresh();
          return;
        }
        const currentButton = closestFromEvent(event, "#duty-current-week");
        if (currentButton) {
          selectedWeekStart = startOfWeekKey(schoolTodayFallback());
          ctx.refresh();
          return;
        }
        const todayButton = closestFromEvent(event, "#duty-today");
        if (todayButton) {
          selectedWeekStart = startOfWeekKey(schoolTodayFallback());
          ctx.refresh();
          return;
        }
        const pickButton = closestFromEvent(event, "[data-duty-pick-substitute]");
        if (pickButton) {
          const id = pickButton.getAttribute("data-duty-pick-substitute");
          const entrySelect = page.querySelector("#duty-substitute-entry");
          if (entrySelect) {
            entrySelect.value = id || "";
            syncSubstituteHint(true);
            const userSelect = page.querySelector("#duty-substitute-user");
            if (userSelect && typeof userSelect.focus === "function") userSelect.focus();
            const card = page.querySelector("#duty-substitute-card");
            if (card && typeof card.scrollIntoView === "function") {
              card.scrollIntoView({ behavior: "smooth", block: "center" });
            }
          } else {
            host.toast("Der Dienst liegt nicht in der angezeigten Woche.", "warn");
          }
          return;
        }
        const removeSubstitute = closestFromEvent(event, "[data-duty-remove-substitute]");
        if (removeSubstitute) {
          if (!confirmAction("Vertretung entfernen? Der Dienst wird wieder von der eingeteilten Person übernommen.")) {
            return;
          }
          const id = removeSubstitute.getAttribute("data-duty-remove-substitute");
          removeSubstitute.disabled = true;
          try {
            await host.api.del(`/entries/${encodeURIComponent(id)}/substitute`);
            host.toast("Vertretung entfernt");
            ctx.refresh();
          } catch (error) {
            removeSubstitute.disabled = false;
            host.toast(error?.message || "Vertretung konnte nicht entfernt werden.", "error");
          }
          return;
        }
        const deleteButton = closestFromEvent(event, "[data-duty-delete]");
        if (deleteButton) {
          if (!confirmAction("Diesen Dienst wirklich löschen? Eine eingetragene Vertretung wird ebenfalls entfernt.")) {
            return;
          }
          const id = deleteButton.getAttribute("data-duty-delete");
          deleteButton.disabled = true;
          try {
            await host.api.del(`/entries/${encodeURIComponent(id)}`);
            host.toast("Dienst gelöscht");
            ctx.refresh();
          } catch (error) {
            deleteButton.disabled = false;
            host.toast(error?.message || "Dienst konnte nicht gelöscht werden.", "error");
          }
        }
      };
      page.addEventListener("submit", onSubmit);
      page.addEventListener("change", onChange);
      page.addEventListener("click", onClick);
      let refreshRequested = false;
      const timer = setInterval(() => {
        if (refreshRequested) return;
        const clock = clockFor(data);
        const todayChanged = clock.dateKey !== lastSchoolToday;
        const currentIds = (minutes) =>
          vm.todayEntries
            .filter((entry) => isCurrentEntry(entry, minutes))
            .map((entry) => entry.id)
            .join("|");
        if (todayChanged || currentIds(clock.minutes) !== currentIds(vm.nowMinutes)) {
          refreshRequested = true;
          ctx.refresh();
        }
      }, 30000);
      if (timer && typeof timer === "object" && typeof timer.unref === "function") timer.unref();
      return () => {
        clearInterval(timer);
        page.removeEventListener("submit", onSubmit);
        page.removeEventListener("change", onChange);
        page.removeEventListener("click", onClick);
      };
    },
  });
}
