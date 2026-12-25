export default function register(host) {
  const esc = host.esc;
  const formatDateTime = (value) => {
    if (!value) return "—";
    try {
      return new Intl.DateTimeFormat("de-DE", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(value));
    } catch {
      return "—";
    }
  };
  const canDelete = (note, viewer) =>
    Boolean(viewer && (note.created_by === viewer.id || viewer.can_clear));

  const noteCard = (note, viewer) => {
    const deleteButton = canDelete(note, viewer)
      ? `<button class="btn btn--sm btn--ghost" type="button" data-handover-delete="${esc(note.id)}">Löschen</button>`
      : "";
    return `<div class="card"><div class="card-body">
      <div class="row between" style="gap:12px;align-items:flex-start">
        <label class="row" style="gap:10px;align-items:flex-start;flex:1;min-width:0;cursor:pointer">
          <input type="checkbox" data-handover-toggle="${esc(note.id)}" ${note.done ? "checked" : ""} aria-label="Notiz als erledigt markieren" style="margin-top:3px;flex:none" />
          <span style="min-width:0">
            <span style="display:block;white-space:pre-wrap;${note.done ? "text-decoration:line-through;color:var(--text-faint)" : ""}">${esc(note.text)}</span>
            <span class="faint tiny" style="display:block;margin-top:6px">${esc(note.created_by_name || "Unbekannt")} · ${esc(formatDateTime(note.created_at))}</span>
            ${note.done && note.done_by_name ? `<span class="faint tiny" style="display:block">Erledigt von ${esc(note.done_by_name)} · ${esc(formatDateTime(note.done_at))}</span>` : ""}
          </span>
        </label>
        <div class="row" style="gap:6px;align-items:center;flex-wrap:wrap;flex:none">
          ${note.important ? `<span class="badge badge--warn">Wichtig</span>` : ""}
          ${note.done ? `<span class="badge badge--ok">Erledigt</span>` : ""}
          ${deleteButton}
        </div>
      </div>
    </div></div>`;
  };

  host.registerNav({ label: "Schichtübergabe", icon: "list" });
  host.registerPage({
    title: "Schichtübergabe",
    refreshOn: ["plugin:shift-handover"],
    async load() {
      return host.api.get("/notes");
    },
    render(data) {
      const notes = Array.isArray(data?.notes) ? data.notes : [];
      const viewer = data?.viewer || {};
      const open = notes.filter((note) => !note.done);
      const done = notes.filter((note) => note.done);
      const canClear = Boolean(viewer.can_clear && done.length);
      return `<div class="page" id="shift-handover-page">
        <div class="page-head">
          <div class="page-head-main">
            <div class="page-title">Schichtübergabe</div>
            <div class="page-sub">Kurznotizen für die nächste Schicht – keine Aufgabenlisten. Für wiederkehrende Abläufe zum Abhaken gibt es die Checklisten. Erledigte Einträge bleiben unten sichtbar.</div>
          </div>
          <div class="page-actions">
            <span class="badge badge--warn">${open.length} offen</span>
            <span class="badge badge--neutral">${done.length} erledigt</span>
            <a class="btn btn--soft btn--sm" href="#/plugins/checklists">Checklisten öffnen</a>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h3>Neue Übergabe-Notiz</h3></div>
          <div class="card-body">
            <form id="handover-form">
              <div class="field">
                <label for="handover-text">Was soll die nächste Schicht wissen?</label>
                <textarea class="textarea" id="handover-text" rows="3" maxlength="1000" placeholder="Zum Beispiel: Beamer in B204 flackert, Ersatz liegt im Schrank." required></textarea>
              </div>
              <div class="row between" style="margin-top:10px;gap:10px;flex-wrap:wrap">
                <label class="row" style="gap:8px;cursor:pointer">
                  <input type="checkbox" id="handover-important" />
                  <span>Wichtig markieren</span>
                </label>
                <button class="btn btn--primary" type="submit">Notiz hinzufügen</button>
              </div>
            </form>
          </div>
        </div>

        <div class="section-title">Offen <span class="faint tiny">${open.length}</span></div>
        ${open.length
          ? `<div class="grid" style="gap:10px">${open.map((note) => noteCard(note, viewer)).join("")}</div>`
          : `<div class="card"><div class="empty"><p class="faint">Keine offenen Übergaben.</p></div></div>`}

        ${done.length
          ? `<div class="row between" style="align-items:center;gap:10px;flex-wrap:wrap">
              <div class="section-title">Erledigt <span class="faint tiny">${done.length}</span></div>
              ${canClear ? `<button class="btn btn--sm btn--ghost" type="button" id="handover-clear">Erledigte löschen</button>` : ""}
            </div>
            <div class="grid" style="gap:10px">${done.map((note) => noteCard(note, viewer)).join("")}</div>`
          : ""}
      </div>`;
    },
    mount(root, data, ctx) {
      const page = root.querySelector("#shift-handover-page");
      if (!page) return undefined;
      const form = page.querySelector("#handover-form");
      const closestFromEvent = (event, selector) => {
        const target = event?.target;
        return target && typeof target.closest === "function" ? target.closest(selector) : null;
      };
      const onSubmit = async (event) => {
        event.preventDefault();
        const textEl = page.querySelector("#handover-text");
        const text = String(textEl?.value || "").trim();
        if (!text) {
          host.toast("Bitte einen Text eingeben.", "warn");
          return;
        }
        const button = form.querySelector('button[type="submit"]');
        if (button) button.disabled = true;
        try {
          await host.api.post("/notes", {
            text,
            important: Boolean(page.querySelector("#handover-important")?.checked),
          });
          host.toast("Notiz gespeichert");
          ctx.refresh();
        } catch (error) {
          host.toast(error?.message || "Notiz konnte nicht gespeichert werden.", "error");
          if (button) button.disabled = false;
        }
      };
      const onChange = async (event) => {
        const checkbox = closestFromEvent(event, "[data-handover-toggle]");
        if (!checkbox) return;
        const id = checkbox.getAttribute("data-handover-toggle");
        checkbox.disabled = true;
        try {
          await host.api.patch(`/notes/${encodeURIComponent(id)}`, { done: checkbox.checked });
          host.toast(checkbox.checked ? "Als erledigt markiert" : "Wieder geöffnet");
          ctx.refresh();
        } catch (error) {
          checkbox.disabled = false;
          checkbox.checked = !checkbox.checked;
          host.toast(error?.message || "Änderung fehlgeschlagen.", "error");
        }
      };
      const onClick = async (event) => {
        const deleteButton = closestFromEvent(event, "[data-handover-delete]");
        if (deleteButton) {
          const id = deleteButton.getAttribute("data-handover-delete");
          if (!window.confirm("Diese Notiz wirklich löschen?")) return;
          deleteButton.disabled = true;
          try {
            await host.api.del(`/notes/${encodeURIComponent(id)}`);
            host.toast("Notiz gelöscht");
            ctx.refresh();
          } catch (error) {
            deleteButton.disabled = false;
            host.toast(error?.message || "Löschen fehlgeschlagen.", "error");
          }
          return;
        }
        const clearButton = closestFromEvent(event, "#handover-clear");
        if (clearButton) {
          if (!window.confirm("Alle erledigten Notizen löschen?")) return;
          clearButton.disabled = true;
          try {
            const result = await host.api.post("/notes/clear-done", {});
            host.toast(`${Number(result.removed) || 0} erledigte Notizen gelöscht`);
            ctx.refresh();
          } catch (error) {
            clearButton.disabled = false;
            host.toast(error?.message || "Löschen fehlgeschlagen.", "error");
          }
        }
      };
      form?.addEventListener("submit", onSubmit);
      page.addEventListener("change", onChange);
      page.addEventListener("click", onClick);
      return () => {
        form?.removeEventListener("submit", onSubmit);
        page.removeEventListener("change", onChange);
        page.removeEventListener("click", onClick);
      };
    },
  });
}
