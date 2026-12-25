import { api, latestRequest } from "./api.js";
import { router } from "./router.js";
import { firstSearchHref, isSearchTermReady, searchResultGroups } from "./search.js";
import { avatar, clampPasswordMinLength, esc, icon, openDrawer, openModal, passwordPolicyHint, toast, withBusy } from "./ui.js";
import { updateShellAvatar } from "./app-shell.js";
import { timeAgoShort } from "./app-realtime.js";

const AVATAR_COLORS = ["#5be3a6", "#4fb3ff", "#8b7cf6", "#ff8a65", "#f2c94c", "#ef6f7a", "#40c9c6", "#9aa8b2"];

export function notificationRowsHtml(rows) {
  return rows.map((n, index) => `<div class="notif-item ${n.read ? "" : "notif-item--unread"}" data-notif="${index}">
      <button type="button" class="notif-main" data-notif-open="${index}">
        <span class="list-dot" style="color:${n.level === "crit" ? "var(--danger)" : n.level === "warn" ? "var(--warn)" : n.level === "success" ? "var(--accent)" : "var(--accent-2)"}">${icon(n.level === "crit" ? "alert" : n.level === "warn" ? "alert" : "bell", 17)}</span>
        <span class="list-main"><span class="list-title">${esc(n.title)}</span>
        <span class="list-sub">${esc(n.body || "")}</span></span>
        <span class="list-side faint tiny">${esc(timeAgoShort(n.created_at))}</span>
      </button>
      <button type="button" class="btn btn--sm btn--ghost notif-read" data-notif-read="${index}" ${n.read ? "disabled aria-label=\"Bereits gelesen\"" : "title=\"Als gelesen markieren\" aria-label=\"Als gelesen markieren\""}>${icon("check", 13)} ${n.read ? "Gelesen" : "Als gelesen markieren"}</button>
    </div>`).join("");
}

function notificationsBodyHtml(rows) {
  return rows.length
    ? `<div class="notif-list">${notificationRowsHtml(rows)}</div>`
    : `<div class="empty">${icon("bell", 22)}<h4>Keine Benachrichtigungen</h4><p>Erinnerungen, Freigaben und Warnungen erscheinen hier.</p></div>`;
}

export function createOverlays({ state, ctx, refreshBadges, logout }) {
  function openHelp() {
    const actions = [];
    if (state.me?.user?.role !== "teacher" && ctx.has("lending.request") && ctx.has("inventory.view"))
      actions.push({ href: "/reserve", iconName: "calendar", title: "Gerät reservieren", text: "Für die nächste Unterrichtsstunde vormerken." });
    if (ctx.has("tickets.view"))
      actions.push({ href: "/tickets", iconName: "ticket", title: "Problem melden", text: "Defekt oder Frage an das TEC-Team senden." });
    if (ctx.has("prints.request"))
      actions.push({ href: "/prints", iconName: "printer", title: "3D-Druck starten", text: "Modell hochladen und den Fortschritt verfolgen." });
    if (ctx.has("members.view"))
      actions.push({ href: "/rooms", iconName: "map", title: "Räume & Plan", text: "Raumtechnik und Gebäudeplan ansehen." });
    const teacher = state.me?.user?.role === "teacher";
    const cards = actions.slice(0, 4).map((action) => `<a class="help-card" href="#${action.href}" data-modal-close>
      <span class="help-card-icon">${icon(action.iconName, 19)}</span>
      <span class="grow"><b>${esc(action.title)}</b><small>${esc(action.text)}</small></span>
      ${icon("chevron-right", 15)}
    </a>`).join("");
    openModal({
      title: "So funktioniert TEC Station",
      size: "wide",
      body: `<div class="help-lead">
        <div class="help-lead-icon">${icon("book", 23)}</div>
        <div><b>Alles Wichtige an einem Ort</b><p>TEC Station bündelt Ausleihe, Support, 3D-Druck und Schultechnik. Wählen Sie einfach den Bereich, der zu Ihrem Anliegen passt.</p></div>
      </div>
      <div class="help-grid">${cards || `<a class="help-card" href="#/kb" data-modal-close><span class="help-card-icon">${icon("book", 19)}</span><span class="grow"><b>Hilfe-Center</b><small>Anleitungen und Antworten auf häufige Fragen.</small></span>${icon("chevron-right", 15)}</a>`}</div>
      <div class="help-steps">
        <div class="help-step"><span>1</span><div><b>Anliegen auswählen</b><small>${teacher ? (ctx.has("tickets.view") ? "Melden, drucken oder nachschlagen." : "Drucken oder nachschlagen.") : "Reservieren, melden, drucken oder nachschlagen."}</small></div></div>
        <div class="help-step"><span>2</span><div><b>Kurz ausfüllen</b><small>Die Formulare erklären jedes Feld direkt daneben.</small></div></div>
        <div class="help-step"><span>3</span><div><b>Bestätigung erhalten</b><small>Status und Rückmeldungen erscheinen in Ihrem Bereich.</small></div></div>
      </div>
      <div class="note">${icon("info", 15)}<div><b>Direkt suchen:</b> Mit <span class="kbd">Ctrl K</span> oder <span class="kbd">/</span> finden Sie ${ctx.has("tickets.view") ? "Geräte, Personen, Tickets und Hilfeartikel" : "Geräte, Personen und Hilfeartikel"}, ohne erst durch die Navigation zu gehen.</div></div>`,
      footer: `<a class="btn btn--soft" href="#/kb" data-modal-close>${icon("book", 15)} Hilfe-Center</a><button class="btn" data-close>Schließen</button>`
    });
  }

  function openAccountMenu() {
    const user = state.me.user;
    const idle = user.idle_minutes_effective;
    const canPasskey = user.role === "admin" || user.role === "staff";
    const isAdmin = user.role === "admin";
    openModal({
      title: "Konto",
      size: "narrow",
      body: `<div class="row" style="gap:14px">
        <button type="button" class="avatar-edit-btn" id="account-menu-avatar" title="Profilbild ändern" aria-label="Profilbild ändern">${avatar(user.display_name, user.avatar_color, "avatar--lg", user.avatar_url || user.avatar_file)}</button>
        <div><div style="font-size:17px;font-weight:700">${esc(user.display_name)}</div>
        <div class="muted small">@${esc(user.username)} · ${esc({ staff: "Ausleihteam / AG", admin: "Administrator", teacher: "Lehrkraft", student: "Schüler/in" }[user.role] || user.role)}</div></div>
      </div>
      <div class="divider" style="margin:16px 0"></div>
      <div class="col" style="gap:6px">
        <a class="btn btn--ghost" href="#/account" style="justify-content:flex-start" data-modal-close>${icon(canPasskey ? "fingerprint" : "shield", 17)} ${canPasskey ? "Fingerabdruck, Sitzungen & Passwort" : "Sicherheit, Sitzungen & Passwort"}</a>
        <a class="btn btn--ghost" href="#/kb" style="justify-content:flex-start" data-modal-close>${icon("book", 17)} Hilfe-Center</a>
        ${isAdmin ? `<a class="btn btn--ghost" href="#/admin/diagnostics" style="justify-content:flex-start" data-modal-close>${icon("cpu", 17)} Systemdiagnose</a>` : ""}
      </div>
      <div class="note ${idle ? "" : "note--warn"}" style="margin-top:14px">${icon(idle ? "shield" : "clock", 15)}
        <div>${idle ? `Automatische Abmeldung nach <b>${idle} Minuten</b> Inaktivität.` : "Die automatische Abmeldung ist für dieses Konto <b>deaktiviert</b> (Admin-Ausnahme)."}</div>
      </div>`,
      footer: `<button class="btn" data-close>Schließen</button><button class="btn btn--danger" id="logout-btn">${icon("logout", 16)} Abmelden</button>`,
      onMount: (modal, close) => {
        modal.querySelector("#logout-btn")?.addEventListener("click", () => {
          close();
          logout();
        });
        modal.querySelector("#account-menu-avatar")?.addEventListener("click", () => {
          close();
          ctx.openAvatarEditor();
        });
      }
    });
  }

  async function openNotifications() {
    let data;
    try {
      data = await api.get("/api/notifications");
    } catch (err) {
      toast(err.message, "error");
      return;
    }
    let rows = data.notifications || [];
    let onRealtime = null;
    const { modal, close } = openDrawer({
      title: "Benachrichtigungen",
      body: `<div id="notif-body">${notificationsBodyHtml(rows)}</div>`,
      footer: `<button class="btn" data-close>Schließen</button><button class="btn btn--soft" id="mark-all" ${rows.some((n) => !n.read) ? "" : "disabled"}>Alle als gelesen markieren</button>`,
      onMount: (panel) => {
        const body = panel.querySelector("#notif-body");
        const markAll = panel.querySelector("#mark-all");
        const renderList = (focusIndex = -1) => {
          if (!body) return;
          body.innerHTML = notificationsBodyHtml(rows);
          if (markAll) markAll.disabled = !rows.some((n) => !n.read);
          if (focusIndex >= 0) body.querySelector(`[data-notif-open="${focusIndex}"]`)?.focus();
        };
        const markOne = async (item) => {
          if (!item || item.read) return true;
          const index = rows.indexOf(item);
          try {
            await api.post("/api/notifications/read", { ids: [item.id] });
            item.read = 1;
            renderList(index);
            refreshBadges();
            return true;
          } catch (err) {
            toast(err.message, "error");
            return false;
          }
        };
        markAll?.addEventListener("click", async () => {
          try {
            await api.post("/api/notifications/read", { all: true });
            rows = rows.map((item) => ({ ...item, read: 1 }));
            renderList(0);
            refreshBadges();
            toast("Alle Benachrichtigungen als gelesen markiert");
          } catch (err) {
            toast(err.message, "error");
          }
        });
        panel.addEventListener("click", async (event) => {
          const readButton = event.target.closest("[data-notif-read]");
          if (readButton) {
            event.preventDefault();
            event.stopPropagation();
            await markOne(rows[Number(readButton.getAttribute("data-notif-read"))]);
            return;
          }
          const itemElement = event.target.closest("[data-notif]");
          if (!itemElement) return;
          const item = rows[Number(itemElement.getAttribute("data-notif"))];
          if (!item) return;
          if (!(await markOne(item))) return;
          close();
          if (item.link) {
            const target = item.link.replace(/^\//, "");
            router.navigate("/" + target);
          }
        });
        onRealtime = async () => {
          if (!panel.isConnected) return;
          try {
            const fresh = await api.get("/api/notifications");
            if (!panel.isConnected) return;
            rows = fresh.notifications || [];
            renderList(0);
            refreshBadges();
          } catch {}
        };
        window.addEventListener("tec:notification", onRealtime);
      },
      onClose: () => {
        if (onRealtime) window.removeEventListener("tec:notification", onRealtime);
      }
    });
    if (rows.some((n) => !n.read)) {
      try {
        await api.post("/api/notifications/read", { all: true });
        rows = rows.map((item) => ({ ...item, read: 1 }));
        if (modal?.isConnected) {
          const body = modal.querySelector("#notif-body");
          if (body) body.innerHTML = notificationsBodyHtml(rows);
          const markAll = modal.querySelector("#mark-all");
          if (markAll) markAll.disabled = true;
        }
        refreshBadges();
      } catch (err) {
        toast(err.message, "error");
      }
    }
  }

  function openAvatarEditor() {
    const user = state.me.user;
    const initialColor = /^#[0-9a-f]{6}$/i.test(user.avatar_color || "") ? user.avatar_color : AVATAR_COLORS[0];
    let selectedColor = initialColor;
    let pendingFile = null;
    let previewObjectUrl = "";
    const currentPhoto = () => (pendingFile && previewObjectUrl ? previewObjectUrl : user.avatar_url || user.avatar_file);
    const body = `<div class="avatar-editor">
        <div class="avatar-editor-preview" id="avatar-preview">${avatar(user.display_name, initialColor, "avatar--xl", currentPhoto())}</div>
        <div class="avatar-editor-actions">
          <input type="file" id="avatar-file" accept="image/png,image/jpeg,image/webp" hidden />
          <button type="button" class="btn btn--soft" id="avatar-pick">${icon("upload", 15)} Foto auswählen</button>
          <button type="button" class="btn btn--ghost" id="avatar-remove" ${user.avatar_file ? "" : "disabled"}>${icon("trash", 14)} Foto entfernen</button>
        </div>
        <p class="hint">PNG, JPG oder WebP. Das Bild wird mittig quadratisch zugeschnitten (256 × 256 px).</p>
        <div class="section-title">Hintergrundfarbe</div>
        <div class="avatar-swatches" role="group" aria-label="Avatar-Farbe">
          ${AVATAR_COLORS.map((color) => `<button type="button" class="avatar-swatch${color.toLowerCase() === selectedColor.toLowerCase() ? " is-active" : ""}" style="background:${color}" data-avatar-color="${color}" aria-label="Farbe ${color}" aria-pressed="${color.toLowerCase() === selectedColor.toLowerCase()}"></button>`).join("")}
        </div>
      </div>`;
    const { close } = openModal({
      title: "Profilbild ändern",
      size: "narrow",
      body,
      footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="avatar-save">Speichern</button>`,
      onClose: () => {
        if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
      },
      onMount: (dialog) => {
        const preview = dialog.querySelector("#avatar-preview");
        const fileInput = dialog.querySelector("#avatar-file");
        const removeButton = dialog.querySelector("#avatar-remove");
        const updatePreview = () => {
          if (preview)
            preview.innerHTML = avatar(user.display_name, selectedColor, "avatar--xl", currentPhoto());
        };
        dialog.querySelectorAll("[data-avatar-color]").forEach((button) => {
          button.addEventListener("click", () => {
            selectedColor = button.getAttribute("data-avatar-color");
            dialog.querySelectorAll("[data-avatar-color]").forEach((entry) => {
              const active = entry.getAttribute("data-avatar-color").toLowerCase() === selectedColor.toLowerCase();
              entry.classList.toggle("is-active", active);
              entry.setAttribute("aria-pressed", active ? "true" : "false");
            });
            updatePreview();
          });
        });
        dialog.querySelector("#avatar-pick")?.addEventListener("click", () => fileInput?.click());
        fileInput?.addEventListener("change", async () => {
          const file = fileInput.files?.[0];
          if (!file) return;
          if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
            toast("Bitte ein PNG-, JPG- oder WebP-Bild auswählen.", "warn");
            fileInput.value = "";
            return;
          }
          try {
            const url = URL.createObjectURL(file);
            const image = await new Promise((resolve, reject) => {
              const element = new Image();
              element.onload = () => resolve(element);
              element.onerror = () => reject(new Error("Das Bild konnte nicht gelesen werden."));
              element.src = url;
            });
            URL.revokeObjectURL(url);
            const size = 256;
            const canvas = document.createElement("canvas");
            canvas.width = size;
            canvas.height = size;
            const context = canvas.getContext("2d");
            const width = image.naturalWidth || image.width;
            const height = image.naturalHeight || image.height;
            const edge = Math.min(width, height);
            context.drawImage(image, (width - edge) / 2, (height - edge) / 2, edge, edge, 0, 0, size, size);
            const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
            if (!blob) throw new Error("Das Bild konnte nicht verarbeitet werden.");
            if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
            pendingFile = new File([blob], "avatar.jpg", { type: "image/jpeg" });
            previewObjectUrl = URL.createObjectURL(blob);
            if (removeButton) removeButton.disabled = false;
            updatePreview();
          } catch (err) {
            pendingFile = null;
            toast(err.message, "error");
          } finally {
            fileInput.value = "";
          }
        });
        removeButton?.addEventListener("click", async () => {
          if (!user.avatar_file && !pendingFile) return;
          await withBusy(removeButton, async () => {
            try {
              if (user.avatar_file) await api.del("/api/account/avatar");
              pendingFile = null;
              await ctx.refreshSession();
              updateShellAvatar(state);
              toast("Profilbild entfernt");
              close();
              ctx.refresh();
            } catch (err) {
              toast(err.message, "error");
            }
          });
        });
        dialog.querySelector("#avatar-save")?.addEventListener("click", async (event) => {
          await withBusy(event.currentTarget, async () => {
            const colorChanged = selectedColor.toLowerCase() !== String(initialColor || "").toLowerCase();
            if (!pendingFile && !colorChanged) {
              close();
              return;
            }
            try {
              if (pendingFile) {
                const form = new FormData();
                form.append("file", pendingFile, pendingFile.name || "avatar.jpg");
                await api.upload("/api/account/avatar", form);
              }
              if (colorChanged) await api.patch("/api/account/profile", { avatar_color: selectedColor });
              await ctx.refreshSession();
              updateShellAvatar(state);
              toast(pendingFile ? "Profilbild aktualisiert" : "Avatar-Farbe gespeichert");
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

  function openSearch() {
    const searchGate = latestRequest();
    let timer = null;
    const { modal, close } = openModal({
      title: "Suchen",
      size: "wide",
      body: `<div class="input-icon">${icon("search", 17)}<input class="input input--lg" id="global-search" placeholder="${ctx.has("tickets.view") ? "Geräte, Inventarnummern, Tickets, Ausleihen, Hilfeartikel…" : "Geräte, Inventarnummern, Ausleihen, Hilfeartikel…"}" autocomplete="off" role="searchbox" aria-label="Alles durchsuchen" aria-controls="search-results" aria-describedby="search-status" /></div>
      <div class="sr-only" id="search-status" role="status" aria-live="polite" aria-atomic="true"></div>
      <div id="search-results" class="mt-2" role="region" aria-label="Suchergebnisse"><div class="empty" style="padding:24px"><p class="faint">Bitte mindestens zwei Zeichen eingeben.</p></div></div>`,
      footer: `<span class="faint tiny grow">Pfeiltasten wählen · Enter öffnet · Esc schließt</span>`,
      onClose: () => {
        clearTimeout(timer);
        searchGate.cancel();
      }
    });
    const input = modal.querySelector("#global-search");
    const results = modal.querySelector("#search-results");
    const status = modal.querySelector("#search-status");
    let firstHref = null;
    let links = [];
    const announce = (text) => {
      status.textContent = text;
    };
    const focusResult = (index) => {
      if (!links.length)
        return;
      links[(index + links.length) % links.length].focus();
    };
    const bindResultKeys = () => {
      links.forEach((link, index) => {
        link.addEventListener("click", close);
        link.addEventListener("keydown", (event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            focusResult(index + 1);
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            focusResult(index - 1);
          } else if (event.key === "Home") {
            event.preventDefault();
            focusResult(0);
          } else if (event.key === "End") {
            event.preventDefault();
            focusResult(links.length - 1);
          }
        });
      });
    };
    const renderResults = (data) => {
      const groups = searchResultGroups(data);
      firstHref = firstSearchHref(groups);
      if (!groups.length) {
        links = [];
        results.innerHTML = `<div class="empty" style="padding:26px">${icon("search", 20)}<h4>Keine Treffer</h4><p class="faint">${ctx.has("tickets.view") ? "Versuchen Sie eine Inventarnummer, einen Ticketcode oder einen Namen." : "Versuchen Sie eine Inventarnummer oder einen Namen."}</p></div>`;
        announce("Keine Treffer.");
        return;
      }
      let optionIndex = 0;
      let total = 0;
      results.innerHTML = groups.map(([label, rows, href, title, sub, action], groupIndex) => {
        const groupId = `search-group-${groupIndex}`;
        return `<div class="section-title" id="${groupId}" aria-hidden="true">${esc(label)}</div><div class="list" role="group" aria-labelledby="${groupId}" style="border:1px solid var(--border);border-radius:10px;overflow:hidden">${rows.map((row) => {
          const link = href(row);
          const id = `search-result-${optionIndex++}`;
          const extra = action?.(row);
          total += 1;
          if (extra)
            return `<div class="list-item search-result-row">
                <a class="list-main search-result-main" id="${id}" href="#${link}" data-search-link>
                  <div class="list-title">${esc(title(row))}</div><div class="list-sub">${esc(sub(row) || "")}</div>
                </a>
                <a class="btn btn--sm btn--soft" href="#${extra.href}" data-search-plan>${icon(extra.icon || "map", 13)} ${esc(extra.label)}</a>
              </div>`;
          return `<a class="list-item list-item--link" id="${id}" href="#${link}" data-search-link style="text-decoration:none">
                <div class="list-main"><div class="list-title">${esc(title(row))}</div><div class="list-sub">${esc(sub(row) || "")}</div></div>
                ${icon("chevron-right", 15)}
              </a>`;
        }).join("")}</div>`;
      }).join("");
      links = [...results.querySelectorAll("[data-search-link], [data-search-plan]")];
      bindResultKeys();
      announce(`${total} Treffer in ${groups.length} ${groups.length === 1 ? "Bereich" : "Bereichen"}.`);
    };
    input.addEventListener("input", () => {
      clearTimeout(timer);
      searchGate.cancel();
      const term = input.value.trim();
      firstHref = null;
      links = [];
      if (!isSearchTermReady(term)) {
        results.removeAttribute("aria-busy");
        results.innerHTML = `<div class="empty" style="padding:24px"><p class="faint">Bitte mindestens zwei Zeichen eingeben.</p></div>`;
        announce("Bitte mindestens zwei Zeichen eingeben.");
        return;
      }
      timer = setTimeout(async () => {
        results.setAttribute("aria-busy", "true");
        announce("Suche läuft…");
        try {
          const data = await searchGate.run((signal) => api.get("/api/search", { q: term }, { signal }));
          if (!data || input.value.trim() !== term) return;
          renderResults(data.results || {});
        } catch (err) {
          if (input.value.trim() !== term) return;
          links = [];
          results.innerHTML = `<p class="danger-text small">${esc(err.message)}</p>`;
          announce(`Suche fehlgeschlagen: ${err.message}`);
        } finally {
          if (input.value.trim() === term)
            results.removeAttribute("aria-busy");
        }
      }, 220);
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown" && links.length) {
        event.preventDefault();
        focusResult(0);
      } else if (event.key === "ArrowUp" && links.length) {
        event.preventDefault();
        focusResult(links.length - 1);
      } else if (event.key === "Enter" && firstHref) {
        event.preventDefault();
        close();
        router.navigate(firstHref);
      }
    });
  }

  function promptPasswordChange() {
    const minLength = clampPasswordMinLength(state.me?.security?.password_min_length);
    openModal({
      title: "Neues Passwort wählen",
      size: "narrow",
      dismissable: false,
      body: `<p class="muted small">Ihr Konto verwendet noch ein Einmalpasswort. Bitte legen Sie vor dem Weiterarbeiten ein eigenes Passwort fest.</p>
      <form id="forced-password" class="col" style="gap:12px">
        <div class="field"><label>Neues Passwort</label><input class="input" type="password" name="next" autocomplete="new-password" minlength="${minLength}" required /></div>
        <div class="field"><label>Neues Passwort wiederholen</label><input class="input" type="password" name="repeat" autocomplete="new-password" minlength="${minLength}" required /></div>
        <div class="hint">${esc(passwordPolicyHint(minLength))}</div>
        <div id="forced-error" class="auth-error hidden"></div>
        <button class="btn btn--primary" type="submit">Passwort festlegen</button>
      </form>`,
      onMount: (modal, close) => {
        const form = modal.querySelector("#forced-password");
        form.addEventListener("submit", async (event) => {
          event.preventDefault();
          const errorBox = modal.querySelector("#forced-error");
          errorBox.classList.add("hidden");
          if (form.next.value !== form.repeat.value) {
            errorBox.textContent = "Die neuen Passwörter stimmen nicht überein.";
            errorBox.classList.remove("hidden");
            return;
          }
          try {
            await api.post("/api/auth/password", { next: form.next.value });
            toast("Passwort aktualisiert");
            close();
            state.me.user.must_change_password = 0;
          } catch (err) {
            errorBox.textContent = err.message;
            errorBox.classList.remove("hidden");
          }
        });
      }
    });
  }

  return { openHelp, openAccountMenu, openNotifications, openAvatarEditor, openSearch, promptPasswordChange };
}
