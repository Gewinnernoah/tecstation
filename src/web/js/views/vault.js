import { match, page } from "../router.js";
import { legacyPluginFallback } from "./shared.js";

const PASSWORD_PAGE = "/plugins/password-manager";

function withQuery(path, query) {
  const search = query.toString();
  return search ? `${path}?${search}` : path;
}

function fallbackHtml() {
  return `<div class="page"><div class="card"><div class="card-body empty">
    <h4>Erweiterung nicht installiert</h4>
    <p class="muted">Der Passwortmanager gehört zur mitgelieferten Erweiterung <b>Passwortmanager</b>. Sie ist derzeit nicht installiert oder nicht aktiv.</p>
    <p class="muted small">Administratoren können die Erweiterung unter <b>Einstellungen → Erweiterungen</b> per GitHub-Link installieren: <code>https://github.com/Gewinnernoah/tecstation-plugin-password-manager</code>. Alternativ auf dem Server: <code>bun run plugins -- install https://github.com/Gewinnernoah/tecstation-plugin-password-manager</code>.</p>
    <a class="btn" href="#/dashboard">Zurück zur Übersicht</a>
  </div></div></div>`;
}

// Legacy path stays in the core so old bookmarks keep working. With the
// password-manager plugin active it forwards to the plugin page; without it
// the page explains how to install the extension.
page("/vault", {
  permission: "passwords.view",
  title: "Passwortmanager",
  redirect: ({ query }) => {
    if (!match(PASSWORD_PAGE)) return null;
    return withQuery(PASSWORD_PAGE, query);
  },
  render: (_data, ctx) => legacyPluginFallback(ctx, "plugin.password-manager.use", fallbackHtml()),
});
