import { api } from "../api.js";
import { esc, icon, openModal, toast, withBusy } from "../ui.js";

function errorBox(root, id, message) {
  const box = root.querySelector(`#${id}`);
  if (!box) return;
  box.textContent = message;
  box.classList.toggle("hidden", !message);
}

function recoveryCodesHtml(codes) {
  return `<div class="twofactor-codes">${codes.map((code) => `<code>${esc(code)}</code>`).join("")}</div>`;
}

function secretGroups(secret) {
  return String(secret || "").match(/.{1,4}/g)?.join(" ") || "";
}

async function copyCodes(codes) {
  try {
    await navigator.clipboard.writeText(codes.join("\n"));
    toast("Recovery-Codes kopiert");
  } catch {
    toast("Kopieren nicht möglich – bitte Codes manuell notieren.", "warn");
  }
}

function showRecoveryCodes(modal, codes, onDone) {
  const body = modal.querySelector(".modal-body");
  const foot = modal.querySelector(".modal-foot");
  if (body) {
    body.innerHTML = `<div class="twofactor-success">${icon("check", 24)}<h4>2FA ist aktiv</h4>
      <p class="muted small">Bewahren Sie diese Recovery-Codes sicher auf. Jeder Code funktioniert genau einmal, falls Sie keinen Zugriff auf Ihre Authenticator-App haben.</p>
      ${recoveryCodesHtml(codes)}
      <div class="note note--warn">${icon("alert", 15)}<div>Diese Codes werden nur jetzt angezeigt. Speichern Sie sie in einem Passwortmanager oder an einem sicheren Ort.</div></div>
      <button class="btn btn--soft btn--sm mt-2" id="copy-recovery">${icon("file", 14)} Codes kopieren</button>
    </div>`;
  }
  if (foot) foot.innerHTML = `<button class="btn btn--primary" id="totp-finish">Ich habe die Codes gespeichert</button>`;
  body?.querySelector("#copy-recovery")?.addEventListener("click", () => copyCodes(codes));
  foot?.querySelector("#totp-finish")?.addEventListener("click", onDone);
}

export function openTwoFactorSetup(ctx) {
  const first = openModal({
    title: "Zwei-Faktor-Authentifizierung einrichten",
    size: "narrow",
    body: `<p class="muted small">Bestätigen Sie zuerst Ihr aktuelles Passwort. Danach zeigen wir Ihnen einen QR-Code für Ihre Authenticator-App.</p>
      <div class="field"><label>Aktuelles Passwort</label><input class="input" type="password" id="totp-setup-password" autocomplete="current-password" /></div>
      <div id="totp-setup-error" class="auth-error hidden"></div>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="totp-setup-next">Weiter</button>`,
    onClose: () => ctx.refresh(),
  });
  first.modal.querySelector("#totp-setup-next")?.addEventListener("click", async () => {
    const button = first.modal.querySelector("#totp-setup-next");
    const password = first.modal.querySelector("#totp-setup-password")?.value || "";
    errorBox(first.modal, "totp-setup-error", "");
    if (!password) {
      errorBox(first.modal, "totp-setup-error", "Bitte geben Sie Ihr aktuelles Passwort ein.");
      return;
    }
    await withBusy(button, async () => {
      try {
        const setup = await api.post("/api/auth/2fa/setup", { password });
        first.close();
        openTwoFactorVerify(setup, ctx);
      } catch (err) {
        errorBox(first.modal, "totp-setup-error", err.message || "Einrichtung fehlgeschlagen.");
      }
    });
  });
}

function openTwoFactorVerify(setup, ctx) {
  let codes = [];
  const verify = openModal({
    title: "Authenticator-App verbinden",
    body: `<div class="twofactor-setup">
      <img class="twofactor-qr" src="${esc(setup.qr)}" alt="QR-Code für die Authenticator-App" />
      <p class="muted small">Scannen Sie den QR-Code mit Ihrer Authenticator-App. Alternativ können Sie den Schlüssel manuell eingeben:</p>
      <code class="twofactor-secret">${esc(secretGroups(setup.secret))}</code>
      <div class="field mt-2"><label>Code aus der App</label><input class="input input--lg mono twofactor-code-input" id="totp-enable-code" inputmode="numeric" autocomplete="one-time-code" placeholder="000000" maxlength="6" /></div>
      <div id="totp-enable-error" class="auth-error hidden"></div>
    </div>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="totp-enable">2FA aktivieren</button>`,
    onClose: () => ctx.refresh(),
  });
  verify.modal.querySelector("#totp-enable-code")?.focus();
  verify.modal.querySelector("#totp-enable")?.addEventListener("click", async () => {
    const button = verify.modal.querySelector("#totp-enable");
    const code = verify.modal.querySelector("#totp-enable-code")?.value.trim() || "";
    errorBox(verify.modal, "totp-enable-error", "");
    await withBusy(button, async () => {
      try {
        const result = await api.post("/api/auth/2fa/enable", { code });
        codes = result.recovery_codes || [];
        // Update the SPA session so vault dialogs know a code is required now.
        await ctx.refreshSession?.();
        showRecoveryCodes(verify.modal, codes, () => {
          verify.close();
          ctx.refresh();
        });
      } catch (err) {
        errorBox(verify.modal, "totp-enable-error", err.message || "Code konnte nicht geprüft werden.");
      }
    });
  });
}

export function openTwoFactorDisable(ctx) {
  const modalRef = openModal({
    title: "Zwei-Faktor-Authentifizierung deaktivieren",
    size: "narrow",
    body: `<p class="muted small">Bestätigen Sie Ihr Passwort und einen aktuellen Code. Ein Recovery-Code kann ebenfalls verwendet werden.</p>
      <div class="field"><label>Aktuelles Passwort</label><input class="input" type="password" id="totp-disable-password" autocomplete="current-password" /></div>
      <div class="field"><label>Code oder Recovery-Code</label><input class="input mono" id="totp-disable-code" autocomplete="one-time-code" placeholder="000000" /></div>
      <div id="totp-disable-error" class="auth-error hidden"></div>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--danger" id="totp-disable">2FA deaktivieren</button>`,
    onClose: () => ctx.refresh(),
  });
  modalRef.modal.querySelector("#totp-disable")?.addEventListener("click", async () => {
    const button = modalRef.modal.querySelector("#totp-disable");
    const password = modalRef.modal.querySelector("#totp-disable-password")?.value || "";
    const code = modalRef.modal.querySelector("#totp-disable-code")?.value.trim() || "";
    errorBox(modalRef.modal, "totp-disable-error", "");
    await withBusy(button, async () => {
      try {
        await api.post("/api/auth/2fa/disable", { password, code });
        // Update the SPA session so vault dialogs stop demanding a code.
        await ctx.refreshSession?.();
        toast("Zwei-Faktor-Authentifizierung deaktiviert");
        modalRef.close();
        ctx.refresh();
      } catch (err) {
        errorBox(modalRef.modal, "totp-disable-error", err.message || "Deaktivierung fehlgeschlagen.");
      }
    });
  });
}

export function openRecoveryRegenerate(ctx) {
  const modalRef = openModal({
    title: "Neue Recovery-Codes erzeugen",
    size: "narrow",
    body: `<p class="muted small">Geben Sie einen aktuellen Code aus Ihrer Authenticator-App oder einen noch gültigen Recovery-Code ein. Alle bisherigen Recovery-Codes werden danach ungültig.</p>
      <div class="field"><label>Code</label><input class="input mono" id="totp-recovery-code" autocomplete="one-time-code" placeholder="000000" /></div>
      <div id="totp-recovery-error" class="auth-error hidden"></div>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="totp-recovery-create">Codes erzeugen</button>`,
    onClose: () => ctx.refresh(),
  });
  modalRef.modal.querySelector("#totp-recovery-create")?.addEventListener("click", async () => {
    const button = modalRef.modal.querySelector("#totp-recovery-create");
    const code = modalRef.modal.querySelector("#totp-recovery-code")?.value.trim() || "";
    errorBox(modalRef.modal, "totp-recovery-error", "");
    await withBusy(button, async () => {
      try {
        const result = await api.post("/api/auth/2fa/recovery-codes", { code });
        showRecoveryCodes(modalRef.modal, result.recovery_codes || [], () => {
          modalRef.close();
          ctx.refresh();
        });
      } catch (err) {
        errorBox(modalRef.modal, "totp-recovery-error", err.message || "Neue Codes konnten nicht erzeugt werden.");
      }
    });
  });
}
