import { api } from "../api.js";
import { page } from "../router.js";
import { badge, bytes, comboboxData, comboboxHtml, emptyState, esc, fmtDateTime, handleFormError, icon, networkSourceLabel, openModal, printDocument, PRIORITY, priorityBadge, setComboboxValue, TICKET_STATUS, ticketStatusBadge, timeAgo, toast, validateCombobox, wireComboboxes, withBusy } from "../ui.js";
import { pageHeader, roomComboboxHtml } from "./shared.js";
import { mountSavedViews, renderSavedViews } from "../saved-views.js";

async function runSpeedtest() {
  const pings = [];
  let failed = 0;
  for (let i = 0;i < 6; i++) {
    const start = performance.now();
    try {
      const res = await fetch(`/api/network/ping?t=${Date.now()}`, { cache: "no-store" });
      if (!res.ok)
        throw new Error("ping");
      await res.text();
      pings.push(performance.now() - start);
    } catch {
      failed += 1;
    }
  }
  const sorted = [...pings].sort((a, b) => a - b);
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
  const jitter = sorted.length > 1 ? sorted[sorted.length - 1] - sorted[0] : 0;
  let down = 0;
  let up = 0;
  try {
    const start = performance.now();
    const res = await fetch(`/api/network/download?bytes=4000000&t=${Date.now()}`, { cache: "no-store" });
    const blob = await res.blob();
    const seconds = (performance.now() - start) / 1000;
    down = seconds > 0 ? blob.size * 8 / seconds / 1e6 : 0;
  } catch {
    down = 0;
  }
  try {
    const payload = new Blob([new Uint8Array(1500000)]);
    const start = performance.now();
    const res = await fetch(`/api/network/upload?t=${Date.now()}`, { method: "POST", body: payload, cache: "no-store" });
    await res.json();
    const seconds = (performance.now() - start) / 1000;
    up = seconds > 0 ? payload.size * 8 / seconds / 1e6 : 0;
  } catch {
    up = 0;
  }
  const total = pings.length + failed;
  return {
    latency_ms: Math.round(median),
    jitter_ms: Math.round(jitter),
    down_mbps: Math.round(down * 10) / 10,
    up_mbps: Math.round(up * 10) / 10,
    loss_pct: total ? Math.round(failed / total * 1000) / 10 : 0
  };
}
function openNewTicket(categories, rooms, ctx, options = {}) {
  const usable = categories.filter((c) => c.enabled);
  if (!usable.length) {
    toast("Es sind keine Ticketkategorien aktiviert. Bitte wenden Sie sich an die Administration.", "warn");
    return;
  }
  let sample = null;
  let suggestionTimer = null;
  const requestTemplates = (options.templates || []).filter((t) => t.kind === "request" && (!t.category_key || usable.some((c) => c.key === t.category_key)));
  const items = options.items || [];
  const { modal, close } = openModal({
    title: "Neues Support-Ticket",
    size: "wide",
    onClose: () => clearTimeout(suggestionTimer),
    body: `<form id="ticket-form" class="form-grid">
      ${requestTemplates.length ? `<div class="field span-all"><label>Vorlage <span class="faint tiny">(optional, füllt das Formular vor)</span></label>
        <select class="select" id="ticket-template"><option value="">— Vorlage wählen —</option>${requestTemplates.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join("")}</select></div>` : ""}
      <div class="field span-2"><label>Kategorie *</label><select class="select" id="ticket-category" name="category" required>
        ${usable.map((c) => `<option value="${esc(c.key)}" data-room="${c.requires_room ? "1" : ""}" data-network="${c.auto_network_test ? "1" : ""}" data-priority="${esc(c.default_priority || "normal")}">${esc(c.name)}</option>`).join("")}
      </select><div class="hint" id="category-hint"></div></div>
      <div class="field"><label for="ticket-room-search">Raum <span id="room-required" class="faint tiny"></span></label>
        ${roomComboboxHtml({ id: "ticket-room", name: "room_id", rooms, allowEmpty: true })}</div>
      ${items.length ? `<div class="field"><label for="ticket-item-search">Betroffenes Gerät <span class="faint tiny">(optional)</span></label>
        ${comboboxHtml({ id: "ticket-item", allowEmpty: true, placeholder: "Gerät suchen – Name oder Inventarnr. eintippen …", emptyHint: "Bitte Gerätenamen eingeben, um passende Geräte zu sehen.", options: items.map((item) => ({ id: item.id, label: item.name, sub: [item.inv_no, item.category].filter(Boolean).join(" · "), keywords: `${item.inv_no || ""} ${item.category || ""} ${item.serial || ""}`, data: { room: item.storage?.room_id || "" } })) })}</div>` : ""}
      <div class="field"><label>Priorität</label><select class="select" id="ticket-priority" name="priority">
        ${Object.keys(PRIORITY).map((value) => `<option value="${value}" ${value === "normal" ? "selected" : ""}>${PRIORITY[value][0]}</option>`).join("")}
      </select></div>
      <div class="field span-all"><label>Titel *</label><input class="input" id="ticket-title" name="title" required minlength="4" placeholder="Kurzfassung, z. B. Beamer in Raum 204 flackert" /></div>
      <div class="field span-all"><label>Was genau ist defekt? *</label>
        <textarea class="textarea" id="ticket-description" name="description" required minlength="10" placeholder="Seit wann? Was haben Sie bereits versucht? Welches Gerät / welche Steckdose / welcher Access Point?"></textarea></div>
      <div class="field span-all" id="ticket-suggestions" hidden></div>
      <div class="field span-all"><label>Fotos</label><input class="input" type="file" id="ticket-photos" accept="image/*,application/pdf" multiple />
        <div class="hint">Fotos der Fehlermeldung, Verkabelung oder Beschädigung helfen, das Problem deutlich schneller zu lösen.</div></div>
      <div class="field span-all" id="speedtest-panel" hidden>
        <div class="row between"><div><b>WLAN-Diagnose</b><div class="faint tiny">Das System misst Latenz, Paketverlust und Durchsatz von diesem Gerät.</div></div>
          <button type="button" class="btn btn--soft btn--sm" id="run-speedtest">${icon("activity", 14)} Test starten</button></div>
        <div id="speedtest-result" class="mt-1"></div>
      </div>
    </form>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="ticket-submit">${icon("send", 16)} Ticket erstellen</button>`,
    onMount: (modal, close) => {
      const categorySelect = modal.querySelector("#ticket-category");
      const roomSelect = modal.querySelector("#ticket-room");
      const itemSelect = modal.querySelector("#ticket-item");
      const templateSelect = modal.querySelector("#ticket-template");
      const titleInput = modal.querySelector("#ticket-title");
      const descriptionInput = modal.querySelector("#ticket-description");
      const hint = modal.querySelector("#category-hint");
      const suggestionBox = modal.querySelector("#ticket-suggestions");
      let suggestionSeq = 0;
      const sync = () => {
        const option = categorySelect.selectedOptions[0];
        const requiresRoom = option?.dataset.room === "1";
        const network = option?.dataset.network === "1";
        modal.querySelector("#room-required").textContent = requiresRoom ? "(erforderlich)" : "(optional)";
        modal.querySelector("#speedtest-panel").hidden = !network;
        const category = usable.find((c) => c.key === categorySelect.value);
        hint.textContent = category?.description || "";
        if (category?.default_priority)
          modal.querySelector("#ticket-priority").value = category.default_priority;
      };
      async function loadSuggestions() {
        const q = titleInput.value.trim();
        const description = descriptionInput.value.trim();
        if (q.length < 3 && description.length < 8) {
          suggestionBox.hidden = true;
          suggestionBox.innerHTML = "";
          return;
        }
        const seq = ++suggestionSeq;
        try {
          const result = await api.get("/api/tickets/suggestions", {
            q: `${q} ${description}`.trim(),
            title: q,
            description,
            category: categorySelect.value,
            room_id: roomSelect.value || undefined
          });
          if (seq !== suggestionSeq || !modal.isConnected) return;
          const articles = result.articles || [];
          const similar = result.similar || [];
          if (!articles.length && !similar.length) {
            suggestionBox.hidden = true;
            suggestionBox.innerHTML = "";
            return;
          }
          suggestionBox.hidden = false;
          suggestionBox.innerHTML = `<div class="card card--soft"><div class="card-body">
            <div class="section-title">${icon("search", 13)} Vorschläge vor dem Absenden</div>
            ${articles.length ? `<div class="small"><b>Hilfeartikel</b></div>${articles.map((a) => `<a class="card-link" style="display:block;padding:3px 0" href="#/kb/${esc(a.slug)}" data-suggest-link>${icon("book", 12)} ${esc(a.title)}</a>`).join("")}` : ""}
            ${similar.length ? `<div class="small mt-1"><b>Ähnliche Tickets</b></div>${similar.map((t) => `<a class="card-link" style="display:block;padding:3px 0" href="#/tickets/${esc(t.id)}" data-suggest-link>${icon("ticket", 12)} ${esc(t.code)} · ${esc(t.title)} <span class="faint tiny">${esc(t.room_name || "")}</span></a>`).join("")}` : ""}
          </div></div>`;
        } catch {
          /* suggestions are optional and must never block ticket creation */
        }
      }
      function scheduleSuggestions() {
        clearTimeout(suggestionTimer);
        suggestionTimer = setTimeout(loadSuggestions, 320);
      }
      const applyTemplate = (templateId) => {
        const template = requestTemplates.find((t) => t.id === templateId);
        if (!template) return;
        if (template.category_key && usable.some((c) => c.key === template.category_key)) {
          categorySelect.value = template.category_key;
          sync();
        }
        if (template.title) titleInput.value = template.title;
        if (template.description) descriptionInput.value = template.description;
        scheduleSuggestions();
      };
      categorySelect.addEventListener("change", sync);
      categorySelect.addEventListener("change", scheduleSuggestions);
      roomSelect.addEventListener("change", scheduleSuggestions);
      titleInput.addEventListener("input", scheduleSuggestions);
      descriptionInput.addEventListener("input", scheduleSuggestions);
      sync();
      if (options.presetRoomId && rooms.some((r) => r.id === options.presetRoomId)) setComboboxValue(modal, "ticket-room", options.presetRoomId);
      const syncRoomFromItem = () => {
        const roomFromItem = comboboxData(modal, "ticket-item").room;
        if (!roomSelect.value && roomFromItem) setComboboxValue(modal, "ticket-room", roomFromItem);
      };
      if (options.presetItemId && setComboboxValue(modal, "ticket-item", options.presetItemId)) {
        syncRoomFromItem();
      }
      itemSelect?.addEventListener("change", () => {
        syncRoomFromItem();
        scheduleSuggestions();
      });
      if (templateSelect) {
        templateSelect.addEventListener("change", () => applyTemplate(templateSelect.value));
        if (options.templateId && [...templateSelect.options].some((o) => o.value === options.templateId)) {
          templateSelect.value = options.templateId;
          applyTemplate(options.templateId);
        }
      }
      modal.addEventListener("click", (event) => {
        if (event.target.closest("[data-suggest-link]")) close();
      });
      if (options.presetRoomId || options.presetItemId) scheduleSuggestions();
      modal.querySelector("#run-speedtest").addEventListener("click", async (event) => {
        if (!roomSelect.value) {
          toast("Bitte zuerst den Raum wählen, damit die Messung zugeordnet werden kann.", "warn");
          modal.querySelector("#ticket-room-search")?.focus();
          return;
        }
        await withBusy(event.currentTarget, async () => {
          modal.querySelector("#speedtest-result").innerHTML = `<div class="skeleton skeleton-line"></div>`;
          try {
            sample = await runSpeedtest();
            modal.querySelector("#speedtest-result").innerHTML = `<div class="metric-strip">
              <div><b>${sample.latency_ms} ms</b><span>Latenz</span></div>
              <div><b>${sample.jitter_ms} ms</b><span>Jitter</span></div>
              <div><b>${sample.loss_pct}%</b><span>Paketverlust</span></div>
              <div><b>${sample.down_mbps} Mbit/s</b><span>Download</span></div>
              <div><b>${sample.up_mbps} Mbit/s</b><span>Upload</span></div>
            </div>`;
          } catch {
            toast("Der Geschwindigkeitstest ist fehlgeschlagen. Das Ticket kann trotzdem gesendet werden; das Team testet vor Ort.", "warn");
          }
        });
      });
      modal.querySelector("#ticket-submit").addEventListener("click", async (event) => {
        const form = modal.querySelector("#ticket-form");
        if (!validateCombobox(modal, "ticket-item", { allowEmpty: true })) return;
        if (!validateCombobox(modal, "ticket-room", { allowEmpty: true })) return;
        if (!form.reportValidity())
          return;
        const option = categorySelect.selectedOptions[0];
        if (option?.dataset.room === "1" && !roomSelect.value) {
          toast("Diese Kategorie erfordert einen Raum.", "warn");
          modal.querySelector("#ticket-room-search")?.focus();
          return;
        }
        await withBusy(event.currentTarget, async () => {
        const formData = new FormData;
        formData.append("category", categorySelect.value);
        formData.append("title", modal.querySelector("#ticket-title").value.trim());
        formData.append("description", modal.querySelector("#ticket-description").value.trim());
        formData.append("priority", modal.querySelector("#ticket-priority").value);
        if (roomSelect.value)
          formData.append("room_id", roomSelect.value);
        if (itemSelect?.value)
          formData.append("item_id", itemSelect.value);
        if (templateSelect?.value)
          formData.append("template_id", templateSelect.value);
        if (sample)
          formData.append("sample", JSON.stringify(sample));
        for (const file of modal.querySelector("#ticket-photos").files)
          formData.append("photos", file);
        try {
          const result = await api.upload("/api/tickets", formData);
          toast(`Ticket ${result.code} erstellt`);
          close();
          location.hash = `#/tickets/${result.id}`;
        } catch (err) {
          toast(err.message, "error");
        }
        });
      });
    }
  });
}
async function openCategoryManager(ctx) {
  let categories;
  try {
    const data = await api.get("/api/tickets/categories");
    categories = data.categories || [];
  } catch (err) {
    toast(err.message, "error");
    return;
  }
  let changed = false;
  const body = `<p class="muted small mb-2">Aktivierte Kategorien stehen Lehrkräften und Personal beim Erstellen eines Tickets zur Verfügung. Deaktivierte Kategorien bleiben mit ihren bisherigen Tickets erhalten.</p>
    ${categories.length ? `<div class="card card--soft"><div class="card-body">${categories.map((category) => `<div class="switch-row">
      <div class="grow"><b>${esc(category.name)}</b><small>${esc(category.description || category.key)}</small>
        <div class="tags mt-1"><span class="chip mono">${esc(category.key)}</span>${category.requires_room ? `<span class="chip">${icon("building", 11)} Raum erforderlich</span>` : ""}${category.auto_network_test ? `<span class="chip">${icon("wifi", 11)} Netzwerktest</span>` : ""}<span class="chip">${esc(priorityLabel(category.default_priority))}</span></div></div>
      <label class="switch" title="Kategorie aktivieren oder deaktivieren"><input type="checkbox" data-category-toggle="${esc(category.key)}" ${category.enabled ? "checked" : ""} /><span></span></label>
    </div>`).join("")}</div></div>` : emptyState({ iconName: "ticket", title: "Keine Kategorien", text: "Legen Sie Kategorien über die API an oder stellen Sie die Standardkategorien wieder her." })}`;
  openModal({
    title: "Ticketkategorien verwalten",
    size: "wide",
    body,
    footer: `<button class="btn" data-close>Schließen</button>`,
    onMount: (modal) => {
      modal.querySelectorAll("[data-category-toggle]").forEach((input) => {
        input.addEventListener("change", async () => {
          const key = input.getAttribute("data-category-toggle");
          const enabled = input.checked;
          await withBusy(input, async () => {
            try {
              await api.patch(`/api/tickets/categories/${encodeURIComponent(key)}`, { enabled });
              changed = true;
              toast(`Kategorie ${enabled ? "aktiviert" : "deaktiviert"}`);
            } catch (err) {
              input.checked = !enabled;
              toast(err.message, "error");
            }
          });
        });
      });
    },
    onClose: () => {
      if (changed)
        ctx.refresh();
    }
  });
}
function priorityLabel(priority) {
  return PRIORITY[priority]?.[0] || priority || "Normal";
}
function slaBadge(state) {
  if (state === "breached")
    return badge("SLA verletzt", "crit");
  if (state === "warn")
    return badge("SLA bald fällig", "warn");
  if (state === "done")
    return badge("SLA erfüllt", "ok");
  return badge("SLA OK", "neutral");
}
async function openTemplateManager(ctx) {
  let templates = [];
  let categories = [];
  let editing = null;
  let changed = false;
  try {
    const [templateData, categoryData] = await Promise.all([
      api.get("/api/ticket-templates"),
      api.get("/api/tickets/categories")
    ]);
    templates = templateData.templates || [];
    categories = categoryData.categories || [];
  } catch (err) {
    toast(err.message, "error");
    return;
  }
  openModal({
    title: "Ticket-Vorlagen verwalten",
    size: "wide",
    body: `<div id="tpl-manager"></div>`,
    footer: `<button class="btn" data-close>Schließen</button>`,
    onClose: () => {
      if (changed) ctx.refresh();
    },
    onMount: (modal) => {
      const root = modal.querySelector("#tpl-manager");
      const render = () => {
        root.innerHTML = `<div class="card card--soft"><div class="card-body">
            <div class="section-title">${editing ? `Vorlage bearbeiten: ${esc(editing.name)}` : "Neue Vorlage"}</div>
            <div class="form-grid" id="tpl-form">
              <div class="field"><label>Name *</label><input class="input" id="tpl-name" value="${esc(editing?.name || "")}" placeholder="z. B. Kein WLAN" /></div>
              <div class="field"><label>Art</label><select class="select" id="tpl-kind"><option value="request" ${editing?.kind !== "reply" ? "selected" : ""}>Anfragevorlage</option><option value="reply" ${editing?.kind === "reply" ? "selected" : ""}>Antwortvorlage</option></select></div>
              <div class="field"><label>Kategorie <span class="faint tiny">(optional)</span></label><select class="select" id="tpl-category"><option value="">Alle Kategorien</option>${categories.map((c) => `<option value="${esc(c.key)}" ${editing?.category_key === c.key ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select></div>
              <div class="field"><label>Sortierung</label><input class="input" id="tpl-sort" type="number" min="0" max="10000" value="${editing?.sort ?? 100}" /></div>
              <div class="field span-2"><label>Titel <span class="faint tiny">(für Anfragevorlagen)</span></label><input class="input" id="tpl-title" value="${esc(editing?.title || "")}" /></div>
              <div class="field span-all"><label>Beschreibung <span class="faint tiny">(für Anfragevorlagen)</span></label><textarea class="textarea" id="tpl-desc">${esc(editing?.description || "")}</textarea></div>
              <div class="field span-all"><label>Antworttext <span class="faint tiny">(für Antwortvorlagen)</span></label><textarea class="textarea" id="tpl-reply">${esc(editing?.reply_body || "")}</textarea></div>
            </div>
            <div class="row mt-2" style="justify-content:flex-end">
              ${editing ? `<button class="btn btn--sm" id="tpl-cancel">Abbrechen</button>` : ""}
              <button class="btn btn--primary btn--sm" id="tpl-save">${editing ? "Vorlage speichern" : "Vorlage anlegen"}</button>
            </div>
          </div></div>
          <div class="card mt-2"><div class="card-head">${icon("list", 16)}<h3>Vorhandene Vorlagen</h3><span class="grow"></span><span class="faint tiny">${templates.length}</span></div>
            <div class="card-body card-body--flush">${templates.length ? `<div class="list">${templates.map((t) => `<div class="list-item">
                <div class="list-main"><div class="list-title">${esc(t.name)} <span class="chip">${t.kind === "reply" ? "Antwort" : "Anfrage"}</span>${t.builtin ? ` <span class="chip">Standard</span>` : ""}</div>
                  <div class="list-sub">${esc(t.kind === "reply" ? (t.reply_body || "") : (t.title || t.description || "")).slice(0, 140)}${t.category_key ? ` · ${esc(categories.find((c) => c.key === t.category_key)?.name || t.category_key)}` : ""}</div></div>
                <div class="list-side row" style="gap:5px"><button class="btn btn--sm btn--soft" data-tpl-edit="${esc(t.id)}">Bearbeiten</button>${t.builtin ? "" : `<button class="btn btn--sm btn--ghost btn--danger" data-tpl-delete="${esc(t.id)}">Löschen</button>`}</div></div>`).join("")}</div>` : `<div class="empty" style="padding:24px"><p class="faint">Noch keine Vorlagen vorhanden.</p></div>`}</div></div>`;
        root.querySelector("#tpl-cancel")?.addEventListener("click", () => {
          editing = null;
          render();
        });
        root.querySelector("#tpl-save")?.addEventListener("click", async () => {
          const payload = {
            name: root.querySelector("#tpl-name").value.trim(),
            kind: root.querySelector("#tpl-kind").value,
            category_key: root.querySelector("#tpl-category").value || null,
            sort: Number(root.querySelector("#tpl-sort").value) || 100,
            title: root.querySelector("#tpl-title").value.trim() || null,
            description: root.querySelector("#tpl-desc").value.trim() || null,
            reply_body: root.querySelector("#tpl-reply").value.trim() || null
          };
          if (payload.name.length < 2) {
            toast("Bitte einen Namen für die Vorlage eingeben.", "warn");
            return;
          }
          try {
            if (editing) {
              const result = await api.patch(`/api/ticket-templates/${editing.id}`, payload);
              templates = templates.map((t) => t.id === editing.id ? result.template : t);
              toast("Vorlage gespeichert");
            } else {
              const result = await api.post("/api/ticket-templates", payload);
              templates = [...templates, result.template].sort((a, b) => (a.sort || 100) - (b.sort || 100) || a.name.localeCompare(b.name, "de"));
              toast("Vorlage angelegt");
            }
            changed = true;
            editing = null;
            render();
          } catch (err) {
            toast(err.message, "error");
          }
        });
        root.querySelectorAll("[data-tpl-edit]").forEach((button) => button.addEventListener("click", () => {
          editing = templates.find((t) => t.id === button.getAttribute("data-tpl-edit")) || null;
          render();
        }));
        root.querySelectorAll("[data-tpl-delete]").forEach((button) => button.addEventListener("click", async () => {
          try {
            await api.del(`/api/ticket-templates/${button.getAttribute("data-tpl-delete")}`);
            templates = templates.filter((t) => t.id !== button.getAttribute("data-tpl-delete"));
            changed = true;
            toast("Vorlage gelöscht");
            render();
          } catch (err) {
            toast(err.message, "error");
          }
        }));
      };
      render();
    }
  });
}

async function loadList(ctx) {
  const limit = 50;
  const offset = Math.max(0, Number(ctx.query.get("offset")) || 0);
  const params = {
    status: ctx.query.get("status") || undefined,
    category: ctx.query.get("category") || undefined,
    room_id: ctx.query.get("room_id") || undefined,
    q: ctx.query.get("q") || undefined,
    open: ctx.query.get("all") === "1" ? undefined : "1",
    limit,
    offset
  };
  const view = ctx.query.get("view") === "team" && ctx.has("tickets.view_all") ? "team" : "list";
  const data = await api.get("/api/tickets", params);
  let templates = [];
  try {
    templates = (await api.get("/api/ticket-templates")).templates || [];
  } catch {}
  let items = [];
  if (ctx.has("inventory.view")) {
    try {
      items = (await api.get("/api/inventory/items", { limit: 200 })).items || [];
    } catch {}
  }
  let team = null;
  if (view === "team") team = await api.get("/api/tickets/team");
  return { ...data, rooms: ctx.refs?.rooms || [], filters: params, limit, offset, view, templates, items, team };
}
page("/tickets", {
  permissions: ["tickets.view"],
  title: "Support-Tickets",
  refreshOn: ["tickets", "network"],
  async load(ctx) {
    return loadList(ctx);
  },
  render(data, ctx) {
    const counts = Object.fromEntries((data.counts || []).map((c) => [c.status, c.c]));
    const open = (counts.open || 0) + (counts.in_progress || 0) + (counts.waiting || 0);
    const canViewAll = ctx.has("tickets.view_all");
    const headerActions = `${ctx.has("tickets.configure") ? `<button class="btn btn--soft" id="manage-templates">${icon("list", 16)} Vorlagen</button><button class="btn btn--soft" id="manage-categories">${icon("settings", 16)} Kategorien</button>` : ""}<a class="btn" href="#/kb">${icon("book", 16)} Hilfe-Center</a><button class="btn btn--primary" id="new-ticket">${icon("plus", 16)} Neues Ticket</button>`;
    if (data.view === "team") {
      const team = data.team || { totals: {}, groups: [] };
      const groups = team.groups || [];
      const teamList = (tickets) => tickets.length ? `<div class="list">${tickets.map((ticket) => `<a class="list-item list-item--link" href="#/tickets/${esc(ticket.id)}" style="text-decoration:none">
        <div class="list-main"><div class="list-title">${esc(ticket.code)} · ${esc(ticket.title)}</div>
          <div class="list-sub">${esc(ticket.room_name || "kein Raum")} · ${esc(timeAgo(ticket.created_at))}${ticket.sla?.resolve === "breached" ? " · SLA verletzt" : ""}</div></div>
        <div class="list-side column" style="display:flex;flex-direction:column;gap:3px;align-items:flex-end">${priorityBadge(ticket.priority)}${ticketStatusBadge(ticket.status)}</div></a>`).join("")}</div>` : `<div class="empty" style="padding:22px"><p class="faint small">Keine offenen Tickets.</p></div>`;
      return `<div class="page">
        ${pageHeader({
        title: "Support-Tickets · Team",
        sub: "Arbeitslast nach Person, überfällige Tickets zuerst.",
        actions: headerActions
      })}
        <div class="tabs"><a class="tab" href="#/tickets">${icon("list", 15)} Liste</a><a class="tab active" href="#/tickets?view=team">${icon("users", 15)} Team-Übersicht</a></div>
        ${renderSavedViews("tickets", ctx.query, ctx)}
        <div class="widgets">
          <div class="card stat w-3"><div class="stat-label">Offen</div><div class="stat-value">${team.totals?.open ?? 0}</div><div class="stat-foot">aktive Tickets</div></div>
          <div class="card stat ${team.totals?.overdue ? "stat--crit" : ""} w-3"><div class="stat-label">Überfällig</div><div class="stat-value">${team.totals?.overdue ?? 0}</div><div class="stat-foot">SLA verletzt</div></div>
          <div class="card stat ${team.totals?.urgent ? "stat--warn" : ""} w-3"><div class="stat-label">Dringend</div><div class="stat-value">${team.totals?.urgent ?? 0}</div><div class="stat-foot">Priorität dringend</div></div>
          <div class="card stat ${team.totals?.unassigned ? "stat--warn" : ""} w-3"><div class="stat-label">Nicht zugewiesen</div><div class="stat-value">${team.totals?.unassigned ?? 0}</div><div class="stat-foot">warten auf Übernahme</div></div>
        </div>
        <div class="grid grid--2">${groups.map((group) => `<div class="card">
          <div class="card-head">${icon("users", 17)}<h3>${esc(group.assignee_name)}</h3><span class="grow"></span>
            <span class="chip">${group.total} offen</span>${group.overdue ? `<span class="chip chip--crit">${group.overdue} überfällig</span>` : ""}</div>
          <div class="card-body card-body--flush">${teamList(group.tickets || [])}</div></div>`).join("") || emptyState({ iconName: "check", title: "Keine offenen Tickets", text: "Das Team hat aktuell keine offenen Anfragen." })}</div>
      </div>`;
    }
    const pageParams = (nextOffset) => {
      const p = new URLSearchParams();
      if (data.filters.q) p.set("q", data.filters.q);
      if (data.filters.category) p.set("category", data.filters.category);
      if (data.filters.room_id) p.set("room_id", data.filters.room_id);
      if (!data.filters.open) p.set("all", "1");
      if (nextOffset) p.set("offset", String(nextOffset));
      return `#/tickets${p.toString() ? `?${p}` : ""}`;
    };
    const total = data.total ?? (data.tickets || []).length;
    return `<div class="page">
      ${pageHeader({
      title: "Support-Tickets",
      sub: canViewAll ? "Technische Probleme, WLAN-Störungen, Raumdefekte und Veranstaltungsanfragen – mit SLA-Verfolgung." : "Ihre eigenen Meldungen und Tickets, die Ihnen zugewiesen sind.",
      actions: headerActions
    })}
      ${canViewAll ? `<div class="tabs"><a class="tab active" href="#/tickets">${icon("list", 15)} Liste</a><a class="tab" href="#/tickets?view=team">${icon("users", 15)} Team-Übersicht</a></div>` : ""}

      <div class="widgets">
        <div class="card stat w-3"><div class="stat-label">Offen</div><div class="stat-value">${open}</div><div class="stat-foot">aktive Anfragen</div></div>
        <div class="card stat ${counts.in_progress ? "stat--info" : ""} w-3"><div class="stat-label">In Bearbeitung</div><div class="stat-value">${counts.in_progress || 0}</div><div class="stat-foot">in Bearbeitung</div></div>
        <div class="card stat stat--ok w-3"><div class="stat-label">Gelöst</div><div class="stat-value">${counts.resolved || 0}</div><div class="stat-foot">${counts.closed || 0} geschlossen</div></div>
        <div class="card stat w-3"><div class="stat-label">Kategorien</div><div class="stat-value">${(data.categories || []).filter((c) => c.enabled).length}</div><div class="stat-foot">aktiviert</div></div>
      </div>

      <div class="toolbar">
        <form id="ticket-filters" class="filters" style="flex:1">
          <div class="input-icon" style="flex:1;min-width:200px">${icon("search", 15)}
            <input class="input" name="q" value="${esc(data.filters.q || "")}" placeholder="Code, Titel oder Beschreibung suchen…" /></div>
          <select class="select" name="category" style="width:auto"><option value="">Alle Kategorien</option>${(data.categories || []).filter((c) => c.enabled).map((c) => `<option value="${esc(c.key)}" ${data.filters.category === c.key ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select>
          <div style="width:220px">${roomComboboxHtml({ id: "ticket-filter-room", name: "room_id", value: data.filters.room_id || "", rooms: data.rooms || [], allowEmpty: true, placeholder: "Alle Räume – Name oder Nummer suchen …", emptyHint: "Bitte Raumnamen oder Nummer eingeben, um passende Räume zu sehen." })}</div>
          <button class="btn btn--sm btn--soft" type="submit">${icon("filter", 14)} Filtern</button>
        </form>
        <a class="chip chip--button ${!data.filters.open ? "chip--active" : ""}" href="#/tickets?all=1${data.filters.category ? `&category=${esc(data.filters.category)}` : ""}">${canViewAll ? "Alle anzeigen" : "Auch geschlossene"}</a>
      </div>
      ${renderSavedViews("tickets", ctx.query, ctx)}

      <div class="card">
        <div class="card-head">${icon("ticket", 17)}<h3>Tickets</h3><span class="grow"></span><span class="faint tiny">${total ? `${data.offset + 1}–${data.offset + (data.tickets || []).length} von ${total}` : "0 angezeigt"}</span></div>
        <div class="card-body card-body--flush">
          ${(data.tickets || []).length ? `<div class="table-wrap"><table class="table tickets-table">
              <thead><tr><th>Ticket</th><th>Titel</th><th>Kategorie</th><th>Raum / Gerät</th><th>Gemeldet von</th><th>Priorität</th><th>SLA</th><th>Status</th><th></th></tr></thead>
              <tbody>${data.tickets.map((ticket) => `<tr class="is-clickable" data-href="#/tickets/${esc(ticket.id)}">
                    <td><div class="cell-main mono">${esc(ticket.code)}</div><div class="cell-sub">${esc(timeAgo(ticket.created_at))}</div></td>
                    <td style="max-width:300px"><div class="cell-main">${esc(ticket.title)}</div>
                      ${ticket.attachment_count ? `<div class="cell-sub">${icon("image", 11)} ${ticket.attachment_count} ${ticket.attachment_count === 1 ? "Anhang" : "Anhänge"}</div>` : ""}</td>
                    <td><span class="chip">${esc(ticket.category_name || ticket.category)}</span></td>
                    <td class="cell-sub">${esc(ticket.room_name || "—")}${ticket.item_name ? `<div class="faint tiny">${icon("box", 11)} ${esc(ticket.item_name)}</div>` : ""}</td>
                    <td class="cell-sub">${esc(ticket.requester_name || "—")}</td>
                    <td>${priorityBadge(ticket.priority)}</td>
                    <td>${slaBadge(ticket.sla?.resolve)}</td>
                    <td>${ticketStatusBadge(ticket.status)}${ticket.escalation_level ? `<div class="cell-sub danger-text">Eskalation ${ticket.escalation_level}</div>` : ""}</td>
                    <td class="right">${icon("chevron-right", 14)}</td></tr>`).join("")}</tbody></table></div>` : emptyState({ iconName: "check", title: "Keine Tickets in dieser Ansicht", text: "Erstellen Sie ein Ticket, wenn im Klassenzimmer oder Netzwerk etwas nicht funktioniert.", action: `<button class="btn btn--primary btn--sm" id="new-ticket-empty">${icon("plus", 14)} Neues Ticket</button>` })}
          ${(data.tickets || []).length && (data.offset > 0 || data.has_more) ? `<div class="row between" style="padding:12px 14px;border-top:1px solid var(--border-soft)">
            <span>${data.offset > 0 ? `<a class="btn btn--sm btn--soft" href="${pageParams(Math.max(0, data.offset - data.limit))}">${icon("arrow-left", 13)} Vorherige</a>` : ""}</span>
            <span class="faint tiny">Seite ${Math.floor(data.offset / data.limit) + 1} von ${Math.max(1, Math.ceil(total / data.limit))}</span>
            <span>${data.has_more ? `<a class="btn btn--sm btn--soft" href="${pageParams(data.offset + data.limit)}">Nächste ${icon("arrow-right", 13)}</a>` : ""}</span>
          </div>` : ""}
        </div>
      </div>
    </div>`;
  },
  mount(root, data, ctx) {
    wireComboboxes(root);
    mountSavedViews(root, "tickets", ctx.query, ctx);
    root.querySelector("#manage-categories")?.addEventListener("click", () => openCategoryManager(ctx));
    root.querySelector("#manage-templates")?.addEventListener("click", () => openTemplateManager(ctx));
    const openCreate = (options = {}) => openNewTicket(data.categories || [], data.rooms || [], ctx, { templates: data.templates || [], items: data.items || [], ...options });
    root.querySelector("#new-ticket")?.addEventListener("click", () => openCreate());
    root.querySelector("#new-ticket-empty")?.addEventListener("click", () => openCreate());
    if (ctx.query.get("new") === "1") {
      history.replaceState(null, "", "#/tickets");
      openCreate({
        presetRoomId: ctx.query.get("room_id") || "",
        presetItemId: ctx.query.get("item_id") || "",
        templateId: ctx.query.get("template_id") || ""
      });
    }
    root.querySelector("#ticket-filters")?.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!validateCombobox(root, "ticket-filter-room", { allowEmpty: true })) return;
      const form = event.currentTarget;
      const params = new URLSearchParams;
      if (form.q.value.trim())
        params.set("q", form.q.value.trim());
      if (form.category.value)
        params.set("category", form.category.value);
      if (form.room_id.value)
        params.set("room_id", form.room_id.value);
      location.hash = `#/tickets${params.toString() ? `?${params}` : ""}`;
    });
  }
});
function sampleCard(sample) {
  if (!sample)
    return "";
  return `<div class="card card--soft"><div class="card-body">
    <div class="section-title">${icon("wifi", 13)} Netzwerkmessung</div>
    <div class="metric-strip">
      <div><b>${sample.latency_ms ?? "—"} ms</b><span>Latenz</span></div>
      <div><b>${sample.jitter_ms ?? "—"} ms</b><span>Jitter</span></div>
      <div><b>${sample.loss_pct ?? "—"}%</b><span>Verlust</span></div>
      <div><b>${sample.down_mbps ?? "—"}</b><span>Mbit/s Download</span></div>
      <div><b>${sample.up_mbps ?? "—"}</b><span>Mbit/s Upload</span></div>
    </div>
    <div class="faint tiny mt-1">Gemessen ${esc(fmtDateTime(sample.ts))} · Quelle ${esc(networkSourceLabel(sample.source))}${sample.signal_dbm ? ` · Signal ${sample.signal_dbm} dBm` : ""}</div>
  </div></div>`;
}
function printTicket(ticket, school) {
  const attachments = (ticket.attachments || []).filter((a) => /^image\//.test(a.mime || "")).map((a) => `<img src="/files/${esc(a.file)}" style="max-width:45%;border:1px solid #bbb;margin:1mm" />`).join("");
  const sample = ticket.sample;
  printDocument(`Ticket ${ticket.code}`, `<div class="head"><div><h1>Support-Ticket ${esc(ticket.code)}</h1><div class="school">${esc(school?.name || "")}${school?.address ? `<br>${esc(school.address)}` : ""}</div></div>
      <div class="school" style="text-align:right">${esc(fmtDateTime(ticket.created_at))}<br>${esc(TICKET_STATUS[ticket.status]?.[0] || ticket.status)}</div></div>
    <div class="meta">
      <div><b>Titel</b><span>${esc(ticket.title)}</span></div>
      <div><b>Kategorie</b><span>${esc(ticket.category_name || ticket.category)}</span></div>
      <div><b>Raum</b><span>${esc(ticket.room_name || "—")}</span></div>
      <div><b>Priorität</b><span>${esc(PRIORITY[ticket.priority]?.[0] || ticket.priority)}</span></div>
      <div><b>Gemeldet von</b><span>${esc(ticket.requester_name || "—")}</span></div>
      <div><b>Zugewiesen an</b><span>${esc(ticket.assignee_name || "Nicht zugewiesen")}</span></div>
      <div><b>Status</b><span>${esc(TICKET_STATUS[ticket.status]?.[0] || ticket.status)}</span></div>
      <div><b>Eskalation</b><span>${ticket.escalation_level || 0}</span></div>
    </div>
    <h2>Beschreibung</h2>
    <p>${esc(ticket.description)}</p>
    ${sample ? `<h2>Netzwerktest</h2><p>${esc(`${sample.latency_ms ?? "—"} ms Latenz · ${sample.loss_pct ?? "—"} % Verlust · ${sample.down_mbps ?? "—"} Mbit/s Download · ${sample.up_mbps ?? "—"} Mbit/s Upload`)}</p>` : ""}
    ${attachments ? `<h2>Fotos</h2><div>${attachments}</div>` : ""}
    <h2>Arbeitsprotokoll</h2>
    <table><thead><tr><th>Wann</th><th>Autor</th><th>Notiz</th></tr></thead><tbody>${(ticket.comments || []).filter((c) => !c.internal).map((c) => `<tr><td>${esc(fmtDateTime(c.created_at))}</td><td>${esc(c.author_name || "")}</td><td>${esc(c.body)}</td></tr>`).join("")}</tbody></table>
    ${ticket.resolution ? `<h2>Lösung</h2><p>${esc(ticket.resolution)}</p>` : ""}
    <div class="sig-row"><div class="sig">Unterschrift Technik</div><div class="sig">Raumverantwortliche/r / Datum</div></div>`, { schoolName: school?.name || "" });
}
page("/tickets/:id", {
  permissions: ["tickets.view"],
  title: "Ticket",
  refreshOn: ["tickets"],
  async load(ctx) {
    const data = await api.get(`/api/tickets/${ctx.params.id}`);
    return { ...data, rooms: ctx.refs?.rooms || [] };
  },
  render(data, ctx) {
    const ticket = data.ticket;
    const canManage = ctx.has("tickets.manage");
    const school = data.school || ctx.refs?.school;
    const actions = `<a class="btn" href="#/tickets">${icon("arrow-left", 15)} Tickets</a>
      <button class="btn btn--soft" id="print-ticket">${icon("printer", 15)} Bericht</button>
      ${canManage ? `<button class="btn btn--soft" id="escalate">${icon("alert", 15)} Eskalieren</button>` : ""}`;
    return `<div class="page">
      ${pageHeader({ title: `${esc(ticket.code)} · ${esc(ticket.title)}`, sub: `${esc(ticket.category_name || ticket.category)} · ${esc(ticket.room_name || "kein Raum")} · gemeldet ${esc(fmtDateTime(ticket.created_at))}`, actions, back: "/tickets" })}

      ${ticket.escalation_level ? `<div class="note note--danger">${icon("alert", 16)}<div><b>${ticket.escalation_level}× eskaliert</b> – dieses Ticket benötigt Aufmerksamkeit.</div></div>` : ""}
      ${ticket.sla?.resolve === "breached" ? `<div class="note note--danger">${icon("clock", 16)}<div><b>Lösungs-SLA verletzt</b> (Frist ${esc(fmtDateTime(ticket.sla.resolve_deadline))}).</div></div>` : ""}

      <div class="widgets">
        <div class="card w-8">
          <div class="card-head">${icon("ticket", 17)}<h3>Anfrage</h3><span class="grow"></span>${priorityBadge(ticket.priority)} ${ticketStatusBadge(ticket.status)}</div>
          <div class="card-body">
            <div class="row row--wrap" style="gap:6px">
              <span class="chip">${esc(ticket.category_name || ticket.category)}</span>
              ${ticket.room_name ? (ctx.has("members.view") ? `<a class="chip chip--button" href="#/rooms/${esc(ticket.room_id)}">${icon("map", 12)} ${esc(ticket.room_name)}</a>` : `<span class="chip">${icon("map", 12)} ${esc(ticket.room_name)}</span>`) : ""}
              ${ticket.item ? (ctx.has("inventory.view") && ctx.user?.role !== "teacher" ? `<a class="chip chip--button" href="#/inventory/${esc(ticket.item.id)}">${icon("box", 12)} ${esc(ticket.item.name)} · ${esc(ticket.item.inv_no || "")}</a>` : `<span class="chip">${icon("box", 12)} ${esc(ticket.item.name)}</span>`) : ""}
              <span class="chip">${icon("user", 12)} ${esc(ticket.requester_name || "—")}</span>
              ${ticket.assigned_to ? `<span class="chip">${icon("wrench", 12)} ${esc(ticket.assignee_name || "")}</span>` : `<span class="chip chip--warn">nicht zugewiesen</span>`}
            </div>
            <div class="divider"></div>
            <div class="prose">${esc(ticket.description).replace(/\n/g, "<br>")}</div>
            ${(ticket.attachments || []).length ? `<div class="divider"></div><div class="section-title">Anhänge</div><div class="attachment-grid">${ticket.attachments.map((attachment) => /^image\//.test(attachment.mime || "") ? `<a href="/files/${esc(attachment.file)}" target="_blank" rel="noopener"><img src="/files/${esc(attachment.file)}" alt="${esc(attachment.name || "Anhang")}" /></a>` : `<a class="attachment-file" href="/files/${esc(attachment.file)}" target="_blank" rel="noopener">${icon("file", 16)} ${esc(attachment.name || "Datei")}<span class="faint tiny">${bytes(attachment.size)}</span></a>`).join("")}</div>` : ""}
            ${sampleCard(ticket.sample)}
          </div>
        </div>

        <div class="card w-4">
          <div class="card-head">${icon("info", 17)}<h3>SLA & Metadaten</h3></div>
          <div class="card-body">
            <div class="row between"><span class="faint small">Erste Antwort</span>${slaBadge(ticket.sla?.response)}</div>
            <div class="faint tiny">Frist ${esc(fmtDateTime(ticket.sla?.response_deadline))}</div>
            <div class="row between mt-2"><span class="faint small">Lösung</span>${slaBadge(ticket.sla?.resolve)}</div>
            <div class="faint tiny">Frist ${esc(fmtDateTime(ticket.sla?.resolve_deadline))}</div>
            <div class="divider"></div>
            <div class="row between"><span class="faint small">Aktualisiert</span><span class="small">${esc(timeAgo(ticket.updated_at))}</span></div>
            <div class="row between mt-1"><span class="faint small">Gelöst am</span><span class="small">${ticket.resolved_at ? esc(fmtDateTime(ticket.resolved_at)) : "—"}</span></div>
            <div class="row between mt-1"><span class="faint small">Quelle</span><span class="small">${esc(networkSourceLabel(ticket.source))}</span></div>
          </div>
        </div>

        ${canManage ? `<div class="card w-6"><div class="card-head">${icon("settings", 17)}<h3>Team-Workflow</h3></div><div class="card-body">
              <div class="form-grid form-grid--2">
                <div class="field"><label>Status</label><select class="select" id="ticket-status">${Object.keys(TICKET_STATUS).map((s) => `<option value="${s}" ${ticket.status === s ? "selected" : ""}>${TICKET_STATUS[s][0]}</option>`).join("")}</select></div>
                <div class="field"><label>Priorität</label><select class="select" id="ticket-prio">${Object.keys(PRIORITY).map((p) => `<option value="${p}" ${ticket.priority === p ? "selected" : ""}>${PRIORITY[p][0]}</option>`).join("")}</select></div>
                <div class="field span-2"><label for="ticket-assignee-search">Zugewiesen an</label>${comboboxHtml({ id: "ticket-assignee", value: ticket.assigned_to || "", allowEmpty: true, options: (data.staff || []).map((s) => ({ id: s.id, label: s.display_name, sub: s.username ? `@${s.username}` : s.role || "" })), placeholder: "Person suchen – Name eintippen …", emptyHint: "Bitte Namen eingeben. Leer lassen = nicht zugewiesen." })}</div>
                <div class="field span-2"><label>Lösung</label><textarea class="textarea" id="ticket-resolution" placeholder="Was hat geholfen?">${esc(ticket.resolution || "")}</textarea></div>
              </div>
              <div class="right mt-1"><button class="btn btn--primary btn--sm" id="ticket-save">${icon("check", 14)} Speichern</button></div>
            </div></div>` : `<div class="card w-6"><div class="card-head">${icon("wrench", 17)}<h3>Bearbeitung</h3></div><div class="card-body">
              <p class="muted small">Das Ausleihteam und die Administration bearbeiten dieses Ticket. Sie werden bei Änderungen benachrichtigt.</p>
              <div class="row between"><span class="faint small">Zugewiesen an</span><b class="small">${esc(ticket.assignee_name || "noch nicht zugewiesen")}</b></div>
            </div></div>`}

        <div class="card w-6">
          <div class="card-head">${icon("list", 17)}<h3>Konversation</h3></div>
          <div class="card-body">
            ${(ticket.comments || []).length ? `<div class="col" style="gap:10px">${ticket.comments.map((comment) => `<div class="comment ${comment.internal ? "comment--internal" : ""}">
                      <div class="row between"><b class="small">${esc(comment.author_name || "")}${comment.internal ? ` <span class="badge badge--neutral">intern</span>` : ""}</b><span class="faint tiny">${esc(fmtDateTime(comment.created_at))}</span></div>
                      <div class="small mt-1">${esc(comment.body)}</div></div>`).join("")}</div>` : `<p class="faint small">Noch keine Antworten.</p>`}
            ${(data.reply_templates || []).length ? `<div class="row mt-2" style="gap:6px">
              <select class="select" id="reply-template" style="flex:1" aria-label="Antwortvorlage wählen"><option value="">Antwortvorlage wählen…</option>${data.reply_templates.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join("")}</select>
              <button type="button" class="btn btn--sm btn--soft" id="insert-reply-template">Einfügen</button></div>` : ""}
            <form id="ticket-comment" class="mt-2"><textarea class="textarea" id="ticket-comment-body" placeholder="Antwort schreiben…" required></textarea>
              <div class="row between mt-1">${canManage ? `<label class="check small"><input type="checkbox" id="comment-internal" /><span>Interne Notiz</span></label>` : `<span></span>`}
                <button class="btn btn--sm btn--primary" type="submit">${icon("send", 14)} Senden</button></div></form>
          </div>
        </div>

        ${(ticket.related || []).length ? `<div class="card w-6"><div class="card-head">${icon("layers", 17)}<h3>Weitere Tickets in diesem Raum</h3></div><div class="card-body"><div class="list">${ticket.related.map((related) => `<a class="list-item list-item--link" href="#/tickets/${esc(related.id)}" style="text-decoration:none">
                  <div class="list-main"><div class="list-title">${esc(related.code)} · ${esc(related.title)}</div><div class="list-sub">${esc(timeAgo(related.created_at))}</div></div>
                  ${ticketStatusBadge(related.status)}</a>`).join("")}</div></div></div>` : ""}
      </div>
    </div>`;
  },
  mount(root, data, ctx) {
    const ticket = data.ticket;
    const canManage = ctx.has("tickets.manage");
    wireComboboxes(root);
    root.querySelector("#insert-reply-template")?.addEventListener("click", () => {
      const select = root.querySelector("#reply-template");
      const template = (data.reply_templates || []).find((t) => t.id === select?.value);
      if (!template) {
        toast("Bitte zuerst eine Antwortvorlage wählen.", "warn");
        return;
      }
      const textarea = root.querySelector("#ticket-comment-body");
      textarea.value = textarea.value.trim() ? `${textarea.value.trim()}\n${template.reply_body}` : template.reply_body;
      textarea.focus();
    });
    root.querySelector("#print-ticket")?.addEventListener("click", () => printTicket(ticket, data.school || ctx.refs?.school));
    root.querySelector("#ticket-comment")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const body = root.querySelector("#ticket-comment-body").value.trim();
      if (!body)
        return;
      try {
        await api.post(`/api/tickets/${ticket.id}/comments`, { body, internal: root.querySelector("#comment-internal")?.checked || false });
        toast("Antwort hinzugefügt");
        ctx.refresh();
      } catch (err) {
        toast(err.message, "error");
      }
    });
    if (canManage) {
      root.querySelector("#ticket-save")?.addEventListener("click", async (event) => {
        if (!validateCombobox(root, "ticket-assignee", { allowEmpty: true })) return;
        await withBusy(event.currentTarget, async () => {
          try {
            await api.patch(`/api/tickets/${ticket.id}`, {
              status: root.querySelector("#ticket-status").value,
              priority: root.querySelector("#ticket-prio").value,
              assigned_to: root.querySelector("#ticket-assignee").value || null,
              resolution: root.querySelector("#ticket-resolution").value.trim(),
              updated_at: ticket.updated_at
            });
            toast("Ticket aktualisiert");
            ctx.refresh();
          } catch (err) {
            await handleFormError(err, { refresh: () => ctx.refresh() });
          }
        });
      });
      root.querySelector("#escalate")?.addEventListener("click", () => {
        openModal({
          title: "Ticket eskalieren",
          size: "narrow",
          body: `<div class="field"><label>Warum wird eskaliert?</label><textarea class="textarea" id="esc-reason" placeholder="z. B. Raum nicht nutzbar, keine Ausweichlösung."></textarea></div>`,
          footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--danger" id="esc-go">Eskalieren</button>`,
          onMount: (modal, close) => {
            modal.querySelector("#esc-go").addEventListener("click", async () => {
              try {
                await api.patch(`/api/tickets/${ticket.id}`, {
                  escalate: true,
                  escalate_reason: modal.querySelector("#esc-reason").value.trim() || undefined,
                  updated_at: ticket.updated_at
                });
                toast("Ticket eskaliert");
                close();
                ctx.refresh();
              } catch (err) {
                await handleFormError(err, { close, refresh: () => ctx.refresh() });
              }
            });
          }
        });
      });
    }
  }
});

export { loadList, openNewTicket, printTicket, runSpeedtest, sampleCard, slaBadge };
