import { api } from "../api.js";
import { page } from "../router.js";
import { avatar, badge, clampPasswordMinLength, confirmDialog, esc, fmtDateTime, icon, openModal, passwordPolicyHint, timeAgo, toast, withBusy } from "../ui.js";
import { pageHeader } from "./shared.js";
import { loadPluginsTab, mountPluginsPanel, renderPluginsPanel } from "./plugin-panel.js";
import { logoPath, logoUrl, normalizeHexColor } from "../../../shared/branding.js";
import { LOGIN_FEATURE_ICONS, LOGIN_FEATURE_ICON_LABELS, LOGIN_LAYOUTS } from "../../../shared/login-page.js";

const AUDIT_ACTIONS = { "loan.extended": "Ausleihe verlängert", "loan.return_requested": "Teilrückgabe gemeldet", "loan.item_confirmed": "Teilrückgabe bestätigt", "loan.series_created": "Serienbuchung erstellt", "loan.series_cancelled": "Serienbuchung storniert", "maintenance.created": "Wartungsaufgabe erstellt", "maintenance.updated": "Wartungsaufgabe geändert", "maintenance.completed": "Wartungsaufgabe abgeschlossen", "maintenance.deleted": "Wartungsaufgabe gelöscht", "user.avatar_updated": "Profilbild aktualisiert", "user.avatar_removed": "Profilbild entfernt", "user.profile_updated": "Profil aktualisiert", "plugin.installed": "Erweiterung installiert", "plugin.removed": "Erweiterung entfernt", "plugin.failed": "Erweiterung abgelehnt", "plugin.failed_cleared": "Fehlerliste geleert", "plugin.rescan": "Plugin-Ordner geprüft", "auth.login": "Anmeldung", "auth.logout": "Abmeldung", "setup.completed": "Einrichtung abgeschlossen", "vault.created": "Passwort-Eintrag erstellt", "vault.updated": "Passwort-Eintrag geändert", "vault.deleted": "Passwort-Eintrag gelöscht", "vault.revealed": "Passwort angezeigt", "vault.reauth_failed": "Passwortbestätigung fehlgeschlagen", "loan.issued": "Ausleihe ausgegeben", "loan.returned": "Ausleihe zurückgegeben", "loan.created": "Ausleihe erstellt", "loan.updated": "Ausleihe aktualisiert", "loan.cancelled": "Ausleihe storniert", "item.created": "Gerät erstellt", "item.relocated": "Gerät umgelagert", "item.updated": "Gerät aktualisiert", "item.deleted": "Gerät gelöscht", "ticket.created": "Ticket erstellt", "ticket.updated": "Ticket aktualisiert", "print.approved": "Druck genehmigt", "print.created": "Druck erstellt", "print.failed": "Druck fehlgeschlagen", "print.completed": "Druck abgeschlossen", "settings.updated": "Einstellungen aktualisiert", "settings.logo_uploaded": "Logo hochgeladen", "permission_preset.created": "Berechtigungsgruppe erstellt", "permission_preset.updated": "Berechtigungsgruppe bearbeitet", "permission_preset.deleted": "Berechtigungsgruppe gelöscht", "role_permissions.updated": "Rollenrechte geändert", "user.created": "Benutzer erstellt", "user.updated": "Benutzer aktualisiert", "user.password_reset": "Passwort zurückgesetzt", "import.completed": "Import abgeschlossen", "import.undone": "Import rückgängig gemacht", "auth.login_failed": "Anmeldung fehlgeschlagen", "auth.password_changed": "Passwort geändert", "auth.passkey_added": "Fingerabdruck hinzugefügt", "auth.passkey_removed": "Fingerabdruck entfernt", "auth.session_revoked": "Sitzung beendet", "session.revoked": "Sitzung beendet", "user.deactivated": "Benutzer deaktiviert", "user.personal_data_exported": "Persönliche Daten exportiert", "user.anonymized": "Benutzer anonymisiert", "user.deleted": "Benutzer gelöscht", "user.unlocked": "Benutzer entsperrt", "loan.requested": "Ausleihe angefragt", "loan.approved": "Ausleihe genehmigt", "loan.rejected": "Ausleihe abgelehnt", "item.status_changed": "Gerätestatus geändert", "item.charged": "Gerät geladen", "ticket.commented": "Ticket kommentiert", "ticket.category_created": "Ticket-Kategorie erstellt", "ticket.category_updated": "Ticket-Kategorie geändert", "print.started": "Druck gestartet", "print.rejected": "Druck abgelehnt", "room.created": "Raum erstellt", "room.updated": "Raum aktualisiert", "room.archived": "Raum archiviert", "room.deleted": "Raum gelöscht", "repair.created": "Reparatur erstellt", "repair.updated": "Reparatur aktualisiert", "storage.created": "Lagerort erstellt", "storage.updated": "Lagerort aktualisiert", "storage.deleted": "Lagerort gelöscht", "kit.created": "Geräteset erstellt", "kit.updated": "Geräteset aktualisiert", "kit.deleted": "Geräteset gelöscht", "consumable.created": "Verbrauchsmaterial erstellt", "consumable.updated": "Verbrauchsmaterial geändert", "consumable.adjusted": "Bestand angepasst", "outage.created": "Ausfall gemeldet", "outage.closed": "Ausfall behoben", "outage.updated": "Ausfall aktualisiert", "facilities.plan_removed": "Gebäudeplan entfernt", "facilities.plan_uploaded": "Gebäudeplan hochgeladen", "network.probe_manual": "Netzwerkmessung manuell", "audit.started": "Inventur gestartet", "audit.finished": "Inventur abgeschlossen", "backup.created": "Sicherung erstellt", "backup.external_drill": "Externe Sicherung geprüft", "backup.external_downloaded": "Externe Sicherung heruntergeladen", "notifications.tested": "Testbenachrichtigung gesendet", "notifications.retried": "Benachrichtigung erneut gesendet", "demo.loaded": "Demodaten geladen", "demo.purged": "Demodaten entfernt", "event.created": "Veranstaltung erstellt", "event.updated": "Veranstaltung aktualisiert", "event.deleted": "Veranstaltung gelöscht", "event.task_created": "Veranstaltungsaufgabe erstellt", "event.task_updated": "Veranstaltungsaufgabe aktualisiert", "settings.reset": "Einstellungen zurückgesetzt", "vault.unlocked": "Passwortmanager entsperrt", "vault.second_factor_failed": "Zweite Bestätigung fehlgeschlagen", "kb.created": "Hilfeartikel erstellt", "kb.updated": "Hilfeartikel geändert", "kb.deleted": "Hilfeartikel gelöscht", "event.equipment_added": "Technik hinzugefügt", "event.schedule_added": "Zeitplan ergänzt", "event.technik_reserved": "Technik reserviert", "event.template_created": "Vorlage erstellt", "event.template_deleted": "Vorlage gelöscht", "filament.created": "Filament erstellt", "filament.refilled": "Filament aufgefüllt", "filament.updated": "Filament aktualisiert", "item.photo": "Gerätefoto geändert", "printer.created": "Drucker erstellt", "printer.token_rotated": "Drucker-Token erneuert", "task.deleted": "Aufgabe gelöscht", "task.project_created": "Projekt erstellt", "task.project_deleted": "Projekt gelöscht", "user.passkey_removed": "Fingerabdruck entfernt" };
const ENTITY_LABELS = { maintenance: "Wartungsaufgabe", plugin: "Erweiterung", item: "Gerät", loan: "Ausleihe", ticket: "Ticket", print: "Druck", user: "Benutzer", permission_preset: "Berechtigungsgruppe", role: "Rolle", settings: "Einstellungen", room: "Raum", event: "Veranstaltung", article: "Artikel", auth: "Anmeldung", vault: "Passwortmanager", system: "System", backup: "Sicherung", consumable: "Verbrauchsmaterial", demo: "Demodaten", facilities: "Gebäudepläne", filament: "Filament", kb: "Hilfeartikel", kit: "Geräteset", network: "Netzwerk", outage: "Ausfall", printer: "Drucker", repair: "Reparatur", session: "Sitzung", setup: "Einrichtung", storage: "Lagerort", task: "Aufgabe", audit: "Inventur", event_template: "Veranstaltungsvorlage", task_project: "Projekt", ticket_category: "Ticket-Kategorie" };
const LOGIN_METHODS = { password: "Passwort", passkey: "Fingerabdruck", "2fa": "Sicherheitscode" };
const LOGIN_REASONS = { "unknown user": "Unbekannter Benutzer", inactive: "Konto deaktiviert", locked: "Gesperrt", "wrong password": "Falsches Passwort", "invalid code": "Ungültiger Code" };
function detailText(value) {
  if (!value)
    return "";
  if (typeof value === "string")
    return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}
function rolePermissions(meta, role) {
  return (meta.roles && meta.roles[role]) || [];
}

function roleSuggestions(meta, role) {
  return (meta.role_suggestions && meta.role_suggestions[role]) || [];
}

function permissionEditor(meta, user, options = {}) {
  const presetMode = Boolean(options.presetMode);
  const roleMode = Boolean(options.roleMode);
  const roleKey = options.roleKey || user?.role || "";
  const roleBase = new Set(options.rolePermissions !== undefined ? options.rolePermissions : roleKey ? rolePermissions(meta, roleKey) : []);
  const presetBase = new Set(options.presetPermissions || []);
  const own = new Set(user?.permissions || []);
  const denied = new Set(presetMode || roleMode ? [] : user?.denied_permissions || []);
  const effective = new Set();
  if (roleMode) {
    for (const key of roleBase) effective.add(key);
  } else if (presetMode) {
    for (const key of own) effective.add(key);
  } else {
    for (const key of [...roleBase, ...presetBase, ...own]) if (!denied.has(key)) effective.add(key);
  }
  const suffix = presetMode || roleMode ? "ausgewählt" : "zusätzlich ausgewählt";
  const groupsHtml = (meta.permission_groups || []).map((group) => {
    const selected = group.permissions.filter((key) => effective.has(key)).length;
    const deniedCount = group.permissions.filter((key) => denied.has(key)).length;
    const open = options.openAll || roleMode || selected > 0 || deniedCount > 0;
    return `<details class="perm-group ${open ? "has-selection" : ""}" data-perm-group ${open ? "open" : ""}>
      <summary class="perm-group-summary">
        <span class="perm-group-caret">${icon("chevron-right", 16)}</span>
        <span class="perm-group-title">${esc(group.label)}</span>
        <span class="perm-group-meta"><span class="perm-group-count" data-perm-count>${selected} von ${group.permissions.length} ${suffix}</span>${presetMode || roleMode ? "" : `<span class="perm-group-denied" data-deny-count ${deniedCount ? "" : "hidden"}>${deniedCount} verweigert</span>`}</span>
      </summary>
      <div class="perm-group-body">
        ${group.permissions.map((key) => {
          const inRole = !presetMode && (roleMode || roleBase.has(key));
          const inPreset = !presetMode && !roleMode && presetBase.has(key);
          const isExtra = !presetMode && !roleMode && own.has(key) && !roleBase.has(key) && !presetBase.has(key);
          const checked = effective.has(key);
          const origin = roleMode || presetMode ? "" : inRole ? "Rolle" : inPreset ? "Gruppe" : isExtra ? "eigenes Recht" : "";
          return `<div class="perm-row">
              <input type="checkbox" id="perm-${esc(key)}" data-perm="${esc(key)}" ${!presetMode && !roleMode && (inRole || inPreset) ? `data-base="1"` : ""} ${!presetMode && !roleMode && own.has(key) ? `data-own="1"` : ""} ${checked ? "checked" : ""} />
              <label class="grow" for="perm-${esc(key)}"><b class="small">${esc(meta.permission_labels?.[key] || key)}</b><div class="faint tiny mono">${esc(key)}${origin ? ` · ${esc(origin)}` : ""}</div></label>
              ${presetMode || roleMode ? "" : `<label class="check tiny" title="Für diese Person ausdrücklich verweigern – auch bei Gruppen- oder Rollenrecht"><input type="checkbox" data-deny="${esc(key)}" ${denied.has(key) ? "checked" : ""} /><span>verweigern</span></label>`}
            </div>`;
        }).join("")}
      </div>
    </details>`;
  }).join("");
  const hint = presetMode
    ? "Alle Rechte der Vorlage werden angezeigt. Mitglieder der Gruppe erhalten die angehakten Rechte automatisch."
    : roleMode
      ? "Alle Berechtigungen werden angezeigt. Vorausgewählt sind die Rechte dieser Rolle; Änderungen gelten sofort für alle Personen mit dieser Rolle."
      : "Alle Berechtigungen werden angezeigt. Rechte aus Rolle und Gruppen sind vorausgewählt. Ein Häkchen entfernen verweigert das Recht für diese Person, auch wenn es eine Gruppe oder die Rolle gewährt.";
  return `<div class="perm-toolbar" data-perm-mode="${roleMode ? "role" : presetMode ? "preset" : "user"}">
      <span class="hint">${hint}</span>
      <div class="perm-toolbar-actions">
        <button type="button" class="btn btn--sm btn--ghost" data-perm-expand-all>Alle ausklappen</button>
        <button type="button" class="btn btn--sm btn--ghost" data-perm-collapse-all>Alle einklappen</button>
      </div>
    </div>${groupsHtml}`;
}

function permissionMode(root) {
  return root.querySelector("[data-perm-mode]")?.getAttribute("data-perm-mode") || "user";
}

function refreshPermissionGroups(root) {
  const mode = permissionMode(root);
  const suffix = mode === "preset" || mode === "role" ? "ausgewählt" : "zusätzlich ausgewählt";
  root.querySelectorAll("[data-perm-group]").forEach((group) => {
    const boxes = [...group.querySelectorAll("[data-perm]")];
    const deniedBoxes = [...group.querySelectorAll("[data-deny]")];
    const selected = boxes.filter((box) => box.checked).length;
    const deniedCount = deniedBoxes.filter((box) => box.checked).length;
    const countEl = group.querySelector("[data-perm-count]");
    if (countEl) countEl.textContent = `${selected} von ${boxes.length} ${suffix}`;
    const deniedEl = group.querySelector("[data-deny-count]");
    if (deniedEl) {
      deniedEl.textContent = `${deniedCount} verweigert`;
      deniedEl.hidden = deniedCount === 0;
    }
    group.classList.toggle("has-selection", selected > 0 || deniedCount > 0);
  });
}
function wirePermissionGroups(root) {
  refreshPermissionGroups(root);
  if (!root.dataset.permGroupsWired) {
    root.dataset.permGroupsWired = "1";
    root.addEventListener("change", (event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      const mode = permissionMode(root);
      if (mode === "user" && target.matches("[data-perm]")) {
        const deny = root.querySelector(`[data-deny="${CSS.escape(target.getAttribute("data-perm") || "")}"]`);
        if (deny instanceof HTMLInputElement) {
          if (target.getAttribute("data-base") === "1" && !target.checked) deny.checked = true;
          else if (target.checked) deny.checked = false;
        }
      }
      if (mode === "user" && target.matches("[data-deny]")) {
        const key = target.getAttribute("data-deny") || "";
        const perm = root.querySelector(`[data-perm="${CSS.escape(key)}"]`);
        if (perm instanceof HTMLInputElement) perm.checked = !target.checked;
      }
      refreshPermissionGroups(root);
    });
  }
  root.querySelectorAll("[data-perm-expand-all]").forEach((button) => {
    if (button.dataset.wired) return;
    button.dataset.wired = "1";
    button.addEventListener("click", () => {
      const scope = button.closest("[data-perm-scope]") || button.closest(".modal-body") || button.closest(".user-manage") || root;
      scope.querySelectorAll("[data-perm-group]").forEach((group) => { group.open = true; });
    });
  });
  root.querySelectorAll("[data-perm-collapse-all]").forEach((button) => {
    if (button.dataset.wired) return;
    button.dataset.wired = "1";
    button.addEventListener("click", () => {
      const scope = button.closest("[data-perm-scope]") || button.closest(".modal-body") || button.closest(".user-manage") || root;
      scope.querySelectorAll("[data-perm-group]").forEach((group) => { group.open = false; });
    });
  });
}
function userPresetIds(user) {
  const ids = Array.isArray(user?.permission_preset_ids) && user.permission_preset_ids.length
    ? user.permission_preset_ids
    : user?.permission_preset_id
      ? [user.permission_preset_id]
      : [];
  return [...new Set(ids.map((id) => String(id)).filter(Boolean))];
}
function userPresetNames(user) {
  if (Array.isArray(user?.permission_preset_names) && user.permission_preset_names.length) {
    return user.permission_preset_names.map((name) => String(name)).filter(Boolean);
  }
  return user?.permission_preset_name ? [String(user.permission_preset_name)] : [];
}
function presetPermissionsFor(presets, presetIds) {
  const wanted = new Set(presetIds || []);
  return [...new Set((presets || []).filter((preset) => wanted.has(preset.id)).flatMap((preset) => preset.permissions || []))];
}
function presetOptionsHtml(presets, selectedIds = []) {
  const selected = new Set(selectedIds || []);
  const options = (presets || []).map((preset) => `<label class="check"><input type="checkbox" data-user-preset value="${esc(preset.id)}" ${selected.has(preset.id) ? "checked" : ""} /><span><b>${esc(preset.name)}</b> <span class="faint tiny">· ${(preset.permissions || []).length} Rechte${preset.builtin ? " (Standard)" : ""}</span></span></label>`).join("");
  return options || `<span class="faint small">Keine Vorlagen vorhanden.</span>`;
}
function permissionPresetSelect(presets, selectedIds = []) {
  return `<div class="field span-all" data-user-presets><label>Berechtigungsgruppen (Vorlagen)</label>
    <div class="col" data-preset-options style="gap:6px">${presetOptionsHtml(presets, selectedIds)}</div>
    <div class="hint">Mehrere Gruppen sind möglich. Die Rechte aller gewählten Gruppen werden zusammengeführt; Änderungen an einer Vorlage gelten sofort für alle Mitglieder.</div>
    <div class="hint preset-info" id="user-preset-info"></div></div>`;
}
function selectedUserPresetIds(root) {
  return [...root.querySelectorAll("[data-user-preset]:checked")].map((box) => String(box.value || "")).filter(Boolean);
}
function renderPresetInfo(modal, presets, meta) {
  const info = modal.querySelector("#user-preset-info");
  if (!info) return;
  const ids = selectedUserPresetIds(modal);
  const chosen = (presets || []).filter((entry) => ids.includes(entry.id));
  if (!chosen.length) {
    info.innerHTML = `<span class="faint">Ohne Gruppe gelten nur die Rollen-Voreinstellungen und die zusätzlich angehakten Rechte.</span>`;
    return;
  }
  const combined = presetPermissionsFor(presets, ids);
  const labels = combined.map((key) => meta?.permission_labels?.[key] || key).join(" · ");
  const names = chosen.map((entry) => `<b>${esc(entry.name)}</b>`).join(" + ");
  info.innerHTML = `${names} gewährt automatisch ${combined.length} Recht(e)${labels ? `: ${esc(labels)}` : ""}`;
}
function wireUserPresetInputs(root, presets, meta) {
  root.querySelectorAll("[data-user-preset]").forEach((box) => {
    if (box.dataset.presetWired) return;
    box.dataset.presetWired = "1";
    box.addEventListener("change", () => {
      renderPresetInfo(root, presets, meta);
      refreshUserPermissionGrid(root, meta, presets);
    });
  });
}
function collectPermissions(modal) {
  const mode = permissionMode(modal);
  const checked = [...modal.querySelectorAll("[data-perm]:checked")];
  const permissions = checked
    .filter((box) => (mode === "user" ? box.getAttribute("data-base") !== "1" || box.getAttribute("data-own") === "1" : true))
    .map((box) => box.getAttribute("data-perm"));
  const denied_permissions = mode === "user"
    ? [...modal.querySelectorAll("[data-deny]:checked")].map((box) => box.getAttribute("data-deny"))
    : [];
  return { permissions, denied_permissions };
}
const NEW_USER_STEPS = [
  { key: "person", label: "Person" },
  { key: "access", label: "Zugang & Profil" },
  { key: "permissions", label: "Berechtigungen" },
  { key: "review", label: "Übersicht" }
];

function validateNewUserPerson(values) {
  const username = String(values?.username || "").trim();
  if (!username) return "Bitte einen Benutzernamen eingeben.";
  if (!/^[a-zA-Z0-9._-]{3,40}$/.test(username)) return "Der Benutzername muss 3–40 Zeichen lang sein (Buchstaben, Ziffern, . _ -).";
  if (!String(values?.display_name || "").trim()) return "Bitte einen Anzeigenamen eingeben.";
  return null;
}

function validateNewUserAccess(values) {
  const password = String(values?.password || "");
  const min = clampPasswordMinLength(values?.minLength);
  if (password.length < min) return `Das Passwort muss mindestens ${min} Zeichen lang sein.`;
  if (!/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) return "Das Passwort muss Buchstaben und mindestens eine Ziffer enthalten.";
  if (/^(password|123456|qwertz|schule)/i.test(password)) return "Das Passwort ist zu leicht zu erraten.";
  return null;
}

function roleSuggestionsBoxHtml(meta, role) {
  const suggestions = roleSuggestions(meta, role);
  if (!suggestions.length) return "";
  const label = meta.role_labels?.[role] || role;
  return `<div class="role-suggestions">
    <div class="row between row--wrap" style="gap:8px;align-items:center">
      <div><b class="small">Vorgeschlagene Erweiterungen für ${esc(label)}</b><div class="faint tiny">Passende Zusatzrechte (z. B. Erweiterungen wie 3D-Druck). Einzelne übernehmen oder alle vormerken.</div></div>
      <button type="button" class="btn btn--sm btn--ghost" data-suggest-all>Alle vormerken</button>
    </div>
    <div class="tags mt-1">${suggestions.map((key) => `<button type="button" class="chip chip--button" data-suggest-perm="${esc(key)}">${icon("plus", 11)} ${esc(meta.permission_labels?.[key] || key)}</button>`).join("")}</div>
  </div>`;
}

function renderUserRoleSuggestions(root, meta) {
  const box = root.querySelector("#user-role-suggestions");
  if (!box) return;
  const role = root.querySelector("#user-role")?.value || "";
  box.innerHTML = role && role !== "admin" ? roleSuggestionsBoxHtml(meta, role) : "";
}

function refreshUserPermissionGrid(root, meta, presets, options = {}) {
  const grid = root.querySelector(".perm-grid");
  if (!grid) return;
  let extras = [];
  let denied = [];
  if (!options.reset) {
    extras = [...root.querySelectorAll("[data-perm]:checked")]
      .filter((box) => box.getAttribute("data-base") !== "1" || box.getAttribute("data-own") === "1")
      .map((box) => box.getAttribute("data-perm") || "")
      .filter(Boolean);
    denied = [...root.querySelectorAll("[data-deny]:checked")].map((box) => box.getAttribute("data-deny") || "").filter(Boolean);
  }
  const role = root.querySelector("#user-role")?.value || "";
  const presetIds = selectedUserPresetIds(root);
  if (options.autoSuggest) {
    for (const key of roleSuggestions(meta, role)) if (!extras.includes(key)) extras.push(key);
  }
  grid.innerHTML = permissionEditor(meta, { permissions: extras, denied_permissions: denied }, {
    roleKey: role,
    rolePermissions: rolePermissions(meta, role),
    presetPermissions: presetPermissionsFor(presets, presetIds),
    openAll: true
  });
  wirePermissionGroups(root);
}

function wirePermissionControls(root, presets, meta, ctx, options = {}) {
  wirePermissionGroups(root);
  wireUserPresetInputs(root, presets, meta);
  root.querySelector("#user-role")?.addEventListener("change", () => {
    renderUserRoleSuggestions(root, meta);
    refreshUserPermissionGrid(root, meta, presets, { autoSuggest: Boolean(options.autoSuggestOnRoleChange) });
  });
  renderPresetInfo(root, presets, meta);
  renderUserRoleSuggestions(root, meta);
  if (!root.dataset.permSuggestWired) {
    root.dataset.permSuggestWired = "1";
    root.addEventListener("click", (event) => {
      const button = event.target instanceof Element ? event.target.closest("[data-suggest-perm], [data-suggest-all]") : null;
      if (!button) return;
      const scope = button.closest("[data-perm-scope]") || root;
      const keys = button.hasAttribute("data-suggest-all")
        ? [...button.closest(".role-suggestions")?.querySelectorAll("[data-suggest-perm]") || []].map((entry) => entry.getAttribute("data-suggest-perm") || "")
        : [button.getAttribute("data-suggest-perm") || ""];
      for (const key of keys.filter(Boolean)) {
        const box = scope.querySelector(`[data-perm="${CSS.escape(key)}"]`);
        if (box instanceof HTMLInputElement && !box.checked) {
          box.checked = true;
          box.dispatchEvent(new Event("change", { bubbles: true }));
        }
      }
    });
  }
  root.querySelector("#save-permission-preset")?.addEventListener("click", () => {
    const permissions = collectPermissions(root).permissions;
    if (!permissions.length) {
      toast("Bitte zuerst mindestens eine Berechtigung auswählen.", "warn");
      return;
    }
    openModal({
      title: "Berechtigungsgruppe als Vorlage speichern",
      size: "narrow",
      body: `<div class="field"><label>Name der Vorlage *</label><input class="input" id="preset-name" placeholder="z. B. Medien-Scouts" /></div>
        <div class="field mt-1"><label>Beschreibung</label><textarea class="textarea" id="preset-description" placeholder="Wofür ist diese Gruppe gedacht?"></textarea></div>
        <div class="hint">Die neue Gruppe wird direkt für diesen Benutzer ausgewählt. Die angehakten Rechte bleiben zusätzlich als eigene Rechte gespeichert.</div>`,
      footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="preset-save">Vorlage speichern</button>`,
      onMount: (presetModal, presetClose) => {
        presetModal.querySelector("#preset-save").addEventListener("click", async () => {
          const name = presetModal.querySelector("#preset-name").value.trim();
          if (name.length < 2) {
            toast("Bitte einen Namen für die Vorlage eingeben.", "warn");
            return;
          }
          try {
            const result = await api.post("/api/admin/permission-presets", { name, description: presetModal.querySelector("#preset-description").value.trim(), permissions });
            const created = result?.preset;
            const picker = root.querySelector("[data-preset-options]");
            if (created) {
              presets.push(created);
              if (picker) {
                picker.innerHTML = presetOptionsHtml(presets, [...new Set([...selectedUserPresetIds(root), created.id])]);
                wireUserPresetInputs(root, presets, meta);
              }
              renderPresetInfo(root, presets, meta);
              refreshUserPermissionGrid(root, meta, presets);
            }
            toast(picker ? "Vorlage gespeichert und als Gruppe ausgewählt" : "Berechtigungsvorlage gespeichert");
            presetClose();
            ctx.refresh();
          } catch (err) {
            toast(err.message, "error");
          }
        });
      }
    });
  });
}

function openNewUserWizard(meta, ctx, presets = []) {
  const minPassword = clampPasswordMinLength(ctx.me?.security?.password_min_length);
  const defaultRole = meta.role_labels?.teacher ? "teacher" : Object.keys(meta.role_labels || {})[0] || "teacher";
  const roleOptions = Object.entries(meta.role_labels || {}).map(([key, label]) => `<option value="${key}" ${key === defaultRole ? "selected" : ""}>${esc(label)}</option>`).join("");
  openModal({
    title: "Benutzer hinzufügen",
    size: "wide",
    body: `<div class="user-wizard" id="user-wizard">
      <div class="wizard-steps" id="user-wizard-steps" aria-label="Schritte"></div>
      <div class="wizard-head"><b id="user-wizard-progress">Schritt 1 von 4</b><span class="faint tiny">Führen Sie die Schritte der Reihe nach aus.</span></div>
      <p class="sr-only" id="user-wizard-live" aria-live="polite"></p>
      <form id="user-form" novalidate>
        <section class="wizard-pane" data-user-step="0">
          <div class="wizard-intro"><div class="wizard-intro-icon">${icon("users", 22)}</div><div><h4>Person festlegen</h4><p>Wer soll Zugang zu TEC Station erhalten? Benutzername und Anzeigename sind Pflichtfelder.</p></div></div>
          <div class="auth-error hidden mb-2" data-wizard-error role="alert"></div>
          <div class="form-grid">
            <div class="field"><label for="user-username">Benutzername *</label><input class="input" id="user-username" autocomplete="off" placeholder="z. B. m.mustermann" /><div class="hint">3–40 Zeichen: Buchstaben, Ziffern, Punkt, Unterstrich oder Bindestrich. Mit dem Benutzernamen wird sich angemeldet.</div></div>
            <div class="field"><label for="user-name">Anzeigename *</label><input class="input" id="user-name" placeholder="z. B. Max Mustermann" autocomplete="off" /><div class="hint">Dieser Name erscheint in Ausleihen, Tickets und Listen.</div></div>
            <div class="field span-all"><label for="user-email">E-Mail</label><input class="input" type="email" id="user-email" placeholder="optional" autocomplete="off" /></div>
          </div>
        </section>
        <section class="wizard-pane" data-user-step="1" hidden>
          <div class="wizard-intro"><div class="wizard-intro-icon">${icon("shield", 22)}</div><div><h4>Rolle und Zugang festlegen</h4><p>Wählen Sie die Rolle und setzen Sie das erste Passwort. Weitere Angaben sind optional.</p></div></div>
          <div class="auth-error hidden mb-2" data-wizard-error role="alert"></div>
          <div class="form-grid">
            <div class="field"><label for="user-role">Rolle</label><select class="select" id="user-role">${roleOptions}</select><div class="hint">Die Rolle bestimmt die Grundberechtigungen.</div></div>
            <div class="field"><label for="user-password">Initiales Passwort *</label><input class="input" id="user-password" type="text" autocomplete="new-password" placeholder="${esc(passwordPolicyHint(minPassword))}" /><div class="hint">Der Benutzer muss das Passwort bei der ersten Anmeldung ändern.</div></div>
            <div class="field"><label for="user-subject">Fach</label><input class="input" id="user-subject" autocomplete="off" /></div>
            <div class="field"><label for="user-class">Klasse / Kurs</label><input class="input" id="user-class" autocomplete="off" /></div>
            <div class="field"><label for="user-card">Ausweiskarte (NFC/Barcode)</label><input class="input mono" id="user-card" placeholder="z. B. STU-1001" autocomplete="off" /><div class="hint">Mit dieser Kartennummer funktioniert der Schnell-Scan am Ausleihkiosk.</div></div>
            <div class="field"><label for="user-idle">Abweichender Leerlauf-Timeout (Minuten)</label><input class="input" type="number" min="0" id="user-idle" placeholder="globale Einstellung verwenden" /></div>
            <div class="field span-all"><label class="check"><input type="checkbox" id="user-exempt" /><span><b>Von automatischer Abmeldung ausnehmen</b><small>Nur für dauerhaft betreute Stationen verwenden.</small></span></label></div>
          </div>
        </section>
        <section class="wizard-pane" data-user-step="2" hidden>
          <div class="wizard-intro"><div class="wizard-intro-icon">${icon("key", 22)}</div><div><h4>Berechtigungen ergänzen</h4><p>Wählen Sie optional eine oder mehrere Berechtigungsgruppen. Deren Rechte gelten automatisch für alle Mitglieder; zusätzliche Rechte oder Verbote legen Sie unten fest.</p></div></div>
          <div class="hint mb-2">Alle Rechte werden angezeigt. Rechte der gewählten Rolle sind vorausgewählt; passende Erweiterungen (z. B. 3D-Druck) werden vorgeschlagen. Einzelne Rechte können auch gegen Gruppen entzogen werden.</div>
          ${permissionPresetSelect(presets)}
          <div id="user-role-suggestions">${roleSuggestionsBoxHtml(meta, defaultRole)}</div>
          <div class="row mb-2" style="gap:8px;flex-wrap:wrap"><button type="button" class="btn btn--sm btn--ghost" id="save-permission-preset">Auswahl als Vorlage speichern</button></div>
          <div class="perm-grid">${permissionEditor(meta, { permissions: roleSuggestions(meta, defaultRole) }, { roleKey: defaultRole, rolePermissions: rolePermissions(meta, defaultRole), openAll: true })}</div>
        </section>
        <section class="wizard-pane" data-user-step="3" hidden>
          <div class="wizard-intro"><div class="wizard-intro-icon">${icon("check", 22)}</div><div><h4>Angaben prüfen</h4><p>Kontrollieren Sie die Zusammenfassung. Mit „Benutzer erstellen“ legen Sie das Konto an.</p></div></div>
          <div id="user-summary"></div>
        </section>
      </form>
    </div>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--soft" id="user-back" hidden>${icon("arrow-left", 15)} Zurück</button><button class="btn btn--primary" id="user-next">Weiter ${icon("arrow-right", 15)}</button><button class="btn btn--primary" id="user-save" hidden>${icon("check", 15)} Benutzer erstellen</button>`,
    onMount: (modal, close) => {
      wirePermissionControls(modal, presets, meta, ctx, { autoSuggestOnRoleChange: true });
      let step = 0;
      let creating = false;
      const field = (selector) => modal.querySelector(selector);
      const value = (selector) => String(field(selector)?.value || "").trim();
      const clearStepErrors = () => {
        modal.querySelectorAll("[data-wizard-error]").forEach((box) => {
          box.textContent = "";
          box.classList.add("hidden");
        });
        modal.querySelectorAll("[aria-invalid]").forEach((input) => input.removeAttribute("aria-invalid"));
      };
      const showStepError = (stepIndex, message) => {
        const box = modal.querySelector(`[data-user-step="${stepIndex}"] [data-wizard-error]`);
        if (!box) return;
        box.textContent = message;
        box.classList.remove("hidden");
      };
      const renderSummary = () => {
        const username = value("#user-username");
        const displayName = value("#user-name");
        const email = value("#user-email");
        const roleSelect = field("#user-role");
        const roleLabel = roleSelect?.selectedOptions?.[0]?.textContent || roleSelect?.value || "—";
        const subject = value("#user-subject");
        const classCode = value("#user-class");
        const card = value("#user-card");
        const idle = value("#user-idle");
        const exempt = Boolean(field("#user-exempt")?.checked);
        const { permissions, denied_permissions } = collectPermissions(modal);
        const labelFor = (key) => meta.permission_labels?.[key] || key;
        const selectedIds = selectedUserPresetIds(modal);
        const groupPresets = presets.filter((entry) => selectedIds.includes(entry.id));
        const groupSummary = groupPresets.length
          ? `${groupPresets.map((entry) => `<b>${esc(entry.name)}</b>`).join(" + ")} · automatisch`
          : "Keine";
        const extra = permissions.length ? permissions.map((key) => `<span class="chip">${esc(labelFor(key))}</span>`).join(" ") : `<span class="faint">Keine zusätzlichen Rechte</span>`;
        const denied = denied_permissions.length ? `<div class="wizard-summary-row"><span>Ausdrücklich verweigert</span><div class="wizard-summary-chips">${denied_permissions.map((key) => `<span class="chip chip--warn">${esc(labelFor(key))}</span>`).join(" ")}</div></div>` : "";
        field("#user-summary").innerHTML = `<div class="wizard-summary">
          <div class="wizard-summary-section"><div class="section-title">Person</div>
            <div class="wizard-summary-row"><span>Anzeigename</span><b>${esc(displayName || "—")}</b></div>
            <div class="wizard-summary-row"><span>Benutzername</span><b class="mono">${esc(username || "—")}</b></div>
            <div class="wizard-summary-row"><span>E-Mail</span><span>${esc(email || "—")}</span></div></div>
          <div class="wizard-summary-section"><div class="section-title">Zugang und Profil</div>
            <div class="wizard-summary-row"><span>Rolle</span><b>${esc(roleLabel)}</b></div>
            <div class="wizard-summary-row"><span>Initiales Passwort</span><span>Wird gesetzt · muss bei der ersten Anmeldung geändert werden</span></div>
            <div class="wizard-summary-row"><span>Fach</span><span>${esc(subject || "—")}</span></div>
            <div class="wizard-summary-row"><span>Klasse / Kurs</span><span>${esc(classCode || "—")}</span></div>
            <div class="wizard-summary-row"><span>Ausweiskarte</span><span>${esc(card || "—")}</span></div>
            <div class="wizard-summary-row"><span>Leerlauf-Timeout</span><span>${idle ? `${esc(idle)} Minuten` : "Globale Einstellung"}${exempt ? " · von automatischer Abmeldung ausgenommen" : ""}</span></div></div>
          <div class="wizard-summary-section"><div class="section-title">Berechtigungen</div>
            <div class="wizard-summary-row"><span>Berechtigungsgruppen</span><span>${groupSummary}</span></div>
            <div class="wizard-summary-row"><span>Zusätzliche Rechte</span><div class="wizard-summary-chips">${extra}</div></div>${denied}</div>
        </div>
        <div class="note mt-2">${icon("info", 15)}<div>Das Konto ist nach dem Anlegen sofort aktiv. Das initiale Passwort muss bei der ersten Anmeldung geändert werden.</div></div>`;
      };
      const goTo = (next, focus = true) => {
        const previousStep = step;
        step = Math.max(0, Math.min(NEW_USER_STEPS.length - 1, next));
        if (step !== previousStep) {
          clearStepErrors();
          modal.querySelector(".modal-body")?.scrollTo({ top: 0 });
        }
        modal.querySelectorAll("[data-user-step]").forEach((pane) => {
          pane.hidden = Number(pane.getAttribute("data-user-step")) !== step;
        });
        const stepsEl = field("#user-wizard-steps");
        stepsEl.innerHTML = NEW_USER_STEPS.map((item, index) => `<button type="button" class="wizard-step ${index === step ? "is-current" : ""} ${index < step ? "is-done" : ""}" data-wizard-step="${index}" ${index > step ? "disabled" : ""} ${index === step ? 'aria-current="step"' : ""}>
            <span class="wizard-step-number">${index < step ? icon("check", 12) : index + 1}</span><span>${esc(item.label)}</span></button>`).join("");
        stepsEl.querySelectorAll("[data-wizard-step]").forEach((button) => {
          button.addEventListener("click", () => {
            const target = Number(button.getAttribute("data-wizard-step"));
            if (!creating && target >= 0 && target < step) goTo(target);
          });
        });
        field("#user-back").hidden = step === 0;
        field("#user-next").hidden = step === NEW_USER_STEPS.length - 1;
        field("#user-save").hidden = step !== NEW_USER_STEPS.length - 1;
        field("#user-wizard-progress").textContent = `Schritt ${step + 1} von ${NEW_USER_STEPS.length}: ${NEW_USER_STEPS[step].label}`;
        field("#user-wizard-live").textContent = `Schritt ${step + 1} von ${NEW_USER_STEPS.length}: ${NEW_USER_STEPS[step].label}`;
        if (step === NEW_USER_STEPS.length - 1) renderSummary();
        if (focus) {
          const target = step === NEW_USER_STEPS.length - 1 ? field("#user-save") : modal.querySelector(`[data-user-step="${step}"] input, [data-user-step="${step}"] select`);
          setTimeout(() => target?.focus(), 0);
        }
      };
      const failValidation = (stepIndex, problem, selector) => {
        showStepError(stepIndex, problem);
        toast(problem, "warn");
        const input = field(selector);
        input?.setAttribute("aria-invalid", "true");
        input?.focus();
      };
      const goNext = () => {
        if (step === 0) {
          const problem = validateNewUserPerson({ username: value("#user-username"), display_name: value("#user-name") });
          if (problem) {
            failValidation(0, problem, problem.includes("Benutzername") ? "#user-username" : "#user-name");
            return;
          }
        }
        if (step === 1) {
          const problem = validateNewUserAccess({ password: String(field("#user-password")?.value || ""), minLength: minPassword });
          if (problem) {
            failValidation(1, problem, "#user-password");
            return;
          }
        }
        if (step < NEW_USER_STEPS.length - 1) goTo(step + 1);
      };
      const saveButton = field("#user-save");
      const saveUser = async () => {
        if (creating) return;
        const personProblem = validateNewUserPerson({ username: value("#user-username"), display_name: value("#user-name") });
        if (personProblem) {
          goTo(0);
          toast(personProblem, "warn");
          showStepError(0, personProblem);
          return;
        }
        const accessProblem = validateNewUserAccess({ password: String(field("#user-password")?.value || ""), minLength: minPassword });
        if (accessProblem) {
          goTo(1);
          toast(accessProblem, "warn");
          showStepError(1, accessProblem);
          return;
        }
        creating = true;
        try {
          await withBusy(saveButton, async () => {
            const { permissions, denied_permissions } = collectPermissions(modal);
            try {
              await api.post("/api/admin/users", {
                username: value("#user-username"),
                display_name: value("#user-name"),
                email: value("#user-email"),
                role: field("#user-role").value,
                password: field("#user-password").value,
                subject: value("#user-subject"),
                class_code: value("#user-class"),
                card_code: value("#user-card"),
                permission_preset_ids: selectedUserPresetIds(modal),
                permissions,
                denied_permissions,
                idle_minutes: value("#user-idle") || null,
                auto_logout_exempt: Boolean(field("#user-exempt")?.checked)
              });
              toast("Benutzer erstellt");
              close();
              ctx.refresh();
            } catch (err) {
              const message = err?.message || "Benutzer konnte nicht erstellt werden.";
              const targetStep = err?.code === "DUPLICATE" || /Benutzername/i.test(message) ? 0 : err?.code === "DUPLICATE_CARD" || /Kartennummer|Passwort/i.test(message) ? 1 : null;
              if (targetStep !== null) {
                goTo(targetStep);
                showStepError(targetStep, message);
              }
              toast(message, "error");
            }
          });
        } finally {
          creating = false;
        }
      };
      field("#user-next").addEventListener("click", () => { if (!creating) goNext(); });
      field("#user-back").addEventListener("click", () => { if (!creating && step > 0) goTo(step - 1); });
      saveButton.addEventListener("click", () => { void saveUser(); });
      const form = field("#user-form");
      form.addEventListener("submit", (event) => event.preventDefault());
      form.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" || event.shiftKey || creating) return;
        if (["SELECT", "BUTTON", "SUMMARY", "TEXTAREA"].includes(event.target?.tagName)) return;
        event.preventDefault();
        if (step < NEW_USER_STEPS.length - 1) goNext();
        else void saveUser();
      });
      form.addEventListener("input", (event) => {
        const target = event.target;
        if (!(target instanceof HTMLElement)) return;
        target.removeAttribute("aria-invalid");
        const box = target.closest("[data-user-step]")?.querySelector("[data-wizard-error]");
        if (box) {
          box.textContent = "";
          box.classList.add("hidden");
        }
      });
      goTo(0, false);
      setTimeout(() => field("#user-username")?.focus(), 60);
    }
  });
}

function openUserModal(user, meta, ctx, presets = []) {
  if (!user) {
    openNewUserWizard(meta, ctx, presets);
    return;
  }
  openModal({
    title: `${user.display_name} bearbeiten`,
    size: "wide",
    body: `<div class="form-grid" id="user-form">
      <div class="field"><label>Benutzername *</label><input class="input" id="user-username" value="${esc(user.username || "")}" disabled /></div>
      <div class="field"><label>Anzeigename *</label><input class="input" id="user-name" value="${esc(user?.display_name || "")}" /></div>
      <div class="field"><label>E-Mail</label><input class="input" type="email" id="user-email" value="${esc(user?.email || "")}" /></div>
      <div class="field"><label>Rolle</label><select class="select" id="user-role">${Object.entries(meta.role_labels || {}).map(([key, label]) => `<option value="${key}" ${user?.role === key ? "selected" : ""}>${esc(label)}</option>`).join("")}</select></div>
      <div class="field"><label>Fach</label><input class="input" id="user-subject" value="${esc(user?.subject || "")}" /></div>
      <div class="field"><label>Klasse / Kurs</label><input class="input" id="user-class" value="${esc(user?.class_code || "")}" /></div>
      <div class="field"><label>Ausweiskarte (NFC/Barcode)</label><input class="input mono" id="user-card" value="${esc(user?.card_code || "")}" placeholder="z. B. STU-1001" />
        <div class="hint">Mit dieser Kartennummer funktioniert der Schnell-Scan am Ausleihkiosk.</div></div>
      <div class="field"><label>Abweichender Leerlauf-Timeout (Minuten)</label><input class="input" type="number" id="user-idle" value="${user?.idle_minutes ?? ""}" placeholder="globale Einstellung verwenden" /></div>
      <div class="field"><label class="check" style="margin-top:22px"><input type="checkbox" id="user-exempt" ${user?.auto_logout_exempt ? "checked" : ""} /><span><b>Von automatischer Abmeldung ausnehmen</b><small>Nur für dauerhaft betreute Stationen verwenden.</small></span></label></div>
      <div class="field span-all"><label class="check"><input type="checkbox" id="user-active" ${user?.active === false ? "" : "checked"} /><span><b>Konto aktiv</b><small>Inaktive Benutzer können sich nicht anmelden.</small></span></label></div>
      <div class="field span-all"><div class="divider"></div><div class="section-title">Berechtigungen</div>
        <div class="hint mb-2">Alle Rechte werden angezeigt. Rechte aus Rolle und Gruppen sind vorausgewählt; ein Häkchen entfernen verweigert das Recht für diese Person.</div>
        ${permissionPresetSelect(presets, userPresetIds(user))}
        <div id="user-role-suggestions">${user?.role && user.role !== "admin" ? roleSuggestionsBoxHtml(meta, user.role) : ""}</div>
        <div class="row mb-2" style="gap:8px;flex-wrap:wrap"><button type="button" class="btn btn--sm btn--ghost" id="save-permission-preset">Auswahl als Vorlage speichern</button></div>
        <div class="perm-grid">${permissionEditor(meta, user, { roleKey: user?.role || "", rolePermissions: rolePermissions(meta, user?.role || ""), presetPermissions: presetPermissionsFor(presets, userPresetIds(user)), openAll: true })}</div></div>
    </div>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="user-save">Änderungen speichern</button>`,
    onMount: (modal, close) => {
      wirePermissionControls(modal, presets, meta, ctx);
      const saveButton = modal.querySelector("#user-save");
      saveButton.addEventListener("click", async () => {
        await withBusy(saveButton, async () => {
          const { permissions, denied_permissions } = collectPermissions(modal);
          try {
            await api.patch(`/api/admin/users/${user.id}`, {
              display_name: modal.querySelector("#user-name").value.trim(),
              email: modal.querySelector("#user-email").value.trim(),
              role: modal.querySelector("#user-role").value,
              active: modal.querySelector("#user-active").checked,
              subject: modal.querySelector("#user-subject").value.trim(),
              class_code: modal.querySelector("#user-class").value.trim(),
              card_code: modal.querySelector("#user-card").value.trim(),
              permission_preset_ids: selectedUserPresetIds(modal),
              permissions,
              denied_permissions,
              idle_minutes: modal.querySelector("#user-idle").value || null,
              auto_logout_exempt: modal.querySelector("#user-exempt").checked
            });
            toast("Benutzer aktualisiert");
            close();
            ctx.refresh();
          } catch (err) {
            toast(err.message, "error");
          }
        });
      });
    }
  });
}
function openActivity(user, ctx) {
  api.get(`/api/admin/users/${user.id}/activity`).then((data) => {
    openModal({
      title: `Aktivität · ${user.display_name}`,
      size: "wide",
      body: `<div class="metric-strip mb-2"><div><b>${data.loans.length}</b><span>Ausleihen</span></div><div><b>${data.tickets.length}</b><span>Tickets</span></div>
          <div><b>${data.passkeys.length}</b><span>Fingerabdrücke</span></div><div><b>${data.sessions.length}</b><span>Sitzungen</span></div></div>
          <div class="section-title">Letzte Audit-Ereignisse</div>
          <div class="table-wrap" style="border:1px solid var(--border);border-radius:10px;max-height:260px;overflow:auto"><table class="table table-compact"><thead><tr><th>Wann</th><th>Aktion</th><th>Bereich</th></tr></thead>
            <tbody>${data.audit.map((row) => `<tr><td class="cell-sub">${esc(fmtDateTime(row.ts))}</td><td>${esc(AUDIT_ACTIONS[row.action] || row.action)}</td><td class="cell-sub">${esc(ENTITY_LABELS[row.entity_type] || row.entity_type || "")}</td></tr>`).join("") || `<tr><td colspan="3" class="faint">Keine Ereignisse</td></tr>`}</tbody></table></div>
          <div class="section-title mt-2">Anmeldungen</div>
          <div class="table-wrap" style="border:1px solid var(--border);border-radius:10px;max-height:200px;overflow:auto"><table class="table table-compact"><thead><tr><th>Wann</th><th>Ergebnis</th><th>IP</th></tr></thead>
            <tbody>${data.logins.map((row) => `<tr><td class="cell-sub">${esc(fmtDateTime(row.ts))}</td><td>${row.ok ? badge("Erfolg", "ok") : badge("Fehlgeschlagen", "crit")}</td><td class="cell-sub">${esc(row.ip || "")}</td></tr>`).join("") || `<tr><td colspan="3" class="faint">Keine Anmeldungen</td></tr>`}</tbody></table></div>`,
      footer: `<button class="btn" data-close>Schließen</button>`
    });
  }).catch((err) => toast(err.message, "error"));
}
function openPresetEditorModal(preset, meta, ctx, options = {}) {
  const duplicate = Boolean(options.duplicate);
  const isEdit = Boolean(preset && !duplicate);
  const source = preset;
  const title = isEdit ? `Vorlage bearbeiten · ${preset.name}` : duplicate ? "Vorlage kopieren" : "Neue Vorlage";
  const defaultName = isEdit ? preset.name : preset ? `${preset.name} (Kopie)` : "";
  openModal({
    title,
    size: "wide",
    body: `<div class="form-grid" id="preset-form">
      <div class="field"><label for="preset-edit-name">Name *</label><input class="input" id="preset-edit-name" value="${esc(defaultName)}" maxlength="80" autocomplete="off" /></div>
      <div class="field"><label for="preset-edit-description">Beschreibung</label><input class="input" id="preset-edit-description" value="${esc(source?.description || "")}" maxlength="240" autocomplete="off" /></div>
      <div class="field span-all"><div class="divider"></div><div class="section-title">Rechte dieser Gruppe</div>
        <div class="hint mb-2">${isEdit ? "Änderungen gelten sofort für alle zugeordneten Benutzer." : "Mitglieder der Gruppe erhalten diese Rechte automatisch."} Die Rechte gelten zusätzlich zur Rolle; ausdrückliche Verbote beim Benutzer bleiben wirksam.</div>
        <div class="perm-grid">${permissionEditor(meta, { permissions: source?.permissions || [] }, { presetMode: true })}</div>
      </div>
    </div>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="preset-edit-save">${isEdit ? "Änderungen speichern" : duplicate ? "Kopie erstellen" : "Vorlage erstellen"}</button>`,
    onMount: (modal, close) => {
      wirePermissionGroups(modal);
      const saveButton = modal.querySelector("#preset-edit-save");
      saveButton.addEventListener("click", async () => {
        const name = modal.querySelector("#preset-edit-name").value.trim();
        const description = modal.querySelector("#preset-edit-description").value.trim();
        if (name.length < 2) {
          toast("Bitte einen Namen für die Vorlage eingeben.", "warn");
          modal.querySelector("#preset-edit-name")?.focus();
          return;
        }
        const permissions = collectPermissions(modal).permissions;
        if (!permissions.length) {
          toast("Bitte mindestens eine Berechtigung auswählen.", "warn");
          return;
        }
        await withBusy(saveButton, async () => {
          try {
            const result = isEdit
              ? await api.patch(`/api/admin/permission-presets/${preset.id}`, { name, description, permissions })
              : await api.post("/api/admin/permission-presets", { name, description, permissions });
            if (isEdit) {
              const count = Number(result?.affected_users ?? 0);
              toast(count ? `Vorlage gespeichert – ${count} zugeordnete Benutzer sofort aktualisiert` : "Vorlage gespeichert");
            } else {
              toast("Vorlage erstellt");
            }
            close();
            options.onSaved?.();
            ctx.refresh();
          } catch (err) {
            toast(err.message, "error");
          }
        });
      });
    }
  });
}

const ROLE_DESCRIPTIONS = {
  admin: "Administratorinnen und Administratoren haben immer alle Rechte und sehen alle aktiven Erweiterungen.",
  staff: "Grundrechte des Ausleihteams. Weitere passende Erweiterungen können als Vorschlag übernommen werden.",
  teacher: "Grundrechte einer Lehrkraft. Erweiterungen wie 3D-Druck werden unten vorgeschlagen und können für die ganze Rolle übernommen werden.",
  student: "Grundrechte für Schülerinnen und Schüler. Passende Erweiterungen werden vorgeschlagen."
};

function roleCardHtml(meta, role) {
  const locked = role === "admin";
  const label = meta.role_labels?.[role] || role;
  const perms = rolePermissions(meta, role);
  return `<section class="card role-card mb-2" data-role-panel="${esc(role)}" data-perm-scope="${esc(role)}">
    <div class="card-head">
      <div class="row" style="gap:8px;align-items:center;flex-wrap:wrap"><h3>${esc(label)}</h3><span class="chip mono">${esc(role)}</span></div>
      <span class="grow"></span>
      ${locked ? badge("Immer alle Rechte", "purple") : `<button type="button" class="btn btn--primary btn--sm" data-save-role="${esc(role)}">${icon("check", 14)} Rolle speichern</button>`}
    </div>
    <div class="card-body">
      <div class="hint mb-2">${esc(ROLE_DESCRIPTIONS[role] || "Grundrechte dieser Rolle.")}${locked ? "" : ` Vorausgewählt: ${perms.length} Recht(e).`}</div>
      ${locked ? "" : roleSuggestionsBoxHtml(meta, role)}
      <div class="perm-grid">${permissionEditor(meta, { permissions: [] }, { roleMode: true, roleKey: role, rolePermissions: perms, openAll: true })}</div>
    </div>
  </section>`;
}

function rolesPanelHtml(meta) {
  const order = ["teacher", "staff", "student", "admin"];
  const roles = order.filter((role) => meta.role_labels?.[role]);
  for (const role of Object.keys(meta.role_labels || {})) if (!roles.includes(role)) roles.push(role);
  return roles.map((role) => roleCardHtml(meta, role)).join("");
}

function presetsListHtml(presets, meta) {
  const rows = (presets || []).map((preset) => {
    const permissions = preset.permissions || [];
    const labels = permissions.map((key) => meta.permission_labels?.[key] || key);
    const shown = labels.slice(0, 8).map((label) => `<span class="chip tiny">${esc(label)}</span>`).join(" ");
    const more = labels.length > 8 ? ` <span class="chip tiny">+${labels.length - 8} weitere</span>` : "";
    const search = [preset.name, preset.description || "", ...labels].join(" ").toLowerCase();
    return `<div class="list-item preset-item" data-preset-item data-search="${esc(search)}">
      <div class="list-main">
        <div class="row row--wrap" style="gap:6px;align-items:center">
          <span class="list-title">${esc(preset.name)}</span>
          ${preset.builtin ? badge("Standard", "neutral") : badge("Eigene Gruppe", "info")}
          <span class="faint tiny">${Number(preset.assigned_users || 0)} Mitglied(er)</span>
        </div>
        <div class="list-sub">${esc(preset.description || "Keine Beschreibung")} · ${permissions.length} Berechtigung(en)</div>
        <div class="tags mt-1">${shown || `<span class="faint tiny">Keine Rechte</span>`}${more}</div>
      </div>
      <div class="btn-row">
        ${preset.builtin ? "" : `<button class="btn btn--sm btn--soft" data-edit-preset="${esc(preset.id)}">${icon("edit", 14)} Bearbeiten</button>`}
        <button class="btn btn--sm btn--ghost" data-copy-preset="${esc(preset.id)}">${icon("copy", 14)} Kopie</button>
        ${preset.builtin ? "" : `<button class="btn btn--sm btn--danger" data-delete-preset="${esc(preset.id)}">${icon("trash", 14)} Löschen</button>`}
      </div>
    </div>`;
  }).join("");
  return rows || `<p class="faint small">Keine Vorlagen vorhanden.</p>`;
}

function openPresetsModal(presets, meta, ctx, initialTab = "groups") {
  openModal({
    title: "Rollen, Gruppen & Vorlagen",
    size: "wide",
    body: `<div class="tabs mb-2" role="tablist">
        <button type="button" class="tab ${initialTab === "groups" ? "active" : ""}" data-access-tab="groups" role="tab">${icon("users", 15)} Gruppen & Vorlagen</button>
        <button type="button" class="tab ${initialTab === "roles" ? "active" : ""}" data-access-tab="roles" role="tab">${icon("shield", 15)} Rollenrechte</button>
      </div>
      <div data-access-panel="groups" ${initialTab === "groups" ? "" : "hidden"}>
        <div class="preset-toolbar">
          <div><b>Berechtigungsgruppen</b><div class="muted small">Mitglieder erhalten die Rechte einer Gruppe automatisch. Eigene Rechte und Verbote pro Person bleiben immer zusätzlich möglich.</div></div>
          <button class="btn btn--primary btn--sm" id="new-preset">${icon("plus", 15)} Neue Gruppe</button>
        </div>
        <div class="field mb-2"><div class="input-icon">${icon("search", 15)}<input class="input" id="preset-search" type="search" placeholder="Gruppen nach Name oder Recht suchen …" autocomplete="off" /></div></div>
        <div class="list" id="preset-list">${presetsListHtml(presets, meta)}</div>
        <p class="faint small" id="preset-search-empty" hidden>Keine Gruppe passt zur Suche.</p>
      </div>
      <div data-access-panel="roles" ${initialTab === "roles" ? "" : "hidden"}>
        <div class="note mb-2">${icon("shield", 15)}<div>Rollen sind echte Berechtigungsrollen: Änderungen gelten sofort für alle Personen mit dieser Rolle. Zusätzlich können Gruppen Rechte bündeln; einzelne Rechte lassen sich pro Person trotzdem entziehen.</div></div>
        <div id="roles-panel">${rolesPanelHtml(meta)}</div>
      </div>`,
    footer: `<button class="btn" data-close>Schließen</button>`,
    onMount: (modal, close) => {
      const findPreset = (id) => (presets || []).find((entry) => entry.id === id);
      wirePermissionGroups(modal);
      modal.querySelectorAll("[data-role-panel=\"admin\"] [data-perm]").forEach((box) => { box.disabled = true; });
      const showTab = (tab) => {
        modal.querySelectorAll("[data-access-tab]").forEach((button) => button.classList.toggle("active", button.getAttribute("data-access-tab") === tab));
        modal.querySelectorAll("[data-access-panel]").forEach((panel) => { panel.hidden = panel.getAttribute("data-access-panel") !== tab; });
      };
      modal.querySelectorAll("[data-access-tab]").forEach((button) => button.addEventListener("click", () => showTab(button.getAttribute("data-access-tab"))));
      modal.addEventListener("click", (event) => {
        const button = event.target instanceof Element ? event.target.closest("[data-suggest-perm], [data-suggest-all]") : null;
        if (!button) return;
        const scope = button.closest("[data-perm-scope]") || modal;
        const keys = button.hasAttribute("data-suggest-all")
          ? [...button.closest(".role-suggestions")?.querySelectorAll("[data-suggest-perm]") || []].map((entry) => entry.getAttribute("data-suggest-perm") || "")
          : [button.getAttribute("data-suggest-perm") || ""];
        for (const key of keys.filter(Boolean)) {
          const box = scope.querySelector(`[data-perm="${CSS.escape(key)}"]`);
          if (box instanceof HTMLInputElement && !box.checked) {
            box.checked = true;
            box.dispatchEvent(new Event("change", { bubbles: true }));
          }
        }
      });
      const bindRoleActions = () => {
        modal.querySelectorAll("[data-save-role]").forEach((button) => button.addEventListener("click", async () => {
          const role = button.getAttribute("data-save-role") || "";
          const panel = button.closest("[data-role-panel]");
          if (!panel) return;
          const permissions = [...panel.querySelectorAll("[data-perm]:checked")].map((box) => box.getAttribute("data-perm") || "").filter(Boolean);
          await withBusy(button, async () => {
            try {
              const result = await api.patch(`/api/admin/role-permissions/${role}`, { permissions });
              meta.roles = meta.roles || {};
              meta.roles[role] = result?.permissions || permissions;
              toast(`Rechte der Rolle ${meta.role_labels?.[role] || role} gespeichert`);
              const rolesHost = modal.querySelector("#roles-panel");
              if (rolesHost) {
                rolesHost.innerHTML = rolesPanelHtml(meta);
                rolesHost.querySelectorAll("[data-role-panel=\"admin\"] [data-perm]").forEach((box) => { box.disabled = true; });
                bindRoleActions();
                wirePermissionGroups(modal);
              }
              ctx.refresh();
            } catch (err) {
              toast(err.message, "error");
            }
          });
        }));
      };
      bindRoleActions();
      modal.querySelector("#preset-search")?.addEventListener("input", (event) => {
        const needle = String(event.target.value || "").trim().toLowerCase();
        let visible = 0;
        modal.querySelectorAll("[data-preset-item]").forEach((item) => {
          const match = !needle || String(item.getAttribute("data-search") || "").includes(needle);
          item.hidden = !match;
          if (match) visible += 1;
        });
        const empty = modal.querySelector("#preset-search-empty");
        if (empty) empty.hidden = visible > 0 || !needle;
      });
      modal.querySelector("#new-preset")?.addEventListener("click", () => {
        close();
        openPresetEditorModal(null, meta, ctx);
      });
      modal.querySelectorAll("[data-edit-preset]").forEach((button) => button.addEventListener("click", () => {
        const preset = findPreset(button.getAttribute("data-edit-preset"));
        if (!preset) return;
        close();
        openPresetEditorModal(preset, meta, ctx);
      }));
      modal.querySelectorAll("[data-copy-preset]").forEach((button) => button.addEventListener("click", () => {
        const preset = findPreset(button.getAttribute("data-copy-preset"));
        if (!preset) return;
        close();
        openPresetEditorModal(preset, meta, ctx, { duplicate: true });
      }));
      modal.querySelectorAll("[data-delete-preset]").forEach((button) => button.addEventListener("click", async () => {
        const preset = findPreset(button.getAttribute("data-delete-preset"));
        const count = Number(preset?.assigned_users || 0);
        const ok = await confirmDialog({
          title: "Gruppe löschen?",
          text: count
            ? `Die Gruppe ist ${count} Benutzer(n) zugeordnet. Diese verlieren die Rechte der Gruppe; Rollenrechte und eigene Rechte bleiben erhalten.`
            : "Die Gruppe wird dauerhaft gelöscht.",
          confirmLabel: "Löschen",
          danger: true
        });
        if (!ok) return;
        try {
          const result = await api.del(`/api/admin/permission-presets/${button.getAttribute("data-delete-preset")}`);
          toast(result?.detached_users ? `Gruppe gelöscht – ${result.detached_users} Zuordnung(en) entfernt` : "Gruppe gelöscht");
          close();
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      }));
    }
  });
}

page("/admin/users", {
  permission: "users.manage",
  title: "Benutzer",
  refreshOn: ["users"],
  async load() {
    const [users, meta, presets] = await Promise.all([
      api.get("/api/admin/users"),
      api.get("/api/admin/meta"),
      api.get("/api/admin/permission-presets")
    ]);
    return { ...users, meta, presets: presets.presets || [] };
  },
  render(data, ctx) {
    return `<div class="page">
      ${pageHeader({
      title: "Benutzer & Berechtigungen",
      sub: "Konten, Rollen, fein abgestufte Berechtigungen und Anmeldesicherheit.",
      actions: `<button class="btn btn--soft" id="manage-roles">${icon("shield", 16)} Rollenrechte</button><button class="btn btn--soft" id="manage-presets">${icon("users", 16)} Gruppen & Vorlagen</button><button class="btn btn--primary" id="add-user">${icon("plus", 16)} Benutzer hinzufügen</button>`
    })}
      <div class="card"><div class="card-body card-body--flush">
        <div class="table-wrap"><table class="table">
          <thead><tr><th>Benutzer</th><th>Rolle</th><th>Gruppen / Vorlagen</th><th>Status</th><th class="num">Ausleihen</th><th class="num">Tickets</th><th class="num">Sitzungen</th><th class="num">Fingerabdrücke</th><th>Letzte Anmeldung</th><th></th></tr></thead>
          <tbody>${data.users.map((user) => `<tr>
            <td><div class="row" style="gap:10px">${avatar(user.display_name, user.avatar_color, "", user.avatar_url || user.avatar_file)}<div><div class="cell-main">${esc(user.display_name)}</div><div class="cell-sub">@${esc(user.username)}${user.email ? ` · ${esc(user.email)}` : ""}</div></div></div></td>
            <td>${badge({ admin: "Administration", staff: "Ausleihteam", teacher: "Lehrkraft", student: "Schüler/in" }[user.role] || user.role, user.role === "admin" ? "purple" : user.role === "staff" ? "info" : "neutral")}</td>
            <td>${userPresetNames(user).length ? userPresetNames(user).map((name) => badge(name, "info")).join(" ") : `<span class="faint">—</span>`}</td>
            <td>${user.active ? badge("Aktiv", "ok") : badge("Inaktiv", "neutral")}${user.locked ? badge("Gesperrt", "crit") : ""}${user.auto_logout_exempt ? badge("Keine Auto-Abmeldung", "warn") : ""}${user.totp_enabled ? badge("2FA", "ok") : ""}</td>
            <td class="num">${user.loan_count}</td><td class="num">${user.ticket_count}</td><td class="num">${user.session_count}</td><td class="num">${user.passkey_count}</td>
            <td class="cell-sub">${user.last_login_at ? esc(timeAgo(user.last_login_at)) : "nie"}</td>
            <td class="right"><div class="btn-row" style="justify-content:flex-end">
              <a class="btn btn--sm btn--soft" data-edit-user="${esc(user.id)}" href="#/admin/users/${esc(user.id)}">${icon("edit", 13)} Bearbeiten</a>
            </div></td></tr>`).join("")}</tbody></table></div>
      </div></div>
      <div class="note">${icon("shield", 15)}<div>Das Deaktivieren eines Benutzers oder eine Rollenänderung beendet sofort alle seine Sitzungen. Änderungen an einer Berechtigungsgruppe gelten sofort für alle zugeordneten Benutzer. Mindestens eine aktive Administration muss erhalten bleiben.</div></div>
    </div>`;
  },
  mount(root, data, ctx) {
    root.querySelector("#add-user")?.addEventListener("click", () => openUserModal(null, data.meta, ctx, data.presets || []));
    root.querySelector("#manage-presets")?.addEventListener("click", () => openPresetsModal(data.presets || [], data.meta, ctx, "groups"));
    root.querySelector("#manage-roles")?.addEventListener("click", () => openPresetsModal(data.presets || [], data.meta, ctx, "roles"));
  }
});

function openResetPasswordModal(user, ctx) {
  openModal({
    title: `Passwort zurücksetzen · ${user.display_name}`,
    size: "narrow",
    body: `<div class="field"><label>Neues Passwort</label><input class="input" id="reset-password" type="text" /></div>
      <div class="hint">Alle aktiven Sitzungen werden beendet; der Benutzer muss das Passwort bei der nächsten Anmeldung ändern.</div>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="reset-go">Passwort zurücksetzen</button>`,
    onMount: (modal, close) => {
      modal.querySelector("#reset-go").addEventListener("click", async () => {
        try {
          await api.post(`/api/admin/users/${user.id}/password`, { password: modal.querySelector("#reset-password").value });
          toast("Passwort zurückgesetzt");
          close();
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    }
  });
}

function openEraseAccountModal(user, mode, ctx) {
  const anonymize = mode === "anonymize";
  openModal({
    title: anonymize ? "Konto anonymisieren?" : "Konto endgültig löschen?",
    size: "narrow",
    body: `<div class="note ${anonymize ? "note--warn" : "note--danger"}">${icon("alert", 15)}<div>${
      anonymize
        ? "Alle persönlichen Daten dieses Kontos werden ersetzt und alle Anmeldungen beendet. Ausleihen, Tickets, Kommentare und Audit-Einträge bleiben unverändert erhalten und verweisen danach auf ein anonymisiertes Konto. Diese Aktion kann nicht rückgängig gemacht werden."
        : "Das Konto und alle Zugangsdaten werden entfernt. Das ist nur möglich, wenn keine Ausleihen, Tickets, Kommentare oder anderen Verlaufseinträge auf dieses Konto verweisen; sonst schlägt das Löschen fehl. Audit-Einträge bleiben erhalten. Diese Aktion kann nicht rückgängig gemacht werden."
    }</div></div>
      <div class="field mt-2"><label for="erase-account-confirm">Zur Bestätigung <b class="mono">${esc(user.username)}</b> eingeben</label>
        <input class="input mono" id="erase-account-confirm" autocomplete="off" autocapitalize="off" spellcheck="false" /></div>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--danger" id="erase-account-submit" disabled>${anonymize ? "Anonymisieren" : "Konto löschen"}</button>`,
    onMount: (modal, close) => {
      const input = modal.querySelector("#erase-account-confirm");
      const button = modal.querySelector("#erase-account-submit");
      const sync = () => {
        if (button) button.disabled = String(input?.value || "").trim() !== String(user.username || "");
      };
      input?.addEventListener("input", sync);
      sync();
      input?.focus();
      button?.addEventListener("click", async () => {
        if (button.disabled) return;
        await withBusy(button, async () => {
          try {
            await api.post(`/api/admin/users/${user.id}/erase`, {
              mode,
              confirmation: String(input?.value || "").trim(),
            });
            toast(anonymize ? "Konto anonymisiert" : "Konto gelöscht");
            close();
            if (anonymize) ctx.refresh();
            else location.hash = "#/admin/users";
          } catch (err) {
            toast(err.message, "error");
          }
        });
      });
    }
  });
}

function accessPreviewReasonsHtml(item) {
  const reasons = Array.isArray(item?.reasons) ? item.reasons : [];
  return reasons.length ? reasons.map((reason) => `<div>${esc(reason)}</div>`).join("") : `<span class="faint">Keine Angabe</span>`;
}

function accessPreviewPagesHtml(pages, emptyText) {
  if (!(pages || []).length) return `<p class="faint small">${esc(emptyText)}</p>`;
  const grouped = new Map();
  for (const page of pages) {
    const key = page.group || "Weitere";
    const list = grouped.get(key) || [];
    list.push(page);
    grouped.set(key, list);
  }
  return [...grouped.entries()].map(([group, list]) => `
    <div class="section-title" style="padding:8px 0 4px">${esc(group)}</div>
    <div class="list">${list.map((page) => `<div class="list-item">
      <div class="list-main">
        <div class="list-title">${esc(page.label || page.path)} <code class="tiny mono">${esc(page.path || "")}</code>${page.kind === "plugin" ? ` <span class="chip">Erweiterung</span>` : ""}</div>
        <div class="list-sub">${accessPreviewReasonsHtml(page)}</div>
      </div>
      <div class="list-side">${page.visible ? badge("sichtbar", "ok") : badge("ausgeblendet", "crit")}</div>
    </div>`).join("")}</div>`).join("");
}

function accessPreviewActionsHtml(actions, emptyText) {
  if (!(actions || []).length) return `<p class="faint small">${esc(emptyText)}</p>`;
  return `<div class="table-wrap"><table class="table table-compact"><thead><tr><th>Bereich</th><th>Aktion / Schaltfläche</th><th>Status</th><th>Begründung</th></tr></thead><tbody>
    ${actions.map((action) => `<tr>
      <td class="cell-sub">${esc(action.area || "")}</td>
      <td><div class="small"><b>${esc(action.label || action.id)}</b></div>${action.kind === "plugin" ? `<span class="chip">Erweiterung</span>` : ""}</td>
      <td>${action.visible ? badge("erlaubt", "ok") : badge("gesperrt", "crit")}</td>
      <td class="cell-sub">${accessPreviewReasonsHtml(action)}</td>
    </tr>`).join("")}
  </tbody></table></div>`;
}

function accessPreviewHtml(data) {
  const permissionLabels = data.permission_labels || {};
  const labelFor = (permission) => permissionLabels[permission] || permission;
  const details = data.permission_details || [];
  const deniedDetails = details.filter((detail) => detail.denied);
  const groups = data.groups || [];
  const effective = data.effective_permissions || [];
  const hiddenPages = data.hidden_pages || [];
  const visiblePages = data.visible_pages || [];
  const visibleActions = data.visible_actions || [];
  const hiddenActions = data.hidden_actions || [];
  return `<div class="access-preview">
    <div class="row" style="gap:8px;align-items:center;flex-wrap:wrap">
      <b>${esc(data.user?.display_name || "")}</b>
      <span class="chip">${esc(data.role?.label || data.user?.role || "")}</span>
      ${data.user?.active === false ? badge("Inaktiv", "neutral") : badge("Aktiv", "ok")}
      <span class="faint small">@${esc(data.user?.username || "")}</span>
    </div>
    <div class="metric-strip mt-2 mb-2">
      <div><b>${effective.length}</b><span>wirksame Rechte</span></div>
      <div><b>${visiblePages.length}</b><span>sichtbare Seiten</span></div>
      <div><b>${hiddenPages.length}</b><span>ausgeblendete Seiten</span></div>
      <div><b>${visibleActions.length}</b><span>erlaubte Aktionen</span></div>
    </div>
    <div class="note mb-2">${icon("shield", 15)}<div>Die Vorschau nutzt dieselben Rollen-, Gruppen-, Zusatz- und Verbotsregeln wie die Anmeldung. Änderungen an Rollen oder Gruppen wirken sofort.</div></div>

    <div class="section-title">Herkunft der Rechte</div>
    <div class="grid grid--2" style="gap:10px">
      <div class="card"><div class="card-body">
        <div class="small"><b>Rolle</b></div>
        <div class="hint">${esc(data.role?.label || data.user?.role || "")} · ${(data.role?.permissions || []).length} Rechte</div>
        <div class="tags mt-1">${(data.role?.permissions || []).map((permission) => `<span class="chip" title="${esc(permission)}">${esc(labelFor(permission))}</span>`).join("") || `<span class="faint tiny">Keine Rollenrechte</span>`}</div>
      </div></div>
      <div class="card"><div class="card-body">
        <div class="small"><b>Berechtigungsgruppen</b></div>
        ${groups.length ? groups.map((group) => `<div class="mt-1"><span class="chip">${esc(group.name)}</span> <span class="faint tiny">${(group.permissions || []).length} Rechte</span><div class="hint">${(group.permissions || []).map((permission) => esc(labelFor(permission))).join(" · ") || "Keine Rechte"}</div></div>`).join("") : `<div class="hint">Keine Berechtigungsgruppe zugeordnet.</div>`}
      </div></div>
      <div class="card"><div class="card-body">
        <div class="small"><b>Zusätzliche Rechte</b></div>
        <div class="tags mt-1">${(data.extra_permissions || []).map((permission) => `<span class="chip" title="${esc(permission)}">${esc(labelFor(permission))}</span>`).join("") || `<span class="faint tiny">Keine zusätzlichen Rechte</span>`}</div>
      </div></div>
      <div class="card"><div class="card-body">
        <div class="small"><b>Verbote</b></div>
        <div class="tags mt-1">${(data.denied_permissions || []).map((permission) => `<span class="chip chip--crit" title="${esc(permission)}">${esc(labelFor(permission))}</span>`).join("") || `<span class="faint tiny">Keine Verbote</span>`}</div>
        ${deniedDetails.length ? `<div class="hint">${deniedDetails.map((detail) => `Verbot wirkt gegen ${esc(detail.granted_by?.join(", ") || "keine Quelle")}: ${esc(detail.label)}`).join(" · ")}</div>` : ""}
      </div></div>
    </div>

    <div class="section-title mt-2">Wirksame Rechte (${effective.length})</div>
    <div class="tags">${effective.map((permission) => `<span class="chip" title="${esc(permission)}">${esc(labelFor(permission))}</span>`).join("") || `<span class="faint small">Keine wirksamen Rechte</span>`}</div>

    <div class="section-title mt-2">Sichtbare Seiten (${visiblePages.length})</div>
    ${accessPreviewPagesHtml(visiblePages, "Keine sichtbaren Seiten.")}

    <div class="section-title mt-2">Ausgeblendete Seiten (${hiddenPages.length})</div>
    <div class="hint mb-2">Diese Seiten erscheinen für die Person nicht in der Navigation oder sind gesperrt.</div>
    ${accessPreviewPagesHtml(hiddenPages, "Alle Seiten sind sichtbar.")}

    <div class="section-title mt-2">Erlaubte Aktionen und Schaltflächen (${visibleActions.length})</div>
    ${accessPreviewActionsHtml(visibleActions, "Keine erlaubten Aktionen.")}

    <div class="section-title mt-2">Gesperrte Aktionen und Schaltflächen (${hiddenActions.length})</div>
    ${accessPreviewActionsHtml(hiddenActions, "Alle Aktionen sind erlaubt.")}

    <details class="mt-2">
      <summary><b>Alle Rechte mit Begründung (${details.length})</b></summary>
      <div class="table-wrap mt-1"><table class="table table-compact"><thead><tr><th>Recht</th><th>Status</th><th>Begründung</th></tr></thead><tbody>
        ${details.map((detail) => `<tr>
          <td><b>${esc(detail.label || detail.permission)}</b><div class="cell-sub mono tiny">${esc(detail.permission)}</div></td>
          <td>${detail.effective ? badge("wirksam", "ok") : detail.denied ? badge("verboten", "crit") : badge("nicht vergeben", "neutral")}</td>
          <td class="cell-sub">${(detail.reasons || []).map((reason) => `<div>${esc(reason)}</div>`).join("") || `<span class="faint">Keine Angabe</span>`}</td>
        </tr>`).join("")}
      </tbody></table></div>
    </details>
  </div>`;
}

async function openAccessPreview(user) {
  let preview;
  try {
    preview = await api.get(`/api/admin/users/${user.id}/access-preview`);
  } catch (err) {
    toast(err.message, "error");
    return;
  }
  openModal({
    title: `Rechte-Vorschau · ${preview.user?.display_name || user.display_name}`,
    size: "wide",
    body: accessPreviewHtml(preview),
    footer: `<button class="btn" data-close>Schließen</button>`,
  });
}

page("/admin/users/:id", {
  permission: "users.manage",
  title: "Benutzer verwalten",
  refreshOn: ["users"],
  async load(ctx) {
    const id = ctx.params.id;
    const [users, meta, presets, activity] = await Promise.all([
      api.get("/api/admin/users"),
      api.get("/api/admin/meta"),
      api.get("/api/admin/permission-presets"),
      api.get(`/api/admin/users/${id}/activity`)
    ]);
    const user = (users.users || []).find((entry) => entry.id === id);
    if (!user) throw new Error("Benutzer nicht gefunden.");
    return { user, meta, presets: presets.presets || [], activity };
  },
  render(data, ctx) {
    const { user, meta, presets, activity } = data;
    const roleLabel = { admin: "Administration", staff: "Ausleihteam", teacher: "Lehrkraft", student: "Schüler/in" }[user.role] || user.role;
    const selectedPresetIds = userPresetIds(user);
    const selectedPresetNames = userPresetNames(user);
    const self = ctx?.user?.id === user.id;
    const anonymized = Boolean(user.anonymized_at);
    const passkeys = activity.passkeys || [];
    const sessions = activity.sessions || [];
    const audit = activity.audit || [];
    const logins = activity.logins || [];
    return `<div class="page user-manage">
      ${pageHeader({
        title: esc(user.display_name),
        sub: `@${esc(user.username)} · ${esc(roleLabel)} · ${esc(selectedPresetNames.length ? selectedPresetNames.join(", ") : "ohne Berechtigungsgruppe")}`,
        actions: `<button class="btn btn--soft" id="user-access-preview">${icon("shield", 15)} Rechte-Vorschau</button><a class="btn" href="#/admin/users">${icon("arrow-left", 15)} Alle Benutzer</a>`
      })}
      <div class="card mb-2"><div class="card-body">
        <div class="row" style="gap:14px;align-items:center;flex-wrap:wrap">
          ${avatar(user.display_name, user.avatar_color, "avatar--lg", user.avatar_url || user.avatar_file)}
          <div class="grow" style="min-width:200px">
            <div style="font-size:18px;font-weight:700">${esc(user.display_name)}</div>
            <div class="muted small">@${esc(user.username)}${user.email ? ` · ${esc(user.email)}` : ""}</div>
            <div class="row mt-1" style="gap:6px;flex-wrap:wrap">
              ${badge(roleLabel, user.role === "admin" ? "purple" : user.role === "staff" ? "info" : "neutral")}
              ${user.active ? badge("Aktiv", "ok") : badge("Inaktiv", "neutral")}
              ${user.locked ? badge("Gesperrt", "crit") : ""}
              ${user.auto_logout_exempt ? badge("Keine Auto-Abmeldung", "warn") : ""}
              ${user.totp_enabled ? badge("2FA", "ok") : badge("2FA aus", "neutral")}
              ${anonymized ? badge("Anonymisiert", "neutral") : ""}
            </div>
          </div>
          <div class="user-manage-metrics">
            <div><b>${user.loan_count || 0}</b><span>Ausleihen</span></div>
            <div><b>${user.ticket_count || 0}</b><span>Tickets</span></div>
            <div><b>${user.session_count || 0}</b><span>Sitzungen</span></div>
            <div><b>${user.passkey_count || 0}</b><span>Fingerabdrücke</span></div>
          </div>
        </div>
      </div></div>

      <div class="user-manage-grid">
        <section class="card">
          <div class="card-head">${icon("edit", 17)}<h3>Profil & Berechtigungen</h3></div>
          <div class="card-body">
            <form class="form-grid" id="user-form">
              <div class="field"><label>Benutzername *</label><input class="input" id="user-username" value="${esc(user.username || "")}" disabled /></div>
              <div class="field"><label>Anzeigename *</label><input class="input" id="user-name" value="${esc(user.display_name || "")}" /></div>
              <div class="field"><label>E-Mail</label><input class="input" type="email" id="user-email" value="${esc(user.email || "")}" /></div>
              <div class="field"><label>Rolle</label><select class="select" id="user-role">${Object.entries(meta.role_labels || {}).map(([key, label]) => `<option value="${key}" ${user.role === key ? "selected" : ""}>${esc(label)}</option>`).join("")}</select></div>
              <div class="field"><label>Fach</label><input class="input" id="user-subject" value="${esc(user.subject || "")}" /></div>
              <div class="field"><label>Klasse / Kurs</label><input class="input" id="user-class" value="${esc(user.class_code || "")}" /></div>
              <div class="field"><label>Ausweiskarte (NFC/Barcode)</label><input class="input mono" id="user-card" value="${esc(user.card_code || "")}" placeholder="z. B. STU-1001" />
                <div class="hint">Mit dieser Kartennummer funktioniert der Schnell-Scan am Ausleihkiosk.</div></div>
              <div class="field"><label>Abweichender Leerlauf-Timeout (Minuten)</label><input class="input" type="number" id="user-idle" value="${user.idle_minutes ?? ""}" placeholder="globale Einstellung verwenden" /></div>
              <div class="field"><label class="check" style="margin-top:22px"><input type="checkbox" id="user-exempt" ${user.auto_logout_exempt ? "checked" : ""} /><span><b>Von automatischer Abmeldung ausnehmen</b><small>Nur für dauerhaft betreute Stationen verwenden.</small></span></label></div>
              <div class="field span-all"><label class="check"><input type="checkbox" id="user-active" ${user.active === false ? "" : "checked"} /><span><b>Konto aktiv</b><small>Inaktive Benutzer können sich nicht anmelden.</small></span></label></div>
              <div class="field span-all"><div class="divider"></div><div class="section-title">Berechtigungen</div>
                <div class="hint mb-2">Alle Rechte werden angezeigt. Rechte aus Rolle und Gruppen sind vorausgewählt. Ein Häkchen entfernen verweigert das Recht für diese Person – auch wenn eine Gruppe oder die Rolle es gewährt.</div>
                ${permissionPresetSelect(presets, selectedPresetIds)}
                <div id="user-role-suggestions">${user.role !== "admin" ? roleSuggestionsBoxHtml(meta, user.role) : ""}</div>
                <div class="row mb-2" style="gap:8px;flex-wrap:wrap"><button type="button" class="btn btn--sm btn--ghost" id="save-permission-preset">Auswahl als Vorlage speichern</button></div>
                <div class="perm-grid">${permissionEditor(meta, user, { roleKey: user.role, rolePermissions: rolePermissions(meta, user.role), presetPermissions: presetPermissionsFor(presets, selectedPresetIds), openAll: true })}</div></div>
            </form>
          </div>
          <div class="card-body user-manage-save"><button class="btn btn--primary" id="user-save" type="button">${icon("check", 15)} Änderungen speichern</button></div>
        </section>

        <aside class="col" style="gap:16px">
          <section class="card">
            <div class="card-head">${icon("shield", 17)}<h3>Konto-Aktionen</h3></div>
            <div class="card-body"><div class="col" style="gap:8px">
              <button class="btn btn--soft" id="manage-password" style="justify-content:flex-start">${icon("key", 16)} Passwort zurücksetzen</button>
              ${user.totp_enabled ? `<button class="btn btn--soft" id="manage-reset-2fa" style="justify-content:flex-start">${icon("shield", 16)} 2FA zurücksetzen</button>` : ""}
              ${user.locked ? `<button class="btn btn--soft" id="manage-unlock" style="justify-content:flex-start">${icon("lock", 16)} Konto entsperren</button>` : ""}
              ${user.active ? `<button class="btn btn--danger" id="manage-deactivate" style="justify-content:flex-start">${icon("trash", 16)} Konto deaktivieren</button>` : ""}
              <div class="divider"></div>
              <div class="section-title">Privatsphäre & Daten</div>
              <button class="btn btn--soft" id="manage-export-data" style="justify-content:flex-start">${icon("download", 16)} Daten exportieren</button>
              ${anonymized ? `<div class="hint">Dieses Konto ist bereits anonymisiert. Verlauf und Audit-Daten bleiben erhalten.</div>` : `
                <button class="btn btn--soft" id="manage-anonymize" style="justify-content:flex-start" ${self ? "disabled" : ""}>${icon("shield", 16)} Konto anonymisieren</button>
                <button class="btn btn--danger" id="manage-delete" style="justify-content:flex-start" ${self ? "disabled" : ""}>${icon("trash", 16)} Konto löschen</button>
                <div class="hint">${self ? "Das eigene Konto kann nicht anonymisiert oder gelöscht werden." : "Anonymisieren ersetzt persönliche Daten und erhält Verlauf sowie Audit. Löschen entfernt das Konto nur, wenn keine Verlaufseinträge darauf verweisen."}</div>`}
            </div></div>
          </section>
          <section class="card">
            <div class="card-head">${icon("fingerprint", 17)}<h3>Sicherheit</h3></div>
            <div class="card-body">
              <div class="section-title">Fingerabdrücke</div>
              ${passkeys.length ? passkeys.map((passkey) => `<div class="list-item"><div class="list-main"><div class="list-title">${esc(passkey.label || "Fingerabdruck")}</div>
                  <div class="list-sub">Registriert ${esc(fmtDateTime(passkey.created_at))}${passkey.last_used_at ? ` · zuletzt genutzt ${esc(timeAgo(passkey.last_used_at))}` : ""}</div></div>
                  <button class="btn btn--sm btn--ghost" data-admin-remove-passkey="${esc(passkey.id)}" title="Fingerabdruck entfernen">${icon("trash", 13)}</button></div>`).join("") : `<p class="faint small">Keine Fingerabdrücke registriert.</p>`}
              <div class="divider"></div>
              <div class="section-title">Aktive Sitzungen</div>
              ${sessions.length ? sessions.map((session) => `<div class="list-item"><div class="list-main"><div class="list-title">${esc(session.kind === "kiosk" ? "Kiosk" : "Web")}</div>
                  <div class="list-sub">${esc(session.ip || "—")} · zuletzt aktiv ${esc(timeAgo(session.last_seen))}</div></div>
                  <button class="btn btn--sm btn--ghost" data-revoke-session="${esc(session.id)}">Abmelden</button></div>`).join("") : `<p class="faint small">Keine aktiven Sitzungen.</p>`}
              <div class="divider"></div>
              <div class="row between"><span class="faint small">Letzte Anmeldung</span><span class="small">${user.last_login_at ? esc(fmtDateTime(user.last_login_at)) : "nie"}</span></div>
              <div class="row between mt-1"><span class="faint small">Mindestbestand / Karte</span><span class="small mono">${esc(user.card_code || "—")}</span></div>
            </div>
          </section>
        </aside>
      </div>

      <section class="card mt-2" id="user-activity-card">
        <div class="card-head">${icon("activity", 17)}<h3>Aktivität</h3><span class="grow"></span><span class="faint tiny">Letzte 80 Ereignisse</span></div>
        <div class="card-body">
          <div class="metric-strip mb-2"><div><b>${(activity.loans || []).length}</b><span>Ausleihen</span></div><div><b>${(activity.tickets || []).length}</b><span>Tickets</span></div>
            <div><b>${passkeys.length}</b><span>Fingerabdrücke</span></div><div><b>${sessions.length}</b><span>Sitzungen</span></div></div>
          <div class="section-title">Audit-Ereignisse</div>
          <div class="table-wrap"><table class="table table-compact"><thead><tr><th>Wann</th><th>Aktion</th><th>Bereich</th><th>Details</th></tr></thead>
            <tbody>${audit.slice(0, 12).map((row) => `<tr><td class="cell-sub">${esc(fmtDateTime(row.ts))}</td><td>${esc(AUDIT_ACTIONS[row.action] || row.action)}</td><td class="cell-sub">${esc(ENTITY_LABELS[row.entity_type] || row.entity_type || "")}</td><td class="cell-sub"><code class="tiny">${esc(detailText(row.details).slice(0, 140))}</code></td></tr>`).join("") || `<tr><td colspan="4" class="faint">Keine Ereignisse</td></tr>`}</tbody></table></div>
          <div class="section-title mt-2">Anmeldungen</div>
          <div class="table-wrap"><table class="table table-compact"><thead><tr><th>Wann</th><th>Ergebnis</th><th>Methode</th><th>IP</th></tr></thead>
            <tbody>${logins.slice(0, 12).map((row) => `<tr><td class="cell-sub">${esc(fmtDateTime(row.ts))}</td><td>${row.ok ? badge("Erfolg", "ok") : badge("Fehlgeschlagen", "crit")}</td><td class="cell-sub">${esc(LOGIN_METHODS[row.method] || row.method || "Passwort")}</td><td class="cell-sub">${esc(row.ip || "")}</td></tr>`).join("") || `<tr><td colspan="4" class="faint">Keine Anmeldungen</td></tr>`}</tbody></table></div>
        </div>
      </section>
      <div class="note mt-2">${icon("shield", 15)}<div>Das Deaktivieren eines Benutzers oder eine Rollenänderung beendet sofort alle seine Sitzungen. Änderungen an einer Berechtigungsgruppe gelten sofort für alle zugeordneten Benutzer. Mindestens eine aktive Administration muss erhalten bleiben.</div></div>
    </div>`;
  },
  mount(root, data, ctx) {
    const { user } = data;
    root.querySelector("#user-access-preview")?.addEventListener("click", () => void openAccessPreview(user));
    wirePermissionControls(root, data.presets || [], data.meta, ctx);
    root.querySelector("#user-form")?.addEventListener("submit", (event) => event.preventDefault());
    const saveButton = root.querySelector("#user-save");
    saveButton?.addEventListener("click", async () => {
      await withBusy(saveButton, async () => {
        const { permissions, denied_permissions } = collectPermissions(root);
        try {
          await api.patch(`/api/admin/users/${user.id}`, {
            display_name: root.querySelector("#user-name").value.trim(),
            email: root.querySelector("#user-email").value.trim(),
            role: root.querySelector("#user-role").value,
            active: root.querySelector("#user-active").checked,
            subject: root.querySelector("#user-subject").value.trim(),
            class_code: root.querySelector("#user-class").value.trim(),
            card_code: root.querySelector("#user-card").value.trim(),
            permission_preset_ids: selectedUserPresetIds(root),
            permissions,
            denied_permissions,
            idle_minutes: root.querySelector("#user-idle").value || null,
            auto_logout_exempt: root.querySelector("#user-exempt").checked
          });
          toast("Benutzer aktualisiert");
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    });
    root.querySelector("#manage-password")?.addEventListener("click", () => openResetPasswordModal(user, ctx));
    root.querySelector("#manage-reset-2fa")?.addEventListener("click", async () => {
      const ok = await confirmDialog({ title: "2FA zurücksetzen?", text: `${user.display_name} kann sich danach wieder nur mit Passwort anmelden und 2FA neu einrichten.`, confirmLabel: "2FA zurücksetzen", danger: true });
      if (!ok) return;
      try {
        await api.del(`/api/admin/users/${user.id}/2fa`);
        toast("2FA zurückgesetzt");
        ctx.refresh();
      } catch (err) {
        toast(err.message, "error");
      }
    });
    root.querySelector("#manage-unlock")?.addEventListener("click", async () => {
      try {
        await api.post(`/api/admin/users/${user.id}/unlock`, {});
        toast("Konto entsperrt");
        ctx.refresh();
      } catch (err) {
        toast(err.message, "error");
      }
    });
    root.querySelector("#manage-deactivate")?.addEventListener("click", async () => {
      const ok = await confirmDialog({ title: "Konto deaktivieren?", text: `${user.display_name} verliert sofort den Zugriff.`, confirmLabel: "Deaktivieren", danger: true });
      if (!ok) return;
      try {
        await api.del(`/api/admin/users/${user.id}`);
        toast("Konto deaktiviert");
        ctx.refresh();
      } catch (err) {
        toast(err.message, "error");
      }
    });
    const exportButton = root.querySelector("#manage-export-data");
    exportButton?.addEventListener("click", async () => {
      await withBusy(exportButton, async () => {
        try {
          const data = await api.get(`/api/admin/users/${user.id}/personal-data`);
          const blob = new Blob([`${JSON.stringify(data, null, 2)}\n`], { type: "application/json" });
          const url = URL.createObjectURL(blob);
          const link = document.createElement("a");
          link.href = url;
          link.download = `personendaten-${String(user.username || "konto").replace(/[^a-zA-Z0-9._-]/g, "_")}-${new Date().toISOString().slice(0, 10)}.json`;
          document.body.appendChild(link);
          link.click();
          link.remove();
          URL.revokeObjectURL(url);
          toast("Persönliche Daten exportiert");
        } catch (err) {
          toast(err.message, "error");
        }
      });
    });
    root.querySelector("#manage-anonymize")?.addEventListener("click", () => openEraseAccountModal(user, "anonymize", ctx));
    root.querySelector("#manage-delete")?.addEventListener("click", () => openEraseAccountModal(user, "delete", ctx));
    root.querySelectorAll("[data-admin-remove-passkey]").forEach((button) => button.addEventListener("click", async () => {
      const ok = await confirmDialog({ title: "Fingerabdruck entfernen?", text: "Der Benutzer kann sich danach nicht mehr mit diesem Fingerabdruck anmelden.", confirmLabel: "Entfernen", danger: true });
      if (!ok) return;
      try {
        await api.del(`/api/admin/users/${user.id}/passkeys/${button.getAttribute("data-admin-remove-passkey")}`);
        toast("Fingerabdruck entfernt");
        ctx.refresh();
      } catch (err) {
        toast(err.message, "error");
      }
    }));
    root.querySelectorAll("[data-revoke-session]").forEach((button) => button.addEventListener("click", async () => {
      const ok = await confirmDialog({ title: "Sitzung beenden?", text: "Dieses Gerät muss sich erneut anmelden.", confirmLabel: "Abmelden", danger: true });
      if (!ok) return;
      try {
        await api.del(`/api/admin/sessions/${button.getAttribute("data-revoke-session")}`);
        toast("Sitzung beendet");
        ctx.refresh();
      } catch (err) {
        toast(err.message, "error");
      }
    }));
  }
});
const SETTING_GROUP_LABELS = { school: "Schule", branding: "Erscheinungsbild", login: "Anmeldeseite", security: "Sicherheit" };
const SETTING_LABELS = {
  name: "Name", short_name: "Kurzname", address: "Adresse", city: "Ort", website: "Website", contact_email: "Kontakt-E-Mail", logo: "Logo", lending_desk: "Ausleihschalter",
  accent: "Akzentfarbe", accent_soft: "Zweite Akzentfarbe (Rahmen & Flächen)", wall_title: "Titel der Monitoring-Wand",
  badge: "Kürzel im Logo (max. 6 Zeichen)", portal_title: "Name des Portals", welcome_title: "Überschrift der Anmeldung", welcome_text: "Einleitungstext der Anmeldung", login_note: "Hinweis unter der Anmeldung", side_title: "Überschrift der Infoseite", side_text: "Text der Infoseite", footer_left: "Fußzeile links", footer_note: "Fußzeile unter der Anmeldung", layout: "Aufbau", show_side: "Infoseite neben der Anmeldung anzeigen", features: "Bausteine der Infoseite",
  session_idle_minutes: "Sitzungs-Timeout (Minuten)", admin_idle_exempt: "Administration vom Leerlauf ausnehmen", staff_fingerprint_required: "Fingerabdruck für Personal", max_failed_logins: "Max. Fehlversuche", lockout_minutes: "Sperrdauer (Minuten)", password_min_length: "Mindestlänge Passwort", allow_password_login: "Passwortanmeldung erlauben", webauthn_rp_name: "WebAuthn-Anzeigename", kiosk_idle_minutes: "Kiosk-Timeout (Minuten)", audit_retention_days: "Aufbewahrung Audit-Protokoll (Tage)", session_max_hours: "Max. Sitzungsdauer (Stunden)",
  require_2fa_roles: "2FA verpflichtend für Rollen", require_2fa_grace_days: "2FA-Einrichtungsfrist (Tage)"
};
function settingLabel(key) {
  return SETTING_LABELS[key] || key.replace(/_/g, " ");
}
function logoPreviewHtml(value) {
  const url = logoUrl(value);
  return url ? `<img src="${esc(url)}" alt="Logo-Vorschau" />` : `<span class="faint small">Kein Logo</span>`;
}
function logoFieldHtml(path, value, fallbackValue = "") {
  const logo = logoPath(value) || logoPath(fallbackValue);
  const url = logoUrl(logo);
  return `<div class="field span-all">
    <label>Logo</label>
    <div class="logo-upload" data-logo-upload="${esc(path)}">
      <div class="logo-preview${url ? " has-logo" : ""}" data-logo-preview>${logoPreviewHtml(logo)}</div>
      <div class="logo-upload-controls">
        <div class="row" style="gap:8px;flex-wrap:wrap">
          <button type="button" class="btn btn--soft btn--sm" data-logo-choose>${icon("upload", 15)} Logo auswählen</button>
          <button type="button" class="btn btn--ghost btn--sm" data-logo-remove ${url ? "" : "hidden"}>Entfernen</button>
        </div>
        <input type="hidden" data-setting="${esc(path)}" data-type="string" value="${esc(logo)}" />
        <input type="file" accept="image/png,image/jpeg,image/webp" data-logo-file hidden />
        <div class="hint">PNG, JPG oder WebP, maximal 2 MB. Das Logo erscheint auf der Anmelde- und Einrichtungsseite, in der Seitenleiste, an der Ausleihtheke, auf der Wandanzeige und in Druckvorlagen.</div>
      </div>
    </div>
  </div>`;
}
function loginFeatureRowHtml(feature = {}) {
  const iconValue = LOGIN_FEATURE_ICONS.includes(feature.icon) ? feature.icon : "scan";
  return `<div class="login-feature-row" data-login-feature>
    <select class="select" data-feature-icon aria-label="Symbol">${LOGIN_FEATURE_ICONS.map((name) => `<option value="${name}" ${name === iconValue ? "selected" : ""}>${esc(LOGIN_FEATURE_ICON_LABELS[name] || name)}</option>`).join("")}</select>
    <input class="input" data-feature-title maxlength="60" placeholder="Titel" value="${esc(feature.title || "")}" />
    <input class="input" data-feature-text maxlength="120" placeholder="Beschreibung" value="${esc(feature.text || "")}" />
    <button type="button" class="btn btn--sm btn--ghost" data-login-feature-remove title="Baustein entfernen" aria-label="Baustein entfernen">${icon("trash", 14)}</button>
  </div>`;
}
function loginFeaturesHtml(features) {
  const list = Array.isArray(features) ? features.slice(0, 6) : [];
  return `<div class="field span-all" data-login-features>
    <label>${esc(settingLabel("features"))}</label>
    <div class="hint">Symbol, Titel und Beschreibung der Karten auf der Infoseite. Höchstens 6 Bausteine, leere Titel werden nicht gespeichert.</div>
    <div class="login-feature-rows" data-login-feature-list>${list.map((feature) => loginFeatureRowHtml(feature)).join("")}</div>
    <div><button type="button" class="btn btn--soft btn--sm" data-login-feature-add>${icon("plus", 14)} Baustein hinzufügen</button></div>
  </div>`;
}
function fieldHtml(path, value, key, fallbackValue = "") {
  if (key === "logo" && typeof value === "string") return logoFieldHtml(path, value, fallbackValue);
  if (path.startsWith("login.") && key === "layout") {
    return `<div class="field"><label>${esc(settingLabel(key))}</label><select class="select" data-setting="${esc(path)}" data-type="string">${LOGIN_LAYOUTS.map(([optionValue, optionLabel]) => `<option value="${esc(optionValue)}" ${String(value) === optionValue ? "selected" : ""}>${esc(optionLabel)}</option>`).join("")}</select></div>`;
  }
  if (path.startsWith("login.") && (key === "welcome_text" || key === "side_text")) {
    return `<div class="field span-all"><label>${esc(settingLabel(key))}</label><textarea class="textarea" style="min-height:76px" maxlength="${key === "side_text" ? 600 : 240}" data-setting="${esc(path)}" data-type="string">${esc(value)}</textarea></div>`;
  }
  const id = `set-${path.replace(/[^a-z0-9]/gi, "-")}`;
  if (Array.isArray(value) && key === "require_2fa_roles") {
    const roles = { admin: "Administrator", staff: "Ausleihteam / AG", teacher: "Lehrkraft", student: "Schüler/in" };
    return `<div class="field span-all" data-setting="${esc(path)}" data-type="roles"><label>${esc(settingLabel(key))}</label>
      <div class="row" style="gap:14px;flex-wrap:wrap">${Object.entries(roles).map(([role, label]) => `<label class="check"><input type="checkbox" value="${role}" ${value.includes(role) ? "checked" : ""} /><span>${esc(label)}</span></label>`).join("")}</div>
      <div class="hint">Mitglieder dieser Rollen müssen 2FA einrichten. Bestehende Konten erhalten die Einrichtungsfrist, bevor die Passwortanmeldung gesperrt wird.</div></div>`;
  }
  if (typeof value === "boolean") {
    return `<label class="check" style="margin:10px 0"><input type="checkbox" data-setting="${esc(path)}" data-type="bool" ${value ? "checked" : ""} />
      <span><b class="small">${esc(settingLabel(key))}</b></span></label>`;
  }
  if (typeof value === "number") {
    return `<div class="field"><label>${esc(settingLabel(key))}</label><input class="input" type="number" step="any" data-setting="${esc(path)}" data-type="number" value="${value}" /></div>`;
  }
  if (typeof value === "string") {
    const color = /color|accent/.test(key) ? normalizeHexColor(value, "") : "";
    return `<div class="field"><label>${esc(settingLabel(key))}</label>
      <input class="input" ${color ? 'type="color"' : 'type="text"'} data-setting="${esc(path)}" data-type="string" value="${esc(color || value)}" /></div>`;
  }
  return `<div class="field span-all"><label>${esc(settingLabel(key))} <span class="faint tiny">(strukturierter Wert)</span></label>
    <textarea class="textarea mono" style="min-height:100px" data-setting="${esc(path)}" data-type="json">${esc(JSON.stringify(value, null, 2))}</textarea></div>`;
}
function groupForm(group, values, options = {}) {
  const entries = Object.entries(values || {}).filter(([key]) => !(group === "school" && key === "logo"));
  const complex = entries.filter(([, v]) => v && typeof v === "object" && !Array.isArray(v) && Object.values(v).every((x) => typeof x === "number"));
  const loginFeatures = group === "login" ? entries.find(([key]) => key === "features") : null;
  const simple = entries.filter(([key, v]) => !complex.some(([k]) => k === key) && !(loginFeatures && key === "features"));
  return `<div class="settings-grid">
    ${simple.map(([key, value]) => fieldHtml(`${group}.${key}`, value, key, group === "branding" && key === "logo" ? options.logoFallback : "")).join("")}
    ${complex.map(([key, value]) => `<div class="field span-all"><label>${esc(settingLabel(key))}</label>
      <div class="settings-subgrid">${Object.entries(value).map(([subKey, subValue]) => fieldHtml(`${group}.${key}.${subKey}`, subValue, subKey)).join("")}</div></div>`).join("")}
    ${loginFeatures ? loginFeaturesHtml(values?.features) : ""}
  </div>
  ${group === "login" ? `<div class="hint" style="margin-top:10px">Platzhalter <code>{school}</code> und <code>{short_name}</code> werden durch den Schulnamen bzw. Kurznamen ersetzt.</div>` : ""}`;
}
page("/admin/settings", {
  permission: "settings.manage",
  title: "Einstellungen",
  refreshOn: ["settings"],
  async load(ctx) {
    const data = await api.get("/api/admin/settings");
    const requested = ctx.query.get("tab");
    if (requested === "plugins") {
      const plugins = await loadPluginsTab();
      return { ...data, group: data.groups[0], tab: "plugins", plugins };
    }
    const group = data.groups.includes(requested) ? requested : data.groups[0];
    return { ...data, group, tab: "settings", plugins: null };
  },
  render(data, ctx) {
    const pluginsTab = data.tab === "plugins";
    const values = data.settings?.[data.group] || {};
    const tabs = [
      ...data.groups.map((group) => `<a class="tab ${!pluginsTab && group === data.group ? "active" : ""}" href="#/admin/settings?tab=${group}">${esc(SETTING_GROUP_LABELS[group] || group)}</a>`),
      `<a class="tab ${pluginsTab ? "active" : ""}" href="#/admin/settings?tab=plugins">${icon("layers", 15)} Erweiterungen</a>`
    ].join("");
    return `<div class="page">
      ${pageHeader({
      title: pluginsTab ? "Erweiterungen" : "Systemeinstellungen",
      sub: pluginsTab
        ? "Erweiterungen per GitHub-Link installieren, automatisch aktualisieren und verwalten. Jede aktive Erweiterung bietet einen Doku-Link."
        : "Zentrale Konfiguration für Schuldaten, Erscheinungsbild, Anmeldeseite und Sicherheit. Alle weiteren Einstellungen (Stundenplan, Ausleihe, Monitoring, 3D-Druck, Inventar, Aufbewahrung, Benachrichtigungen, Tickets und Räume) ändern Sie per CLI: bun run settings -- --help"
    })}
      <div class="tabs">${tabs}</div>
      ${pluginsTab ? renderPluginsPanel(data.plugins) : `<div class="card"><div class="card-body">
        <div class="row between mb-2"><div><b>${esc(SETTING_GROUP_LABELS[data.group] || data.group)}</b>
          <div class="faint tiny">Änderungen gelten sofort für alle Benutzer und Geräte.</div></div>${badge(SETTING_GROUP_LABELS[data.group] || data.group, "info")}</div>
        ${groupForm(data.group, values, { logoFallback: ctx.refs?.school?.logo || "" })}
        <div class="right mt-2"><button class="btn btn--primary" id="save-settings-2">${icon("check", 16)} ${esc(SETTING_GROUP_LABELS[data.group] || data.group)} speichern</button></div>
      </div></div>`}
    </div>`;
  },
  mount(root, data, ctx) {
    if (data.tab === "plugins") {
      mountPluginsPanel(root, data.plugins, ctx);
      return;
    }
    const collect = () => {
      const patch = {};
      root.querySelectorAll("[data-setting]").forEach((input) => {
        const path = input.getAttribute("data-setting").split(".");
        const type = input.getAttribute("data-type");
        let value;
        if (type === "roles")
          value = [...input.querySelectorAll("input:checked")].map((box) => box.value);
        else if (type === "bool")
          value = input.checked;
        else if (type === "number")
          value = Number(input.value);
        else if (type === "json") {
          try {
            value = JSON.parse(input.value);
          } catch {
            throw new Error("Ungültiges JSON in einer strukturierten Einstellung. Bitte korrigieren Sie es vor dem Speichern.");
          }
        } else
          value = input.value;
        let cursor = patch;
        for (let i = 0;i < path.length - 1; i++) {
          cursor[path[i]] = cursor[path[i]] || {};
          cursor = cursor[path[i]];
        }
        cursor[path[path.length - 1]] = value;
      });
      if (data.group === "login") {
        const features = [];
        root.querySelectorAll("[data-login-feature]").forEach((row) => {
          const title = row.querySelector("[data-feature-title]")?.value.trim() || "";
          if (!title)
            return;
          features.push({
            icon: row.querySelector("[data-feature-icon]")?.value || "scan",
            title,
            text: row.querySelector("[data-feature-text]")?.value.trim() || "",
          });
        });
        patch.login = patch.login || {};
        patch.login.features = features;
      }
      return patch;
    };
    const featureList = root.querySelector("[data-login-feature-list]");
    root.querySelector("[data-login-feature-add]")?.addEventListener("click", () => {
      if (!featureList)
        return;
      if (featureList.querySelectorAll("[data-login-feature]").length >= 6) {
        toast("Es sind höchstens 6 Bausteine möglich.", "error");
        return;
      }
      featureList.insertAdjacentHTML("beforeend", loginFeatureRowHtml());
    });
    featureList?.addEventListener("click", (event) => {
      const button = event.target.closest?.("[data-login-feature-remove]");
      if (!button)
        return;
      button.closest("[data-login-feature]")?.remove();
    });
    const setLogoPreview = (preview, remove, value) => {
      const logo = logoPath(value);
      preview.innerHTML = logoPreviewHtml(logo);
      preview.classList.toggle("has-logo", Boolean(logo));
      remove.hidden = !logo;
    };
    root.querySelectorAll("[data-logo-upload]").forEach((box) => {
      const hidden = box.querySelector('input[type="hidden"][data-setting]');
      const fileInput = box.querySelector("[data-logo-file]");
      const preview = box.querySelector("[data-logo-preview]");
      const choose = box.querySelector("[data-logo-choose]");
      const remove = box.querySelector("[data-logo-remove]");
      if (!hidden || !fileInput || !preview || !choose || !remove)
        return;
      choose.addEventListener("click", () => fileInput.click());
      fileInput.addEventListener("change", async () => {
        const file = fileInput.files?.[0];
        if (!file)
          return;
        if (file.size > 2 * 1024 * 1024) {
          toast("Das Logo darf höchstens 2 MB groß sein.", "error");
          fileInput.value = "";
          return;
        }
        const form = new FormData();
        form.append("file", file, file.name);
        await withBusy(choose, async () => {
          try {
            const result = await api.upload("/api/admin/settings/logo", form);
            hidden.value = result.logo || "";
            setLogoPreview(preview, remove, hidden.value);
            toast("Logo hochgeladen. Bitte unten speichern.");
          } catch (err) {
            toast(err.message, "error");
          } finally {
            fileInput.value = "";
          }
        });
      });
      remove.addEventListener("click", () => {
        hidden.value = "";
        setLogoPreview(preview, remove, "");
      });
    });
    const save = async (event) => {
      await withBusy(event?.currentTarget, async () => {
        try {
          await api.patch("/api/admin/settings", { group: data.group, patch: collect()[data.group] || {} });
          await ctx.refreshRefs?.();
          toast("Einstellungen gespeichert");
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    };
    root.querySelector("#save-settings-2")?.addEventListener("click", save);
  }
});
page("/admin/audit", {
  permission: "audit.view",
  title: "Audit-Protokoll",
  async load(ctx) {
    const limit = 100;
    const offset = Math.max(0, Number(ctx.query.get("offset")) || 0);
    const filters = {
      user_id: ctx.query.get("user_id") || "",
      action: ctx.query.get("action") || "",
      entity: ctx.query.get("entity") || "",
      from: ctx.query.get("from") || "",
      to: ctx.query.get("to") || "",
      q: ctx.query.get("q") || ""
    };
    const [audit, logins] = await Promise.all([
      api.get("/api/admin/audit", { ...filters, limit, offset }),
      api.get("/api/admin/logins")
    ]);
    return { ...audit, logins: logins.logins || [], tab: ctx.query.get("tab") || "audit", filters, limit, offset };
  },
  render(data, ctx) {
    const baseParams = new URLSearchParams;
    for (const [key, value] of Object.entries(data.filters || {})) if (value) baseParams.set(key, String(value));
    const exportParams = new URLSearchParams(baseParams);
    const exportHref = `/api/admin/audit/export${exportParams.toString() ? `?${exportParams}` : ""}`;
    const pageLink = (offset) => {
      const params = new URLSearchParams(baseParams);
      if (offset > 0) params.set("offset", String(offset));
      return `#/admin/audit${params.toString() ? `?${params}` : ""}`;
    };
    const prevOffset = Math.max(0, Number(data.offset || 0) - Number(data.limit || 100));
    const nextOffset = Number(data.offset || 0) + Number(data.limit || 100);
    const total = Number(data.total || (data.audit || []).length);
    return `<div class="page">
      ${pageHeader({ title: "Audit-Protokoll", sub: "Wer wann was getan hat – jede zustandsändernde Aktion mit IP-Adresse und Details." })}
      <div class="tabs">
        <a class="tab ${data.tab === "audit" ? "active" : ""}" href="#/admin/audit">${icon("list", 15)} Audit-Ereignisse</a>
        <a class="tab ${data.tab === "logins" ? "active" : ""}" href="#/admin/audit?tab=logins">${icon("key", 15)} Anmeldungen</a>
      </div>
      ${data.tab === "logins" ? `<div class="card"><div class="card-body card-body--flush"><div class="table-wrap"><table class="table">
            <thead><tr><th>Wann</th><th>Benutzer</th><th>Ergebnis</th><th>Methode</th><th>IP</th><th>Browserkennung</th></tr></thead>
            <tbody>${(data.logins || []).map((row) => `<tr><td>${esc(fmtDateTime(row.ts))}</td><td>${esc(row.username || row.user_name || "—")}</td>
              <td>${row.ok ? badge("Erfolg", "ok") : badge(LOGIN_REASONS[row.reason] || row.reason || "Fehlgeschlagen", "crit")}</td><td>${esc(LOGIN_METHODS[row.method] || row.method || "Passwort")}</td>
              <td class="mono cell-sub">${esc(row.ip || "")}</td><td class="cell-sub" style="max-width:320px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(row.user_agent || "")}</td></tr>`).join("") || `<tr><td colspan="6"><div class="empty"><p class="faint">Keine Anmeldungen protokolliert.</p></div></td></tr>`}</tbody></table></div></div></div>` : `<div class="card">
            <div class="card-body"><form id="audit-filter" class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end">
              <div class="field" style="min-width:180px"><label>Benutzer</label><select class="select" name="user_id"><option value="">Alle Benutzer</option>${(data.users || []).map((user) => `<option value="${esc(user.id)}" ${data.filters.user_id === user.id ? "selected" : ""}>${esc(user.display_name)} (@${esc(user.username)})</option>`).join("")}</select></div>
              <div class="field" style="min-width:170px"><label>Aktion</label><input class="input" name="action" list="audit-actions" value="${esc(data.filters.action || "")}" placeholder="z. B. loan" />
                <datalist id="audit-actions">${(data.actions || []).map((action) => `<option value="${esc(action)}"></option>`).join("")}</datalist></div>
              <div class="field" style="min-width:150px"><label>Bereich</label><select class="select" name="entity"><option value="">Alle Bereiche</option>${Object.keys(ENTITY_LABELS).map((e) => `<option value="${e}" ${data.filters.entity === e ? "selected" : ""}>${ENTITY_LABELS[e]}</option>`).join("")}</select></div>
              <div class="field"><label>Von</label><input class="input" type="date" name="from" value="${esc(data.filters.from || "")}" /></div>
              <div class="field"><label>Bis</label><input class="input" type="date" name="to" value="${esc(data.filters.to || "")}" /></div>
              <div class="field" style="min-width:180px"><label>Textsuche</label><input class="input" name="q" value="${esc(data.filters.q || "")}" placeholder="Details, IP, Name…" /></div>
              <button class="btn btn--sm btn--soft" type="submit">${icon("filter", 14)} Filtern</button>
              <a class="btn btn--sm btn--ghost" href="#/admin/audit">Zurücksetzen</a>
              ${ctx.has("export.data") ? `<a class="btn btn--sm btn--soft" href="${exportHref}">${icon("download", 14)} CSV</a>` : ""}
            </form></div>
            <div class="card-body card-body--flush"><div class="table-wrap"><table class="table">
              <thead><tr><th>Wann</th><th>Benutzer</th><th>Aktion</th><th>Bereich</th><th>Details</th><th>IP</th></tr></thead>
              <tbody>${(data.audit || []).map((row) => `<tr><td class="cell-sub">${esc(fmtDateTime(row.ts))}</td><td>${esc(row.user_name || "System")}</td>
                <td><span class="mono small">${esc(AUDIT_ACTIONS[row.action] || row.action)}</span></td><td class="cell-sub">${esc(ENTITY_LABELS[row.entity_type] || row.entity_type || "")}</td>
                <td class="cell-sub" style="max-width:420px"><code class="tiny">${esc(detailText(row.details).slice(0, 160))}</code></td><td class="mono cell-sub">${esc(row.ip || "")}</td></tr>`).join("") || `<tr><td colspan="6"><div class="empty"><p class="faint">Keine Audit-Ereignisse passen zu diesen Filtern.</p></div></td></tr>`}</tbody></table></div>
              <div class="row between" style="padding:10px 14px;border-top:1px solid var(--border-soft)"><span class="faint tiny">${total ? `${Number(data.offset || 0) + 1}–${Math.min(total, Number(data.offset || 0) + (data.audit || []).length)} von ${total}` : "0 Einträge"}</span>
                <div class="row" style="gap:6px"><a class="btn btn--sm ${Number(data.offset || 0) <= 0 ? "disabled" : ""}" ${Number(data.offset || 0) <= 0 ? "aria-disabled=\"true\"" : `href="${pageLink(prevOffset)}"`}>Zurück</a>
                  <a class="btn btn--sm ${nextOffset >= total ? "disabled" : ""}" ${nextOffset >= total ? "aria-disabled=\"true\"" : `href="${pageLink(nextOffset)}"`}>Weiter</a></div></div>
            </div></div>`}
    </div>`;
  },
  mount(root) {
    root.querySelector("#audit-filter")?.addEventListener("submit", (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const params = new URLSearchParams;
      for (const key of ["user_id", "action", "entity", "from", "to", "q"]) {
        if (form.elements[key]?.value?.trim()) params.set(key, form.elements[key].value.trim());
      }
      location.hash = `#/admin/audit${params.toString() ? `?${params}` : ""}`;
    });
  }
});

export { NEW_USER_STEPS, accessPreviewHtml, collectPermissions, detailText, fieldHtml, groupForm, openActivity, openUserModal, permissionEditor, permissionPresetSelect, validateNewUserAccess, validateNewUserPerson };
