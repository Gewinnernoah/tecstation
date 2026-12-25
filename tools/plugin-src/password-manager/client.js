import { badge, confirmDialog, emptyState, esc, fmtDateTime, handleFormError, icon, openModal, singleFlight, timeAgo, toast, withBusy } from "/js/ui.js";
import { pageHeader } from "/js/views/shared.js";

let api = null;

function ensureStyles(host) {
  if (typeof document === "undefined" || document.querySelector('link[data-plugin-style="password-manager"]')) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = host.assetUrl("vault.css");
  link.dataset.pluginStyle = "password-manager";
  document.head.appendChild(link);
}

const REVEAL_AUTO_HIDE_MS = 45_000;
const CLIPBOARD_CLEAR_MS = 30_000;

const CATEGORIES = {
  external: { label: "Externes Programm", kind: "info" },
  subprogram: { label: "Unterprogramm", kind: "purple" },
  service: { label: "Dienst / API", kind: "ok" },
  network: { label: "Netzwerk / Gerät", kind: "warn" },
  other: { label: "Sonstiges", kind: "neutral" }
};

function categoryMeta(key) {
  return CATEGORIES[key] || CATEGORIES.other;
}

function categoryBadge(key) {
  const meta = categoryMeta(key);
  return badge(meta.label, meta.kind);
}

function safeUrl(value) {
  try {
    const url = new URL(String(value || ""));
    if (!["http:", "https:"].includes(url.protocol)) return "";
    url.username = "";
    url.password = "";
    return url.toString();
  } catch {
    return "";
  }
}

async function copyText(value, label) {
  try {
    if (!navigator.clipboard?.writeText) throw new Error("clipboard unavailable");
    await navigator.clipboard.writeText(String(value ?? ""));
    toast(`${label} kopiert`);
    return true;
  } catch {
    toast("Kopieren nicht möglich – bitte den Text manuell markieren.", "warn");
    return false;
  }
}

async function clearClipboardIfMatches(value) {
  try {
    if (!navigator.clipboard?.readText || !navigator.clipboard?.writeText) return;
    if (await navigator.clipboard.readText() === String(value ?? "")) await navigator.clipboard.writeText("");
  } catch {
    /* Clipboard read/write can be blocked by the browser; never fail the page. */
  }
}

function secondFactorFieldHtml(id) {
  return `<div class="field"><label for="${id}">Code oder Recovery-Code</label>
    <input class="input mono" id="${id}" inputmode="numeric" autocomplete="one-time-code" maxlength="20" placeholder="000000" /></div>`;
}

/**
 * The SPA session flag can lag behind after enabling 2FA in another tab or
 * dialog. When the server answers SECOND_FACTOR_REQUIRED, add the missing code
 * field to the open dialog instead of forcing a page reload.
 */
function ensureSecondFactorField(modal, id, anchorSelector, onSubmit) {
  let input = modal.querySelector(`#${id}`);
  if (!input) {
    const anchor = modal.querySelector(anchorSelector);
    if (!anchor?.parentNode) return null;
    const template = document.createElement("div");
    template.innerHTML = secondFactorFieldHtml(id).trim();
    const field = template.firstElementChild;
    anchor.parentNode.insertBefore(field, anchor);
    input = field.querySelector("input");
    input?.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        onSubmit?.();
      }
    });
  }
  return input;
}

function searchText(entry) {
  return [entry.name, entry.username, safeUrl(entry.url), entry.notes, categoryMeta(entry.category).label]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function entryHtml(entry, ctx) {
  const meta = categoryMeta(entry.category);
  const canManageEntry = Boolean(entry.can_manage);
  const url = safeUrl(entry.url);
  const note = String(entry.notes || "");
  const shortNote = note.length > 180 ? `${note.slice(0, 180)}…` : note;
  const lastReveal = entry.last_revealed_at
    ? `<span class="faint tiny" title="${esc(fmtDateTime(entry.last_revealed_at))}">${icon("clock", 12)} ${esc(timeAgo(entry.last_revealed_at))}${entry.last_revealed_by ? ` · ${esc(ctx.userName(entry.last_revealed_by))}` : ""}</span>`
    : `<span class="faint tiny">${icon("clock", 12)} noch nicht angezeigt</span>`;

  return `<div class="vault-entry">
    <div class="vault-entry-main">
      <div class="vault-entry-title">${icon("key", 16)}<span>${esc(entry.name)}</span>${categoryBadge(entry.category)}${entry.owned ? badge("Eigentümer", "ok") : !canManageEntry ? badge("Nur Lesen", "neutral") : ""}</div>
      <div class="vault-entry-meta">
        ${entry.username
          ? `<span class="row" style="gap:4px">${icon("users", 13)} ${esc(entry.username)}
              <button class="btn btn--ghost btn--sm btn--icon" data-vault-action="copy-user" data-copy="${esc(entry.username)}" title="Benutzername kopieren">${icon("copy", 13)}</button></span>`
          : `<span class="faint">Kein Benutzername</span>`}
        ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${icon("external", 13)} ${esc(url)}</a>` : ""}
      </div>
      ${entry.notes_locked
        ? `<div class="vault-entry-note faint">${icon("lock", 12)} Notizen gesperrt – zum Anzeigen entsperren</div>`
        : shortNote ? `<div class="vault-entry-note">${esc(shortNote)}</div>` : ""}
    </div>
    <div class="vault-entry-side">
      <div class="row" style="gap:6px">
        ${entry.has_password ? badge("Passwort gespeichert", "ok") : badge("Kein Passwort", "neutral")}
        ${entry.has_password ? `<button class="btn btn--sm btn--soft" data-vault-action="reveal" data-id="${esc(entry.id)}">${icon("eye", 14)} Anzeigen</button>` : ""}
      </div>
      <div class="vault-entry-actions">
        ${lastReveal}
        ${canManageEntry ? `<button class="btn btn--ghost btn--sm btn--icon" data-vault-action="edit" data-id="${esc(entry.id)}" title="Bearbeiten">${icon("edit", 14)}</button>
          <button class="btn btn--ghost btn--sm btn--icon" data-vault-action="delete" data-id="${esc(entry.id)}" title="Löschen">${icon("trash", 14)}</button>` : ""}
      </div>
    </div>
  </div>`;
}

function listHtml(entries, canCreate, ctx, query = "") {
  const term = query.trim().toLowerCase();
  const filtered = term ? entries.filter((entry) => searchText(entry).includes(term)) : entries;
  if (!filtered.length) {
    return emptyState({
      iconName: term ? "search" : "key",
      title: term ? "Keine Treffer" : "Noch keine Passwörter gespeichert",
      text: term
        ? "Versuchen Sie einen anderen Suchbegriff."
        : "Hinterlegen Sie Zugangsdaten für externe Programme, Unterprogramme, Dienste und Netzwerkgeräte.",
      action: !term && canCreate ? `<button class="btn btn--primary btn--sm" id="new-vault-empty">${icon("plus", 14)} Ersten Eintrag anlegen</button>` : ""
    });
  }
  return `<div class="vault-list">${filtered.map((entry) => entryHtml(entry, ctx)).join("")}</div>`;
}

function openEntryModal(entry, ctx) {
  const isNew = !entry;
  const notesLocked = Boolean(entry?.notes_locked);
  const selectedCategory = entry?.category || "external";
  const body = `<div class="form-grid">
    <div class="field span-2"><label for="vault-name">Name / Programm *</label>
      <input class="input" id="vault-name" maxlength="120" value="${esc(entry?.name || "")}" placeholder="z. B. Zeugnisprogramm, Schulverwaltung, NAS" /></div>
    <div class="field"><label for="vault-category">Kategorie</label>
      <select class="select" id="vault-category">${Object.entries(CATEGORIES).map(([key, meta]) => `<option value="${key}" ${selectedCategory === key ? "selected" : ""}>${esc(meta.label)}</option>`).join("")}</select></div>
    <div class="field"><label for="vault-username">Benutzername</label>
      <input class="input" id="vault-username" maxlength="200" autocomplete="off" value="${esc(entry?.username || "")}" /></div>
    <div class="field span-2"><label for="vault-password">Passwort / Token</label>
      <div class="row" style="gap:6px"><input class="input mono grow" id="vault-password" type="password" maxlength="4096" autocomplete="new-password" placeholder="${isNew ? "Passwort oder Token" : "Leer lassen, um das gespeicherte Passwort beizubehalten"}" />
        <button class="btn btn--soft" type="button" id="vault-password-toggle">Anzeigen</button></div>
      ${entry?.has_password ? `<label class="check mt-1"><input type="checkbox" id="vault-remove-password" /><span>Vorhandenes Passwort entfernen</span></label>` : ""}
      <div class="hint">${entry?.has_password ? "Ein neues Passwort ersetzt das bisherige. " : ""}Der Wert wird verschlüsselt gespeichert und nie in der Liste ausgeliefert.</div></div>
    <div class="field span-2"><label for="vault-url">URL / Anwendung</label>
      <input class="input" id="vault-url" type="url" maxlength="500" value="${esc(safeUrl(entry?.url || ""))}" placeholder="https://…" />
      <div class="hint">Keine Zugangsdaten in der URL speichern – dafür die Felder für Benutzername und Passwort verwenden.</div></div>
    <div class="field span-2"><label for="vault-notes">Notizen</label>
      <textarea class="input" id="vault-notes" rows="4" maxlength="4000" ${notesLocked ? "disabled" : ""} placeholder="${notesLocked ? "Notizen sind gesperrt – bitte zuerst den Passwortmanager entsperren." : "Installationshinweise, Ansprechpartner, Lizenznummer …"}">${notesLocked ? "" : esc(entry?.notes || "")}</textarea>
      <div class="hint">${notesLocked ? "Notizen werden nur im entsperrten Zustand entschlüsselt und bleiben beim Speichern unverändert." : "Notizen werden verschlüsselt gespeichert und nur entschlüsselt, solange der Passwortmanager entsperrt ist."}</div></div>
  </div>`;

  openModal({
    title: isNew ? "Passwort-Eintrag anlegen" : `Passwort-Eintrag · ${entry.name}`,
    size: "wide",
    body,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="vault-save">${icon("check", 15)} ${isNew ? "Eintrag anlegen" : "Änderungen speichern"}</button>`,
    onMount: (modal, close) => {
      const password = modal.querySelector("#vault-password");
      const toggle = modal.querySelector("#vault-password-toggle");
      toggle.addEventListener("click", () => {
        const show = password.type === "password";
        password.type = show ? "text" : "password";
        toggle.textContent = show ? "Verbergen" : "Anzeigen";
      });

      modal.querySelector("#vault-save").addEventListener("click", async (event) => {
        const name = modal.querySelector("#vault-name").value.trim();
        if (!name) {
          toast("Bitte einen Namen angeben.", "warn");
          modal.querySelector("#vault-name").focus();
          return;
        }
        const payload = {
          name,
          category: modal.querySelector("#vault-category").value,
          username: modal.querySelector("#vault-username").value.trim(),
          url: modal.querySelector("#vault-url").value.trim(),
          ...(isNew ? {} : { updated_at: entry.updated_at })
        };
        // A locked note field is empty and must not overwrite the stored notes.
        if (!notesLocked) payload.notes = modal.querySelector("#vault-notes").value.trim();
        const removePassword = modal.querySelector("#vault-remove-password");
        if (removePassword?.checked) payload.password = "";
        else if (password.value) payload.password = password.value;

        await withBusy(event.currentTarget, async () => {
          try {
            if (isNew) await api.post("/proxy/vault", payload);
            else await api.patch(`/proxy/vault/${entry.id}`, payload);
            toast(isNew ? "Passwort-Eintrag angelegt" : "Passwort-Eintrag gespeichert");
            close();
            ctx.refresh();
          } catch (err) {
            await handleFormError(err, { close, refresh: () => ctx.refresh() });
          }
        });
      });
    }
  });
}

function selectContents(element) {
  if (!element) return;
  try {
    element.focus();
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  } catch {
    /* selection is only a convenience */
  }
}

function requestReveal(entry, ctx) {
  const twoFactor = Boolean(ctx.user?.two_factor_enabled);
  return new Promise((resolve) => {
    let settled = false;
    let cancelled = false;
    openModal({
      title: `Zugriff bestätigen · ${entry.name}`,
      size: "narrow",
      body: `<div class="vault-reveal">
        <div class="faint tiny">Zugang für</div>
        <div class="vault-reveal-name">${esc(entry.name)}</div>
        <p class="muted small mt-2">${twoFactor
          ? "Bitte bestätigen Sie Ihr aktuelles Passwort. Ist das entsperrte Fenster nicht mehr offen, ist zusätzlich ein Code aus Ihrer Authenticator-App oder ein Recovery-Code erforderlich."
          : "Bitte bestätigen Sie Ihr aktuelles Passwort, um den gespeicherten Wert anzuzeigen."}</p>
        <div class="field"><label for="vault-reauth-password">Aktuelles Passwort</label>
          <input class="input" id="vault-reauth-password" type="password" maxlength="4096" autocomplete="current-password" /></div>
        ${twoFactor ? secondFactorFieldHtml("vault-reauth-code") : ""}
        <p class="danger-text small mt-1" id="vault-reauth-error" role="alert"></p>
        <div class="note note--warn mt-2">${icon("shield", 15)}<div>Die Bestätigung gilt nur für diese eine Anzeige. Jeder erfolgreiche Zugriff wird protokolliert.</div></div>
      </div>`,
      footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="vault-reauth-submit">${icon("lock", 15)} Anzeigen</button>`,
      onClose: () => {
        if (!settled) {
          cancelled = true;
          resolve(null);
        }
      },
      onMount: (modal, close) => {
        const input = modal.querySelector("#vault-reauth-password");
        const codeInput = modal.querySelector("#vault-reauth-code");
        const submit = modal.querySelector("#vault-reauth-submit");
        const error = modal.querySelector("#vault-reauth-error");
        const attempt = singleFlight(async () => {
          const password = input.value;
          // Read the field fresh: it may have been added after SECOND_FACTOR_REQUIRED.
          const code = modal.querySelector("#vault-reauth-code")?.value.trim() || "";
          error.textContent = "";
          if (!password) {
            error.textContent = "Bitte geben Sie Ihr aktuelles Passwort ein.";
            input.focus();
            return;
          }
          submit.disabled = true;
          try {
            const data = await api.post(`/proxy/vault/${entry.id}/reveal`, { password, ...(code ? { code } : {}) });
            if (cancelled) return;
            settled = true;
            close();
            resolve(data);
          } catch (err) {
            if (cancelled) return;
            if (err.code === "SECOND_FACTOR_REQUIRED") {
              const field = ensureSecondFactorField(modal, "vault-reauth-code", "#vault-reauth-error", attempt);
              error.textContent = err.message;
              field?.focus();
              return;
            }
            error.textContent = err.message;
            input.select();
          } finally {
            if (!settled && !cancelled) submit.disabled = false;
          }
        });
        submit.addEventListener("click", attempt);
        for (const field of [input, codeInput].filter(Boolean)) {
          field.addEventListener("keydown", (event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              attempt();
            }
          });
        }
        setTimeout(() => input.focus(), 60);
      }
    });
  });
}

function openVaultUnlock(ctx) {
  const twoFactor = Boolean(ctx.user?.two_factor_enabled);
  openModal({
    title: "Passwortmanager entsperren",
    size: "narrow",
    body: `<p class="muted small">Notizen werden nur im entsperrten Zustand entschlüsselt und durchsucht. Die Freigabe gilt für zwei Minuten und nur für diese Sitzung.</p>
      <div class="field"><label for="vault-unlock-password">Aktuelles Passwort</label>
        <input class="input" id="vault-unlock-password" type="password" maxlength="4096" autocomplete="current-password" /></div>
      ${twoFactor ? secondFactorFieldHtml("vault-unlock-code") : ""}
      <p class="danger-text small" id="vault-unlock-error" role="alert"></p>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="vault-unlock-submit">${icon("lock", 15)} Entsperren</button>`,
    onClose: () => ctx.refresh(),
    onMount: (modal, close) => {
      const password = modal.querySelector("#vault-unlock-password");
      const codeInput = modal.querySelector("#vault-unlock-code");
      const submit = modal.querySelector("#vault-unlock-submit");
      const error = modal.querySelector("#vault-unlock-error");
      const attempt = singleFlight(async () => {
        const value = password.value;
        // Read the field fresh: it may have been added after SECOND_FACTOR_REQUIRED.
        const code = modal.querySelector("#vault-unlock-code")?.value.trim() || "";
        error.textContent = "";
        if (!value) {
          error.textContent = "Bitte geben Sie Ihr aktuelles Passwort ein.";
          password.focus();
          return;
        }
        submit.disabled = true;
        try {
          await api.post("/proxy/vault/unlock", { password: value, ...(code ? { code } : {}) });
          toast("Notizen für zwei Minuten entsperrt");
          close();
        } catch (err) {
          if (err.code === "SECOND_FACTOR_REQUIRED") {
            const field = ensureSecondFactorField(modal, "vault-unlock-code", "#vault-unlock-error", attempt);
            error.textContent = err.message;
            field?.focus();
            return;
          }
          error.textContent = err.message;
          password.select();
        } finally {
          submit.disabled = false;
        }
      });
      submit.addEventListener("click", attempt);
      for (const field of [password, codeInput].filter(Boolean)) {
        field.addEventListener("keydown", (event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            attempt();
          }
        });
      }
      setTimeout(() => password.focus(), 60);
    }
  });
}

async function revealEntry(entry, ctx, onClosed) {
  const result = await requestReveal(entry, ctx);
  if (!result) return false;

  let autoHideTimer = null;
  let clipboardTimer = null;
  let copied = false;
  const clearCopied = () => {
    if (!copied) return;
    copied = false;
    void clearClipboardIfMatches(result.password);
  };

  openModal({
    title: `Passwort · ${entry.name}`,
    size: "narrow",
    body: `<div class="vault-reveal">
      <div class="faint tiny">Zugang für</div>
      <div class="vault-reveal-name">${esc(entry.name)}</div>
      <div class="vault-secret" id="vault-secret-value" tabindex="0"></div>
      <div class="note note--warn mt-2">${icon("shield", 15)}<div>Das Passwort wird nur für diese Anzeige entschlüsselt. Das Fenster schließt sich nach 45 Sekunden automatisch. Nach dem Kopieren wird die Zwischenablage nach 30 Sekunden geleert.</div></div>
    </div>`,
    footer: `<button class="btn" data-close>Schließen</button><button class="btn btn--primary" id="vault-copy-secret">${icon("copy", 15)} Kopieren</button>`,
    onClose: () => {
      clearTimeout(autoHideTimer);
      clearTimeout(clipboardTimer);
      clearCopied();
      onClosed?.();
      ctx.refresh();
    },
    onMount: (modal, close) => {
      const secret = modal.querySelector("#vault-secret-value");
      secret.textContent = result.password;
      autoHideTimer = setTimeout(close, REVEAL_AUTO_HIDE_MS);
      setTimeout(() => selectContents(secret), 60);
      modal.querySelector("#vault-copy-secret").addEventListener("click", async () => {
        if (!(await copyText(result.password, "Passwort"))) return;
        copied = true;
        clearTimeout(clipboardTimer);
        clipboardTimer = setTimeout(clearCopied, CLIPBOARD_CLEAR_MS);
      });
    }
  });
  return true;
}

export default function register(host) {
  api = {
    get: (path) => host.api.get(path),
    post: (path, body) => host.api.post(path, body),
    patch: (path, body) => host.api.patch(path, body),
    del: (path) => host.api.del(path)
  };
  ensureStyles(host);
  host.registerNav({ label: "Passwörter", icon: "key", path: "/plugins/password-manager" });
  host.registerPage({
    path: "/plugins/password-manager",
    title: "Passwortmanager",
    refreshOn: ["vault"],
    async load() {
      return api.get("/proxy/vault");
    },
    render(data, ctx) {
      const entries = data.entries || [];
      const canManage = ctx.has("passwords.manage");
      const withPassword = entries.filter((entry) => entry.has_password).length;
      const external = entries.filter((entry) => entry.category === "external").length;
      const subprograms = entries.filter((entry) => entry.category === "subprogram").length;

      return `<div class="page">
        ${pageHeader({
          title: "Passwortmanager",
          sub: "Zugangsdaten für Unterprogramme, externe Programme und Dienste – verschlüsselt, eigentümer- und kategorienbasiert freigegeben.",
          actions: canManage ? `<button class="btn btn--primary" id="new-vault">${icon("plus", 15)} Eintrag anlegen</button>` : ""
        })}

        <div class="widgets">
          <div class="card stat w-3"><div class="stat-label">Einträge</div><div class="stat-value">${entries.length}</div><div class="stat-foot">gespeicherte Zugänge</div></div>
          <div class="card stat w-3"><div class="stat-label">Externe Programme</div><div class="stat-value">${external}</div><div class="stat-foot">Anwendungen außerhalb von TEC Station</div></div>
          <div class="card stat w-3"><div class="stat-label">Unterprogramme</div><div class="stat-value">${subprograms}</div><div class="stat-foot">Module und Fachanwendungen</div></div>
          <div class="card stat w-3"><div class="stat-label">Mit Passwort</div><div class="stat-value">${withPassword}</div><div class="stat-foot">${entries.length - withPassword} ohne hinterlegtes Passwort</div></div>
        </div>

        <div class="card">
          <div class="card-head">${icon("key", 17)}<h3>Zugangsdaten</h3><span class="grow"></span>
            ${data.notes_unlocked
              ? badge("Notizen entsperrt", "ok")
              : `<button class="btn btn--soft btn--sm" id="vault-unlock">${icon("lock", 14)} Notizen entsperren</button>`}
            <input class="input vault-search" id="vault-search" type="search" placeholder="${data.notes_unlocked ? "Name, Benutzer, URL oder Notiz suchen …" : "Name, Benutzer oder URL suchen …"}" aria-label="Passwort-Einträge durchsuchen" />
          </div>
          <div class="card-body card-body--flush" id="vault-list">${listHtml(entries, canManage, ctx)}</div>
        </div>

        <div class="note">${icon("shield", 15)}<div><b>Sicher gespeichert.</b> Sie sehen eigene Einträge sowie Kategorien, für die Sie freigeschaltet sind. Jede Anzeige wird protokolliert, damit nachvollziehbar bleibt, wer wann Zugriff hatte.
          <details class="vault-details"><summary>Technische Details</summary><p>Passwörter, Notizen und TOTP-Seeds werden mit AES-256-GCM verschlüsselt. Jedes Chiffrat trägt eine Schlüssel-ID; Passwortwerte sind zusätzlich an Eintrag und Feld gebunden, damit sie nicht unbemerkt verschoben werden können. Notizen werden nur innerhalb einer kurzen, sitzungsgebundenen Entsperrung entschlüsselt und durchsucht; bei aktivem 2FA verlangt jede Entsperrung einen TOTP- oder Recovery-Code, eine Passwortanzeige verlangt ihn außerhalb des entsperrten Fensters. Ältere Werte werden beim Lesen schrittweise migriert. Der aktive Schlüssel liegt in <code>data/vault.key</code>, ältere Schlüssel im Schlüsselring unter <code>data/vault.keys/</code>; bei jeder Sicherung wird der aktive Schlüssel mitgesichert.</p></details></div></div>
      </div>`;
    },
    mount(root, data, ctx) {
      const entries = data.entries || [];
      const canManage = ctx.has("passwords.manage");
      let revealBusy = false;
      const search = root.querySelector("#vault-search");
      const list = root.querySelector("#vault-list");

      const updateList = () => {
        if (list) list.innerHTML = listHtml(entries, canManage, ctx, search?.value || "");
      };
      search?.addEventListener("input", updateList);
      root.querySelector("#vault-unlock")?.addEventListener("click", () => openVaultUnlock(ctx));

      const onClick = async (event) => {
        const button = event.target.closest("[data-vault-action]");
        if (button) {
          const entry = entries.find((item) => item.id === button.dataset.id);
          const action = button.dataset.vaultAction;
          if (action === "copy-user") {
            await copyText(button.dataset.copy || "", "Benutzername");
            return;
          }
          if (!entry) return;
          if (action === "reveal") {
            if (revealBusy) return;
            revealBusy = true;
            button.disabled = true;
            try {
              const opened = await revealEntry(entry, ctx, () => {
                revealBusy = false;
              });
              if (!opened) revealBusy = false;
            } catch {
              revealBusy = false;
            } finally {
              button.disabled = false;
            }
            return;
          }
          if (action === "edit" && entry.can_manage) {
            openEntryModal(entry, ctx);
            return;
          }
          if (action === "delete" && entry.can_manage) {
            const confirmed = await confirmDialog({
              title: "Passwort-Eintrag löschen?",
              text: `„${entry.name}“ wird dauerhaft entfernt. Diese Aktion kann nicht rückgängig gemacht werden.`,
              confirmLabel: "Eintrag löschen",
              danger: true
            });
            if (!confirmed) return;
            try {
              await api.del(`/proxy/vault/${entry.id}`);
              toast("Passwort-Eintrag gelöscht");
              ctx.refresh();
            } catch (err) {
              toast(err.message, "error");
            }
          }
          return;
        }

        if (event.target.closest("#new-vault") || event.target.closest("#new-vault-empty")) {
          if (canManage) openEntryModal(null, ctx);
        }
      };

      root.addEventListener("click", onClick);
      return () => root.removeEventListener("click", onClick);
    }
  });
}
