import { match, page } from "../router.js";
import { legacyPluginFallback } from "./shared.js";

const MONITORING_PAGE = "/plugins/network-diagnostics";

function withQuery(path, query) {
  const search = query.toString();
  return search ? `${path}?${search}` : path;
}

function fallbackHtml() {
  return `<div class="page"><div class="card"><div class="card-body empty">
    <h4>Erweiterung nicht installiert</h4>
    <p class="muted">Die Netzwerkdiagnose gehört zur mitgelieferten Erweiterung <b>Netzwerkdiagnose</b>. Sie ist derzeit nicht installiert oder nicht aktiv.</p>
    <p class="muted small">Administratoren können die Erweiterung unter <b>Einstellungen → Erweiterungen</b> per GitHub-Link installieren: <code>https://github.com/Gewinnernoah/tecstation-plugin-network-diagnostics</code>. Alternativ auf dem Server: <code>bun run plugins -- install https://github.com/Gewinnernoah/tecstation-plugin-network-diagnostics</code>.</p>
    <a class="btn" href="#/dashboard">Zurück zur Übersicht</a>
  </div></div></div>`;
}

// Legacy path stays in the core so dashboard, analytics, room and
// notification links keep working. With the network-diagnostics plugin active
// it forwards to the plugin page; without it the page explains how to install it.
page("/monitoring", {
  permission: "monitoring.view",
  title: "Netzwerk",
  redirect: ({ query }) => {
    if (!match(MONITORING_PAGE)) return null;
    return withQuery(MONITORING_PAGE, query);
  },
  render: (_data, ctx) => legacyPluginFallback(ctx, "plugin.network-diagnostics.use", fallbackHtml()),
});
