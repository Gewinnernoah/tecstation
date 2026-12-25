import { api } from "../api.js";
import { page } from "../router.js";
import { esc, fmtDate, fmtTime, icon, openModal, toast } from "../ui.js";
import { pageHeader } from "./shared.js";

function startOfWeek(value) {
  const date = value ? new Date(`${value}T00:00:00`) : new Date();
  if (Number.isNaN(date.getTime())) return startOfWeek();
  const offset = (date.getDay() + 6) % 7;
  date.setDate(date.getDate() - offset);
  date.setHours(0, 0, 0, 0);
  return date;
}
function startOfDay(value) {
  const date = value ? new Date(`${value}T00:00:00`) : new Date();
  if (Number.isNaN(date.getTime())) return startOfDay();
  date.setHours(0, 0, 0, 0);
  return date;
}
function isoDay(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function anchorFrom(ctx) {
  return ctx.query.get("date") || ctx.query.get("week") || isoDay(new Date());
}
function rangeFor(view, anchor) {
  if (view === "day") {
    const from = startOfDay(anchor).getTime();
    return { from, to: from + 86400000, start: new Date(from) };
  }
  if (view === "month") {
    const base = startOfDay(anchor);
    const first = new Date(base.getFullYear(), base.getMonth(), 1);
    const last = new Date(base.getFullYear(), base.getMonth() + 1, 0);
    const from = startOfWeek(isoDay(first)).getTime();
    const to = startOfWeek(isoDay(last)).getTime() + 7 * 86400000;
    return { from, to, start: new Date(from) };
  }
  const week = startOfWeek(anchor);
  return { from: week.getTime(), to: week.getTime() + 7 * 86400000, start: week };
}
async function load3(ctx) {
  const view = ["day", "week", "month"].includes(ctx.query.get("view")) ? ctx.query.get("view") : "week";
  const anchor = anchorFrom(ctx);
  const range = rangeFor(view, anchor);
  const data = await api.get("/api/lending/calendar", { from: range.from, to: range.to });
  return { ...data, ...range, view, anchor, week: isoDay(startOfWeek(anchor)) };
}
function shiftAnchor(view, anchor, delta) {
  const date = startOfDay(anchor);
  if (view === "day") date.setDate(date.getDate() + delta);
  else if (view === "month") date.setMonth(date.getMonth() + delta);
  else date.setDate(date.getDate() + delta * 7);
  return isoDay(date);
}
function moveWeek(week, delta) {
  const date = new Date(`${week}T00:00:00`);
  date.setDate(date.getDate() + delta * 7);
  location.hash = `#/calendar?date=${isoDay(date)}&view=week`;
}
async function openCalendarSubscribe() {
  try {
    const data = await api.get("/api/calendar/token");
    openModal({
      title: "Kalender abonnieren",
      size: "narrow",
      body: `<p class="muted small">Abonnieren Sie Veranstaltungen, eigene Aufgaben und Ausleihen in Ihrem Kalenderprogramm. Die URL enthält ein persönliches Zugangsmerkmal – bitte nicht weitergeben.</p>
        <div class="field mt-2"><label for="calendar-url">Kalender-Adresse</label><input class="input" id="calendar-url" readonly value="${esc(data.url)}" /></div>
        <div class="hint">Einmalige URL in Outlook, Apple Kalender oder Google Kalender als „Internetkalender“ eintragen. Neu erzeugen macht die bisherige URL ungültig.</div>`,
      footer: `<button class="btn btn--danger" id="calendar-revoke">Abmelden</button><button class="btn btn--soft" id="calendar-regenerate">Neu erzeugen</button><button class="btn btn--soft" id="calendar-copy">URL kopieren</button><button class="btn btn--primary" data-close>Schließen</button>`,
      onMount: (modal, close) => {
        modal.querySelector("#calendar-copy")?.addEventListener("click", async () => {
          const input = modal.querySelector("#calendar-url");
          try {
            await navigator.clipboard.writeText(input.value);
            toast("Kalender-URL kopiert");
          } catch {
            input.select();
            document.execCommand?.("copy");
            toast("Kalender-URL kopiert");
          }
        });
        modal.querySelector("#calendar-regenerate")?.addEventListener("click", async () => {
          try {
            const result = await api.post("/api/calendar/token", {});
            modal.querySelector("#calendar-url").value = result.url;
            toast("Neue Kalender-URL erzeugt");
          } catch (err) {
            toast(err.message, "error");
          }
        });
        modal.querySelector("#calendar-revoke")?.addEventListener("click", async () => {
          try {
            await api.del("/api/calendar/token");
            toast("Kalender-Abo beendet");
            close();
          } catch (err) {
            toast(err.message, "error");
          }
        });
      },
    });
  } catch (err) {
    toast(err.message, "error");
  }
}

function loanItem(loan, staff, canViewLoans = true) {
  const tone = loan.status === "overdue" ? "crit" : loan.status === "requested" ? "warn" : loan.status === "issued" ? "info" : "ok";
  const tag = canViewLoans ? "a" : "div";
  const href = canViewLoans ? ` href="#/loans/${esc(loan.id)}"` : "";
  return `<${tag} class="cal-item cal-item--${tone}"${href}>
    <div class="cal-time">${esc(fmtTime(loan.starts_at))}–${esc(fmtTime(loan.due_at))}</div>
    <div class="cal-title">${esc(loan.item_names || "Reservation")}</div>
    <div class="cal-sub">${esc(staff ? loan.teacher_name || "" : "")}${staff && loan.room_name ? " · " : ""}${esc(loan.room_name || "")}</div>
  </${tag}>`;
}
function eventItem(event, canOpen = true) {
  const itemTag = canOpen ? "a" : "div";
  return `<${itemTag} class="cal-item cal-item--event"${canOpen ? ` href="#/events/${esc(event.id)}"` : ""}>
    <div class="cal-time">${esc(fmtTime(event.starts_at))}–${esc(fmtTime(event.ends_at))}</div>
    <div class="cal-title">${icon("star", 12)} ${esc(event.title)}</div>
    <div class="cal-sub">${esc({ planning: "Planung", setup: "Aufbau", live: "Durchführung", teardown: "Nachbereitung", done: "abgeschlossen", cancelled: "abgesagt" }[event.status] || event.status || "geplant")}</div>
  </${itemTag}>`;
}
function itemLinks(loans, events, staff, canViewLoans = true, options = {}) {
  const entries = sortByStart(loans, events);
  const limit = Number.isFinite(options.limit) && options.moreHref ? Math.max(0, options.limit) : entries.length;
  const shown = entries.slice(0, limit);
  const more = entries.length - shown.length;
  const html = shown.map((entry) => (entry._kind === "event" ? eventItem(entry, options.canOpenEvents !== false) : loanItem(entry, staff, canViewLoans))).join("");
  if (more <= 0) return html;
  return `${html}<a class="cal-more" href="${esc(options.moreHref)}">+${more} weitere</a>`;
}
function sortByStart(loans, events) {
  return [...loans.map((entry) => ({ ...entry, _kind: "loan" })), ...events.map((entry) => ({ ...entry, _kind: "event" }))].sort((a, b) => a.starts_at - b.starts_at);
}
page("/calendar", {
  permission: "inventory.view",
  title: "Verfügbarkeitskalender",
  refreshOn: ["loans", "events"],
  async load(ctx) {
    return load3(ctx);
  },
  render(data, ctx) {
    const staff = ctx.has("lending.view_all");
    const canViewLoans = ctx.has("lending.request");
    const canOpenEvents = ctx.has("events.view") && ctx.has("plugin.events.use");
    const view = data.view;
    const anchorDate = new Date(`${data.anchor}T00:00:00`);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const loansByDay = new Map();
    for (const loan of data.loans || []) {
      const index = Math.floor((loan.starts_at - data.from) / 86400000);
      if (index < 0 || index > 40) continue;
      if (!loansByDay.has(index)) loansByDay.set(index, []);
      loansByDay.get(index).push(loan);
    }
    const eventsByDay = new Map();
    for (const event of data.events || []) {
      const index = Math.floor((event.starts_at - data.from) / 86400000);
      if (index < 0 || index > 40) continue;
      if (!eventsByDay.has(index)) eventsByDay.set(index, []);
      eventsByDay.get(index).push(event);
    }
    const days = Array.from({ length: Math.round((data.to - data.from) / 86400000) }, (_, index) => new Date(data.from + index * 86400000));
    const label = view === "day"
      ? anchorDate.toLocaleDateString("de-DE", { weekday: "long", day: "2-digit", month: "long", year: "numeric" })
      : view === "month"
        ? anchorDate.toLocaleDateString("de-DE", { month: "long", year: "numeric" })
        : `${fmtDate(data.from)} – ${fmtDate(data.to - 1)}`;
    const nav = (delta) => `#/calendar?date=${shiftAnchor(view, data.anchor, delta)}&view=${view}`;
    return `<div class="page calendar-page" data-calendar-view="${view}">
      ${pageHeader({
        title: "Verfügbarkeitskalender",
        sub: staff ? "Alle Reservierungen, Veranstaltungen und Abholungen im gewählten Zeitraum." : "Ihre Reservierungen und Schulveranstaltungen im gewählten Zeitraum.",
        actions: `<button class="btn btn--soft" id="calendar-subscribe">${icon("calendar", 15)} Abonnieren</button><a class="btn btn--soft" href="/api/calendar/export.ics" download>${icon("download", 15)} ICS</a>${ctx.has("lending.request") && ctx.user?.role !== "teacher" ? `<a class="btn btn--primary" href="#/reserve">${icon("plus", 16)} Reservieren</a>` : ""}`,
      })}
      <div class="calendar-toolbar">
        <div class="btn-row">
          <a class="btn btn--sm" href="${nav(-1)}" aria-label="Vorheriger Zeitraum">${icon("chevron-left", 15)}</a>
          <a class="btn btn--sm" href="#/calendar?date=${isoDay(today)}&view=${view}">Heute</a>
          <a class="btn btn--sm" href="${nav(1)}" aria-label="Nächster Zeitraum">${icon("chevron-right", 15)}</a>
        </div>
        <div class="calendar-label">${esc(label)}</div>
        <span class="grow"></span>
        <div class="calendar-legend" aria-label="Legende">
          <span class="row" style="gap:5px"><span class="traffic traffic--ok"></span><span class="faint tiny">genehmigt</span></span>
          <span class="row" style="gap:5px"><span class="traffic traffic--warn"></span><span class="faint tiny">angefragt</span></span>
          <span class="row" style="gap:5px"><span class="traffic traffic--info"></span><span class="faint tiny">ausgeliehen</span></span>
          <span class="row" style="gap:5px"><span class="traffic traffic--crit"></span><span class="faint tiny">überfällig</span></span>
        </div>
        <div class="event-view-toggle">
          ${[["day", "Tag"], ["week", "Woche"], ["month", "Monat"]].map(([key, text]) => `<a class="chip chip--button ${view === key ? "chip--accent" : ""}" href="#/calendar?date=${data.anchor}&view=${key}">${text}</a>`).join("")}
        </div>
      </div>
      <div class="calendar-stage calendar-stage--${view}">

      ${view === "day" ? `<div class="card calendar-day-card"><div class="card-head">${icon("calendar", 17)}<h3>${esc(anchorDate.toLocaleDateString("de-DE", { weekday: "long", day: "2-digit", month: "long" }))}</h3><span class="grow"></span><span class="faint tiny">${(loansByDay.get(0) || []).length} Ausleihen · ${(eventsByDay.get(0) || []).length} Veranstaltungen</span></div><div class="card-body calendar-day-body"><div class="day-agenda">${itemLinks(loansByDay.get(0) || [], eventsByDay.get(0) || [], staff, canViewLoans, { canOpenEvents }) || `<div class="week-empty">Keine Einträge an diesem Tag.</div>`}</div></div></div>` : ""}

      ${view === "week" ? `<div class="week-grid calendar-week-grid">${days.map((day, index) => {
        const isToday = day.getTime() === today.getTime();
        const weekend = [0, 6].includes(day.getDay());
        const dayHref = `#/calendar?date=${isoDay(day)}&view=day`;
        return `<div class="week-day ${isToday ? "week-day--today" : ""} ${weekend ? "week-day--weekend" : ""}">
          <div class="week-day-head"><div><b>${esc(day.toLocaleDateString("de-DE", { weekday: "short" }))}</b><span class="faint">${day.getDate()}.${String(day.getMonth() + 1).padStart(2, "0")}.</span></div><a class="icon-btn" href="${dayHref}" title="Tagesansicht">${icon("plus", 14)}</a></div>
          <div class="week-day-body">${itemLinks(loansByDay.get(index) || [], eventsByDay.get(index) || [], staff, canViewLoans, { limit: 4, moreHref: dayHref, canOpenEvents }) || `<div class="week-empty">—</div>`}</div>
        </div>`;
      }).join("")}</div>` : ""}

      ${view === "month" ? `<div class="month-grid calendar-month-grid" style="--calendar-weeks:${Math.max(1, Math.round(days.length / 7))}">${["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"].map((day) => `<div class="month-head">${day}</div>`).join("")}
        ${days.map((day, index) => {
          const inMonth = day.getMonth() === anchorDate.getMonth();
          const isToday = day.getTime() === today.getTime();
          const entries = sortByStart(loansByDay.get(index) || [], eventsByDay.get(index) || []);
          const shown = entries.slice(0, 3);
          const more = entries.length - shown.length;
          const eventCount = (eventsByDay.get(index) || []).length;
          return `<a class="month-cell ${inMonth ? "" : "month-cell--outside"} ${isToday ? "month-cell--today" : ""}" href="#/calendar?date=${isoDay(day)}&view=day">
            <div class="month-cell-head"><b>${day.getDate()}</b>${eventCount ? `<span class="chip chip--accent tiny">${eventCount} Veranstaltung${eventCount === 1 ? "" : "en"}</span>` : ""}</div>
            <div class="month-cell-items">${shown.map((entry) => `<div class="month-item ${entry._kind === "event" ? "month-item--event" : ""}">${esc(entry._kind === "event" ? entry.title : entry.item_names || "Reservierung")}</div>`).join("")}</div>
            ${more ? `<span class="month-more">+${more}</span>` : ""}
          </a>`;
        }).join("")}</div>` : ""}
      </div>
    </div>`;
  },
  mount(root, data) {
    root.querySelector("#calendar-subscribe")?.addEventListener("click", () => openCalendarSubscribe());
    root.querySelector("#week-prev")?.addEventListener("click", () => moveWeek(data.week, -1));
    root.querySelector("#week-next")?.addEventListener("click", () => moveWeek(data.week, 1));
    root.querySelector("#week-today")?.addEventListener("click", () => location.hash = "#/calendar");
  },
});

export { isoDay, load3, moveWeek, openCalendarSubscribe, startOfWeek };
