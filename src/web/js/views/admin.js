import { api } from "../api.js";
import { page } from "../router.js";
import { avatar, badge, bytes, confirmDialog, esc, fmtDateTime, icon, openModal, passwordPolicyHint, timeAgo, toast, withBusy } from "../ui.js";
import { pageHeader } from "./shared.js";

const AUDIT_ACTIONS = { "plugin.installed": "Erweiterung installiert", "plugin.removed": "Erweiterung entfernt", "plugin.failed": "Erweiterung abgelehnt", "plugin.failed_cleared": "Fehlerliste geleert", "plugin.rescan": "Plugin-Ordner geprüft", "auth.login": "Anmeldung", "auth.logout": "Abmeldung", "setup.completed": "Einrichtung abgeschlossen", "vault.created": "Passwort-Eintrag erstellt", "vault.updated": "Passwort-Eintrag geändert", "vault.deleted": "Passwort-Eintrag gelöscht", "vault.revealed": "Passwort angezeigt", "vault.reauth_failed": "Passwortbestätigung fehlgeschlagen", "loan.issued": "Ausleihe ausgegeben", "loan.returned": "Ausleihe zurückgegeben", "loan.created": "Ausleihe erstellt", "loan.updated": "Ausleihe aktualisiert", "loan.cancelled": "Ausleihe storniert", "item.created": "Gerät erstellt", "item.updated": "Gerät aktualisiert", "item.deleted": "Gerät gelöscht", "ticket.created": "Ticket erstellt", "ticket.updated": "Ticket aktualisiert", "print.approved": "Druck genehmigt", "print.created": "Druck erstellt", "print.failed": "Druck fehlgeschlagen", "print.completed": "Druck abgeschlossen", "settings.updated": "Einstellungen aktualisiert", "user.created": "Benutzer erstellt", "user.updated": "Benutzer aktualisiert", "user.password_reset": "Passwort zurückgesetzt", "import.completed": "Import abgeschlossen", "auth.login_failed": "Anmeldung fehlgeschlagen", "auth.password_changed": "Passwort geändert", "auth.passkey_added": "Fingerabdruck hinzugefügt", "auth.passkey_removed": "Fingerabdruck entfernt", "auth.session_revoked": "Sitzung beendet", "session.revoked": "Sitzung beendet", "user.deactivated": "Benutzer deaktiviert", "user.unlocked": "Benutzer entsperrt", "loan.requested": "Ausleihe angefragt", "loan.approved": "Ausleihe genehmigt", "loan.rejected": "Ausleihe abgelehnt", "item.status_changed": "Gerätestatus geändert", "item.charged": "Gerät geladen", "ticket.commented": "Ticket kommentiert", "ticket.category_created": "Ticket-Kategorie erstellt", "ticket.category_updated": "Ticket-Kategorie geändert", "print.started": "Druck gestartet", "print.rejected": "Druck abgelehnt", "room.created": "Raum erstellt", "room.updated": "Raum aktualisiert", "room.archived": "Raum archiviert", "room.deleted": "Raum gelöscht", "repair.created": "Reparatur erstellt", "repair.updated": "Reparatur aktualisiert", "storage.created": "Lagerort erstellt", "storage.updated": "Lagerort aktualisiert", "storage.deleted": "Lagerort gelöscht", "kit.created": "Geräteset erstellt", "kit.updated": "Geräteset aktualisiert", "kit.deleted": "Geräteset gelöscht", "consumable.created": "Verbrauchsmaterial erstellt", "consumable.updated": "Verbrauchsmaterial geändert", "consumable.adjusted": "Bestand angepasst", "outage.created": "Ausfall gemeldet", "outage.closed": "Ausfall behoben", "outage.updated": "Ausfall aktualisiert", "facilities.plan_removed": "Gebäudeplan entfernt", "facilities.plan_uploaded": "Gebäudeplan hochgeladen", "network.probe_manual": "Netzwerkmessung manuell", "audit.started": "Inventur gestartet", "audit.finished": "Inventur abgeschlossen", "backup.created": "Sicherung erstellt", "demo.loaded": "Demodaten geladen", "demo.purged": "Demodaten entfernt", "event.created": "Veranstaltung erstellt", "event.updated": "Veranstaltung aktualisiert", "event.deleted": "Veranstaltung gelöscht", "event.task_created": "Veranstaltungsaufgabe erstellt", "event.task_updated": "Veranstaltungsaufgabe aktualisiert", "settings.reset": "Einstellungen zurückgesetzt", "vault.unlocked": "Passwortmanager entsperrt", "vault.second_factor_failed": "Zweite Bestätigung fehlgeschlagen", "kb.created": "Hilfeartikel erstellt", "kb.updated": "Hilfeartikel geändert", "kb.deleted": "Hilfeartikel gelöscht", "event.equipment_added": "Technik hinzugefügt", "event.schedule_added": "Zeitplan ergänzt", "event.technik_reserved": "Technik reserviert", "event.template_created": "Vorlage erstellt", "event.template_deleted": "Vorlage gelöscht", "filament.created": "Filament erstellt", "filament.refilled": "Filament aufgefüllt", "filament.updated": "Filament aktualisiert", "item.photo": "Gerätefoto geändert", "printer.created": "Drucker erstellt", "printer.token_rotated": "Drucker-Token erneuert", "task.deleted": "Aufgabe gelöscht", "task.project_created": "Projekt erstellt", "task.project_deleted": "Projekt gelöscht", "user.passkey_removed": "Fingerabdruck entfernt" };
const ENTITY_LABELS = { plugin: "Erweiterung", item: "Gerät", loan: "Ausleihe", ticket: "Ticket", print: "Druck", user: "Benutzer", settings: "Einstellungen", room: "Raum", event: "Veranstaltung", article: "Artikel", auth: "Anmeldung", vault: "Passwortmanager", system: "System", backup: "Sicherung", consumable: "Verbrauchsmaterial", demo: "Demodaten", facilities: "Gebäudepläne", filament: "Filament", kb: "Hilfeartikel", kit: "Geräteset", network: "Netzwerk", outage: "Ausfall", printer: "Drucker", repair: "Reparatur", session: "Sitzung", setup: "Einrichtung", storage: "Lagerort", task: "Aufgabe", audit: "Inventur", event_template: "Veranstaltungsvorlage", task_project: "Projekt", ticket_category: "Ticket-Kategorie" };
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
function permissionEditor(meta, user) {
  const granted = new Set(user?.permissions || []);
  const denied = new Set(user?.denied_permissions || []);
  return (meta.permission_groups || []).map((group) => `<div class="perm-group"><div class="section-title">${esc(group.label)}</div>
        ${group.permissions.map((key) => `<div class="perm-row">
              <input type="checkbox" id="perm-${esc(key)}" data-perm="${esc(key)}" ${granted.has(key) ? "checked" : ""} />
              <label class="grow" for="perm-${esc(key)}"><b class="small">${esc(meta.permission_labels?.[key] || key)}</b><div class="faint tiny mono">${esc(key)}</div></label>
              <label class="check tiny" title="Ausdrücklich verweigern"><input type="checkbox" data-deny="${esc(key)}" ${denied.has(key) ? "checked" : ""} /><span>verweigern</span></label>
            </div>`).join("")}</div>`).join("");
}
function collectPermissions(modal) {
  const permissions = [...modal.querySelectorAll("[data-perm]:checked")].map((box) => box.getAttribute("data-perm"));
  const denied_permissions = [...modal.querySelectorAll("[data-deny]:checked")].map((box) => box.getAttribute("data-deny"));
  return { permissions, denied_permissions };
}
function openUserModal(user, meta, ctx, presets = []) {
  const isNew = !user;
  openModal({
    title: isNew ? "Benutzer hinzufügen" : `${user.display_name} bearbeiten`,
    size: "wide",
    body: `<div class="form-grid" id="user-form">
      <div class="field"><label>Benutzername *</label><input class="input" id="user-username" value="${esc(user?.username || "")}" ${isNew ? "" : "disabled"} /></div>
      <div class="field"><label>Anzeigename *</label><input class="input" id="user-name" value="${esc(user?.display_name || "")}" /></div>
      <div class="field"><label>E-Mail</label><input class="input" type="email" id="user-email" value="${esc(user?.email || "")}" /></div>
      <div class="field"><label>Rolle</label><select class="select" id="user-role">${Object.entries(meta.role_labels || {}).map(([key, label]) => `<option value="${key}" ${user?.role === key ? "selected" : ""}>${esc(label)}</option>`).join("")}</select></div>
      <div class="field"><label>Fach</label><input class="input" id="user-subject" value="${esc(user?.subject || "")}" /></div>
      <div class="field"><label>Klasse / Kurs</label><input class="input" id="user-class" value="${esc(user?.class_code || "")}" /></div>
      <div class="field"><label>Ausweiskarte (NFC/Barcode)</label><input class="input mono" id="user-card" value="${esc(user?.card_code || "")}" placeholder="z. B. STU-1001" />
        <div class="hint">Mit dieser Kartennummer funktioniert der Schnell-Scan am Ausleihkiosk.</div></div>
      ${isNew ? `<div class="field span-2"><label>Initiales Passwort *</label><input class="input" id="user-password" type="text" placeholder="${esc(passwordPolicyHint(ctx.me?.security?.password_min_length || 10))}" />
        <div class="hint">Der Benutzer muss es bei der ersten Anmeldung ändern.</div></div>` : ""}
      <div class="field"><label>Abweichender Leerlauf-Timeout (Minuten)</label><input class="input" type="number" id="user-idle" value="${user?.idle_minutes ?? ""}" placeholder="globale Einstellung verwenden" /></div>
      <div class="field"><label class="check" style="margin-top:22px"><input type="checkbox" id="user-exempt" ${user?.auto_logout_exempt ? "checked" : ""} /><span><b>Von automatischer Abmeldung ausnehmen</b><small>Nur für dauerhaft betreute Stationen verwenden.</small></span></label></div>
      <div class="field span-all"><label class="check"><input type="checkbox" id="user-active" ${user?.active === false ? "" : "checked"} /><span><b>Konto aktiv</b><small>Inaktive Benutzer können sich nicht anmelden.</small></span></label></div>
      <div class="field span-all"><div class="divider"></div><div class="section-title">Berechtigungen</div>
        <div class="hint mb-2">Rollen-Voreinstellungen gelten automatisch. Kategorie-Scopes unter „Passwortmanager – Kategorien“ steuern, welche Vault-Einträge der Benutzer sehen oder bearbeiten darf.</div>
        ${presets.length ? `<div class="row mb-2" style="gap:8px;flex-wrap:wrap"><select class="select" id="user-permission-preset" style="max-width:300px"><option value="">Berechtigungsvorlage wählen…</option>${presets.map((preset) => `<option value="${esc(preset.id)}">${esc(preset.name)}${preset.builtin ? "" : " (eigene)"}</option>`).join("")}</select>
          <button type="button" class="btn btn--sm btn--soft" id="apply-permission-preset">Vorlage anwenden</button><button type="button" class="btn btn--sm btn--ghost" id="save-permission-preset">Auswahl als Vorlage speichern</button></div>` : ""}
        <div class="perm-grid">${permissionEditor(meta, user)}</div></div>
    </div>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="user-save">${isNew ? "Benutzer erstellen" : "Änderungen speichern"}</button>`,
    onMount: (modal, close) => {
      modal.querySelector("#apply-permission-preset")?.addEventListener("click", () => {
        const presetId = modal.querySelector("#user-permission-preset").value;
        const preset = presets.find((entry) => entry.id === presetId);
        if (!preset) {
          toast("Bitte zuerst eine Vorlage wählen.", "warn");
          return;
        }
        const allowed = new Set(preset.permissions || []);
        modal.querySelectorAll("[data-perm]").forEach((box) => { box.checked = allowed.has(box.getAttribute("data-perm")); });
        toast(`Vorlage „${preset.name}“ angewendet`);
      });
      modal.querySelector("#save-permission-preset")?.addEventListener("click", () => {
        const permissions = collectPermissions(modal).permissions;
        if (!permissions.length) {
          toast("Bitte zuerst mindestens eine Berechtigung auswählen.", "warn");
          return;
        }
        openModal({
          title: "Berechtigungsvorlage speichern",
          size: "narrow",
          body: `<div class="field"><label>Name der Vorlage *</label><input class="input" id="preset-name" placeholder="z. B. Medien-Scouts" /></div>
            <div class="field mt-1"><label>Beschreibung</label><textarea class="textarea" id="preset-description" placeholder="Wofür ist diese Vorlage gedacht?"></textarea></div>`,
          footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="preset-save">Vorlage speichern</button>`,
          onMount: (presetModal, presetClose) => {
            presetModal.querySelector("#preset-save").addEventListener("click", async () => {
              const name = presetModal.querySelector("#preset-name").value.trim();
              if (name.length < 2) {
                toast("Bitte einen Namen für die Vorlage eingeben.", "warn");
                return;
              }
              try {
                await api.post("/api/admin/permission-presets", { name, description: presetModal.querySelector("#preset-description").value.trim(), permissions });
                toast("Berechtigungsvorlage gespeichert");
                presetClose();
                ctx.refresh();
              } catch (err) {
                toast(err.message, "error");
              }
            });
          }
        });
      });
      const saveButton = modal.querySelector("#user-save");
      saveButton.addEventListener("click", async () => {
        await withBusy(saveButton, async () => {
          const { permissions, denied_permissions } = collectPermissions(modal);
          if (isNew) {
            const username = modal.querySelector("#user-username").value.trim();
            const display_name = modal.querySelector("#user-name").value.trim();
            const password = modal.querySelector("#user-password").value;
            if (!username || !display_name || !password) {
              toast("Benutzername, Name und Passwort sind erforderlich.", "warn");
              return;
            }
            try {
              await api.post("/api/admin/users", {
                username,
                display_name,
                email: modal.querySelector("#user-email").value.trim(),
                role: modal.querySelector("#user-role").value,
                password,
                subject: modal.querySelector("#user-subject").value.trim(),
                class_code: modal.querySelector("#user-class").value.trim(),
                card_code: modal.querySelector("#user-card").value.trim(),
                permissions,
                denied_permissions,
                idle_minutes: modal.querySelector("#user-idle").value || null,
                auto_logout_exempt: modal.querySelector("#user-exempt").checked
              });
              toast("Benutzer erstellt");
              close();
              ctx.refresh();
            } catch (err) {
              toast(err.message, "error");
            }
            return;
          }
          try {
            await api.patch(`/api/admin/users/${user.id}`, {
              display_name: modal.querySelector("#user-name").value.trim(),
              email: modal.querySelector("#user-email").value.trim(),
              role: modal.querySelector("#user-role").value,
              active: modal.querySelector("#user-active").checked,
              subject: modal.querySelector("#user-subject").value.trim(),
              class_code: modal.querySelector("#user-class").value.trim(),
              card_code: modal.querySelector("#user-card").value.trim(),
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
      sub: "Konten, Rollen, fein abgestufte Berechtigungen, Fingerabdrücke und Anmeldesicherheit.",
      actions: `<button class="btn btn--soft" id="manage-presets">${icon("shield", 16)} Vorlagen</button><button class="btn btn--primary" id="add-user">${icon("plus", 16)} Benutzer hinzufügen</button>`
    })}
      <div class="card"><div class="card-body card-body--flush">
        <div class="table-wrap"><table class="table">
          <thead><tr><th>Benutzer</th><th>Rolle</th><th>Status</th><th class="num">Ausleihen</th><th class="num">Tickets</th><th class="num">Sitzungen</th><th class="num">Fingerabdrücke</th><th>Letzte Anmeldung</th><th></th></tr></thead>
          <tbody>${data.users.map((user) => `<tr>
            <td><div class="row" style="gap:10px">${avatar(user.display_name, user.avatar_color)}<div><div class="cell-main">${esc(user.display_name)}</div><div class="cell-sub">@${esc(user.username)}${user.email ? ` · ${esc(user.email)}` : ""}</div></div></div></td>
            <td>${badge({ admin: "Administration", staff: "Ausleihteam", teacher: "Lehrkraft", student: "Schüler/in" }[user.role] || user.role, user.role === "admin" ? "purple" : user.role === "staff" ? "info" : "neutral")}</td>
            <td>${user.active ? badge("Aktiv", "ok") : badge("Inaktiv", "neutral")}${user.locked ? badge("Gesperrt", "crit") : ""}${user.auto_logout_exempt ? badge("Keine Auto-Abmeldung", "warn") : ""}${user.totp_enabled ? badge("2FA", "ok") : ""}</td>
            <td class="num">${user.loan_count}</td><td class="num">${user.ticket_count}</td><td class="num">${user.session_count}</td><td class="num">${user.passkey_count}</td>
            <td class="cell-sub">${user.last_login_at ? esc(timeAgo(user.last_login_at)) : "nie"}</td>
            <td class="right"><div class="btn-row" style="justify-content:flex-end">
              <button class="btn btn--sm btn--ghost" data-activity="${esc(user.id)}">Aktivität</button>
              <button class="btn btn--sm btn--soft" data-edit-user="${esc(user.id)}">Bearbeiten</button>
            </div></td></tr>`).join("")}</tbody></table></div>
      </div></div>
      <div class="note">${icon("shield", 15)}<div>Das Deaktivieren eines Benutzers oder eine Rollenänderung beendet sofort alle seine Sitzungen. Mindestens eine aktive Administration muss erhalten bleiben.</div></div>
    </div>`;
  },
  mount(root, data, ctx) {
    root.querySelector("#add-user")?.addEventListener("click", () => openUserModal(null, data.meta, ctx, data.presets || []));
    root.querySelector("#manage-presets")?.addEventListener("click", () => {
      openModal({
        title: "Berechtigungsvorlagen",
        size: "wide",
        body: `<p class="muted small mb-2">Vorlagen setzen die angehakten Berechtigungen im Benutzerformular. Standardvorlagen bleiben erhalten; eigene Vorlagen können gelöscht werden.</p>
          <div class="list">${(data.presets || []).map((preset) => `<div class="list-item"><div class="list-main"><div class="list-title">${esc(preset.name)} ${preset.builtin ? badge("Standard", "neutral") : badge("Eigene", "info")}</div>
            <div class="list-sub">${esc(preset.description || "")} · ${(preset.permissions || []).length} Berechtigung(en)</div></div>
            ${preset.builtin ? "" : `<button class="btn btn--sm btn--danger" data-delete-preset="${esc(preset.id)}">Löschen</button>`}</div>`).join("") || `<p class="faint small">Keine Vorlagen vorhanden.</p>`}</div>`,
        footer: `<button class="btn" data-close>Schließen</button>`,
        onMount: (modal, close) => {
          modal.querySelectorAll("[data-delete-preset]").forEach((button) => button.addEventListener("click", async () => {
            const ok = await confirmDialog({ title: "Vorlage löschen?", text: "Bereits zugewiesene Berechtigungen bleiben bestehen.", confirmLabel: "Löschen", danger: true });
            if (!ok) return;
            try {
              await api.del(`/api/admin/permission-presets/${button.getAttribute("data-delete-preset")}`);
              toast("Vorlage gelöscht");
              close();
              ctx.refresh();
            } catch (err) {
              toast(err.message, "error");
            }
          }));
        }
      });
    });
    root.querySelectorAll("[data-edit-user]").forEach((button) => {
      button.addEventListener("click", () => {
        const user = data.users.find((u) => u.id === button.getAttribute("data-edit-user"));
        openModal({
          title: `${user.display_name} verwalten`,
          size: "narrow",
          body: `<div class="col" style="gap:8px">
            <button class="btn btn--soft" id="manage-edit" style="justify-content:flex-start">${icon("edit", 16)} Profil & Berechtigungen bearbeiten</button>
            <button class="btn btn--soft" id="manage-password" style="justify-content:flex-start">${icon("key", 16)} Passwort zurücksetzen</button>
            ${user.totp_enabled ? `<button class="btn btn--soft" id="manage-reset-2fa" style="justify-content:flex-start">${icon("shield", 16)} 2FA zurücksetzen</button>` : ""}
            ${user.locked ? `<button class="btn btn--soft" id="manage-unlock" style="justify-content:flex-start">${icon("lock", 16)} Konto entsperren</button>` : ""}
            <button class="btn btn--ghost" id="manage-activity" style="justify-content:flex-start">${icon("activity", 16)} Aktivität anzeigen</button>
            ${user.active ? `<button class="btn btn--danger" id="manage-deactivate" style="justify-content:flex-start">${icon("trash", 16)} Konto deaktivieren</button>` : ""}
          </div>`,
          footer: `<button class="btn" data-close>Schließen</button>`,
          onMount: (modal, close) => {
            modal.querySelector("#manage-edit").addEventListener("click", () => {
              close();
              openUserModal(user, data.meta, ctx, data.presets || []);
            });
            modal.querySelector("#manage-activity").addEventListener("click", () => {
              close();
              openActivity(user, ctx);
            });
            modal.querySelector("#manage-password").addEventListener("click", () => {
              close();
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
            });
            modal.querySelector("#manage-reset-2fa")?.addEventListener("click", async () => {
              const ok = await confirmDialog({ title: "2FA zurücksetzen?", text: `${user.display_name} kann sich danach wieder nur mit Passwort anmelden und 2FA neu einrichten.`, confirmLabel: "2FA zurücksetzen", danger: true });
              if (!ok)
                return;
              try {
                await api.del(`/api/admin/users/${user.id}/2fa`);
                toast("2FA zurückgesetzt");
                close();
                ctx.refresh();
              } catch (err) {
                toast(err.message, "error");
              }
            });
            modal.querySelector("#manage-unlock")?.addEventListener("click", async () => {
              try {
                await api.post(`/api/admin/users/${user.id}/unlock`, {});
                toast("Konto entsperrt");
                close();
                ctx.refresh();
              } catch (err) {
                toast(err.message, "error");
              }
            });
            modal.querySelector("#manage-deactivate")?.addEventListener("click", async () => {
              const ok = await confirmDialog({ title: "Konto deaktivieren?", text: `${user.display_name} verliert sofort den Zugriff.`, confirmLabel: "Deaktivieren", danger: true });
              if (!ok)
                return;
              try {
                await api.del(`/api/admin/users/${user.id}`);
                toast("Konto deaktiviert");
                close();
                ctx.refresh();
              } catch (err) {
                toast(err.message, "error");
              }
            });
          }
        });
      });
    });
    root.querySelectorAll("[data-activity]").forEach((button) => {
      button.addEventListener("click", () => {
        const user = data.users.find((u) => u.id === button.getAttribute("data-activity"));
        openActivity(user, ctx);
      });
    });
  }
});
const SETTING_GROUP_LABELS = { school: "Schule", branding: "Erscheinungsbild", security: "Sicherheit", schedule: "Stundenplan", lending: "Ausleihe", monitoring: "Monitoring", prints: "3D-Druck", inventory: "Inventar & Etiketten", retention: "Aufbewahrung", notifications: "Benachrichtigungen", tickets: "Tickets", facilities: "Räume" };
const SETTING_LABELS = {
  name: "Name", short_name: "Kurzname", address: "Adresse", city: "Ort", website: "Website", contact_email: "Kontakt-E-Mail", logo: "Logo", lending_desk: "Ausleihschalter",
  accent: "Akzentfarbe", accent_soft: "Helle Akzentfarbe", wall_title: "Titel der Monitoring-Wand",
  session_idle_minutes: "Sitzungs-Timeout (Minuten)", admin_idle_exempt: "Administration vom Leerlauf ausnehmen", staff_fingerprint_required: "Fingerabdruck für Personal", max_failed_logins: "Max. Fehlversuche", lockout_minutes: "Sperrdauer (Minuten)", password_min_length: "Mindestlänge Passwort", allow_password_login: "Passwortanmeldung erlauben", webauthn_rp_name: "WebAuthn-Anzeigename", kiosk_idle_minutes: "Kiosk-Timeout (Minuten)", audit_retention_days: "Aufbewahrung Audit-Protokoll (Tage)", session_max_hours: "Max. Sitzungsdauer (Stunden)",
  require_2fa_roles: "2FA verpflichtend für Rollen", require_2fa_grace_days: "2FA-Einrichtungsfrist (Tage)",
  timezone: "Zeitzone", school_days: "Schultage", day_start: "Schulbeginn", day_end: "Schulende", periods: "Unterrichtsstunden", pickup_in_breaks_only: "Abholung nur in Pausen", break_grace_minutes: "Kulanz in Pausen (Minuten)", lesson_presets: "Stunden-Voreinstellungen",
  require_approval: "Genehmigung erforderlich", max_items_per_request: "Max. Gegenstände pro Anfrage", max_advance_days: "Max. Vorausbuchung (Tage)", default_duration_minutes: "Standarddauer (Minuten)", overdue_grace_minutes: "Kulanz bei Überfälligkeit (Minuten)", auto_cancel_unpicked_minutes: "Automatisch stornieren nach (Minuten)", require_signature_issue: "Unterschrift bei Ausgabe", require_signature_return: "Unterschrift bei Rückgabe", allow_teacher_cancel: "Stornierung durch Lehrkräfte erlauben", require_condition_on_return: "Zustand bei Rückgabe erfassen", max_active_loans_per_teacher: "Max. aktive Ausleihen pro Lehrkraft",
  auto_probe: "Automatische Messungen", probe_interval_seconds: "Messintervall (Sekunden)", probe_timeout_ms: "Zeitlimit (Millisekunden)", latency_warn_ms: "Latenz-Warnschwelle (ms)", latency_crit_ms: "Latenz-Kritischschwelle (ms)", loss_warn_pct: "Paketverlust-Warnung (%)", loss_crit_pct: "Paketverlust kritisch (%)", down_warn_mbps: "Download-Warnung (Mbit/s)", down_crit_mbps: "Download kritisch (Mbit/s)", outage_after_failures: "Ausfall nach Fehlversuchen", wifi_warn_dbm: "WLAN-Warnung (dBm)", wifi_crit_dbm: "WLAN kritisch (dBm)", targets: "Messziele",
  allowed_extensions: "Erlaubte Dateiendungen", max_file_mb: "Max. Dateigröße (MB)", default_layer_height: "Standard-Schichthöhe (mm)", default_infill: "Standard-Füllung (%)", max_copies: "Max. Kopien", queue_alert_minutes: "Warteschlangen-Warnung (Minuten)", default_grams: "Standard-Filament (g)",
  low_stock: "Niedriger Bestand", overdue: "Überfällig", due_soon_minutes: "Erinnerung vor Rückgabe (Minuten)", reservation_prep_minutes: "Vorbereitungserinnerung vor Abholung (Minuten)", repair_reminder_days: "Erinnerung offener Reparaturen (Tage)", charge_reminders: "Ladeerinnerungen", ticket_sla: "Ticket-SLA", outage: "Ausfall", digest_hour: "Uhrzeit der Zusammenfassung",
  first_response_minutes: "Erste Antwort (Minuten)", resolve_minutes: "Lösungszeit (Minuten)", escalation_after_minutes: "Eskalation nach (Minuten)", allow_requester_close: "Schließen durch Anfragende erlauben",
  pickup_location: "Standard-Abholort für fertige Drucke", label_template: "Standard-Etikettenvorlage (small/medium/large)", duplicate_similarity: "Ähnlichkeitsschwelle für Dubletten",
  orphan_uploads_days: "Verwaiste Uploads löschen nach (Tagen)", import_files_days: "Importdateien löschen nach (Tagen)", read_notifications_days: "Gelesene Hinweise löschen nach (Tagen)",
  overdue_staff_after_hours: "Überfällig: Hinweis an Team nach (Stunden)", overdue_admin_after_hours: "Überfällig: Eskalation an Administration nach (Stunden)",
  external_enabled: "Externen Versand aktivieren", webhook_url: "Webhook-URL (Chat/E-Mail-Gateway)", webhook_min_level: "Minimale Stufe für externen Versand (info/success/warn/crit)",
  email_enabled: "E-Mail-Versand aktivieren", email_to: "E-Mail-Empfänger", smtp_host: "SMTP-Server", smtp_port: "SMTP-Port", smtp_secure: "SMTP mit TLS (implizit)", smtp_user: "SMTP-Benutzer", smtp_from: "SMTP-Absenderadresse"
};
function settingLabel(key) {
  return SETTING_LABELS[key] || key.replace(/_/g, " ");
}
function fieldHtml(path, value, key) {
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
    const isColor = /color|accent/.test(key) && /^#[0-9a-f]{3,8}$/i.test(value);
    return `<div class="field"><label>${esc(settingLabel(key))}</label>
      <input class="input" ${isColor ? 'type="color"' : 'type="text"'} data-setting="${esc(path)}" data-type="string" value="${esc(value)}" /></div>`;
  }
  return `<div class="field span-all"><label>${esc(settingLabel(key))} <span class="faint tiny">(strukturierter Wert)</span></label>
    <textarea class="textarea mono" style="min-height:100px" data-setting="${esc(path)}" data-type="json">${esc(JSON.stringify(value, null, 2))}</textarea></div>`;
}
function groupForm(group, values) {
  const entries = Object.entries(values || {});
  const complex = entries.filter(([, v]) => v && typeof v === "object" && !Array.isArray(v) && Object.values(v).every((x) => typeof x === "number"));
  const simple = entries.filter(([key, v]) => !complex.some(([k]) => k === key));
  return `<div class="settings-grid">
    ${simple.map(([key, value]) => fieldHtml(`${group}.${key}`, value, key)).join("")}
    ${complex.map(([key, value]) => `<div class="field span-all"><label>${esc(settingLabel(key))}</label>
      <div class="settings-subgrid">${Object.entries(value).map(([subKey, subValue]) => fieldHtml(`${group}.${key}.${subKey}`, subValue, subKey)).join("")}</div></div>`).join("")}
  </div>`;
}
page("/admin/settings", {
  permission: "settings.manage",
  title: "Einstellungen",
  refreshOn: ["settings"],
  async load(ctx) {
    const data = await api.get("/api/admin/settings");
    const group = ctx.query.get("tab") || data.groups[0];
    return { ...data, group };
  },
  render(data, ctx) {
    const values = data.settings?.[data.group] || {};
    return `<div class="page">
      ${pageHeader({
      title: "Systemeinstellungen",
      sub: "Zentrale Konfiguration für Schuldaten, Sicherheit, Stundenplan, Ausleihe, Monitoring, Druck und Benachrichtigungen.",
      actions: `<button class="btn btn--soft" id="reset-group">${icon("refresh", 15)} Gruppe zurücksetzen</button><button class="btn btn--primary" id="save-settings">${icon("check", 16)} Einstellungen speichern</button>`
    })}
      <div class="tabs">${data.groups.map((group) => `<a class="tab ${group === data.group ? "active" : ""}" href="#/admin/settings?tab=${group}">${esc(SETTING_GROUP_LABELS[group] || group)}</a>`).join("")}</div>
      <div class="card"><div class="card-body">
        <div class="row between mb-2"><div><b>${esc(SETTING_GROUP_LABELS[data.group] || data.group)}</b>
          <div class="faint tiny">Änderungen gelten sofort für alle Benutzer und Geräte.</div></div>${badge(SETTING_GROUP_LABELS[data.group] || data.group, "info")}</div>
        ${groupForm(data.group, values)}
        ${data.group === "notifications" ? `<div class="card card--soft mt-2"><div class="card-body">
          <div class="row between"><div><b>Externer Versand testen</b><div class="faint tiny">Sendet eine Testnachricht über die oben gespeicherte Webhook-URL und/oder E-Mail-Konfiguration.</div></div>
            <button class="btn btn--sm btn--soft" type="button" id="test-notifications">${icon("send", 14)} Test senden</button></div>
          <div class="hint mt-1">Das SMTP-Passwort wird nicht in der Datenbank gespeichert, sondern über die Umgebungsvariable <code>TEC_SMTP_PASSWORD</code> gesetzt.</div>
        </div></div>` : ""}
        ${data.group === "retention" ? `<div class="note mt-2">${icon("info", 15)}<div>Die Bereinigung läuft stündlich. Referenzierte Dateien (Gerätefotos, Anhänge, Signaturen, Reparaturfotos) bleiben erhalten; nur verwaiste Dateien und alte Importe werden gelöscht.</div></div>` : ""}
        <div class="right mt-2"><button class="btn btn--primary" id="save-settings-2">${icon("check", 16)} ${esc(SETTING_GROUP_LABELS[data.group] || data.group)} speichern</button></div>
      </div></div>
    </div>`;
  },
  mount(root, data, ctx) {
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
      return patch;
    };
    const save = async (event) => {
      await withBusy(event?.currentTarget, async () => {
        try {
          await api.patch("/api/admin/settings", { group: data.group, patch: collect()[data.group] || {} });
          toast("Einstellungen gespeichert");
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    };
    root.querySelector("#save-settings")?.addEventListener("click", save);
    root.querySelector("#save-settings-2")?.addEventListener("click", save);
    root.querySelector("#test-notifications")?.addEventListener("click", async (event) => {
      await withBusy(event.currentTarget, async () => {
        try {
          const result = await api.post("/api/admin/notifications/test", {});
          if (result.ok) toast(`Testnachricht versendet (${(result.channels || []).join(", ")})`);
          else if (result.errors?.length) toast(`Test fehlgeschlagen: ${result.errors.join(" · ")}`, "error");
          else toast("Testnachricht in die Warteschlange gestellt", "warn");
        } catch (err) {
          toast(err.message, "error");
        }
      });
    });
    root.querySelector("#reset-group")?.addEventListener("click", async (event) => {
      const button = event.currentTarget;
      const ok = await confirmDialog({ title: `${SETTING_GROUP_LABELS[data.group] || data.group} zurücksetzen?`, text: "Diese Gruppe wird auf die Werkseinstellungen zurückgesetzt.", confirmLabel: "Zurücksetzen", danger: true });
      if (!ok)
        return;
      await withBusy(button, async () => {
        try {
          await api.post("/api/admin/settings/reset", { group: data.group });
          toast("Einstellungen zurückgesetzt");
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    });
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
page("/admin/diagnostics", {
  permission: "diagnostics.view",
  title: "Diagnose",
  async load() {
    const [diagnostics, logs] = await Promise.all([api.get("/api/admin/diagnostics"), api.get("/api/admin/logs", { lines: 250 })]);
    return { diagnostics, logs };
  },
  render(data) {
    const d = data.diagnostics;
    const verification = d.backup_verification || null;
    const checks = verification?.checks || {};
    const missingKeys = (d.backups || []).filter((backup) => !backup.key).length;
    const plaintextKeys = (d.backups || []).filter((backup) => backup.key && !backup.key_encrypted).length;
    const missingBundles = (d.backups || []).filter((backup) => !backup.bundle).length;
    const schema = d.database.schema || null;
    const keyring = d.database.keyring || null;
    const schemaPending = Number(schema?.pending || 0);
    const preMigration = schema?.latest_backup || null;
    const systemChecks = d.system_check?.checks || [];
    const passphraseCheck = systemChecks.find((check) => check.id === "backup-passphrase");
    const backupLatestCheck = systemChecks.find((check) => check.id === "backup-latest");
    const backupWarning = Boolean((verification && !verification.ok) || missingKeys || plaintextKeys || missingBundles || schemaPending || (passphraseCheck && passphraseCheck.status !== "ok") || (backupLatestCheck && backupLatestCheck.status === "crit"));
    const backupWarningText =
      (passphraseCheck && passphraseCheck.status !== "ok" ? passphraseCheck.detail : null) ||
      (backupLatestCheck && backupLatestCheck.status === "crit" ? backupLatestCheck.detail : null) ||
      verification?.error ||
      (missingKeys
        ? `${missingKeys} Sicherung(en) haben keine Schlüsseldatei und sind nicht wiederherstellbar.`
        : plaintextKeys
          ? `${plaintextKeys} Sicherung(en) verwenden noch einen ungeschützten Klartext-Key.`
          : missingBundles
            ? `${missingBundles} Sicherung(en) enthalten noch keine Uploads, Signaturen und kein Manifest.`
            : schemaPending
              ? `${schemaPending} Schema-Migration(en) sind noch nicht angewandt.`
              : "Die letzte Sicherung konnte nicht geprüft werden.");
    const keyBadge = !checks.key_exists ? badge("Fehlt", "crit") : !checks.key_valid ? badge("Ungültig", "crit") : badge("Gültig", "ok");
    const integrityBadge = !checks.key_exists ? badge("Nicht geprüft", "neutral") : checks.integrity ? badge("OK", "ok") : badge("Fehler", "crit");
    const manifestBadge = checks.manifest === true ? badge("OK", "ok") : checks.manifest === false ? badge("Fehler", "crit") : badge("Nicht geprüft", "neutral");
    const filesBadge = checks.files === true ? badge("OK", "ok") : checks.files === false ? badge("Fehler", "crit") : badge("Nicht geprüft", "neutral");
    const decryptBadge = !checks.key_exists ? badge("Nicht geprüft", "neutral") : checks.vault_decrypt === null ? badge(checks.vault_entries ? "Nicht geprüft" : "Keine Einträge", "neutral") : checks.vault_decrypt ? badge("OK", "ok") : badge("Fehler", "crit");
    const totpBadge = !checks.key_exists ? badge("Nicht geprüft", "neutral") : checks.totp_decrypt === null ? badge("Keine Seeds", "neutral") : checks.totp_decrypt ? badge("OK", "ok") : badge("Fehler", "crit");
    return `<div class="page">
      ${pageHeader({
      title: "Diagnose & Wartung",
      sub: "Serverzustand, Datenbankintegrität, Uploads, Sicherungen, Scheduler und Protokolle.",
      actions: `<a class="btn" href="#/system-check">${icon("shield", 15)} Systemcheck</a><button class="btn btn--soft" id="probe-now">${icon("activity", 15)} Netzwerkmessung starten</button><button class="btn btn--primary" id="backup-now">${icon("database", 15)} Jetzt sichern</button>`
    })}
      ${backupWarning ? `<div class="note note--warn" style="margin-bottom:12px">${icon("alert", 16)}
        <div><b>Sicherung oder Schema prüfen:</b> ${esc(backupWarningText)}</div></div>` : ""}
      <div class="widgets">
        <div class="card stat w-3"><div class="stat-label">Laufzeit</div><div class="stat-value">${Math.floor(d.app.uptime_seconds / 3600)}<small>h</small></div><div class="stat-foot">PID ${d.app.pid} · Bun ${esc(d.app.bun)}</div></div>
        <div class="card stat ${d.database.integrity === "ok" ? "stat--ok" : "stat--crit"} w-3"><div class="stat-label">Datenbank</div><div class="stat-value">${esc(d.database.integrity === "ok" ? "OK" : d.database.integrity)}</div><div class="stat-foot">${bytes(d.database.sizeBytes)} · WAL ${esc(d.database.journal || "")}</div></div>
        <div class="card stat w-3"><div class="stat-label">Routen</div><div class="stat-value">${d.app.routes}</div><div class="stat-foot">${esc(d.app.platform)}</div></div>
        <div class="card stat w-3"><div class="stat-label">Speicher (RSS)</div><div class="stat-value" style="font-size:22px">${bytes(d.memory.rss)}</div><div class="stat-foot">Heap ${bytes(d.memory.heap_used)}</div></div>

        <div class="card w-6"><div class="card-head">${icon("database", 17)}<h3>Datenbanktabellen</h3></div><div class="card-body">
          <div class="table-wrap"><table class="table table-compact"><thead><tr><th>Tabelle</th><th class="num">Zeilen</th></tr></thead>
            <tbody>${Object.entries(d.database.tables).map(([table, count]) => `<tr><td>${esc(table)}</td><td class="num">${count}</td></tr>`).join("")}</tbody></table></div>
        </div></div>

        <div class="card w-6"><div class="card-head">${icon("cpu", 17)}<h3>Wartung</h3></div><div class="card-body">
          <div class="row" style="gap:8px;flex-wrap:wrap">
            <button class="btn btn--sm btn--soft" data-maintenance="checkpoint">WAL-Prüfung</button>
            <button class="btn btn--sm btn--soft" data-maintenance="optimize">Statistiken neu aufbauen</button>
            <button class="btn btn--sm btn--soft" data-maintenance="integrity">Integritätsprüfung</button>
            <button class="btn btn--sm btn--soft" data-maintenance="vacuum">Datenbank komprimieren</button>
            <button class="btn btn--sm btn--soft" data-maintenance="prune">Sitzungen bereinigen</button>
          </div>
          <div class="divider"></div>
          <div class="section-title">Scheduler</div>
          <div class="faint small">${esc(JSON.stringify(d.scheduler))}</div>
          <div class="divider"></div>
          <div class="section-title">Uploads</div>
          <div class="row between"><span class="faint small">Dateien</span><b>${d.uploads.files}</b></div>
          <div class="row between mt-1"><span class="faint small">Größe</span><b>${bytes(d.uploads.bytes)}</b></div>
          <div class="divider"></div>
          <div class="section-title">Demodatensatz</div>
          <p class="faint small">Laden Sie Beispieldaten nur bei leerem System oder entfernen Sie sie vor dem Produktivbetrieb.</p>
          <div class="row" style="gap:8px"><button class="btn btn--sm btn--soft" id="demo-load">Demodaten laden</button>
            <button class="btn btn--sm btn--danger" id="demo-purge">Demodaten entfernen</button></div>
        </div></div>

        <div class="card w-6"><div class="card-head">${icon("database", 17)}<h3>Sicherungen</h3><span class="grow"></span><span class="faint tiny">${(d.backups || []).length} gespeichert</span></div>
          <div class="card-body">
            <div class="row between"><div><b>Wiederherstellungsprüfung</b><div class="faint tiny">${verification?.checked_at ? `Zuletzt ${esc(fmtDateTime(verification.checked_at))}` : "Noch nicht geprüft"}</div></div>
              ${verification ? badge(verification.ok ? "OK" : "Fehler", verification.ok ? "ok" : "crit") : badge("Ungeprüft", "warn")}</div>
            ${verification?.error ? `<div class="note note--warn" style="margin-top:10px">${icon("alert", 15)}<div>${esc(verification.error)}</div></div>` : ""}
            <div class="row between mt-2"><span class="faint small">Schlüsseldatei</span>${keyBadge}</div>
            <div class="row between mt-1"><span class="faint small">SQLite-Integrität</span>${integrityBadge}</div>
            <div class="row between mt-1"><span class="faint small">Manifest & Prüfsummen</span>${manifestBadge}</div>
            <div class="row between mt-1"><span class="faint small">Uploads & Signaturen</span>${filesBadge}</div>
            <div class="row between mt-1"><span class="faint small">Vault-Entschlüsselung</span>${decryptBadge}</div>
            <div class="row between mt-1"><span class="faint small">Vault-Einträge in Sicherung</span><b>${checks.vault_entries || 0}</b></div>
            <div class="row between mt-1"><span class="faint small">TOTP-Seeds in Sicherung</span>${totpBadge}</div>
            ${schema ? `<div class="divider"></div>
            <div class="section-title">Schema & Migrationen</div>
            <div class="row between"><span class="faint small">Schema-Version</span><b>v${schema.current} / v${schema.latest}</b></div>
            <div class="row between mt-1"><span class="faint small">Angewandte Migrationen</span><b>${schema.history.length}</b></div>
            ${keyring ? `<div class="row between mt-1"><span class="faint small">Aktive Schlüssel-ID</span><b class="mono tiny">${esc(keyring.active_id)}</b></div><div class="row between mt-1"><span class="faint small">Schlüsselring</span><b>${keyring.keys.length} Schlüssel</b></div>` : ""}
            <div class="row between mt-1"><span class="faint small">Pre-Migration-Sicherung</span>${preMigration ? badge(preMigration.verified ? "Geprüft" : "Fehler", preMigration.verified ? "ok" : "crit") : badge("Keine", "neutral")}</div>
            ${preMigration ? `<div class="faint tiny mono" style="margin-top:4px;overflow-wrap:anywhere">${esc(preMigration.name)}</div><div class="faint tiny">${preMigration.key_included ? "Datenbank + Schlüsseldatei" : "Datenbank; aktiver Schlüssel geprüft"}</div>` : ""}
            ` : ""}
            <div class="right mt-2"><button class="btn btn--sm btn--soft" data-maintenance="verify-backup">Wiederherstellung prüfen</button></div>
          </div>
          <div class="card-body card-body--flush">
          ${(d.backups || []).length ? `<div class="list">${d.backups.map((backup) => `<div class="list-item"><div class="list-dot">${icon("database", 16)}</div>
                <div class="list-main"><div class="list-title mono small">${esc(backup.name)} ${backup.key ? (backup.key_encrypted ? badge("Schlüssel geschützt", "ok") : badge("Schlüssel im Klartext", "warn")) : badge("Schlüssel fehlt", "crit")} ${backup.bundle ? badge("Dateipaket", "neutral") : badge("Ohne Dateien", "warn")}</div><div class="list-sub">${esc(fmtDateTime(backup.at))} · ${bytes(backup.size)}</div></div></div>`).join("")}</div>` : `<div class="empty" style="padding:24px"><p class="faint">Noch keine Sicherungen.</p></div>`}
          </div></div>

        <div class="card w-6"><div class="card-head">${icon("wifi", 17)}<h3>Letzte Warnungen</h3></div><div class="card-body card-body--flush">
          ${(d.recent_errors || []).length ? `<div class="log-view">${d.recent_errors.map((line) => `<div class="log-line danger-text">${esc(line)}</div>`).join("")}</div>` : `<div class="empty" style="padding:24px"><p class="faint">Keine Fehler oder Warnungen.</p></div>`}
        </div></div>

        <div class="card w-6"><div class="card-head">${icon("list", 17)}<h3>Anwendungsprotokoll</h3><span class="grow"></span><span class="faint tiny">${esc((data.logs.files || []).join(", "))}</span></div>
          <div class="card-body"><div class="log-view">${(data.logs.lines || []).slice(-120).map((line) => `<div class="log-line">${esc(line)}</div>`).join("") || `<p class="faint small">Keine Protokollausgabe.</p>`}</div></div></div>
      </div>
    </div>`;
  },
  mount(root, data, ctx) {
    root.querySelector("#backup-now")?.addEventListener("click", async (event) => {
      await withBusy(event.currentTarget, async () => {
        try {
          const result = await api.post("/api/admin/backup", {});
          if (result.verification && !result.verification.ok) {
            toast(`Sicherung erstellt, aber Prüfung fehlgeschlagen: ${result.verification.error || "unbekannter Fehler"}`, "error");
          } else {
            toast(`Sicherung erstellt und geprüft: ${result.file || "OK"}${result.key ? " (inkl. verschlüsseltem Passwort-Schlüssel)" : ""}${result.files ? ` · ${result.files} Dateien` : ""}`);
          }
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    });
    root.querySelector("#probe-now")?.addEventListener("click", async (event) => {
      await withBusy(event.currentTarget, async () => {
        try {
          const result = await api.post("/api/admin/probe", {});
          toast(`Messung abgeschlossen: ${result.results?.length || 0} Ziele`);
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    });
    root.querySelectorAll("[data-maintenance]").forEach((button) => button.addEventListener("click", async () => {
      await withBusy(button, async () => {
        try {
          const action = button.getAttribute("data-maintenance");
          const result = await api.post("/api/admin/maintenance", { action });
          if (action === "verify-backup") {
            if (result.detail?.ok) toast("Wiederherstellungsprüfung erfolgreich");
            else toast(`Wiederherstellungsprüfung fehlgeschlagen: ${result.detail?.error || "unbekannter Fehler"}`, "error");
          } else if (result.ok === false) {
            toast(`Wartung fehlgeschlagen: ${result.detail ? String(result.detail).slice(0, 80) : action}`, "error");
          } else {
            toast(`Wartung abgeschlossen: ${result.detail ? String(result.detail).slice(0, 80) : action}`);
          }
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    }));
    root.querySelector("#demo-load")?.addEventListener("click", async (event) => {
      const button = event.currentTarget;
      const ok = await confirmDialog({ title: "Demodatensatz laden?", text: "Funktioniert nur, wenn keine Demo-Räume oder Geräte vorhanden sind. Es werden Beispielinventar, Ausleihen, Tickets und Netzwerkdaten hinzugefügt.", confirmLabel: "Demodaten laden" });
      if (!ok)
        return;
      await withBusy(button, async () => {
        try {
          const result = await api.post("/api/admin/demo/load", {});
          toast(`Demodaten geladen: ${result.summary?.items || 0} Geräte`);
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    });
    root.querySelector("#demo-purge")?.addEventListener("click", async (event) => {
      const button = event.currentTarget;
      const ok = await confirmDialog({ title: "Demodaten entfernen?", text: "Entfernt alle Demodaten (Geräte, Ausleihen, Tickets, Drucke, Demo-Räume, Veranstaltungen), behält aber Benutzer, Einstellungen und die 66 Lintorf-Räume. Dies kann nicht rückgängig gemacht werden.", confirmLabel: "Alles entfernen", danger: true });
      if (!ok)
        return;
      await withBusy(button, async () => {
        try {
          await api.post("/api/admin/demo/purge", {});
          toast("Betriebsdaten entfernt");
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    });
  }
});

export { collectPermissions, detailText, fieldHtml, groupForm, openActivity, openUserModal, permissionEditor };
