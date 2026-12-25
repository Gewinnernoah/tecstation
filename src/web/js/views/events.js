import { match, page } from "../router.js";
import { legacyPluginFallback } from "./shared.js";

const EVENT_PAGE = "/plugins/events";

function withQuery(path, query) {
  const search = query.toString();
  return search ? `${path}?${search}` : path;
}

function fallbackHtml() {
  return `<div class="page"><div class="card"><div class="card-body empty">
    <h4>Erweiterung nicht installiert</h4>
    <p class="muted">Die Veranstaltungsseite gehört zur mitgelieferten Erweiterung <b>Veranstaltungen</b>. Sie ist derzeit nicht installiert oder nicht aktiv.</p>
    <p class="muted small">Administratoren können die Erweiterung unter <b>Einstellungen → Erweiterungen</b> per GitHub-Link installieren: <code>https://github.com/Gewinnernoah/tecstation-plugin-events</code>. Alternativ auf dem Server: <code>bun run plugins -- install https://github.com/Gewinnernoah/tecstation-plugin-events</code>.</p>
    <a class="btn" href="#/dashboard">Zurück zur Übersicht</a>
  </div></div></div>`;
}

// Legacy paths stay in the core so dashboard, calendar, rooms, tasks and
// notification links keep working. With the events plugin active they
// forward to its pages; without it they explain how to install it.
page("/events", {
  permission: "events.view",
  title: "Veranstaltungen",
  redirect: ({ query }) => {
    if (!match(EVENT_PAGE)) return null;
    return withQuery(EVENT_PAGE, query);
  },
  render: (_data, ctx) => legacyPluginFallback(ctx, "plugin.events.use", fallbackHtml()),
});

page("/events/:id", {
  permission: "events.view",
  title: "Veranstaltung",
  redirect: ({ params, query }) => {
    if (!match(`${EVENT_PAGE}/:id`)) return null;
    return withQuery(`${EVENT_PAGE}/${encodeURIComponent(params.id || "")}`, query);
  },
  render: (_data, ctx) => legacyPluginFallback(ctx, "plugin.events.use", fallbackHtml()),
});
