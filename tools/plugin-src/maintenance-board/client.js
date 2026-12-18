export default function register(host) {
  const esc = host.esc;
  const ITEM_STATUS = {
    available: "Verfügbar",
    borrowed: "Ausgeliehen",
    maintenance: "Wartung",
    defective: "Defekt",
    internal: "Intern",
  };
  const REPAIR_STATUS = { open: "Offen", in_repair: "In Reparatur" };
  const SEVERITY = { minor: "Gering", major: "Hoch", critical: "Kritisch" };
  const REPAIR_SEVERITY_CLASS = { minor: "badge--neutral", major: "badge--warn", critical: "badge--crit" };

  const formatTimestamp = (value) => {
    const numeric = Number(value);
    if (!Number.isFinite(numeric) || numeric <= 0) return "—";
    try {
      return new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" }).format(
        new Date(numeric)
      );
    } catch {
      return "—";
    }
  };
  const formatDate = (value) => {
    if (!value) return "—";
    const text = String(value);
    const parsed = new Date(text.length === 10 ? `${text}T00:00:00` : text);
    if (Number.isNaN(parsed.getTime())) return text;
    try {
      return new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" }).format(parsed);
    } catch {
      return text;
    }
  };
  const itemCell = (item, fallbackName = "", explicitId = null) => {
    const name = item?.name || item?.item_name || fallbackName || "Unbenannt";
    const invNo = item?.inv_no || "";
    const id = explicitId || item?.item_id || item?.id;
    const title = id
      ? `<a href="#/inventory/${encodeURIComponent(String(id))}"><b>${esc(name)}</b></a>`
      : `<b>${esc(name)}</b>`;
    return `${title}${invNo ? `<div class="faint tiny mono">${esc(invNo)}</div>` : ""}`;
  };
  const emptyRow = (columns, text) =>
    `<tr><td colspan="${columns}" class="faint" style="text-align:center;padding:18px">${esc(text)}</td></tr>`;
  const tableCard = (title, columns, body) => `<div class="card">
    <div class="card-head"><h3>${esc(title)}</h3></div>
    <div class="card-body card-body--flush">
      <div class="table-wrap">
        <table class="table table-compact">
          <thead><tr>${columns.map((column) => `<th>${esc(column)}</th>`).join("")}</tr></thead>
          <tbody>${body}</tbody>
        </table>
      </div>
    </div>
  </div>`;
  const statCard = (label, value, tone) => `<div class="card"><div class="card-body">
    <div class="faint tiny" style="text-transform:uppercase;letter-spacing:.06em">${esc(label)}</div>
    <div class="row" style="align-items:center;gap:8px;margin-top:6px">
      <span style="font-size:26px;font-weight:700;line-height:1">${Number(value) || 0}</span>
      ${Number(value) ? `<span class="badge badge--${tone}">offen</span>` : `<span class="badge badge--ok">erledigt</span>`}
    </div>
  </div></div>`;

  host.registerNav({ label: "Wartung & Garantie", icon: "wrench" });
  host.registerPage({
    title: "Wartung & Garantie",
    refreshOn: ["inventory"],
    async load(ctx) {
      const options = {
        credentials: "same-origin",
        cache: "no-store",
        headers: { accept: "application/json" },
        signal: ctx?.signal,
      };
      const [dueResponse, summaryResponse] = await Promise.all([
        fetch("/api/inventory/maintenance-due", options),
        fetch("/api/inventory/summary", options),
      ]);
      if (!dueResponse.ok || !summaryResponse.ok) {
        throw new Error("Die Wartungsdaten konnten nicht geladen werden.");
      }
      const [due, summary] = await Promise.all([dueResponse.json(), summaryResponse.json()]);
      return {
        maintenance: Array.isArray(due?.maintenance) ? due.maintenance : [],
        warranty: Array.isArray(due?.warranty) ? due.warranty : [],
        charging: Array.isArray(summary?.needs_charging) ? summary.needs_charging : [],
        repairs: Array.isArray(summary?.repairs) ? summary.repairs : [],
      };
    },
    render(data) {
      const maintenance = Array.isArray(data?.maintenance) ? data.maintenance : [];
      const warranty = Array.isArray(data?.warranty) ? data.warranty : [];
      const charging = Array.isArray(data?.charging) ? data.charging : [];
      const repairs = Array.isArray(data?.repairs) ? data.repairs : [];

      const maintenanceRows = maintenance
        .map(
          (item) => `<tr>
            <td>${itemCell(item)}</td>
            <td>${esc(formatTimestamp(item.next_maintenance_at))}</td>
            <td><span class="badge badge--neutral">${esc(ITEM_STATUS[item.status] || item.status || "—")}</span></td>
            <td>${esc(item.storage_label || "—")}</td>
          </tr>`
        )
        .join("");
      const warrantyRows = warranty
        .map(
          (item) => `<tr>
            <td>${itemCell(item)}</td>
            <td>${esc(item.category || "—")}</td>
            <td>${esc(formatDate(item.warranty_end))}</td>
            <td>${esc(item.storage_label || "—")}</td>
          </tr>`
        )
        .join("");
      const chargingRows = charging
        .map(
          (item) => `<tr>
            <td>${itemCell(item)}</td>
            <td>${item.last_charged_at ? esc(formatTimestamp(item.last_charged_at)) : "Noch nie geladen"}</td>
            <td>${esc(item.storage_label || "—")}</td>
          </tr>`
        )
        .join("");
      const repairRows = repairs
        .map(
          (repair) => `<tr>
            <td>${itemCell(repair, repair.item_name, repair.item_id)}</td>
            <td>${esc(repair.issue || "—")}</td>
            <td><span class="badge ${REPAIR_SEVERITY_CLASS[repair.severity] || "badge--neutral"}">${esc(SEVERITY[repair.severity] || repair.severity || "—")}</span></td>
            <td><span class="badge badge--warn">${esc(REPAIR_STATUS[repair.status] || repair.status || "—")}</span></td>
            <td>${esc(formatTimestamp(repair.created_at))}</td>
          </tr>`
        )
        .join("");

      return `<div class="page" id="maintenance-board-page">
        <div class="page-head">
          <div class="page-head-main">
            <div class="page-title">Wartung &amp; Garantie</div>
            <div class="page-sub">Überfällige und bald fällige Wartungen, abgelaufene und bald endende Garantien, Ladebedarf und offene Reparaturen aus dem Inventar.</div>
          </div>
          <div class="page-actions">
            <button class="btn btn--soft" type="button" id="maintenance-refresh">Aktualisieren</button>
          </div>
        </div>

        <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px">
          ${statCard("Wartung fällig", maintenance.length, "warn")}
          ${statCard("Garantie läuft aus", warranty.length, "warn")}
          ${statCard("Laden nötig", charging.length, "info")}
          ${statCard("Offene Reparaturen", repairs.length, "crit")}
        </div>

        ${tableCard(
          "Wartung überfällig oder in den nächsten 14 Tagen fällig",
          ["Gerät", "Fällig", "Status", "Lagerort"],
          maintenanceRows || emptyRow(4, "Keine Wartung überfällig oder in den nächsten 14 Tagen fällig.")
        )}
        ${tableCard(
          "Garantie abgelaufen oder endet in den nächsten 60 Tagen",
          ["Gerät", "Kategorie", "Garantieende", "Lagerort"],
          warrantyRows || emptyRow(4, "Keine Garantie abgelaufen oder in den nächsten 60 Tagen endend.")
        )}
        ${tableCard(
          "Geräte aufladen",
          ["Gerät", "Zuletzt geladen", "Lagerort"],
          chargingRows || emptyRow(3, "Alle aufladbaren Geräte sind geladen.")
        )}
        ${tableCard(
          "Offene Reparaturen",
          ["Gerät", "Problem", "Schweregrad", "Status", "Gemeldet"],
          repairRows || emptyRow(5, "Keine offenen Reparaturen.")
        )}
      </div>`;
    },
    mount(root, data, ctx) {
      const button = root.querySelector("#maintenance-refresh");
      const onClick = () => ctx.refresh();
      button?.addEventListener("click", onClick);
      return () => button?.removeEventListener("click", onClick);
    },
  });
}
