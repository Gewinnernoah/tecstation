import { api } from "../api.js";
import { badge, esc, fmtDate, fmtDateTime, icon, initSignaturePad, ITEM_CONDITION, itemStatusBadge, LOAN_STATUS, loanStatusBadge, openModal, printDocument, REPAIR_SEVERITY, REPAIR_STATUS, toast, withBusy } from "../ui.js";
import { LABEL_TEMPLATES } from "../../../shared/domain.js";

function imageFileToDataUrl(file, maxDim = 1600) {
  return new Promise((resolve, reject) => {
    if (!file || !/^image\//.test(file.type || "")) {
      reject(new Error("Bitte ein Bild auswählen."));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Das Foto konnte nicht gelesen werden."));
    reader.onload = () => {
      const raw = String(reader.result || "");
      const image = new Image();
      image.onload = () => {
        try {
          const scale = Math.min(1, maxDim / Math.max(image.width || 1, image.height || 1));
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round((image.width || 1) * scale));
          canvas.height = Math.max(1, Math.round((image.height || 1) * scale));
          const context = canvas.getContext("2d");
          if (!context) {
            resolve(raw);
            return;
          }
          context.fillStyle = "#ffffff";
          context.fillRect(0, 0, canvas.width, canvas.height);
          context.drawImage(image, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL("image/jpeg", 0.82));
        } catch {
          resolve(raw);
        }
      };
      image.onerror = () => resolve(raw);
      image.src = raw;
    };
    reader.readAsDataURL(file);
  });
}

function pageHeader({ title, sub = "", actions = "", back = "" }) {
  return `<div class="page-head">
    <div class="page-head-main">
      ${back ? `<a class="page-back" href="#${back}">${icon("arrow-left", 14)} Zurück</a>` : ""}
      <div class="page-title">${title}</div>
      ${sub ? `<div class="page-sub">${sub}</div>` : ""}
    </div>
    ${actions ? `<div class="page-actions">${actions}</div>` : ""}
  </div>`;
}
function qrImg(itemId, size = 132) {
  return `<img src="/api/inventory/items/${esc(itemId)}/qr.svg" width="${size}" height="${size}" alt="QR-Code" style="background:#fff;border-radius:8px;padding:5px" />`;
}
var CODE39 = {
  "0": "101001101101",
  "1": "110100101011",
  "2": "101100101011",
  "3": "110110010101",
  "4": "101001101011",
  "5": "110100110101",
  "6": "101100110101",
  "7": "101001011011",
  "8": "110100101101",
  "9": "101100101101",
  A: "110101001011",
  B: "101101001011",
  C: "110110100101",
  D: "101011001011",
  E: "110101100101",
  F: "101101100101",
  G: "101010011011",
  H: "110101001101",
  I: "101101001101",
  J: "101011001101",
  K: "110101010011",
  L: "101101010011",
  M: "110110101001",
  N: "101011010011",
  O: "110101101001",
  P: "101101101001",
  Q: "101010110011",
  R: "110101011001",
  S: "101101011001",
  T: "101011011001",
  U: "110010101011",
  V: "100110101011",
  W: "110011010101",
  X: "100101101011",
  Y: "110010110101",
  Z: "100110110101",
  "-": "100101011011",
  ".": "110010101101",
  " ": "100110101101",
  $: "100100100101",
  "/": "100100101001",
  "+": "100101001001",
  "%": "101001001001",
  "*": "100101101101"
};
function code39Svg(value, { height = 38, narrow = 1.5, quiet = 8, color = "#111" } = {}) {
  const text = String(value || "").toUpperCase().replace(/[^0-9A-Z\-. $/+%]/g, "");
  if (!text)
    return "";
  const bits = `*${text}*`.split("").map((ch) => CODE39[ch] || "").join("0");
  const width = bits.length * narrow + quiet * 2;
  let x = quiet;
  let rects = "";
  let run = 0;
  for (let i = 0;i < bits.length; i++) {
    if (bits[i] === "1") {
      run += 1;
    } else {
      if (run)
        rects += `<rect x="${x}" y="0" width="${run * narrow}" height="${height}" fill="${color}"/>`;
      x += run * narrow;
      run = 0;
      x += narrow;
    }
  }
  if (run)
    rects += `<rect x="${x}" y="0" width="${run * narrow}" height="${height}" fill="${color}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" height="${height}" preserveAspectRatio="none" role="img" aria-label="Barcode ${esc(text)}">${rects}</svg>`;
}
function openSignaturePad(modal, canvasId = "sig-canvas") {
  const canvas = modal.querySelector(`#${canvasId}`);
  if (!canvas)
    return null;
  const pad = initSignaturePad(canvas);
  modal.querySelector("[data-clear-signature]")?.addEventListener("click", () => pad.clear());
  return pad;
}
function photoFieldHtml(id = "photos", label = "Fotos", multiple = true) {
  return `<div class="field"><label for="${id}">${esc(label)}</label>
    <input class="input" type="file" id="${id}" name="${id}" accept="image/*" ${multiple ? "multiple" : ""} />
    <div class="hint">JPG, PNG oder WebP. Die Fotos werden lokal gespeichert und dem Vorgang zugeordnet.</div></div>`;
}
function signatureBlockHtml({ requiredLabel = "Unterschrift der Lehrkraft" } = {}) {
  return `<div class="field">
    <label>${esc(requiredLabel)} <span class="faint tiny">(mit Maus, Finger oder Stift unterschreiben)</span></label>
    <canvas class="signature-pad" id="sig-canvas"></canvas>
    <div class="signature-actions"><span class="hint">Die Unterschrift wird mit dem Vorgang gespeichert und auf dem Beleg gedruckt.</span>
      <button type="button" class="btn btn--sm btn--ghost" data-clear-signature>${icon("refresh", 14)} Löschen</button></div>
  </div>`;
}
function breakWarningHtml(schedule, canOverride) {
  const inBreak = Boolean(schedule?.current_break);
  if (inBreak || !schedule?.pickup_in_breaks_only) {
    return `<div class="note note--ok">${icon("clock", 15)}<div>Übergabe im erlaubten Zeitfenster${schedule?.current_break ? ` (${esc(schedule.current_break.label)})` : ""}.</div></div>`;
  }
  if (!canOverride) {
    const next = schedule?.breaks?.find((b) => !b.activeNow);
    return `<div class="note note--danger">${icon("alert", 15)}<div><b>Außerhalb der Pausenzeit.</b> Die Übergabe ist normalerweise nur in den Pausen erlaubt${next ? ` — nächste Pause ${esc(next.start)}–${esc(next.end)}` : ""}. Wenden Sie sich bei dringendem Bedarf an eine Administration.</div></div>`;
  }
  return `<div class="note note--warn">${icon("alert", 15)}<div><b>Außerhalb der Pausenzeit — Ausnahme nötig.</b> Als Ausleihteam dürfen Sie Geräte ausgeben, wenn Sie einen Grund angeben. Der Grund wird protokolliert.<div class="field mt-1"><input class="input" id="override-reason" placeholder="Grund für die Übergabe außerhalb der Pause (Pflichtfeld)" /></div></div></div>`;
}
async function openIssueLoan(loanId, ctx, onDone) {
  let detail;
  try {
    detail = await api.get(`/api/lending/loans/${loanId}`);
  } catch (err) {
    toast(err.message, "error");
    return;
  }
  const loan = detail.loan;
  const canOverride = ctx.has("lending.override_break");
  const conditionOptions = (selected = "good") => [["new", "Neu — wie neu"], ["good", "Gut — normale Nutzungsspuren"], ["used", "Verwendet — sichtbare Spuren"], ["worn", "Abgenutzt — optische Schäden"]].map(([value, label]) => `<option value="${value}" ${selected === value ? "selected" : ""}>${label}</option>`).join("");
  const items = (loan.items || []).map((item) => `<tr><td><div class="cell-main">${esc(item.name)}</div><div class="cell-sub mono">${esc(item.inv_no)}</div></td>
      <td>${esc(item.category)}</td><td class="cell-sub">${esc(item.storage_label || "—")}</td>
      <td><select class="select" data-issue-condition="${esc(item.loan_item_id)}" style="min-width:130px">${conditionOptions("good")}</select></td>
      <td><input class="input" type="file" accept="image/*" capture="environment" data-issue-photos="${esc(item.loan_item_id)}" multiple style="min-width:150px" title="Foto bei Übergabe (optional)" /></td></tr>`).join("");
  const { modal, close } = openModal({
    title: `Geräte ausgeben · ${loan.code}`,
    size: "wide",
    body: `<div class="row between mb-2">
        <div><div style="font-weight:650;font-size:16px">${esc(loan.teacher_name || "Lehrkraft")}</div>
        <div class="faint small">${detail.room_name || loan.room_name || "Ohne Raum"} · Rückgabe bis <b>${esc(fmtDateTime(loan.due_at))}</b></div></div>
        ${badge(loan.status === "requested" ? "Freigabe offen" : "Genehmigt", loan.status === "requested" ? "warn" : "info")}
      </div>
      ${breakWarningHtml(detail.schedule, canOverride)}
      <div class="table-wrap mt-2" style="border:1px solid var(--border);border-radius:10px">
        <table class="table table-compact"><thead><tr><th>Gerät</th><th>Kategorie</th><th>Lagerort</th><th>Zustand bei Übergabe</th><th>Foto (optional)</th></tr></thead><tbody>${items}</tbody></table>
      </div>
      <div class="form-grid form-grid--2 mt-3">
        <div class="field span-2"><label>Rückgabezeitpunkt</label>
          <input class="input" type="datetime-local" id="issue-due" value="${new Date(loan.due_at - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16)}" /></div>
      </div>
      <div class="hint mt-1">Prüfen Sie Zustand und Zubehör bei jedem Gerät. Fotos sind optional, werden aber bei Schäden empfohlen.</div>
      <div class="mt-2">${signatureBlockHtml({ requiredLabel: "Unterschrift der Lehrkraft für den Beleg" })}</div>
      <div class="hint mt-1">Alle aufgeführten Geräte sind in der Übergabe enthalten. Die ausgebende Person wird automatisch protokolliert.</div>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="issue-confirm">${icon("check", 16)} Übergabe bestätigen</button>`,
    onMount: (modal, close) => {
      const pad = openSignaturePad(modal);
      modal.querySelector("#issue-confirm").addEventListener("click", async (event) => {
        event.preventDefault();
        if (!pad || pad.isEmpty()) {
          toast("Bitte zuerst die Unterschrift der Lehrkraft erfassen.", "warn");
          return;
        }
        const reason = modal.querySelector("#override-reason")?.value.trim() || "";
        const outOfBreak = detail.schedule?.pickup_in_breaks_only && !detail.schedule?.current_break;
        if (outOfBreak && canOverride && !reason) {
          toast("Bitte einen Grund für die Ausnahme außerhalb der Pause eingeben.", "warn");
          return;
        }
        if (outOfBreak && !canOverride) {
          toast("Eine Übergabe außerhalb der Pausenzeit ist für Ihr Konto nicht erlaubt.", "error");
          return;
        }
        const dueInput = modal.querySelector("#issue-due").value;
        await withBusy(event.currentTarget, async () => {
          try {
            const issuedItems = [];
            for (const item of loan.items || []) {
              const condition = modal.querySelector(`[data-issue-condition="${CSS.escape(item.loan_item_id)}"]`)?.value || "good";
              const files = [...(modal.querySelector(`[data-issue-photos="${CSS.escape(item.loan_item_id)}"]`)?.files || [])].slice(0, 4);
              const photos = [];
              for (const file of files) photos.push(await imageFileToDataUrl(file));
              issuedItems.push({ loan_item_id: item.loan_item_id, item_id: item.id, condition, photos });
            }
            const overall = issuedItems.some((item) => item.condition === "worn") ? "worn" : issuedItems.some((item) => item.condition === "used") ? "used" : issuedItems.every((item) => item.condition === "new") ? "new" : "good";
            await api.post(`/api/lending/loans/${loan.id}/issue`, {
              signature: pad.toDataURL(),
              condition_out: overall,
              items: issuedItems,
              override_reason: reason,
              due_at: dueInput ? new Date(dueInput).getTime() : undefined
            });
            toast(`${loan.code} ausgegeben`);
            close();
            onDone?.();
            ctx.refresh();
          } catch (err) {
            toast(err.message, "error");
          }
        });
      });
    }
  });
  return { modal, close };
}
function accessoriesFor(item) {
  const category = String(item.category || "").toLowerCase();
  if (category.includes("laptop")) return ["Netzteil", "Tasche", "Maus"];
  if (category.includes("tablet")) return ["Netzteil", "Tasche"];
  if (category.includes("beamer") || category.includes("projector")) return ["Netzteil", "Fernbedienung", "Tasche"];
  if (category.includes("kamera") || category.includes("camera")) return ["Akku", "Tasche", "Speicherkarte"];
  if (category.includes("mikrofon") || category.includes("microphone")) return ["Empfänger", "Kabel", "Tasche"];
  if (category.includes("lautsprecher") || category.includes("speaker")) return ["Netzteil", "Kabel"];
  return [];
}

async function openReturnLoan(loanId, ctx, onDone) {
  let detail;
  try {
    detail = await api.get(`/api/lending/loans/${loanId}`);
  } catch (err) {
    toast(err.message, "error");
    return;
  }
  const loan = detail.loan;
  const canOverride = ctx.has("lending.override_break");
  const itemRows = (loan.items || []).map((item, index) => `<tr>
        <td><div class="cell-main">${esc(item.name)}</div><div class="cell-sub mono">${esc(item.inv_no)}</div></td>
        <td><select class="select" data-return-condition="${index}" style="min-width:120px">
          <option value="good">Gut</option><option value="used">Verwendet</option><option value="worn">Abgenutzt</option><option value="damaged">Beschädigt</option>
        </select></td>
        <td><select class="select" data-return-status="${index}" style="min-width:130px">
          <option value="available">Zurück ins Regal</option><option value="maintenance">Wartung</option>
          <option value="defective">Defekt</option><option value="internal">Interner Gebrauch</option>
        </select></td>
        <td><div class="col" style="gap:2px">${accessoriesFor(item).length ? accessoriesFor(item).map((accessory) => `<label class="check tiny"><input type="checkbox" data-return-accessory="${index}" data-accessory-name="${esc(accessory)}" checked /><span>${esc(accessory)}</span></label>`).join("") : `<span class="faint tiny">—</span>`}</div></td>
        <td><input class="input" type="file" accept="image/*" capture="environment" data-return-photos="${index}" multiple style="min-width:140px" title="Foto bei Rückgabe (optional)" /></td>
        <td><input class="input" data-return-note="${index}" placeholder="Notiz (Schaden, fehlendes Teil …)" /></td>
      </tr>`).join("");
  const { modal, close } = openModal({
    title: `Geräte zurücknehmen · ${loan.code}`,
    size: "wide",
    body: `<div class="row between mb-2">
        <div><div style="font-weight:650;font-size:16px">${esc(loan.teacher_name || "Lehrkraft")}</div>
        <div class="faint small">${detail.room_name || "—"} · fällig ${esc(fmtDateTime(loan.due_at))} ${loan.status === "overdue" ? badge("Überfällig", "crit") : ""}</div></div>
        ${loanStatusBadge(loan.status)}
      </div>
      ${breakWarningHtml(detail.schedule, canOverride)}
      <div class="table-wrap mt-2" style="border:1px solid var(--border);border-radius:10px">
        <table class="table table-compact"><thead><tr><th>Gerät</th><th>Zustand</th><th>Neuer Status</th><th>Zubehör vorhanden</th><th>Foto (optional)</th><th>Notiz</th></tr></thead><tbody>${itemRows}</tbody></table>
      </div>
      <div class="note mt-2">${icon("info", 15)}<div>Wird ein Gerät als <b>beschädigt</b> markiert, entsteht automatisch eine Reparaturaufnahme und das Team wird benachrichtigt.</div></div>
      <div class="mt-2">${signatureBlockHtml({ requiredLabel: "Unterschrift der Lehrkraft für die Rückgabe" })}</div>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="return-confirm">${icon("check", 16)} Rückgabe abschließen</button>`,
    onMount: (modal, close) => {
      const pad = openSignaturePad(modal);
      modal.querySelector("#return-confirm").addEventListener("click", async (event) => {
        if (!pad || pad.isEmpty()) {
          toast("Bitte die Unterschrift zur Bestätigung der Rückgabe erfassen.", "warn");
          return;
        }
        const reason = modal.querySelector("#override-reason")?.value.trim() || "";
        const outOfBreak = detail.schedule?.pickup_in_breaks_only && !detail.schedule?.current_break;
        if (outOfBreak && canOverride && !reason) {
          toast("Bitte einen Grund für die Ausnahme außerhalb der Pause eingeben.", "warn");
          return;
        }
        if (outOfBreak && !canOverride) {
          toast("Eine Rückgabe außerhalb der Pausenzeit ist für Ihr Konto nicht erlaubt.", "error");
          return;
        }
        await withBusy(event.currentTarget, async () => {
          try {
            const items = [];
            for (const [index, item] of (loan.items || []).entries()) {
              const missing = [...modal.querySelectorAll(`[data-return-accessory="${index}"]:not(:checked)`)]
                .map((input) => input.getAttribute("data-accessory-name"))
                .filter(Boolean);
              const note = modal.querySelector(`[data-return-note="${index}"]`).value.trim();
              const files = [...(modal.querySelector(`[data-return-photos="${index}"]`)?.files || [])].slice(0, 4);
              const photos = [];
              for (const file of files) photos.push(await imageFileToDataUrl(file));
              items.push({
                loan_item_id: item.loan_item_id,
                condition: modal.querySelector(`[data-return-condition="${index}"]`).value,
                status: modal.querySelector(`[data-return-status="${index}"]`).value,
                note: [missing.length ? `Fehlt: ${missing.join(", ")}` : "", note].filter(Boolean).join(" · ") || undefined,
                photos
              });
            }
            const conditions = items.map((i) => i.condition);
            const overall = conditions.includes("damaged") ? "damaged" : conditions.includes("worn") ? "worn" : conditions.includes("used") ? "used" : "good";
            await api.post(`/api/lending/loans/${loan.id}/return`, {
              signature: pad.toDataURL(),
              condition_in: overall,
              override_reason: reason,
              items
            });
            toast("Rückgabe abgeschlossen");
            close();
            onDone?.();
            ctx.refresh();
          } catch (err) {
            toast(err.message, "error");
          }
        });
      });
    }
  });
  return { modal, close };
}
async function openDamageReport(item, ctx, loanId) {
  const { modal, close } = openModal({
    title: "Schaden melden / Reparaturaufnahme erstellen",
    size: "wide",
    body: `<div class="row mb-2">${itemStatusBadge(item.status)}<div><b>${esc(item.name)}</b><div class="faint tiny mono">${esc(item.inv_no)}${item.serial ? ` · SN ${esc(item.serial)}` : ""}</div></div></div>
      <form id="damage-form" class="col" style="gap:12px">
        <div class="form-grid form-grid--2">
          <div class="field"><label>Schweregrad</label>
            <select class="select" name="severity"><option value="minor">Gering — optischer Mangel</option><option value="major" selected>Erheblich — Nutzung beeinträchtigt</option><option value="critical">Kritisch — unsicher / nicht nutzbar</option></select></div>
          <div class="field"><label>Gerätestatus nach der Meldung</label>
            <select class="select" name="status" disabled><option>Wartung (bei kritisch: defekt)</option></select></div>
        </div>
        <div class="field"><label>Was ist passiert? <span class="faint tiny">(bitte genau — dieser Text steht auf der Reparaturaufnahme)</span></label>
          <textarea class="textarea" name="issue" required placeholder="z. B. HDMI-Buchse locker, Bild fällt bei Kabelbewegung aus. Erstmals in der 3. Stunde aufgefallen."></textarea></div>
        ${photoFieldHtml("photos", "Fotos des Schadens")}
      </form>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="damage-save">${icon("wrench", 16)} Reparaturaufnahme erstellen</button>`,
    onMount: (modal, close) => {
      modal.querySelector("#damage-save").addEventListener("click", async () => {
        const form = modal.querySelector("#damage-form");
        const issue = form.issue.value.trim();
        if (issue.length < 8) {
          toast("Bitte den Schaden genauer beschreiben.", "warn");
          return;
        }
        const data = new FormData;
        data.append("item_id", item.id);
        if (loanId)
          data.append("loan_id", loanId);
        data.append("severity", form.severity.value);
        data.append("issue", issue);
        const files = form.querySelector("#photos")?.files || [];
        for (const file of files)
          data.append("photos", file);
        try {
          const result = await api.upload("/api/inventory/repairs", data);
          toast(`Reparaturaufnahme ${result.code} erstellt`);
          close();
          ctx.refresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    }
  });
}
async function printLoanReceipt(loanId) {
  let detail;
  try {
    detail = await api.get(`/api/lending/loans/${loanId}`);
  } catch (err) {
    toast(err.message, "error");
    return;
  }
  const loan = detail.loan;
  const school = detail.school || {};
  const rows = (loan.items || []).map((item) => `<tr><td>${esc(item.name)}</td><td class="mono">${esc(item.inv_no)}</td><td>${esc(item.category)}</td>
      <td>${esc(item.storage_label || "—")}</td><td>${esc(item.condition_out || loan.condition_out || "good")}</td><td>${esc(item.condition_in || "—")}</td></tr>`).join("");
  const sig = loan.signature_issue ? `<img src="/files/${esc(loan.signature_issue)}" alt="Unterschrift Ausgabe" />` : `<div style="height:18mm"></div>`;
  const sigReturn = loan.signature_return ? `<img src="/files/${esc(loan.signature_return)}" alt="Unterschrift Rückgabe" />` : `<div style="height:18mm"></div>`;
  printDocument(`Ausleihe ${loan.code}`, `<div class="head"><div><h1>Ausgabe von Ausstattung</h1><div class="school">${esc(school.name || "")}${school.address ? `<br>${esc(school.address)}` : ""}</div></div>
      <div class="school" style="text-align:right">Ausleihe <b>${esc(loan.code)}</b><br>${esc(fmtDate(loan.created_at))}</div></div>
    <div class="meta">
      <div><b>Lehrkraft</b><span>${esc(loan.teacher_name || "")}</span></div>
      <div><b>Raum</b><span>${esc(loan.room_name || "—")}</span></div>
      <div><b>Abholung</b><span>${esc(fmtDateTime(loan.starts_at))}</span></div>
      <div><b>Rückgabe</b><span>${esc(fmtDateTime(loan.due_at))}</span></div>
      <div><b>Status</b><span>${esc(LOAN_STATUS[loan.status]?.[0] || loan.status)}</span></div>
      <div><b>Ausgegeben von</b><span>${esc(loan.issued_by_name || "—")}</span></div>
      <div><b>Zweck</b><span>${esc(loan.purpose || "—")}</span></div>
      <div><b>Zustand bei Ausgabe</b><span>${esc(loan.condition_out || "—")}</span></div>
    </div>
    <h2>Geräte</h2>
    <table><thead><tr><th>Gerät</th><th>Inventarnummer</th><th>Kategorie</th><th>Lagerort</th><th>Ausgabe</th><th>Rückgabe</th></tr></thead><tbody>${rows}</tbody></table>
    <p class="muted">Rückgaben werden vom Ausleihteam in den Pausen bearbeitet. Die Unterschrift bestätigt den Empfang der aufgeführten Geräte im genannten Zustand.</p>
    <div class="sig-row"><div class="sig">${sig}Unterschrift Lehrkraft</div><div class="sig">${sigReturn}Unterschrift Ausleihteam / Rückgabe</div></div>`, { schoolName: school.name || "TEC Station" });
}
async function printLabels(itemIds, template = "") {
  if (!itemIds.length) {
    toast("Bitte mindestens ein Gerät auswählen.", "warn");
    return;
  }
  let labels = [];
  let school = "";
  let templateKey = template || "medium";
  let templates = LABEL_TEMPLATES;
  try {
    for (let index = 0;index < itemIds.length; index += 500) {
      const data = await api.get("/api/inventory/labels", { ids: itemIds.slice(index, index + 500).join(","), template: template || undefined });
      labels.push(...data.labels || []);
      school = school || data.school || "";
      templateKey = data.template_key || templateKey;
      templates = data.templates || templates;
    }
  } catch (err) {
    toast(err.message, "error");
    return;
  }
  const meta = templates[templateKey] || LABEL_TEMPLATES.medium;
  const labelHtml = labels.map((label) => `<div class="label" style="padding:2mm;gap:3mm;align-items:center">
        <div class="qr" style="width:${meta.qr};height:${meta.qr};flex:0 0 ${meta.qr};overflow:hidden">${label.qr_svg || ""}</div>
        <div style="flex:1;min-width:0">
          <b style="font-size:${meta.name}">${esc(label.name)}</b>
          <small style="font-size:${meta.code}">${esc(label.category)}</small>
          <div class="mono" style="font-size:${meta.code};margin:1mm 0">${esc(label.inv_no)}</div>
          ${code39Svg(label.barcode || label.inv_no, { height: 14, narrow: 1.1, quiet: 4 })}
          <small style="font-size:${meta.code}">${esc(label.storage_label || "")}</small>
        </div>
      </div>`).join("");
  printDocument(`Etiketten`, `<style>.label svg,.label img{width:100%!important;height:100%!important;display:block}.label-grid{display:grid;grid-template-columns:repeat(${meta.columns},minmax(0,1fr))!important;gap:3mm!important}</style><h1>Geräteetiketten</h1><p class="muted">${labels.length} Etiketten · Format ${esc(meta.label)} · ${new Date().toLocaleString("de-DE")} · ${esc(school)}</p><div class="label-grid">${labelHtml}</div>`, {
    schoolName: school || "TEC Station"
  });
}
async function printRepairIntake(repairId) {
  let data;
  try {
    data = await api.get(`/api/inventory/repairs/${repairId}`);
  } catch (err) {
    toast(err.message, "error");
    return;
  }
  const repair = data.repair;
  const photos = (repair.photos || []).filter((p) => p.file).map((p) => `<img src="/files/${esc(p.file)}" style="max-width:48%;border:1px solid #ccc;margin:1mm" />`).join("");
  printDocument(`Reparaturaufnahme ${repair.code}`, `<div class="head"><div><h1>Reparaturaufnahme</h1><div class="school">${esc(data.school?.name || "")}</div></div><div class="school" style="text-align:right"><b>${esc(repair.code)}</b><br>${esc(fmtDate(repair.created_at))}</div></div>
    <div class="meta">
      <div><b>Gerät</b><span>${esc(repair.item_name)}</span></div>
      <div><b>Inventarnummer</b><span>${esc(repair.inv_no)}</span></div>
      <div><b>Seriennummer</b><span>${esc(repair.serial || repair.item_serial || "—")}</span></div>
      <div><b>Kategorie</b><span>${esc(repair.category || "—")}</span></div>
      <div><b>Gemeldet von</b><span>${esc(repair.reporter_name || "—")}</span></div>
      <div><b>Schweregrad</b><span>${esc(REPAIR_SEVERITY[repair.severity]?.[0] || repair.severity)}</span></div>
      <div><b>Lagerort</b><span>${[repair.building, repair.room, repair.cabinet, repair.shelf].filter(Boolean).join(" · ") || "—"}</span></div>
      <div><b>Status</b><span>${esc(REPAIR_STATUS[repair.status]?.[0] || repair.status)}</span></div>
    </div>
    <h2>Gemeldeter Fehler</h2>
    <p>${esc(repair.issue)}</p>
    ${photos ? `<h2>Fotos</h2><div>${photos}</div>` : ""}
    <h2>Werkstattnutzung</h2>
    <table><thead><tr><th>Datum</th><th>Diagnose</th><th>Aktion / Ersatzteil</th><th>Kosten</th><th>Kürzel</th></tr></thead>
      <tbody><tr><td style="height:12mm"></td><td></td><td></td><td></td><td></td></tr><tr><td style="height:12mm"></td><td></td><td></td><td></td><td></td></tr></tbody></table>
    <p class="muted">Das Gerät bleibt aus dem Ausleihbestand, bis die Reparatur abgeschlossen und vom Team freigegeben ist.</p>
    <div class="sig-row"><div class="sig">Abgegeben (Datum, Unterschrift)</div><div class="sig">Zurück in den Bestand (Datum, Unterschrift)</div></div>`, { schoolName: data.school?.name || "TEC Station" });
}
function scanPane({ id = "scan-input", title = "Gerät scannen", hint = "Barcode, NFC-Tag oder Inventarnummer" } = {}) {
  return `<div class="scanner">
    <div class="row between"><div><div style="font-weight:650">${esc(title)}</div><div class="faint tiny">${esc(hint)}</div></div>
    <button class="btn btn--sm btn--soft" id="${id}-nfc">${icon("wifi", 14)} NFC nutzen</button></div>
    <input class="input scan-input" id="${id}" placeholder="Code scannen oder eingeben…" autocomplete="off" />
    <div class="scanner-hint"><span>Enter zum Suchen</span><span>Funktioniert mit Handscannern</span><span>QR-Format TEC:INV-…</span></div>
  </div>`;
}
function bindScanner(input, handler) {
  if (!input)
    return;
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      const value = input.value.trim();
      if (value)
        handler(value);
    }
  });
  setTimeout(() => input.focus(), 120);
}
function scanResultCard(item, { activeLoan, reservedFor, storage, actions = "" } = {}) {
  return `<div class="scan-result">
    <div class="scan-item">
      <div class="scan-thumb">${icon("box", 28)}</div>
      <div class="grow"><div class="scan-title">${esc(item.name)}</div>
        <div class="scan-meta mono">${esc(item.inv_no)}${item.serial ? ` · SN ${esc(item.serial)}` : ""}</div>
        <div class="row mt-1" style="gap:6px">${itemStatusBadge(item.status)}<span class="chip">${icon("layers", 13)} ${esc(item.storage_label || "Nicht zugewiesen")}</span></div>
      </div>
    </div>
    ${storage ? storageHighlight(storage) : ""}
    ${activeLoan ? `<div class="note note--warn">${icon("clock", 15)}<div>Ausgeliehen an <b>${esc(activeLoan.teacher_name || "—")}</b> · fällig ${esc(fmtDateTime(activeLoan.due_at))}. Die Rückgabe muss vom Ausleihteam bearbeitet werden.</div></div>` : ""}
    ${!activeLoan && reservedFor ? `<div class="note note--info">${icon("calendar", 15)}<div>Reserviert von <b>${esc(reservedFor.teacher_name || "")}</b> für ${esc(fmtDateTime(reservedFor.starts_at))}.</div></div>` : ""}
    ${!activeLoan && !reservedFor ? `<div class="note note--ok">${icon("check", 15)}<div>Für die Ausleihe verfügbar.</div></div>` : ""}
    <div class="btn-row">${actions}</div>
  </div>`;
}
function storageHighlight(storage) {
  if (!storage)
    return "";
  const parts = [
    ["Gebäude", storage.building],
    ["Raum", storage.room],
    ["Schrank", storage.cabinet],
    ["Fach", storage.shelf]
  ].filter(([, value]) => value);
  return `<div class="card card--accent"><div class="card-body">
    <div class="row between"><div class="section-title" style="margin:0">${icon("map", 13)} Genaue Lagerposition</div>${badge(storage.cabinet || storage.code || "Schrank", "ok")}</div>
    <div class="row row--wrap mt-1" style="gap:8px">${parts.map(([label, value]) => `<span class="chip chip--accent"><span class="faint">${label}</span> <b>${esc(value)}</b></span>`).join(`<span class="faint">${icon("chevron-right", 13)}</span>`)}</div>
    <div class="hint mt-1">Hervorgehoben: ${esc(storage.code || storage.building)}. Folgen Sie der Schrankbeschriftung und der Fachnummer.</div>
  </div></div>`;
}
function teacherOptions(users, selectedId) {
  return users.filter((u) => ["teacher", "staff", "student"].includes(u.role)).map((u) => `<option value="${esc(u.id)}" ${u.id === selectedId ? "selected" : ""}>${esc(u.display_name)}${u.class_code ? ` · ${esc(u.class_code)}` : u.subject ? ` · ${esc(u.subject)}` : ""}</option>`).join("");
}
function roomOptions(rooms, selectedId) {
  return rooms.map((r) => `<option value="${esc(r.id)}" ${r.id === selectedId ? "selected" : ""}>${esc(r.name)}${r.building ? ` · ${esc(r.building)}` : ""}</option>`).join("");
}
function dueTone(ts) {
  const diff = ts - Date.now();
  if (diff < 0)
    return "crit";
  if (diff < 30 * 60000)
    return "warn";
  return "info";
}
function conditionBadge(condition) {
  const [label, kind] = ITEM_CONDITION[condition] || [condition || "—", "neutral"];
  return badge(label, kind);
}

export { CODE39, bindScanner, breakWarningHtml, code39Svg, conditionBadge, dueTone, imageFileToDataUrl, openDamageReport, openIssueLoan, openReturnLoan, openSignaturePad, pageHeader, photoFieldHtml, printLabels, printLoanReceipt, printRepairIntake, qrImg, roomOptions, scanPane, scanResultCard, signatureBlockHtml, storageHighlight, teacherOptions };
