import { match, page } from "../router.js";
import { legacyPluginFallback } from "./shared.js";

const PRINT_PAGE = "/plugins/3d-print";
const PRINT_REPO = "https://github.com/Gewinnernoah/tecstation-plugin-3d-print";

function withQuery(path, query) {
  const search = query.toString();
  return search ? `${path}?${search}` : path;
}

function fallbackHtml() {
  return `<div class="page"><div class="card"><div class="card-body empty">
    <h4>Erweiterung nicht installiert</h4>
    <p class="muted">Die 3D-Druck-Seite gehört zur mitgelieferten Erweiterung <b>3D-Druck</b>. Sie ist derzeit nicht installiert oder nicht aktiv.</p>
    <p class="muted small">Administratoren können die Erweiterung unter <b>Einstellungen → Erweiterungen</b> per GitHub-Link installieren: <code>${PRINT_REPO}</code>. Alternativ auf dem Server: <code>bun run plugins -- install ${PRINT_REPO}</code>.</p>
    <a class="btn" href="#/dashboard">Zurück zur Übersicht</a>
  </div></div></div>`;
}

// Legacy paths stay in the core so dashboard, calendar, "Mein Tag", search,
// analytics and notification links keep working. With the 3d-print plugin
// active they forward to its pages; without it they explain how to install it.
page("/prints", {
  permission: "prints.request",
  title: "3D-Druck",
  redirect: ({ query }) => {
    if (!match(PRINT_PAGE)) return null;
    return withQuery(PRINT_PAGE, query);
  },
  render: (_data, ctx) => legacyPluginFallback(ctx, "plugin.3d-print.use", fallbackHtml()),
});

page("/prints/:id", {
  permission: "prints.request",
  title: "Druckauftrag",
  redirect: ({ params, query }) => {
    if (!match(`${PRINT_PAGE}/:id`)) return null;
    return withQuery(`${PRINT_PAGE}/${encodeURIComponent(params.id || "")}`, query);
  },
  render: (_data, ctx) => legacyPluginFallback(ctx, "plugin.3d-print.use", fallbackHtml()),
});
