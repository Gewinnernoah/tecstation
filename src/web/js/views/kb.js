import { api } from "../api.js";
import { page } from "../router.js";
import { badge, confirmDialog, emptyState, esc, fmtDate, handleFormError, icon, openModal, parseMarkdown, timeAgo, toast } from "../ui.js";
import { pageHeader } from "./shared.js";

function embedUrl(url) {
  if (!url)
    return null;
  try {
    const parsed = new URL(url);
    if (parsed.hostname.includes("youtube.com")) {
      const id = parsed.searchParams.get("v");
      if (id)
        return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}`;
      if (parsed.pathname.startsWith("/embed/"))
        return `https://www.youtube-nocookie.com/embed/${parsed.pathname.split("/")[2]}`;
    }
    if (parsed.hostname === "youtu.be")
      return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(parsed.pathname.slice(1))}`;
    if (parsed.hostname.includes("vimeo.com"))
      return `https://player.vimeo.com/video/${parsed.pathname.split("/").filter(Boolean)[0]}`;
  } catch {
    return null;
  }
  return null;
}
function openEditor(article, categories, ctx) {
  const isNew = !article;
  openModal({
    title: isNew ? "Neuer Hilfeartikel" : `Bearbeiten: ${article.title}`,
    size: "wide",
    body: `<div class="form-grid" id="kb-form">
      <div class="field span-2"><label>Titel *</label><input class="input" id="kb-title" value="${esc(article?.title || "")}" /></div>
      <div class="field"><label>Kategorie</label><input class="input" id="kb-category" list="kb-categories" value="${esc(article?.category || "Allgemein")}" />
        <datalist id="kb-categories">${(categories || []).map((c) => `<option value="${esc(c.category)}">`).join("")}</datalist></div>
      <div class="field"><label>Gerätekategorie <span class="faint tiny">(optional)</span></label><input class="input" id="kb-item-category" value="${esc(article?.item_category || "")}" placeholder="Beamer" /></div>
      <div class="field span-2"><label>Tags <span class="faint tiny">(durch Kommas getrennt)</span></label><input class="input" id="kb-tags" value="${esc(article?.tags || "")}" /></div>
      <div class="field span-2"><label>Video URL <span class="faint tiny">(YouTube / Vimeo)</span></label><input class="input" id="kb-video" value="${esc(article?.video_url || "")}" /></div>
      <div class="field span-all"><label>Inhalt (Markdown) *</label><textarea class="textarea" id="kb-body" style="min-height:300px">${esc(article?.body || "")}</textarea>
        <div class="hint">Unterstützt Überschriften, Listen, Tabellen, Code und Links. Bilder lassen sich per Markdown einbinden.</div></div>
      <div class="field span-all"><label class="check"><input type="checkbox" id="kb-published" ${article?.published === 0 ? "" : "checked"} /><span><b>Veröffentlicht</b><small>Für alle Benutzer sichtbar.</small></span></label></div>
    </div>`,
    footer: `<button class="btn" data-close>Abbrechen</button><button class="btn btn--primary" id="kb-save">${isNew ? "Artikel anlegen" : "Speichern"}</button>`,
    onMount: (modal, close) => {
      modal.querySelector("#kb-save").addEventListener("click", async () => {
        const title = modal.querySelector("#kb-title").value.trim();
        const body = modal.querySelector("#kb-body").value.trim();
        if (title.length < 4 || body.length < 20) {
          toast("Titel (mind. 4 Zeichen) und Inhalt (mind. 20 Zeichen) sind erforderlich.", "warn");
          return;
        }
        const payload = {
          title,
          body,
          category: modal.querySelector("#kb-category").value.trim() || "General",
          item_category: modal.querySelector("#kb-item-category").value.trim(),
          tags: modal.querySelector("#kb-tags").value.trim(),
          video_url: modal.querySelector("#kb-video").value.trim(),
          published: modal.querySelector("#kb-published").checked,
          ...(isNew ? {} : { updated_at: article.updated_at })
        };
        try {
          if (isNew) {
            const result = await api.post("/api/kb", payload);
            toast("Artikel veröffentlicht");
            close();
            location.hash = `#/kb/${result.slug}`;
          } else {
            await api.patch(`/api/kb/${article.id}`, payload);
            toast("Artikel gespeichert");
            close();
            ctx.refresh();
          }
        } catch (err) {
          await handleFormError(err, { close, refresh: () => ctx.refresh() });
        }
      });
    }
  });
}
page("/kb", {
  title: "Hilfe-Center",
  async load(ctx) {
    const params = { q: ctx.query.get("q") || undefined, category: ctx.query.get("category") || undefined };
    const data = await api.get("/api/kb", params);
    return { ...data, params };
  },
  render(data, ctx) {
    const canManage = ctx.has("kb.manage");
    return `<div class="page">
      ${pageHeader({
      title: "Hilfe-Center",
      sub: "Geräteanleitungen, Einrichtungshilfen, Slicer-Tutorials und Fehlersuche.",
      actions: canManage ? `<button class="btn btn--primary" id="new-article">${icon("plus", 16)} Neuer Artikel</button>` : ""
    })}
      <div class="card"><div class="card-body">
        <form id="kb-search" class="row" style="gap:8px">
          <div class="input-icon grow">${icon("search", 16)}<input class="input input--lg" name="q" value="${esc(data.params.q || "")}" placeholder="Wissensdatenbank durchsuchen…" /></div>
          <button class="btn btn--primary" type="submit">Suchen</button>
        </form>
        <div class="tags mt-2">
          <a class="chip chip--button ${!data.params.category ? "chip--active" : ""}" href="#/kb">Alle Themen</a>
          ${(data.categories || []).map((c) => `<a class="chip chip--button ${data.params.category === c.category ? "chip--active" : ""}" href="#/kb?category=${encodeURIComponent(c.category)}">${esc(c.category)} <b>${c.c}</b></a>`).join("")}
        </div>
      </div></div>

      ${(data.articles || []).length ? `<div class="grid grid--3">${data.articles.map((article) => `<a class="article-card" href="#/kb/${esc(article.slug)}">
                <div class="article-icon">${icon(article.video_url ? "play" : "book", 20)}</div>
                <div class="grow">
                  <div class="row between"><b>${esc(article.title)}</b>${article.published ? "" : badge("Entwurf", "neutral")}</div>
                  <div class="faint tiny mt-1">${esc(article.category)}${article.item_category ? ` · ${esc(article.item_category)}` : ""}</div>
                  <div class="article-excerpt">${esc(article.excerpt || "").slice(0, 140)}</div>
                  <div class="row between mt-2"><span class="faint tiny">${esc(timeAgo(article.updated_at))}</span><span class="faint tiny">${article.views || 0} Aufrufe</span></div>
                </div></a>`).join("")}</div>` : emptyState({ iconName: "book", title: "Keine Artikel gefunden", text: "Versuchen Sie eine andere Suche oder fragen Sie das TEC-Team.", action: canManage ? `<button class="btn btn--primary btn--sm" id="new-article-empty">Ersten Artikel schreiben</button>` : "" })}
    </div>`;
  },
  mount(root, data, ctx) {
    root.querySelector("#kb-search")?.addEventListener("submit", (event) => {
      event.preventDefault();
      const term = event.currentTarget.q.value.trim();
      location.hash = `#/kb${term ? `?q=${encodeURIComponent(term)}` : ""}`;
    });
    root.querySelector("#new-article")?.addEventListener("click", () => openEditor(null, data.categories, ctx));
    root.querySelector("#new-article-empty")?.addEventListener("click", () => openEditor(null, data.categories, ctx));
  }
});
page("/kb/:slug", {
  title: "Artikel",
  async load(ctx) {
    return api.get(`/api/kb/${ctx.params.slug}`);
  },
  render(data, ctx) {
    const article = data.article;
    const canManage = ctx.has("kb.manage");
    const embed = embedUrl(article.video_url);
    return `<div class="page">
      ${pageHeader({
      title: esc(article.title),
      sub: `${esc(article.category)}${article.item_category ? ` · ${esc(article.item_category)}` : ""} · aktualisiert ${esc(fmtDate(article.updated_at))}${article.updated_by_name ? ` von ${esc(article.updated_by_name)}` : ""}`,
      actions: `<a class="btn" href="#/kb">${icon("arrow-left", 15)} Hilfe-Center</a>
          ${canManage ? `<button class="btn btn--soft" id="edit-article">${icon("edit", 15)} Bearbeiten</button>` : ""}
          <button class="btn btn--soft" id="print-article">${icon("printer", 15)} Drucken</button>`,
      back: "/kb"
    })}
      <div class="widgets">
        <div class="card w-8"><div class="card-body prose article-body">
          ${embed ? `<div class="video-embed"><iframe src="${esc(embed)}" title="${esc(article.title)}" allowfullscreen loading="lazy"></iframe></div>` : ""}
          ${article.video_url && !embed ? `<p><a class="card-link" href="${esc(article.video_url)}" target="_blank" rel="noopener noreferrer">${icon("external", 14)} Video öffnen</a></p>` : ""}
          ${parseMarkdown(article.body)}
        </div></div>
        <div class="card w-4"><div class="card-body">
          <div class="section-title">Auf dieser Seite</div>
          <div class="faint small">${esc(article.category)}</div>
          ${article.tags ? `<div class="tags mt-2">${article.tags.split(",").map((tag) => `<span class="chip">${esc(tag.trim())}</span>`).join("")}</div>` : ""}
          <div class="divider"></div>
          <div class="row between"><span class="faint small">Aufrufe</span><b>${article.views || 0}</b></div>
          <div class="row between mt-1"><span class="faint small">Veröffentlicht</span><b>${article.published ? "ja" : "Entwurf"}</b></div>
          ${canManage ? `<div class="divider"></div><button class="btn btn--danger btn--sm" id="delete-article">${icon("trash", 13)} Artikel löschen</button>` : ""}
          <div class="divider"></div>
          ${ctx.has("tickets.view") ? `<a class="btn btn--soft btn--sm" href="#/tickets?new=1">${icon("ticket", 13)} Frage nicht beantwortet? Ticket erstellen</a>` : ""}
          <div class="divider"></div>
          <div class="section-title">Verwandte Artikel</div>
          ${(data.related || []).map((related) => `<a class="card-link" style="display:block;padding:3px 0" href="#/kb/${esc(related.slug)}">${esc(related.title)}</a>`).join("") || `<span class="faint small">—</span>`}
        </div></div>
      </div>
    </div>`;
  },
  mount(root, data, ctx) {
    const article = data.article;
    root.querySelector("#edit-article")?.addEventListener("click", () => openEditor(article, [], ctx));
    root.querySelector("#print-article")?.addEventListener("click", () => {
      const frame = document.createElement("iframe");
      frame.style.position = "fixed";
      frame.style.width = "0";
      frame.style.height = "0";
      frame.style.border = "0";
      frame.srcdoc = `<html><head><title>${esc(article.title)}</title><style>body{font-family:Segoe UI,Arial,sans-serif;line-height:1.5;margin:18mm;color:#111}h1{font-size:20pt}h2{margin-top:8mm;border-bottom:1px solid #bbb}h3{margin-top:6mm}code{background:#eee;padding:1px 3px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #999;padding:2mm;text-align:left}blockquote{border-left:3px solid #999;margin-left:0;padding-left:4mm;color:#444}img{max-width:100%}</style></head><body><h1>${esc(article.title)}</h1><p style="color:#666">${esc(article.category)} · TEC Station</p>${parseMarkdown(article.body)}</body></html>`;
      document.body.appendChild(frame);
      frame.addEventListener("load", () => {
        frame.contentWindow.focus();
        frame.contentWindow.print();
        setTimeout(() => frame.remove(), 30000);
      });
    });
    root.querySelector("#delete-article")?.addEventListener("click", async () => {
      const ok = await confirmDialog({ title: "Artikel löschen?", text: "Dies kann nicht rückgängig gemacht werden.", confirmLabel: "Löschen", danger: true });
      if (!ok)
        return;
      try {
        await api.del(`/api/kb/${article.id}`);
        toast("Artikel gelöscht");
        location.hash = "#/kb";
      } catch (err) {
        toast(err.message, "error");
      }
    });
  }
});

export { embedUrl, openEditor };
