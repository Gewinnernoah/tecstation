import { api } from "../api.js";
import { registerPasskey, webauthnSupported } from "../auth.js";
import { page } from "../router.js";
import { avatar, badge, clampPasswordMinLength, confirmDialog, esc, fmtDateTime, icon, openModal, passwordPolicyHint, timeAgo, toast, wirePasswordToggles, withBusy } from "../ui.js";
import { pageHeader } from "./shared.js";
import { openRecoveryRegenerate, openTwoFactorDisable, openTwoFactorSetup } from "./account-2fa.js";

function openPasskeyReauth({ title, intro, confirmLabel, danger = false, twoFactorEnabled, ctx, action }) {
  const modalRef = openModal({
    title,
    size: "narrow",
    body: `<p class="muted small">${esc(intro)}</p>
      <div class="field"><label for="passkey-reauth-password">Aktuelles Passwort</label><input class="input" type="password" id="passkey-reauth-password" autocomplete="current-password" /></div>
      ${twoFactorEnabled ? `<div class="field"><label for="passkey-reauth-code">Code oder Recovery-Code</label><input class="input mono" id="passkey-reauth-code" autocomplete="one-time-code" placeholder="000000" /></div>` : ""}
      <div id="passkey-reauth-error" class="auth-error hidden"></div>`,
    footer: `<button class="btn" type="button" data-close>Abbrechen</button><button class="btn ${danger ? "btn--danger" : "btn--primary"}" type="button" id="passkey-reauth-confirm">${esc(confirmLabel)}</button>`,
    onClose: () => ctx.refresh(),
  });
  const showError = (message) => {
    const error = modalRef.modal.querySelector("#passkey-reauth-error");
    if (!error) return;
    error.textContent = message;
    error.classList.toggle("hidden", !message);
  };
  const submit = async () => {
    const button = modalRef.modal.querySelector("#passkey-reauth-confirm");
    const password = modalRef.modal.querySelector("#passkey-reauth-password")?.value || "";
    const code = modalRef.modal.querySelector("#passkey-reauth-code")?.value.trim() || "";
    showError("");
    if (!password) {
      showError("Bitte geben Sie Ihr aktuelles Passwort ein.");
      return;
    }
    if (twoFactorEnabled && !code) {
      showError("Bitte geben Sie einen Code oder Recovery-Code ein.");
      return;
    }
    await withBusy(button, async () => {
      try {
        await action({ password, code });
        modalRef.close();
      } catch (err) {
        showError(err.message || "Bestätigung fehlgeschlagen.");
      }
    });
  };
  modalRef.modal.querySelector("#passkey-reauth-confirm")?.addEventListener("click", submit);
  modalRef.modal.querySelectorAll("input").forEach((input) => input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      void submit();
    }
  }));
}

page("/account", {
  title: "Konto & Sicherheit",
  async load(ctx) {
    const canPasskey = ctx?.user?.role === "admin" || ctx?.user?.role === "staff";
    const [me, sessions, passkeys, twoFactor] = await Promise.all([
      api.get("/api/auth/me"),
      api.get("/api/auth/sessions"),
      canPasskey ? api.get("/api/auth/passkeys") : Promise.resolve({ passkeys: [] }),
      api.get("/api/auth/2fa")
    ]);
    return { me, sessions: sessions.sessions || [], passkeys: passkeys.passkeys || [], twoFactor };
  },
  render(data, ctx) {
    const user = data.me.user;
    const canPasskey = user.role === "admin" || user.role === "staff";
    const idle = user.idle_minutes_effective;
    const required = Boolean(data.twoFactor.required);
    const requiredUntil = data.twoFactor.required_until;
    const requirementExpired = required && requiredUntil && requiredUntil <= Date.now();
    return `<div class="page">
      ${pageHeader({
        title: "Konto & Sicherheit",
        sub: canPasskey ? "Passwort, Zwei-Faktor-Authentifizierung, Fingerabdruck, Sitzungen und automatische Abmeldung." : "Passwort, Zwei-Faktor-Authentifizierung, Sitzungen und automatische Abmeldung.",
        actions: `<button class="btn btn--soft" type="button" id="account-logout">${icon("logout", 15)} Abmelden</button>`,
      })}
      <div class="widgets">
        <div class="card w-4"><div class="card-body">
          <div class="row" style="gap:14px"><button type="button" class="avatar-edit-btn" id="account-avatar-edit" title="Profilbild ändern" aria-label="Profilbild ändern">${avatar(user.display_name, user.avatar_color, "avatar--lg", user.avatar_url || user.avatar_file)}</button>
            <div><div style="font-size:17px;font-weight:700">${esc(user.display_name)}</div>
            <div class="muted small">@${esc(user.username)}</div>
            <div class="mt-1">${badge({ staff: "Ausleihteam / AG", admin: "Administrator", teacher: "Lehrkraft", student: "Schüler/in" }[user.role] || user.role, user.role === "admin" ? "purple" : user.role === "staff" ? "info" : "neutral")}</div></div></div>
          <div class="divider"></div>
          ${ctx.has("members.view") ? `<div class="row between"><span class="faint small">E-Mail</span><span class="small">${esc(user.email || "—")}</span></div>` : ""}
          <div class="row between mt-1"><span class="faint small">Fach</span><span class="small">${esc(user.subject || "—")}</span></div>
          <div class="row between mt-1"><span class="faint small">Klasse / Kurs</span><span class="small">${esc(user.class_code || "—")}</span></div>
          <div class="row between mt-1"><span class="faint small">Ausweiskarte</span><span class="small mono">${esc(user.card_code || "—")}</span></div>
          <div class="row between mt-1"><span class="faint small">Letzte Anmeldung</span><span class="small">${esc(fmtDateTime(user.last_login_at))}</span></div>
          <div class="row between mt-1"><span class="faint small">Berechtigungen</span><span class="small">${user.permissions?.length || 0} gewährt</span></div>
          <div class="divider"></div>
          <div class="note ${idle ? "" : "note--warn"}">${icon(idle ? "clock" : "shield", 15)}<div>${idle ? `Automatische Abmeldung nach <b>${idle} Minuten</b> Inaktivität.` : "Die automatische Abmeldung ist für dieses Konto durch eine Administrator-Ausnahme deaktiviert."}</div></div>
          ${user.must_change_password ? `<div class="note note--danger">${icon("alert", 15)}<div>Ihr Passwort wurde von einer Administration gesetzt. Bitte ändern Sie es jetzt.</div></div>` : ""}
        </div></div>

        <div class="card w-8"><div class="card-body">
          <div class="section-title">${icon("lock", 13)} Passwort ändern</div>
          <div class="form-grid ${user.must_change_password ? "form-grid--2" : "form-grid--3"}">
            ${user.must_change_password ? "" : `<div class="field"><label for="pw-current">Aktuelles Passwort</label><div class="password-field"><input class="input" type="password" id="pw-current" autocomplete="current-password" aria-describedby="pw-policy" /><button class="password-toggle" type="button" data-password-toggle="pw-current" aria-label="Passwort anzeigen" title="Passwort anzeigen" aria-pressed="false">${icon("eye", 16)}</button></div></div>`}
            <div class="field"><label for="pw-new">Neues Passwort</label><div class="password-field"><input class="input" type="password" id="pw-new" autocomplete="new-password" aria-describedby="pw-policy" /><button class="password-toggle" type="button" data-password-toggle="pw-new" aria-label="Passwort anzeigen" title="Passwort anzeigen" aria-pressed="false">${icon("eye", 16)}</button></div></div>
            <div class="field"><label for="pw-repeat">Neues Passwort wiederholen</label><div class="password-field"><input class="input" type="password" id="pw-repeat" autocomplete="new-password" aria-describedby="pw-policy" /><button class="password-toggle" type="button" data-password-toggle="pw-repeat" aria-label="Passwort anzeigen" title="Passwort anzeigen" aria-pressed="false">${icon("eye", 16)}</button></div></div>
          </div>
          <div class="hint" id="pw-policy">${esc(passwordPolicyHint(clampPasswordMinLength(data.me.security?.password_min_length)))}</div>
          <div class="right mt-2"><button class="btn btn--primary" type="button" id="pw-save">Passwort ändern</button></div>
        </div></div>

        <div class="card w-6"><div class="card-head">${icon("shield", 17)}<h3>Zwei-Faktor-Authentifizierung</h3><span class="grow"></span>${badge(data.twoFactor.enabled ? "Aktiv" : "Aus", data.twoFactor.enabled ? "ok" : "neutral")}</div>
          <div class="card-body">
            ${required ? `<div class="note note--danger">${icon("alert", 15)}<div><b>2FA ist für Ihre Rolle verpflichtend.</b> ${requirementExpired
              ? "Die Einrichtungsfrist ist abgelaufen. Ohne 2FA ist keine Anmeldung mit Passwort mehr möglich – wenden Sie sich an eine Administration."
              : requiredUntil
                ? `Richten Sie die Zwei-Faktor-Authentifizierung bis <b>${esc(fmtDateTime(requiredUntil))}</b> ein. Danach ist die Passwortanmeldung ohne 2FA gesperrt.`
                : "Richten Sie die Zwei-Faktor-Authentifizierung ein; die Frist beginnt mit der nächsten Anmeldung."}</div></div>` : ""}
            <p class="muted small">Schützen Sie Ihr Konto mit einer Authenticator-App. Nach dem Passwort wird zusätzlich ein 6-stelliger Einmalcode verlangt.</p>
            ${data.twoFactor.enabled ? `<div class="note note--ok">${icon("check", 15)}<div>2FA ist aktiv. Noch <b>${data.twoFactor.recovery_codes_remaining}</b> Recovery-Codes verfügbar.</div></div>
              <div class="btn-row mt-2"><button class="btn btn--sm btn--soft" type="button" id="regen-recovery">${icon("refresh", 14)} Neue Recovery-Codes</button><button class="btn btn--sm btn--danger" type="button" id="disable-2fa">${icon("x", 14)} Deaktivieren</button></div>` : `<button class="btn btn--primary btn--sm" type="button" id="setup-2fa">${icon("shield", 15)} 2FA einrichten</button>
              <div class="faint tiny mt-2">Unterstützt Google Authenticator, Microsoft Authenticator, 1Password, Bitwarden und andere TOTP-Apps.</div>`}
            ${canPasskey ? `<div class="divider"></div>
            <div class="faint tiny">${icon("fingerprint", 12)} Fingerabdruck / Windows Hello gilt als sicherer Zwei-Faktor und benötigt keinen zusätzlichen Code.</div>` : ""}
          </div></div>

        ${canPasskey ? `<div class="card w-6"><div class="card-head">${icon("fingerprint", 17)}<h3>Fingerabdruck / Windows Hello</h3><span class="grow"></span>${badge(`${data.passkeys.length} gespeichert`, data.passkeys.length ? "ok" : "neutral")}</div>
          <div class="card-body">
            <p class="muted small">Registrieren Sie den Fingerabdrucksensor oder Windows Hello dieses Geräts, damit sich das Ausleihteam ohne Passwort anmelden kann.</p>
            <button class="btn btn--primary btn--sm" type="button" id="add-passkey">${icon("fingerprint", 15)} Dieses Gerät registrieren</button>
            <div class="divider"></div>
            ${data.passkeys.length ? data.passkeys.map((passkey) => `<div class="list-item"><div class="list-main"><div class="list-title">${esc(passkey.label || "Fingerabdruck")}</div>
                  <div class="list-sub">Registriert ${esc(fmtDateTime(passkey.created_at))}${passkey.last_used_at ? ` · zuletzt genutzt ${esc(timeAgo(passkey.last_used_at))}` : ""}</div></div>
                  <button class="btn btn--sm btn--ghost btn--icon" type="button" data-remove-passkey="${esc(passkey.id)}" aria-label="Fingerabdruck ${esc(passkey.label || "Fingerabdruck")} entfernen" title="Fingerabdruck entfernen">${icon("trash", 13)}</button></div>`).join("") : `<p class="faint small">Für dieses Konto ist noch kein Fingerabdruck registriert.</p>`}
          </div></div>` : ""}

        <div class="card w-12"><div class="card-head">${icon("monitor", 17)}<h3>Aktive Sitzungen</h3><span class="grow"></span><span class="faint tiny">${data.sessions.length}</span></div>
          <div class="card-body card-body--flush">
            <div class="list">${data.sessions.map((session) => `<div class="list-item"><div class="list-dot">${icon(session.kind === "kiosk" ? "monitor" : "laptop", 16)}</div>
              <div class="list-main"><div class="list-title">${session.current ? "Dieses Gerät" : esc(session.kind === "kiosk" ? "Kiosk" : "Web")} ${session.current ? badge("aktuell", "ok") : ""}</div>
                <div class="list-sub">${esc(session.ip || "—")} · zuletzt aktiv ${esc(timeAgo(session.last_seen))}</div>
                <div class="faint tiny" style="max-width:320px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(session.user_agent || "")}</div></div>
              ${session.current ? "" : `<button class="btn btn--sm btn--ghost" type="button" data-revoke="${esc(session.id)}">Abmelden</button>`}</div>`).join("")}</div>
          </div></div>
      </div>
    </div>`;
  },
  mount(root, data, ctx) {
    const user = data.me.user;
    wirePasswordToggles(root);
    root.querySelector("#account-logout")?.addEventListener("click", () => { void ctx.logout(); });
    root.querySelector("#account-avatar-edit")?.addEventListener("click", () => ctx.openAvatarEditor?.());
    root.querySelector("#setup-2fa")?.addEventListener("click", () => openTwoFactorSetup(ctx));
    root.querySelector("#disable-2fa")?.addEventListener("click", () => openTwoFactorDisable(ctx));
    root.querySelector("#regen-recovery")?.addEventListener("click", () => openRecoveryRegenerate(ctx));
    root.querySelector("#pw-save")?.addEventListener("click", async (event) => {
      const button = event.currentTarget;
      await withBusy(button, async () => {
        const mustChange = Boolean(user.must_change_password);
        const currentInput = root.querySelector("#pw-current");
        const current = currentInput?.value || "";
        const next = root.querySelector("#pw-new").value;
        const repeat = root.querySelector("#pw-repeat").value;
        if ((!mustChange && !current) || !next) {
          toast("Bitte alle Passwortfelder ausfüllen.", "warn");
          return;
        }
        if (next !== repeat) {
          toast("Die neuen Passwörter stimmen nicht überein.", "warn");
          return;
        }
        try {
          await api.post("/api/auth/password", mustChange ? { next } : { current, next });
          toast("Passwort geändert");
          if (currentInput) currentInput.value = "";
          root.querySelector("#pw-new").value = "";
          root.querySelector("#pw-repeat").value = "";
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    });
    const addPasskey = root.querySelector("#add-passkey");
    if (addPasskey)
      webauthnSupported().then((supported) => {
        if (!supported) {
          addPasskey.disabled = true;
          addPasskey.textContent = "Auf diesem Gerät nicht verfügbar";
        }
      }).catch(() => {});
    addPasskey?.addEventListener("click", () => {
      openPasskeyReauth({
        title: "Fingerabdruck registrieren",
        intro: "Bestätigen Sie Ihr Konto, bevor dieses Gerät als Passkey registriert wird.",
        confirmLabel: "Registrieren",
        twoFactorEnabled: Boolean(data.twoFactor.enabled),
        ctx,
        action: async ({ password, code }) => {
          await registerPasskey("Dieses Gerät", password, code);
          toast("Fingerabdruck registriert");
        },
      });
    });
    root.querySelectorAll("[data-remove-passkey]").forEach((button) => button.addEventListener("click", () => {
      const passkeyId = button.getAttribute("data-remove-passkey");
      openPasskeyReauth({
        title: "Fingerabdruck entfernen?",
        intro: "Bestätigen Sie Ihr Konto, um diesen Passkey zu entfernen.",
        confirmLabel: "Entfernen",
        danger: true,
        twoFactorEnabled: Boolean(data.twoFactor.enabled),
        ctx,
        action: async ({ password, code }) => {
          await api.del(`/api/auth/passkeys/${passkeyId}`, { password, code });
          toast("Fingerabdruck entfernt");
        },
      });
    }));
    root.querySelectorAll("[data-revoke]").forEach((button) => button.addEventListener("click", async () => {
      const ok = await confirmDialog({ title: "Diese Sitzung abmelden?", text: "Dieses Gerät muss sich erneut anmelden.", confirmLabel: "Abmelden", danger: true });
      if (!ok)
        return;
      await withBusy(button, async () => {
        try {
          await api.del(`/api/auth/sessions/${button.getAttribute("data-revoke")}`);
          toast("Sitzung beendet");
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    }));
  }
});


