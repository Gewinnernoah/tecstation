/**
 * Read-only access preview for the user administration: explains what a person
 * can see and do, and why. The catalog mirrors the frontend navigation and the
 * key guarded actions without exposing credentials or session data.
 */
import { PERMISSION_LABELS, PERMISSIONS, ROLE_LABELS } from "./defaults";
import { effectivePermissions, q, rolePermissionsFor } from "./db";
import { isKnownPermission, pluginPermissionFor } from "./plugin-permissions";
import { listActivePlugins, type PluginInfo } from "./plugins";
import { vaultScopesImplyView } from "./vault-access";

type PermissionSpec = {
  permission?: string;
  permissions?: string[];
  permission_any?: string[];
  roles?: string[];
  hide_roles?: string[];
};

type PageSpec = PermissionSpec & {
  path: string;
  label: string;
  group: string;
  kind?: "core" | "plugin";
  plugin_id?: string;
  plugin_name?: string;
};

type ActionSpec = PermissionSpec & {
  id: string;
  label: string;
  area: string;
  kind?: "core" | "plugin";
};

const CORE_PAGES: PageSpec[] = [
  { path: "/dashboard", label: "Übersicht", group: "Arbeitsbereich" },
  { path: "/my-day", label: "Mein Tag", group: "Arbeitsbereich", hide_roles: ["teacher"] },
  { path: "/loans", label: "Meine Ausleihen", group: "Arbeitsbereich", permission: "lending.request" },
  { path: "/loans/:id", label: "Ausleihendetail", group: "Arbeitsbereich", permission: "lending.request" },
  { path: "/calendar", label: "Kalender", group: "Arbeitsbereich", permission: "inventory.view" },
  { path: "/tasks", label: "Aufgaben", group: "Arbeitsbereich", permission: "tasks.view" },
  { path: "/tasks/task/:id", label: "Aufgabendetail", group: "Arbeitsbereich", permission: "tasks.view" },
  { path: "/inventory", label: "Inventar", group: "Ausstattung", permission: "inventory.view", hide_roles: ["teacher"] },
  { path: "/inventory/:id", label: "Gerätedetail", group: "Ausstattung", permission: "inventory.view", hide_roles: ["teacher"] },
  {
    path: "/scan",
    label: "Mobiler Scan",
    group: "Ausstattung",
    permission_any: ["inventory.audit", "lending.process", "inventory.view"],
    hide_roles: ["teacher"],
  },
  {
    path: "/reserve",
    label: "Reservieren",
    group: "Ausstattung",
    permissions: ["lending.request", "inventory.view"],
    hide_roles: ["teacher"],
  },
  { path: "/lending", label: "Ausleihtheke", group: "Ausstattung", permission: "lending.process", hide_roles: ["teacher"] },
  { path: "/inventory/repairs", label: "Reparaturen", group: "Ausstattung", permission: "inventory.manage", hide_roles: ["teacher"] },
  { path: "/maintenance", label: "Prüfung & Wartung", group: "Ausstattung", permission: "inventory.manage", hide_roles: ["teacher"] },
  { path: "/kiosk", label: "Ausleihkiosk", group: "Ausstattung", permissions: ["kiosk.use", "lending.process"] },
  { path: "/wall", label: "Wandanzeige", group: "Gebäude", permission: "monitoring.view" },
  { path: "/tickets", label: "Tickets", group: "Support", permission: "tickets.view" },
  { path: "/tickets/:id", label: "Ticketdetail", group: "Support", permission: "tickets.view" },
  { path: "/kb", label: "Hilfe-Center", group: "Support" },
  { path: "/kb/:slug", label: "Hilfeartikel", group: "Support" },
  { path: "/rooms", label: "Räume & Plan", group: "Gebäude", permission: "members.view" },
  { path: "/rooms/:id", label: "Raumdetail", group: "Gebäude", permission: "members.view" },
  { path: "/analytics", label: "Auswertungen", group: "Gebäude", roles: ["admin"] },
  { path: "/insights", label: "Hinweise", group: "Gebäude", permission: "insights.view" },
  { path: "/admin/users", label: "Benutzer", group: "Administration", permission: "users.manage" },
  { path: "/admin/users/:id", label: "Benutzer verwalten", group: "Administration", permission: "users.manage" },
  { path: "/admin/settings", label: "Einstellungen", group: "Administration", permission: "settings.manage" },
  { path: "/admin/audit", label: "Audit-Protokoll", group: "Administration", permission: "audit.view" },
  { path: "/admin/diagnostics", label: "Diagnose", group: "Administration", roles: ["admin"] },
  { path: "/system-check", label: "Systemcheck", group: "Administration", roles: ["admin"] },
  { path: "/account", label: "Mein Konto", group: "Arbeitsbereich" },
];

const CORE_ACTIONS: ActionSpec[] = [
  { id: "loans.request", label: "Gerät oder Set reservieren", area: "Ausleihe", permission: "lending.request" },
  { id: "loans.extend", label: "Eigene Ausleihe verlängern", area: "Ausleihe", permission: "lending.request" },
  { id: "loans.approve", label: "Reservierung genehmigen oder ablehnen", area: "Ausleihe", permission: "lending.approve" },
  { id: "loans.issue", label: "Gerät ausgeben", area: "Ausleihe", permission: "lending.process" },
  { id: "loans.return", label: "Rückgabe bearbeiten", area: "Ausleihe", permission: "lending.return" },
  { id: "loans.view_all", label: "Alle Ausleihen sehen", area: "Ausleihe", permission: "lending.view_all" },
  { id: "inventory.create", label: "Gerät anlegen", area: "Inventar", permission: "inventory.manage" },
  { id: "inventory.edit", label: "Gerät bearbeiten oder ausmustern", area: "Inventar", permission: "inventory.manage" },
  { id: "inventory.audit", label: "Inventur durchführen", area: "Inventar", permission: "inventory.audit" },
  { id: "inventory.repairs", label: "Reparatur anlegen oder bearbeiten", area: "Inventar", permission: "inventory.manage" },
  { id: "maintenance.manage", label: "Prüf- und Wartungsaufgaben verwalten und abschließen", area: "Inventar", permission: "inventory.manage" },
  { id: "tickets.create", label: "Ticket melden oder kommentieren", area: "Support", permission: "tickets.view" },
  { id: "tickets.manage", label: "Ticket bearbeiten, zuweisen oder eskalieren", area: "Support", permission: "tickets.manage" },
  { id: "tickets.configure", label: "Ticketkategorien und SLAs verwalten", area: "Support", permission: "tickets.configure" },
  { id: "prints.request", label: "3D-Druckauftrag einreichen", area: "3D-Druck", permission: "prints.request" },
  { id: "prints.manage", label: "Druckauftrag genehmigen und starten", area: "3D-Druck", permission: "prints.manage" },
  { id: "prints.configure", label: "Drucker und Filament verwalten", area: "3D-Druck", permission: "prints.configure" },
  { id: "events.view", label: "Veranstaltungen ansehen", area: "Veranstaltungen", permission: "events.view" },
  { id: "events.manage", label: "Veranstaltungen planen und bearbeiten", area: "Veranstaltungen", permission: "events.manage" },
  { id: "tasks.view", label: "Projekte und Aufgaben ansehen", area: "Aufgaben", permission: "tasks.view" },
  { id: "tasks.manage", label: "Projekte und Aufgaben verwalten", area: "Aufgaben", permission: "tasks.manage" },
  { id: "passwords.view", label: "Passwortmanager öffnen", area: "Passwörter", permission: "passwords.view" },
  { id: "passwords.manage", label: "Eigene Passwort-Einträge bearbeiten", area: "Passwörter", permission: "passwords.manage" },
  { id: "passwords.reveal", label: "Passwortwert anzeigen", area: "Passwörter", permission: "passwords.view" },
  { id: "passwords.manage_all", label: "Alle Passwort-Einträge verwalten", area: "Passwörter", permission: "passwords.manage_all" },
  { id: "members.view", label: "E-Mail und Räume & Plan sehen", area: "Mitglieder", permission: "members.view" },
  { id: "monitoring.view", label: "Netzwerküberwachung ansehen", area: "Gebäude & Netzwerk", permission: "monitoring.view" },
  { id: "monitoring.manage", label: "Überwachungsziele und Räume bearbeiten", area: "Gebäude & Netzwerk", permission: "monitoring.manage" },
  { id: "insights.view", label: "Hinweise ansehen", area: "Hinweise", permission: "insights.view" },
  { id: "export.data", label: "Daten als CSV exportieren", area: "Daten", permission: "export.data" },
  { id: "kiosk.use", label: "Ausleihkiosk verwenden", area: "Ausleihe", permissions: ["kiosk.use", "lending.process"] },
  { id: "users.manage", label: "Benutzer, Rollen und Gruppen verwalten", area: "Administration", permission: "users.manage" },
  { id: "settings.manage", label: "Einstellungen bearbeiten", area: "Administration", permission: "settings.manage" },
  { id: "settings.plugins", label: "Erweiterungen installieren, aktualisieren oder entfernen", area: "Administration", permission: "settings.manage" },
  { id: "audit.view", label: "Audit-Protokoll lesen", area: "Administration", permission: "audit.view" },
  { id: "admin.diagnostics", label: "Diagnose und Systemcheck öffnen", area: "Administration", roles: ["admin"] },
  { id: "admin.analytics", label: "Auswertungen öffnen", area: "Gebäude", roles: ["admin"] },
];

function parseList(value: unknown): string[] {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value || "[]") : value;
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === "string") : [];
  } catch {
    return [];
  }
}

function roleLabel(role: string): string {
  return ROLE_LABELS[role] || role || "Unbekannte Rolle";
}

function groupRows(user: any): { id: string; name: string; permissions: string[] }[] {
  let rows: any[] = [];
  try {
    rows = q<any>(
      `SELECT p.id, p.name, p.permissions
       FROM user_permission_presets up JOIN permission_presets p ON p.id = up.preset_id
       WHERE up.user_id = ? ORDER BY p.builtin DESC, p.name, p.id`,
    ).all(user.id);
  } catch {
    rows = [];
  }
  if (!rows.length && user.permission_preset_id) {
    try {
      const legacy = q<any>("SELECT id, name, permissions FROM permission_presets WHERE id = ?").get(user.permission_preset_id);
      if (legacy) rows = [legacy];
    } catch {
      rows = [];
    }
  }
  return rows.map((row) => ({
    id: String(row.id),
    name: String(row.name || "Unbenannte Gruppe"),
    permissions: parseList(row.permissions).filter((permission) => isKnownPermission(permission)),
  }));
}

function uniqueList(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

function buildPermissionContext(user: any, plugins: PluginInfo[], groups: { id: string; name: string; permissions: string[] }[]) {
  const isAdmin = user.role === "admin";
  const rolePermissions = rolePermissionsFor(user.role).filter((permission) => isKnownPermission(permission));
  const extraPermissions = parseList(user.permissions).filter((permission) => isKnownPermission(permission));
  const deniedPermissions = parseList(user.denied_permissions).filter((permission) => isKnownPermission(permission));
  const effective = new Set(effectivePermissions(user));
  if (isAdmin) for (const permission of PERMISSIONS) effective.add(permission);
  const labels: Record<string, string> = { ...PERMISSION_LABELS };
  const pluginPermissionLabels: Record<string, string> = {};
  for (const plugin of plugins) {
    const permission = plugin.access_permission || pluginPermissionFor(plugin.id);
    labels[permission] = plugin.access_permission_label || `Erweiterung „${plugin.name}“ verwenden`;
    pluginPermissionLabels[permission] = labels[permission];
  }
  const ordered = uniqueList([...PERMISSIONS, ...plugins.map((plugin) => plugin.access_permission || pluginPermissionFor(plugin.id))]);
  // Include explicitly stored known permissions even when a role does not list them.
  for (const permission of [...extraPermissions, ...deniedPermissions, ...rolePermissions]) {
    if (isKnownPermission(permission) && !ordered.includes(permission)) ordered.push(permission);
  }

  const rawDirect = new Set<string>();
  for (const permission of rolePermissions) rawDirect.add(permission);
  for (const group of groups) for (const permission of group.permissions) rawDirect.add(permission);
  for (const permission of extraPermissions) rawDirect.add(permission);
  const impliedBy: Record<string, string[]> = {};
  const addImplied = (permission: string, source: string) => {
    if (!source || source === permission) return;
    const list = impliedBy[permission] || [];
    if (!list.includes(source)) list.push(source);
    impliedBy[permission] = list;
  };
  if (rawDirect.has("tasks.manage")) addImplied("tasks.view", "tasks.manage");
  for (const source of ["tickets.view_all", "tickets.manage", "tickets.configure"]) {
    if (rawDirect.has(source)) addImplied("tickets.view", source);
  }
  for (const source of rawDirect) {
    if (source !== "passwords.view" && vaultScopesImplyView([source])) addImplied("passwords.view", source);
  }

  const details = ordered.map((permission) => {
    if (isAdmin) {
      return {
        permission,
        label: labels[permission] || permission,
        effective: true,
        admin: true,
        granted_by: ["Administrator"],
        implied_by: [],
        denied: false,
        denied_by: [],
        reasons: ["Administrator"],
      };
    }
    const grantedBy: string[] = [];
    if (rolePermissions.includes(permission)) grantedBy.push(`Rolle: ${roleLabel(user.role)}`);
    for (const group of groups) if (group.permissions.includes(permission)) grantedBy.push(`Gruppe „${group.name}“`);
    if (extraPermissions.includes(permission)) grantedBy.push("Zusatzrecht");
    const implied = impliedBy[permission] || [];
    for (const source of implied) grantedBy.push(`Folgeberechtigung aus ${source}`);
    const isDenied = deniedPermissions.includes(permission);
    const isEffective = effective.has(permission);
    let reasons: string[];
    if (isDenied) {
      reasons = ["Verbot: ausdrücklich entzogen"];
      for (const origin of grantedBy) reasons.push(`Verbot wirkt gegen ${origin}`);
    } else if (grantedBy.length) {
      reasons = grantedBy;
    } else {
      reasons = ["Nicht vergeben – keine Rolle, Gruppe oder Zusatzberechtigung"];
    }
    return {
      permission,
      label: labels[permission] || permission,
      effective: isEffective,
      admin: false,
      granted_by: uniqueList(grantedBy),
      implied_by: implied,
      denied: isDenied,
      denied_by: isDenied ? ["Verbot: ausdrücklich entzogen"] : [],
      reasons: uniqueList(reasons),
    };
  });
  const detailsByPermission = new Map(details.map((detail) => [detail.permission, detail]));

  const explain = (permission: string): string => {
    if (isAdmin) return "Administrator";
    const detail = detailsByPermission.get(permission);
    if (!detail) return "Berechtigung vorhanden";
    const origins = detail.reasons.filter((reason) => !reason.startsWith("Nicht vergeben"));
    return origins.length ? origins.join(", ") : "Berechtigung vorhanden";
  };

  return {
    isAdmin,
    rolePermissions,
    extraPermissions,
    deniedPermissions,
    effectivePermissions: [...effective].sort((a, b) => {
      const ai = ordered.indexOf(a);
      const bi = ordered.indexOf(b);
      return (ai < 0 ? Number.MAX_SAFE_INTEGER : ai) - (bi < 0 ? Number.MAX_SAFE_INTEGER : bi) || a.localeCompare(b);
    }),
    permissionDetails: details,
    detailsByPermission,
    permissionLabels: labels,
    pluginPermissionLabels,
    explain,
  };
}

type EvaluationContext = ReturnType<typeof buildPermissionContext> & { role: string };

function requiredBlock(spec: PermissionSpec) {
  const required: Record<string, any> = {};
  if (spec.permission) required.permission = spec.permission;
  if (spec.permissions?.length) required.permissions = [...spec.permissions];
  if (spec.permission_any?.length) required.permission_any = [...spec.permission_any];
  if (spec.roles?.length) required.roles = [...spec.roles];
  if (spec.hide_roles?.length) required.hide_roles = [...spec.hide_roles];
  return required;
}

function evaluateItem<T extends PermissionSpec>(spec: T, context: EvaluationContext) {
  const visibleReasons: string[] = [];
  const hiddenReasons: string[] = [];
  const role = context.role;
  const permissionLabel = (permission: string) => context.permissionLabels[permission] || permission;

  if (spec.roles?.length) {
    if (spec.roles.includes(role)) {
      visibleReasons.push(context.isAdmin ? "Administrator" : `Rolle erlaubt: ${roleLabel(role)}`);
    } else {
      hiddenReasons.push(`Nur für Rolle: ${spec.roles.map(roleLabel).join(", ")}`);
    }
  }
  if (spec.hide_roles?.includes(role)) {
    hiddenReasons.push(`Für Rolle ${roleLabel(role)} ausgeblendet`);
  }
  if (spec.permission) {
    if (context.effectivePermissions.includes(spec.permission)) {
      visibleReasons.push(context.isAdmin ? "Administrator" : `${spec.permission}: ${context.explain(spec.permission)}`);
    } else {
      const detail = context.detailsByPermission.get(spec.permission);
      const suffix = detail?.denied ? " (durch Verbot entzogen)" : "";
      hiddenReasons.push(`Fehlende Berechtigung: ${spec.permission} – ${permissionLabel(spec.permission)}${suffix}`);
    }
  }
  if (spec.permissions?.length) {
    for (const permission of spec.permissions) {
      if (context.effectivePermissions.includes(permission)) {
        visibleReasons.push(context.isAdmin ? "Administrator" : `${permission}: ${context.explain(permission)}`);
      } else {
        const detail = context.detailsByPermission.get(permission);
        const suffix = detail?.denied ? " (durch Verbot entzogen)" : "";
        hiddenReasons.push(`Fehlende Berechtigung: ${permission} – ${permissionLabel(permission)}${suffix}`);
      }
    }
  }
  if (spec.permission_any?.length) {
    const granted = spec.permission_any.filter((permission) => context.effectivePermissions.includes(permission));
    if (granted.length) {
      for (const permission of granted) {
        visibleReasons.push(context.isAdmin ? "Administrator" : `${permission}: ${context.explain(permission)}`);
      }
    } else {
      hiddenReasons.push(
        `Fehlende Berechtigung: eine von ${spec.permission_any.map((permission) => `${permission} (${permissionLabel(permission)})`).join(", ")}`,
      );
    }
  }

  const hasRequirements = Boolean(
    spec.permission || spec.permissions?.length || spec.permission_any?.length || spec.roles?.length || spec.hide_roles?.length,
  );
  let visible = hiddenReasons.length === 0;
  let reasons = visible ? visibleReasons : hiddenReasons;
  if (!hasRequirements) {
    visible = true;
    reasons = context.isAdmin ? ["Administrator"] : ["Ohne besondere Berechtigung sichtbar"];
  } else if (visible) {
    reasons = visibleReasons.length ? visibleReasons : context.isAdmin ? ["Administrator"] : ["Berechtigung vorhanden"];
  }
  reasons = uniqueList(reasons);
  return {
    ...spec,
    required: requiredBlock(spec),
    visible,
    reasons,
    hidden_reason: visible ? null : reasons.join(" · "),
  };
}

/** Build the preview for an already loaded user row (without credentials). */
export function buildAccessPreviewForUser(user: any) {
  const plugins = listActivePlugins();
  const groups = groupRows(user);
  const permissionContext = buildPermissionContext(user, plugins, groups);
  const context: EvaluationContext = {
    ...permissionContext,
    role: String(user.role || ""),
  };

  const pages: PageSpec[] = [
    ...CORE_PAGES.map((page) => ({ ...page, kind: "core" as const })),
    ...plugins.map((plugin) => {
      const accessPermission = plugin.access_permission || pluginPermissionFor(plugin.id);
      const requiredPermissions = [accessPermission];
      if (plugin.permission && plugin.permission !== "authenticated" && plugin.permission !== accessPermission) {
        requiredPermissions.push(plugin.permission);
      }
      return {
        path: `/plugins/${plugin.id}`,
        label: plugin.name,
        group: "Erweiterungen",
        kind: "plugin" as const,
        plugin_id: plugin.id,
        plugin_name: plugin.name,
        permissions: requiredPermissions,
      };
    }),
  ];
  const actions: ActionSpec[] = [
    ...CORE_ACTIONS.map((action) => ({ ...action, kind: "core" as const })),
    ...plugins.map((plugin) => {
      const accessPermission = plugin.access_permission || pluginPermissionFor(plugin.id);
      const requiredPermissions = [accessPermission];
      if (plugin.permission && plugin.permission !== "authenticated" && plugin.permission !== accessPermission) {
        requiredPermissions.push(plugin.permission);
      }
      return {
        id: `plugin.${plugin.id}.use`,
        label: `Erweiterung „${plugin.name}“ öffnen`,
        area: "Erweiterungen",
        kind: "plugin" as const,
        permissions: requiredPermissions,
      };
    }),
  ];

  const evaluatedPages = pages.map((page) => evaluateItem(page, context));
  const evaluatedActions = actions.map((action) => evaluateItem(action, context));

  return {
    generated_at: Date.now(),
    user: {
      id: user.id,
      username: user.username,
      display_name: user.display_name,
      role: user.role,
      role_label: roleLabel(user.role),
      active: Boolean(user.active),
    },
    role: {
      key: user.role,
      label: roleLabel(user.role),
      permissions: permissionContext.rolePermissions,
    },
    groups: groups.map((group) => ({
      id: group.id,
      name: group.name,
      permissions: group.permissions,
    })),
    extra_permissions: permissionContext.extraPermissions,
    denied_permissions: permissionContext.deniedPermissions,
    effective_permissions: permissionContext.effectivePermissions,
    permission_details: permissionContext.permissionDetails,
    permission_labels: permissionContext.permissionLabels,
    pages: evaluatedPages,
    visible_pages: evaluatedPages.filter((page) => page.visible),
    hidden_pages: evaluatedPages.filter((page) => !page.visible),
    actions: evaluatedActions,
    visible_actions: evaluatedActions.filter((action) => action.visible),
    hidden_actions: evaluatedActions.filter((action) => !action.visible),
    plugins: plugins.map((plugin) => ({
      id: plugin.id,
      name: plugin.name,
      access_permission: plugin.access_permission || pluginPermissionFor(plugin.id),
      permission: plugin.permission,
    })),
    summary: {
      effective_count: permissionContext.effectivePermissions.length,
      visible_page_count: evaluatedPages.filter((page) => page.visible).length,
      hidden_page_count: evaluatedPages.filter((page) => !page.visible).length,
      visible_action_count: evaluatedActions.filter((action) => action.visible).length,
      hidden_action_count: evaluatedActions.filter((action) => !action.visible).length,
    },
  };
}

export function buildAccessPreview(userId: string) {
  const user = q<any>(
    `SELECT id, username, display_name, role, active, permissions, denied_permissions, permission_preset_id
     FROM users WHERE id = ?`,
  ).get(String(userId));
  return user ? buildAccessPreviewForUser(user) : null;
}
