import { esc, fmtDate, fmtTime, ITEM_STATUS, PRIORITY, printDocument } from "../ui.js";
import { APPROVAL_LABELS, MATERIAL_AREA_LABELS, SCHEDULE_KIND_LABELS } from "../../../shared/domain.js";
import { eventStatusLabel, eventTypeLabel, taskStatus } from "./event-shared.js";

function printEvent(event, school) {
  printDocument(`Veranstaltung ${event.title}`, `<h1>${esc(event.title)}</h1>
    <div class="meta"><div><b>Art</b><span>${esc(eventTypeLabel(event.event_type))}</span></div><div><b>Status</b><span>${esc(eventStatusLabel(event.status))}</span></div>
    <div><b>Datum</b><span>${esc(fmtDate(event.starts_at))} ${esc(fmtTime(event.starts_at))}–${esc(fmtTime(event.ends_at))}</span></div>
    <div><b>Ort</b><span>${esc(event.room_name || "—")}</span></div><div><b>Verantwortlich</b><span>${esc(event.organizer_name || "—")}</span></div>
    <div><b>Freigabe</b><span>${esc(APPROVAL_LABELS[event.approval_status] || "—")}</span></div></div>
    <h2>Zeitplan</h2><table><thead><tr><th>Zeit</th><th>Programmpunkt</th><th>Art</th><th>Notiz</th></tr></thead><tbody>${(event.schedule || []).map((entry) => `<tr><td>${esc(fmtTime(entry.starts_at))}${entry.ends_at ? `–${esc(fmtTime(entry.ends_at))}` : ""}</td><td>${esc(entry.label)}</td><td>${esc(SCHEDULE_KIND_LABELS[entry.kind] || entry.kind)}</td><td>${esc(entry.notes || "")}</td></tr>`).join("")}</tbody></table>
    <h2>Aufgaben</h2><table><thead><tr><th>Erledigt</th><th>Aufgabe</th><th>Verantwortlich</th><th>Fällig</th><th>Priorität</th></tr></thead><tbody>${(event.tasks || []).map((task) => `<tr><td>${taskStatus(task) === "done" ? "✓" : ""}</td><td>${esc(task.title)}</td><td>${esc(task.assignee_name || "")}</td><td>${task.due_at ? esc(fmtDate(task.due_at)) : ""}</td><td>${esc(PRIORITY[task.priority]?.[0] || "")}</td></tr>`).join("")}</tbody></table>
    <h2>Technik</h2><table><thead><tr><th>Gerät</th><th>Inventarnummer</th><th>Kategorie</th><th>Status</th></tr></thead><tbody>${(event.equipment || []).map((entry) => `<tr><td>${esc(entry.name)}</td><td>${esc(entry.inv_no)}</td><td>${esc(entry.category)}</td><td>${esc(ITEM_STATUS[entry.status]?.[0] || entry.status)}${entry.issue ? " · prüfen" : ""}</td></tr>`).join("")}</tbody></table>
    <h2>Material</h2><table><thead><tr><th>Bereich</th><th>Material</th><th>Menge</th><th>Notiz</th></tr></thead><tbody>${(event.materials || []).map((entry) => `<tr><td>${esc(MATERIAL_AREA_LABELS[entry.area] || entry.area)}</td><td>${esc(entry.name)}</td><td>${entry.qty} ${esc(entry.unit || "")}</td><td>${esc(entry.notes || "")}</td></tr>`).join("")}</tbody></table>
    <h2>Personal</h2><table><thead><tr><th>Person</th><th>Rolle</th><th>Schicht</th><th>Kontakt</th></tr></thead><tbody>${(event.crew || []).map((entry) => `<tr><td>${esc(entry.display_name || entry.name)}</td><td>${esc(entry.role || "")}</td><td>${entry.starts_at ? `${esc(fmtTime(entry.starts_at))}–${esc(fmtTime(entry.ends_at))}` : ""}</td><td>${esc(entry.phone || entry.email || "")}</td></tr>`).join("")}</tbody></table>
    <h2>Sicherheit</h2><p><b>Freigabe:</b> ${esc(APPROVAL_LABELS[event.approval_status] || "—")}<br><b>Notfallkontakte:</b> ${esc(event.emergency_contacts || "—")}<br><b>Fluchtwege:</b> ${esc(event.evacuation || "—")}<br><b>Erste Hilfe:</b> ${esc(event.first_aid || "—")}<br><b>Wetter:</b> ${esc(event.weather_risk || "—")}</p><p>${esc(event.safety_plan || "")}</p>
    <div class="sig-row"><div class="sig">Technische Leitung</div><div class="sig">Veranstaltungsleitung</div></div>`, { schoolName: school?.name || "TEC Station" });
}

export { printEvent };
