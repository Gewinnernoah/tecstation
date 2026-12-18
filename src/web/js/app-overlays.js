import { api, latestRequest } from "./api.js";
import { router } from "./router.js";
import { firstSearchHref, isSearchTermReady, searchResultGroups } from "./search.js";
import { avatar, esc, icon, openModal, passwordPolicyHint, toast } from "./ui.js";
import { timeAgoShort } from "./app-realtime.js";

export function createOverlays({ state, ctx, refreshBadges, logout }) {
  function openHelp() {
    const actions = [];
    if (ctx.has("lending.request") && ctx.has("inventory.view"))
      actions.push({ href: "/reserve", iconName: "calendar", title: "Gerät reservieren", text: "Für die nächste Unterrichtsstunde vormerken." });
    actions.push({ href: "/tickets", iconName: "ticket", title: "Problem melden", text: "Defekt oder Frage an das TEC-Team senden." });
    if (ctx.has("prints.request"))
      actions.push({ href: "/prints", iconName: "printer", title: "3D-Druck starten", text: "Modell hochladen und den Fortschritt verfolgen." });
    if (ctx.has("passwords.view"))
      actions.push({ href: "/vault", iconName: "key", title: "Passwort nachschlagen", text: "Zugangsdaten sicher anzeigen und kopieren." });
    if (ctx.has("monitoring.view"))
      actions.push({ href: "/rooms", iconName: "map", title: "Raum & Netzwerk", text: "Technik und Verbindung eines Raums prüfen." });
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
        <div class="help-step"><span>1</span><div><b>Anliegen auswählen</b><small>Reservieren, melden, drucken oder nachschlagen.</small></div></div>
        <div class="help-step"><span>2</span><div><b>Kurz ausfüllen</b><small>Die Formulare erklären jedes Feld direkt daneben.</small></div></div>
        <div class="help-step"><span>3</span><div><b>Bestätigung erhalten</b><small>Status und Rückmeldungen erscheinen in Ihrem Bereich.</small></div></div>
      </div>
      <div class="note">${icon("info", 15)}<div><b>Direkt suchen:</b> Mit <span class="kbd">Ctrl K</span> oder <span class="kbd">/</span> finden Sie Geräte, Personen, Tickets und Hilfeartikel, ohne erst durch die Navigation zu gehen.</div></div>`,
      footer: `<a class="btn btn--soft" href="#/kb" data-modal-close>${icon("book", 15)} Hilfe-Center</a><button class="btn" data-close>Schließen</button>`
    });
  }

  function openAccountMenu() {
    const user = state.me.user;
    const idle = user.idle_minutes_effective;
    openModal({
      title: "Konto",
      size: "narrow",
      body: `<div class="row" style="gap:14px">
        ${avatar(user.display_name, user.avatar_color, "avatar--lg")}
        <div><div style="font-size:17px;font-weight:700">${esc(user.display_name)}</div>
        <div class="muted small">@${esc(user.username)} · ${esc({ staff: "Ausleihteam / AG", admin: "Administrator", teacher: "Lehrkraft", student: "Schüler/in" }[user.role] || user.role)}</div></div>
      </div>
      <div class="divider" style="margin:16px 0"></div>
      <div class="col" style="gap:6px">
        <a class="btn btn--ghost" href="#/account" style="justify-content:flex-start" data-modal-close>${icon("fingerprint", 17)} Fingerabdrücke, Sitzungen & Passwort</a>
        <a class="btn btn--ghost" href="#/kb" style="justify-content:flex-start" data-modal-close>${icon("book", 17)} Hilfe-Center</a>
        ${ctx.has("diagnostics.view") ? `<a class="btn btn--ghost" href="#/admin/diagnostics" style="justify-content:flex-start" data-modal-close>${icon("cpu", 17)} Systemdiagnose</a>` : ""}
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
    const rows = data.notifications || [];
    const body = rows.length ? `<div class="list">${rows.map((n, index) => `<div class="list-item list-item--link" data-notif="${index}">
            <div class="list-dot" style="color:${n.level === "crit" ? "var(--danger)" : n.level === "warn" ? "var(--warn)" : n.level === "success" ? "var(--accent)" : "var(--accent-2)"}">${icon(n.level === "crit" ? "alert" : n.level === "warn" ? "alert" : "bell", 17)}</div>
            <div class="list-main"><div class="list-title">${esc(n.title)}</div>
            <div class="list-sub">${esc(n.body || "")}</div></div>
            <div class="list-side faint tiny">${esc(timeAgoShort(n.created_at))}</div>
          </div>`).join("")}</div>` : `<div class="empty">${icon("bell", 22)}<h4>Keine Benachrichtigungen</h4><p>Erinnerungen, Freigaben und Warnungen erscheinen hier.</p></div>`;
    const { modal, close } = openModal({
      title: "Benachrichtigungen",
      size: "wide",
      body,
      footer: `<button class="btn" data-close>Schließen</button>${rows.length ? `<button class="btn btn--soft" id="mark-all">Alle als gelesen markieren</button>` : ""}`,
      onMount: (modal) => {
        modal.querySelectorAll("[data-notif]").forEach((el) => {
          el.addEventListener("click", async () => {
            const item = rows[Number(el.getAttribute("data-notif"))];
            try {
              await api.post("/api/notifications/read", { ids: [item.id] });
            } catch {}
            close();
            if (item.link) {
              const target = item.link.replace(/^\//, "");
              router.navigate("/" + target);
            }
            refreshBadges();
          });
        });
        modal.querySelector("#mark-all")?.addEventListener("click", async () => {
          await api.post("/api/notifications/read", { all: true });
          close();
          refreshBadges();
          toast("Alle Benachrichtigungen als gelesen markiert");
        });
      }
    });
    if (rows.length)
      document.getElementById("notif-dot")?.classList.remove("hidden");
  }

  function openSearch() {
    const searchGate = latestRequest();
    let timer = null;
    const { modal, close } = openModal({
      title: "Suchen",
      size: "wide",
      body: `<div class="input-icon">${icon("search", 17)}<input class="input input--lg" id="global-search" placeholder="Geräte, Inventarnummern, Tickets, Ausleihen, Hilfeartikel…" autocomplete="off" role="searchbox" aria-label="Alles durchsuchen" aria-controls="search-results" aria-describedby="search-status" /></div>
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
        results.innerHTML = `<div class="empty" style="padding:26px">${icon("search", 20)}<h4>Keine Treffer</h4><p class="faint">Versuchen Sie eine Inventarnummer, einen Ticketcode oder einen Namen.</p></div>`;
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
    openModal({
      title: "Neues Passwort wählen",
      size: "narrow",
      dismissable: false,
      body: `<p class="muted small">Ihr Konto verwendet noch ein vorläufiges Passwort. Bitte legen Sie vor dem Weiterarbeiten ein eigenes Passwort fest.</p>
      <form id="forced-password" class="col" style="gap:12px">
        <div class="field"><label>Aktuelles Passwort</label><input class="input" type="password" name="current" autocomplete="current-password" required /></div>
        <div class="field"><label>Neues Passwort</label><input class="input" type="password" name="next" autocomplete="new-password" required /></div>
        <div class="field"><label>Neues Passwort wiederholen</label><input class="input" type="password" name="repeat" autocomplete="new-password" required /></div>
        <div class="hint">${esc(passwordPolicyHint(state.me?.security?.password_min_length || 10))}</div>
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
            await api.post("/api/auth/password", { current: form.current.value, next: form.next.value });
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

  return { openHelp, openAccountMenu, openNotifications, openSearch, promptPasswordChange };
}
