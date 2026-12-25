export default function register(host) {
  const esc = host.esc;
  const canManageList = (list, viewer) =>
    Boolean(viewer && (list.created_by === viewer.id || viewer.can_manage_all));

  const itemRow = (list, item) => `<div class="list-item">
    <label class="row" style="gap:10px;align-items:flex-start;flex:1;min-width:0;cursor:pointer">
      <input type="checkbox" data-checklist-toggle data-list-id="${esc(list.id)}" data-item-id="${esc(item.id)}" ${item.done ? "checked" : ""} style="margin-top:2px;flex:none" />
      <span style="${item.done ? "text-decoration:line-through;color:var(--text-faint)" : ""};overflow-wrap:anywhere">${esc(item.text)}</span>
    </label>
    <button class="btn btn--sm btn--ghost" type="button" data-checklist-remove-item data-list-id="${esc(list.id)}" data-item-id="${esc(item.id)}" aria-label="Punkt entfernen">Entfernen</button>
  </div>`;

  const listCard = (list, viewer) => {
    const items = Array.isArray(list.items) ? list.items : [];
    const done = items.filter((item) => item.done).length;
    const percent = items.length ? Math.round((done / items.length) * 100) : 0;
    const manageable = canManageList(list, viewer);
    return `<div class="card" data-checklist-card="${esc(list.id)}">
      <div class="card-head">
        <div class="grow">
          <h3>${esc(list.title)}</h3>
          <div class="sub">${done}/${items.length} erledigt${list.created_by_name ? ` · ${esc(list.created_by_name)}` : ""}</div>
        </div>
        <span class="badge ${items.length && done === items.length ? "badge--ok" : "badge--info"}">${percent}%</span>
      </div>
      <div class="card-body">
        <div style="height:8px;border-radius:999px;background:var(--border-soft);overflow:hidden;margin-bottom:12px" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}">
          <div style="height:100%;width:${percent}%;background:var(--accent);transition:width .2s"></div>
        </div>
        ${items.length ? `<div class="list">${items.map((item) => itemRow(list, item)).join("")}</div>` : `<p class="faint small">Noch keine Punkte.</p>`}
        <form class="checklist-add-form row" data-list-id="${esc(list.id)}" style="gap:8px;margin-top:12px">
          <input class="input grow" name="text" maxlength="140" placeholder="Neuer Punkt" aria-label="Neuer Punkt" required />
          <button class="btn btn--soft btn--sm" type="submit">Hinzufügen</button>
        </form>
        <div class="row between" style="gap:8px;margin-top:12px;flex-wrap:wrap">
          <button class="btn btn--sm btn--ghost" type="button" data-checklist-reset="${esc(list.id)}">Haken zurücksetzen</button>
          ${manageable ? `<button class="btn btn--sm btn--ghost" type="button" data-checklist-delete="${esc(list.id)}">Liste löschen</button>` : ""}
        </div>
      </div>
    </div>`;
  };

  host.registerNav({ label: "Checklisten", icon: "check" });
  host.registerPage({
    title: "Checklisten",
    refreshOn: ["plugin:checklists"],
    async load() {
      return host.api.get("/lists");
    },
    render(data) {
      const lists = Array.isArray(data?.lists) ? data.lists : [];
      const viewer = data?.viewer || {};
      const openItems = lists.reduce(
        (sum, list) => sum + (Array.isArray(list.items) ? list.items.filter((item) => !item.done).length : 0),
        0
      );
      return `<div class="page" id="checklists-page">
        <div class="page-head">
          <div class="page-head-main">
            <div class="page-title">Checklisten</div>
            <div class="page-sub">Wiederkehrende Abläufe zum Abhaken (Aufbau, Abbau, Ausleihe, Technik). Unabhängig von der Schichtübergabe – Haken setzen wirkt sofort für alle.</div>
          </div>
          <div class="page-actions">
            <span class="badge badge--info">${lists.length} Listen</span>
            <span class="badge badge--warn">${openItems} offene Punkte</span>
            <a class="btn btn--soft btn--sm" href="#/plugins/shift-handover">Schichtübergabe öffnen</a>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h3>Neue Checkliste</h3></div>
          <div class="card-body">
            <form id="checklist-form">
              <div class="grid grid--2" style="gap:12px">
                <div class="field">
                  <label for="checklist-title">Titel</label>
                  <input class="input" id="checklist-title" maxlength="60" placeholder="z. B. Abbau Veranstaltungstechnik" required />
                </div>
                <div class="field">
                  <label for="checklist-items">Erste Punkte (eine Zeile pro Punkt, optional)</label>
                  <textarea class="textarea" id="checklist-items" rows="2" placeholder="Beamer abbauen&#10;Kabel aufwickeln"></textarea>
                </div>
              </div>
              <div style="margin-top:12px">
                <button class="btn btn--primary" type="submit">Checkliste anlegen</button>
              </div>
            </form>
          </div>
        </div>

        ${lists.length
          ? `<div class="grid grid--2" style="gap:12px;align-items:start">${lists.map((list) => listCard(list, viewer)).join("")}</div>`
          : `<div class="card"><div class="empty"><p class="faint">Noch keine Checklisten. Lege oben die erste Liste an.</p></div></div>`}
      </div>`;
    },
    mount(root, data, ctx) {
      const page = root.querySelector("#checklists-page");
      if (!page) return undefined;
      const closestFromEvent = (event, selector) => {
        const target = event?.target;
        return target && typeof target.closest === "function" ? target.closest(selector) : null;
      };
      const run = async (button, task) => {
        if (button) button.disabled = true;
        try {
          await task();
          ctx.refresh();
        } catch (error) {
          if (button) button.disabled = false;
          host.toast(error?.message || "Aktion fehlgeschlagen.", "error");
        }
      };
      const onSubmit = async (event) => {
        const form = event.target;
        if (!form || typeof form.getAttribute !== "function") return;
        if (form.id === "checklist-form") {
          event.preventDefault();
          const title = String(page.querySelector("#checklist-title")?.value || "").trim();
          if (title.length < 2) {
            host.toast("Bitte einen Titel eingeben.", "warn");
            return;
          }
          const items = String(page.querySelector("#checklist-items")?.value || "")
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean)
            .slice(0, 80);
          const button = form.querySelector('button[type="submit"]');
          if (button) button.disabled = true;
          try {
            await host.api.post("/lists", { title, items });
            host.toast("Checkliste angelegt");
            ctx.refresh();
          } catch (error) {
            if (button) button.disabled = false;
            host.toast(error?.message || "Checkliste konnte nicht angelegt werden.", "error");
          }
          return;
        }
        if (String(form.className || "").split(/\s+/).includes("checklist-add-form")) {
          event.preventDefault();
          const listId = form.getAttribute("data-list-id");
          const input = form.querySelector('input[name="text"]');
          const text = String(input?.value || "").trim();
          if (!text) return;
          const button = form.querySelector('button[type="submit"]');
          await run(button, async () => {
            await host.api.post(`/lists/${encodeURIComponent(listId)}/items`, { text });
            host.toast("Punkt hinzugefügt");
          });
        }
      };
      const onChange = async (event) => {
        const checkbox = closestFromEvent(event, "[data-checklist-toggle]");
        if (!checkbox) return;
        const listId = checkbox.getAttribute("data-list-id");
        const itemId = checkbox.getAttribute("data-item-id");
        checkbox.disabled = true;
        try {
          await host.api.patch(`/lists/${encodeURIComponent(listId)}/items/${encodeURIComponent(itemId)}`, {
            done: checkbox.checked,
          });
          ctx.refresh();
        } catch (error) {
          checkbox.disabled = false;
          checkbox.checked = !checkbox.checked;
          host.toast(error?.message || "Änderung fehlgeschlagen.", "error");
        }
      };
      const onClick = async (event) => {
        const removeButton = closestFromEvent(event, "[data-checklist-remove-item]");
        if (removeButton) {
          const listId = removeButton.getAttribute("data-list-id");
          const itemId = removeButton.getAttribute("data-item-id");
          await run(removeButton, async () => {
            await host.api.del(`/lists/${encodeURIComponent(listId)}/items/${encodeURIComponent(itemId)}`);
            host.toast("Punkt entfernt");
          });
          return;
        }
        const resetButton = closestFromEvent(event, "[data-checklist-reset]");
        if (resetButton) {
          if (!window.confirm("Alle Haken dieser Checkliste zurücksetzen?")) return;
          const listId = resetButton.getAttribute("data-checklist-reset");
          await run(resetButton, async () => {
            await host.api.post(`/lists/${encodeURIComponent(listId)}/reset`, {});
            host.toast("Haken zurückgesetzt");
          });
          return;
        }
        const deleteButton = closestFromEvent(event, "[data-checklist-delete]");
        if (deleteButton) {
          if (!window.confirm("Diese Checkliste mit allen Punkten löschen?")) return;
          const listId = deleteButton.getAttribute("data-checklist-delete");
          await run(deleteButton, async () => {
            await host.api.del(`/lists/${encodeURIComponent(listId)}`);
            host.toast("Checkliste gelöscht");
          });
        }
      };
      page.addEventListener("submit", onSubmit);
      page.addEventListener("change", onChange);
      page.addEventListener("click", onClick);
      return () => {
        page.removeEventListener("submit", onSubmit);
        page.removeEventListener("change", onChange);
        page.removeEventListener("click", onClick);
      };
    },
  });
}
