import { api } from "./api.js";
import { confirmDialog, esc, icon, openModal, toast } from "./ui.js";

/** Saved per-user filter views for inventory, tickets and tasks. */

const BASE_PATHS = {
  inventory: "/inventory",
  tickets: "/tickets",
  tasks: "/tasks",
  events: "/events",
  loans: "/loans",
  prints: "/prints",
};
const TRANSIENT_KEYS = new Set(["new", "offset", "template_id", "from"]);
const cache = new Map();

export function savedViewsBase(scope) {
  return BASE_PATHS[scope] || `/${scope}`;
}

export function queryString(value) {
  if (!value) return "";
  if (typeof value === "string") return value.replace(/^\?/, "");
  if (value instanceof URLSearchParams) return value.toString();
  const params = new URLSearchParams;
  for (const [key, val] of Object.entries(value)) {
    if (val !== undefined && val !== null && val !== "")
      params.set(key, String(val));
  }
  return params.toString();
}

export function cleanQuery(scope, value) {
  const raw = queryString(value);
  const source = new URLSearchParams(raw);
  const params = new URLSearchParams;
  for (const [key, val] of source.entries()) {
    if (TRANSIENT_KEYS.has(key)) continue;
    if (scope === "inventory" && key === "tab" && val === "devices") continue;
    params.append(key, val);
  }
  return params.toString();
}

function viewHref(scope, query) {
  const base = savedViewsBase(scope);
  const cleaned = cleanQuery(scope, query);
  return `#${base}${cleaned ? `?${cleaned}` : ""}`;
}

function innerHtml(scope, currentQuery, views) {
  const chips = (views || []).map((view) => {
    const active = cleanQuery(scope, currentQuery) === cleanQuery(scope, view.query);
    return `<span class="saved-view-item">
      <a class="chip chip--button saved-view-chip${active ? " chip--active" : ""}" href="${esc(viewHref(scope, view.query))}">${icon("star", 12)}<span>${esc(view.name)}</span></a>
      <button type="button" class="saved-view-del" data-saved-view-del="${esc(view.id)}" data-saved-view-name="${esc(view.name)}" aria-label="Ansicht ${esc(view.name)} löschen" title="Ansicht löschen">${icon("x", 11)}</button>
    </span>`;
  }).join("");
  return `<span class="saved-views-label">${icon("filter", 13)} Ansichten</span>
    <span class="saved-views-list">${chips || `<span class="faint tiny">Noch keine gespeichert</span>`}</span>
    <button type="button" class="btn btn--sm btn--ghost saved-view-add" id="saved-view-add-${esc(scope)}">${icon("plus", 13)} Ansicht speichern</button>`;
}

/** Synchronous markup inserted into a view's toolbar. Mount it with mountSavedViews(). */
export function renderSavedViews(scope, currentQuery, ctx) {
  const views = cache.get(scope) || [];
  return `<div class="saved-views" data-saved-views-host="${esc(scope)}" aria-label="Gespeicherte Ansichten">${innerHtml(scope, currentQuery, views)}</div>`;
}

export function savedViewsHost(scope, currentQuery, ctx) {
  return renderSavedViews(scope, currentQuery, ctx);
}

function openSaveDialog(scope, currentQuery, ctx, refreshHost) {
  const { modal, close } = openModal({
    title: "Ansicht speichern",
    size: "narrow",
    body: `<p class="muted small">Speichern Sie die aktuellen Filter und den aktuellen Bereich als eigene Ansicht.</p>
      <div class="field mt-2"><label for="saved-view-name">Name der Ansicht</label>
        <input class="input" id="saved-view-name" maxlength="60" placeholder="z. B. Defekte Geräte im EG" /></div>
      <div class="hint">Die Ansicht gilt nur für Ihr Konto.</div>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="saved-view-save">Speichern</button>`,
    onMount: (root) => {
      const input = root.querySelector("#saved-view-name");
      input?.focus();
      root.querySelector("#saved-view-save")?.addEventListener("click", async (event) => {
        const name = input.value.trim();
        if (!name) {
          toast("Bitte einen Namen eingeben.", "warn");
          input.focus();
          return;
        }
        const button = event.currentTarget;
        button.disabled = true;
        try {
          await api.post("/api/saved-views", {
            scope,
            name,
            query: cleanQuery(scope, currentQuery),
          });
          toast(`Ansicht „${name}“ gespeichert`);
          close();
          await refreshHost(true);
          ctx?.refresh?.();
        } catch (err) {
          toast(err.message, "error");
          button.disabled = false;
        }
      });
    },
  });
  return modal;
}

/** Fetch saved views for the host inside root and wire chips, delete and save. */
export function mountSavedViews(root, scope, currentQuery, ctx) {
  const hosts = [...root.querySelectorAll(`[data-saved-views-host="${scope}"]`)];
  if (!hosts.length) return;
  const host = hosts[0];
  // Read the query from the live hash so client-side filters (tasks) are
  // included when the user saves a view without a full route re-render.
  const resolveQuery = () => {
    try {
      if (typeof location !== "undefined") return new URLSearchParams(location.hash.split("?")[1] || "");
    } catch {
      /* fall back to the route query */
    }
    return currentQuery;
  };
  const refreshHost = async (force = false) => {
    try {
      if (force || !cache.has(scope)) {
        const data = await api.get("/api/saved-views", { scope });
        cache.set(scope, data.views || []);
      }
    } catch {
      if (!cache.has(scope)) cache.set(scope, []);
    }
    host.innerHTML = innerHtml(scope, resolveQuery(), cache.get(scope) || []);
    wireHost(host, refreshHost);
  };
  const wireHost = (container, reload) => {
    container.querySelector(`#saved-view-add-${CSS.escape(scope)}`)?.addEventListener("click", () =>
      openSaveDialog(scope, resolveQuery(), ctx, reload)
    );
    container.querySelectorAll("[data-saved-view-del]").forEach((button) => {
      button.addEventListener("click", async () => {
        const name = button.getAttribute("data-saved-view-name") || "Ansicht";
        const ok = await confirmDialog({
          title: "Ansicht löschen?",
          text: `Die gespeicherte Ansicht „${name}“ wird entfernt.`,
          confirmLabel: "Löschen",
          danger: true,
        });
        if (!ok) return;
        try {
          await api.del(`/api/saved-views/${encodeURIComponent(button.getAttribute("data-saved-view-del"))}`);
          cache.delete(scope);
          toast("Ansicht gelöscht");
          await reload(true);
        } catch (err) {
          toast(err.message, "error");
        }
      });
    });
  };
  wireHost(host, refreshHost);
  void refreshHost(false);
}

export function invalidateSavedViews(scope) {
  if (scope) cache.delete(scope);
  else cache.clear();
}
