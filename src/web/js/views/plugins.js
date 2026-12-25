import { page } from "../router.js";

// The extensions page now lives as a tab under Einstellungen. Old bookmarks
// and links to /admin/plugins are redirected there.
page("/admin/plugins", {
  redirect: "/admin/settings?tab=plugins"
});
