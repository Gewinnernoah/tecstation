import { audit, can, getSetting, nextCode, notify, notifyStaff, now, q, requirePerm, uid } from "../db";
import { bad, csvResponse, DEL, GET, PATCH, POST, rateLimit, parseForm, saveUpload } from "../http";
import { changed } from "../realtime";
import { intParam } from "../domain";
import { readNetworkMeasurements, recordNetworkSample, scoreSample } from "../net";
import { canSeeTicket, ticketListScope } from "../ticket-scope";
import { assertFreshUpdate } from "../concurrency";
import {
  PRIORITY_LABELS as SHARED_PRIORITY_LABELS,
  PRIORITY_VALUES as PRIORITIES,
  TICKET_STATUS_LABELS as SHARED_TICKET_STATUS_LABELS,
  TICKET_STATUSES as STATUSES,
} from "../../shared/domain.js";

const lowerFirst = (label: string) => label.charAt(0).toLocaleLowerCase("de-DE") + label.slice(1);
const lowercaseLabels = (labels: Record<string, string>) =>
  Object.fromEntries(Object.entries(labels).map(([key, label]) => [key, lowerFirst(label)]));
const PRIORITY_LABELS = lowercaseLabels(SHARED_PRIORITY_LABELS);
const TICKET_STATUS_LABELS = lowercaseLabels(SHARED_TICKET_STATUS_LABELS);

function slaState(ticket: any) {
  const settings = getSetting("tickets");
  const created = ticket.created_at;
  const nowTs = now();
  const responseLimit = (Number(settings.first_response_minutes?.[ticket.priority]) || 240) * 60000;
  const resolveLimit = (Number(settings.resolve_minutes?.[ticket.priority]) || 2880) * 60000;
  const responseDeadline = created + responseLimit;
  const resolveDeadline = created + resolveLimit;
  if (["resolved", "closed"].includes(ticket.status)) {
    return { response: "done", resolve: "done", response_deadline: responseDeadline, resolve_deadline: resolveDeadline };
  }
  const responseState = ticket.first_response_at
    ? "done"
    : nowTs > responseDeadline
      ? "breached"
      : nowTs > responseDeadline - responseLimit * 0.25
        ? "warn"
        : "ok";
  const resolveState = ticket.resolved_at
    ? "done"
    : nowTs > resolveDeadline
      ? "breached"
      : nowTs > resolveDeadline - resolveLimit * 0.2
        ? "warn"
        : "ok";
  return { response: responseState, resolve: resolveState, response_deadline: responseDeadline, resolve_deadline: resolveDeadline };
}

function ticketDetail(id: string, viewer?: any) {
  const ticket = q<any>(
    `SELECT t.*, c.name AS category_name, c.icon AS category_icon,
            u.display_name AS requester_name, u.username AS requester_username, u.role AS requester_role,
            a.display_name AS assignee_name, CASE WHEN trim(coalesce(r.name,'')) GLOB '[0-9]*' AND trim(coalesce(r.name,'')) NOT GLOB '*[^0-9A-Za-z]*' THEN 'R' || trim(r.name) ELSE r.name END AS room_name, r.building AS room_building,
            r.floor AS room_floor
     FROM tickets t
     LEFT JOIN ticket_categories c ON c.key = t.category
     LEFT JOIN users u ON u.id = t.created_by
     LEFT JOIN users a ON a.id = t.assigned_to
     LEFT JOIN rooms r ON r.id = t.room_id
     WHERE t.id = ?`
  ).get(id);
  if (!ticket) return null;
  ticket.sla = slaState(ticket);
  ticket.comments = q<any>(
    `SELECT c.*, u.display_name AS author_name, u.role AS author_role FROM comments c LEFT JOIN users u ON u.id = c.author_id
     WHERE c.entity_type = 'ticket' AND c.entity_id = ? ORDER BY c.created_at ASC`
  ).all(id);
  if (!viewer || !can(viewer, "tickets.manage"))
    ticket.comments = ticket.comments.filter((c: any) => !c.internal);
  ticket.attachments = q<any>("SELECT * FROM attachments WHERE entity_type = 'ticket' AND entity_id = ?").all(id);
  ticket.sample = ticket.network_sample_id
    ? q<any>("SELECT * FROM network_samples WHERE id = ?").get(ticket.network_sample_id)
    : null;
  const related = q<any>(
    `SELECT id, code, title, status, priority, created_at FROM tickets
     WHERE id != ? AND room_id IS NOT NULL AND room_id = ? ORDER BY created_at DESC LIMIT 5`
  ).all(id, ticket.room_id);
  ticket.related = viewer && can(viewer, "tickets.view_all") ? related : [];
  ticket.item = ticket.item_id
    ? q<any>("SELECT id, inv_no, name, category, status FROM items WHERE id = ?").get(ticket.item_id)
    : null;
  return ticket;
}

GET(
  "/api/tickets",
  async (ctx) => {
    const viewAll = can(ctx.user, "tickets.view_all");
    const scope = ticketListScope(viewAll, ctx.user.id);
    const where: string[] = [scope.where];
    const args: any[] = [...scope.args];
    const status = ctx.query.get("status");
    if (status) {
      const list = status.split(",").filter(Boolean);
      where.push(`t.status IN (${list.map(() => "?").join(",")})`);
      args.push(...list);
    }
    if (ctx.query.get("category")) {
      where.push("t.category = ?");
      args.push(ctx.query.get("category"));
    }
    if (ctx.query.get("room_id")) {
      where.push("t.room_id = ?");
      args.push(ctx.query.get("room_id"));
    }
    if (ctx.query.get("assigned") === "me") {
      where.push("t.assigned_to = ?");
      args.push(ctx.user.id);
    }
    if (ctx.query.get("assigned") === "none") where.push("t.assigned_to IS NULL");
    if (ctx.query.get("q")) {
      where.push("(lower(t.title) LIKE ? OR lower(t.description) LIKE ? OR lower(t.code) LIKE ?)");
      const like = `%${String(ctx.query.get("q")).toLowerCase()}%`;
      args.push(like, like, like);
    }
    if (ctx.query.get("open") === "1") where.push("t.status IN ('open','in_progress','waiting')");
    const limit = intParam(ctx.query.get("limit"), 100, 1, 200);
    const offset = intParam(ctx.query.get("offset"), 0, 0, 100000);
    const ts = now();
    const total = q<any>(`SELECT count(*) AS c FROM tickets t WHERE ${where.join(" AND ")}`).get(...args)?.c || 0;
    const rows = q<any>(
      `SELECT t.*, c.name AS category_name, c.icon AS category_icon, u.display_name AS requester_name,
              a.display_name AS assignee_name, CASE WHEN trim(coalesce(r.name,'')) GLOB '[0-9]*' AND trim(coalesce(r.name,'')) NOT GLOB '*[^0-9A-Za-z]*' THEN 'R' || trim(r.name) ELSE r.name END AS room_name, i.name AS item_name, i.inv_no AS item_inv_no,
              (SELECT count(*) FROM attachments at WHERE at.entity_type='ticket' AND at.entity_id=t.id) AS attachment_count
       FROM tickets t LEFT JOIN ticket_categories c ON c.key = t.category
       LEFT JOIN users u ON u.id = t.created_by LEFT JOIN users a ON a.id = t.assigned_to
       LEFT JOIN rooms r ON r.id = t.room_id LEFT JOIN items i ON i.id = t.item_id
       WHERE ${where.join(" AND ")}
       ORDER BY CASE WHEN t.status NOT IN ('resolved','closed') AND t.due_at IS NOT NULL AND t.due_at < ? THEN 0 ELSE 1 END,
                CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
                CASE t.status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1 WHEN 'waiting' THEN 2 ELSE 3 END,
                t.created_at DESC LIMIT ? OFFSET ?`
    ).all(ts, ...args, limit, offset);
    const counts = q<any>(
      `SELECT status, count(*) AS c FROM tickets t WHERE ${scope.where} GROUP BY status`
    ).all(...scope.args);
    const labels = q<any>("SELECT key, name FROM ticket_categories ORDER BY sort").all();
    return ctx.json({
      tickets: rows.map((t) => ({ ...t, sla: slaState(t) })),
      counts,
      categories: q<any>("SELECT * FROM ticket_categories ORDER BY sort").all(),
      labels,
      total,
      limit,
      offset,
      has_more: offset + rows.length < total,
    });
  },
  { permission: "tickets.view" }
);

GET(
  "/api/tickets/categories",
  async (ctx) => {
    const all = q<any>("SELECT * FROM ticket_categories ORDER BY sort").all();
    const canConfigure = can(ctx.user, "tickets.configure");
    return ctx.json({ categories: canConfigure ? all : all.filter((c) => c.enabled) });
  },
  { auth: false }
);

POST(
  "/api/tickets/categories",
  async (ctx) => {
    requirePerm(ctx.user, "tickets.configure");
    const b = await ctx.body();
    const key = String(b.key || "").trim().toLowerCase().replace(/[^a-z0-9_]/g, "_");
    if (!key) throw bad("Ein Kategorieschlüssel ist erforderlich.", 400);
    if (q<any>("SELECT key FROM ticket_categories WHERE key = ?").get(key)) throw bad("Diese Kategorie existiert bereits.", 409);
    q(
      "INSERT INTO ticket_categories (key, name, icon, description, enabled, requires_room, auto_network_test, default_priority, sort) VALUES (?,?,?,?,?,?,?,?,?)"
    ).run(
      key,
      String(b.name || key),
      String(b.icon || "help"),
      String(b.description || ""),
      b.enabled === false ? 0 : 1,
      b.requires_room ? 1 : 0,
      b.auto_network_test ? 1 : 0,
      PRIORITIES.includes(b.default_priority) ? b.default_priority : "normal",
      intParam(b.sort, 100, 0, 1000)
    );
    audit(ctx.user.id, "ticket.category_created", "ticket_category", key, b, ctx.ip);
    return ctx.json({ ok: true }, 201);
  },
  { permission: "tickets.configure" }
);

PATCH(
  "/api/tickets/categories/:key",
  async (ctx) => {
    requirePerm(ctx.user, "tickets.configure");
    const row = q<any>("SELECT * FROM ticket_categories WHERE key = ?").get(ctx.params.key);
    if (!row) throw bad("Kategorie nicht gefunden.", 404);
    const b = await ctx.body();
    q(
      "UPDATE ticket_categories SET name=?, icon=?, description=?, enabled=?, requires_room=?, auto_network_test=?, default_priority=?, sort=? WHERE key=?"
    ).run(
      b.name ?? row.name,
      b.icon ?? row.icon,
      b.description ?? row.description,
      b.enabled === undefined ? row.enabled : b.enabled ? 1 : 0,
      b.requires_room === undefined ? row.requires_room : b.requires_room ? 1 : 0,
      b.auto_network_test === undefined ? row.auto_network_test : b.auto_network_test ? 1 : 0,
      PRIORITIES.includes(b.default_priority) ? b.default_priority : row.default_priority,
      b.sort === undefined ? row.sort : intParam(b.sort, row.sort, 0, 1000),
      row.key
    );
    audit(ctx.user.id, "ticket.category_updated", "ticket_category", row.key, b, ctx.ip);
    return ctx.json({ ok: true });
  },
  { permission: "tickets.configure" }
);

/* --------------------------------------------------------- ticket templates */

function normalizeTemplate(input: any, previous?: any) {
  const kind = ["request", "reply"].includes(input.kind) ? input.kind : previous?.kind || "request";
  const name = String(input.name ?? previous?.name ?? "").trim();
  if (name.length < 2) throw bad("Bitte einen Namen für die Vorlage eingeben.", 400, "INVALID_TEMPLATE_NAME");
  const categoryKey = input.category_key === undefined ? previous?.category_key ?? null : String(input.category_key || "").trim() || null;
  if (categoryKey && !q<any>("SELECT key FROM ticket_categories WHERE key = ?").get(categoryKey))
    throw bad("Unbekannte Ticketkategorie in der Vorlage.", 400, "INVALID_TEMPLATE_CATEGORY");
  const title = input.title === undefined ? previous?.title ?? null : String(input.title || "").trim() || null;
  const description = input.description === undefined ? previous?.description ?? null : String(input.description || "").trim() || null;
  const replyBody = input.reply_body === undefined ? previous?.reply_body ?? null : String(input.reply_body || "").trim() || null;
  if (kind === "reply" && !replyBody) throw bad("Bitte einen Antworttext für die Vorlage eingeben.", 400, "INVALID_TEMPLATE_BODY");
  if (kind === "request" && !title && !description) throw bad("Bitte Titel oder Beschreibung für die Vorlage eingeben.", 400, "INVALID_TEMPLATE_BODY");
  return {
    kind,
    name,
    category_key: categoryKey,
    title,
    description,
    reply_body: replyBody,
    sort: input.sort === undefined ? previous?.sort ?? 100 : intParam(input.sort, 100, 0, 10000),
  };
}

GET(
  "/api/ticket-templates",
  async (ctx) => {
    const where: string[] = [];
    const args: any[] = [];
    if (ctx.query.get("kind")) {
      where.push("kind = ?");
      args.push(ctx.query.get("kind"));
    }
    if (ctx.query.get("category")) {
      where.push("(category_key IS NULL OR category_key = '' OR category_key = ?)");
      args.push(ctx.query.get("category"));
    }
    const templates = q<any>(
      `SELECT * FROM ticket_templates ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY sort, name`
    ).all(...args);
    return ctx.json({ templates, can_configure: can(ctx.user, "tickets.configure") });
  },
  { permission: "tickets.view" }
);

POST(
  "/api/ticket-templates",
  async (ctx) => {
    requirePerm(ctx.user, "tickets.configure");
    const input = normalizeTemplate(await ctx.body());
    const id = uid();
    const ts = now();
    q(
      `INSERT INTO ticket_templates (id, name, kind, category_key, title, description, reply_body, sort, builtin, created_by, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,0,?,?,?)`
    ).run(id, input.name, input.kind, input.category_key, input.title, input.description, input.reply_body, input.sort, ctx.user.id, ts, ts);
    audit(ctx.user.id, "ticket.template_created", "ticket_template", id, { name: input.name, kind: input.kind }, ctx.ip);
    return ctx.json({ ok: true, id, template: q<any>("SELECT * FROM ticket_templates WHERE id = ?").get(id) }, 201);
  },
  { permission: "tickets.configure" }
);

PATCH(
  "/api/ticket-templates/:id",
  async (ctx) => {
    requirePerm(ctx.user, "tickets.configure");
    const previous = q<any>("SELECT * FROM ticket_templates WHERE id = ?").get(ctx.params.id);
    if (!previous) throw bad("Vorlage nicht gefunden.", 404);
    const input = normalizeTemplate(await ctx.body(), previous);
    q(
      "UPDATE ticket_templates SET name=?, kind=?, category_key=?, title=?, description=?, reply_body=?, sort=?, updated_at=? WHERE id=?"
    ).run(input.name, input.kind, input.category_key, input.title, input.description, input.reply_body, input.sort, now(), previous.id);
    audit(ctx.user.id, "ticket.template_updated", "ticket_template", previous.id, { name: input.name }, ctx.ip);
    return ctx.json({ ok: true, template: q<any>("SELECT * FROM ticket_templates WHERE id = ?").get(previous.id) });
  },
  { permission: "tickets.configure" }
);

DEL(
  "/api/ticket-templates/:id",
  async (ctx) => {
    requirePerm(ctx.user, "tickets.configure");
    const previous = q<any>("SELECT * FROM ticket_templates WHERE id = ?").get(ctx.params.id);
    if (!previous) throw bad("Vorlage nicht gefunden.", 404);
    if (previous.builtin) throw bad("Vorlagen aus dem Standardsatz können bearbeitet, aber nicht gelöscht werden.", 400, "BUILTIN_TEMPLATE");
    q("DELETE FROM ticket_templates WHERE id = ?").run(previous.id);
    audit(ctx.user.id, "ticket.template_deleted", "ticket_template", previous.id, { name: previous.name }, ctx.ip);
    return ctx.json({ ok: true });
  },
  { permission: "tickets.configure" }
);

/* ----------------------------------------------------------- suggestions */

const SUGGESTION_STOPWORDS = new Set([
  "der", "die", "das", "und", "oder", "ist", "sind", "nicht", "kein", "keine", "mit", "von", "fuer", "für",
  "auf", "aus", "bei", "ich", "wir", "sie", "es", "in", "im", "am", "an", "zu", "zum", "zur", "den", "dem",
  "des", "ein", "eine", "einen", "einem", "einer", "bitte", "dass", "seit", "wenn", "aber", "auch", "noch",
]);

function suggestionTokens(text: string): string[] {
  return [...new Set((text.toLowerCase().match(/[a-zäöüß0-9]{3,}/g) || []).filter((token) => !SUGGESTION_STOPWORDS.has(token)))].slice(0, 8);
}

GET(
  "/api/tickets/suggestions",
  async (ctx) => {
    const text = [ctx.query.get("q"), ctx.query.get("title"), ctx.query.get("description")].filter(Boolean).join(" ").trim();
    const tokens = suggestionTokens(text);
    const roomId = ctx.query.get("room_id") || null;
    const category = ctx.query.get("category") || null;
    const articles: any[] = [];
    if (tokens.length) {
      const conditions = tokens.flatMap(() => ["lower(title) LIKE ?", "lower(coalesce(tags,'')) LIKE ?", "lower(body) LIKE ?"]);
      const articleRows = q<any>(
        `SELECT id, title, slug, category, tags, substr(replace(replace(body, '#', ''), char(10), ' '), 1, 180) AS excerpt
         FROM knowledge_articles WHERE published = 1 AND (${conditions.join(" OR ")}) LIMIT 40`
      ).all(...tokens.flatMap((token) => [`%${token}%`, `%${token}%`, `%${token}%`]));
      const scored = articleRows.map((row) => {
        const haystack = `${row.title} ${row.tags || ""} ${row.excerpt || ""}`.toLowerCase();
        const score = tokens.reduce((sum, token) => sum + (row.title.toLowerCase().includes(token) ? 4 : 0) + (haystack.includes(token) ? 1 : 0), 0);
        return { ...row, score };
      }).filter((row) => row.score > 0).sort((a, b) => b.score - a.score);
      articles.push(...scored.slice(0, 5).map(({ score, ...rest }) => rest));
    }
    const similar: any[] = [];
    if (tokens.length || roomId || category) {
      const viewAll = can(ctx.user, "tickets.view_all");
      const scope = ticketListScope(viewAll, ctx.user.id);
      const recent = q<any>(
        `SELECT t.id, t.code, t.title, t.description, t.status, t.priority, t.room_id, t.created_at, t.category,
                c.name AS category_name, CASE WHEN trim(coalesce(r.name,'')) GLOB '[0-9]*' AND trim(coalesce(r.name,'')) NOT GLOB '*[^0-9A-Za-z]*' THEN 'R' || trim(r.name) ELSE r.name END AS room_name
         FROM tickets t LEFT JOIN ticket_categories c ON c.key = t.category LEFT JOIN rooms r ON r.id = t.room_id
         WHERE ${scope.where} ORDER BY t.created_at DESC LIMIT 150`
      ).all(...scope.args);
      for (const row of recent) {
        let score = 0;
        if (roomId && row.room_id === roomId) score += 4;
        if (category && row.category === category) score += 1;
        const haystack = `${row.title} ${row.description || ""}`.toLowerCase();
        for (const token of tokens) if (haystack.includes(token)) score += row.title.toLowerCase().includes(token) ? 3 : 1;
        if (score > 0 && (tokens.length || roomId)) similar.push({ ...row, score });
      }
      similar.sort((a, b) => b.score - a.score || b.created_at - a.created_at);
      similar.splice(5);
    }
    return ctx.json({ articles, similar: similar.map(({ score, ...rest }) => rest), terms: tokens });
  },
  { permission: "tickets.view" }
);

/* ---------------------------------------------------------- team overview */

GET(
  "/api/tickets/team",
  async (ctx) => {
    requirePerm(ctx.user, "tickets.view_all");
    const rows = q<any>(
      `SELECT t.id, t.code, t.title, t.status, t.priority, t.created_at, t.updated_at, t.due_at, t.first_response_at,
              t.resolved_at, t.assigned_to, t.room_id, CASE WHEN trim(coalesce(r.name,'')) GLOB '[0-9]*' AND trim(coalesce(r.name,'')) NOT GLOB '*[^0-9A-Za-z]*' THEN 'R' || trim(r.name) ELSE r.name END AS room_name,
              a.display_name AS assignee_name, a.role AS assignee_role
       FROM tickets t LEFT JOIN users a ON a.id = t.assigned_to LEFT JOIN rooms r ON r.id = t.room_id
       WHERE t.status IN ('open','in_progress','waiting') ORDER BY t.due_at ASC, t.created_at ASC`
    ).all();
    const enriched = rows.map((row) => ({ ...row, sla: slaState(row) }));
    const staff = q<any>("SELECT id, display_name, role FROM users WHERE active = 1 AND role IN ('staff','admin') ORDER BY display_name").all();
    const buildGroup = (assignee: any, tickets: any[]) => ({
      assignee_id: assignee?.id || null,
      assignee_name: assignee?.display_name || "Nicht zugewiesen",
      role: assignee?.role || null,
      total: tickets.length,
      overdue: tickets.filter((t) => t.sla?.resolve === "breached").length,
      urgent: tickets.filter((t) => t.priority === "urgent").length,
      oldest_at: tickets.length ? Math.min(...tickets.map((t) => t.created_at)) : null,
      tickets,
    });
    const groups = staff.map((member) => buildGroup(member, enriched.filter((t) => t.assigned_to === member.id)));
    const unassigned = enriched.filter((t) => !t.assigned_to);
    if (unassigned.length || !groups.length) groups.unshift(buildGroup(null, unassigned));
    groups.sort((a, b) => b.overdue - a.overdue || b.urgent - a.urgent || b.total - a.total);
    return ctx.json({
      generated_at: now(),
      totals: {
        open: enriched.length,
        unassigned: unassigned.length,
        overdue: enriched.filter((t) => t.sla?.resolve === "breached").length,
        urgent: enriched.filter((t) => t.priority === "urgent").length,
      },
      groups,
    });
  },
  { permission: "tickets.view_all" }
);

POST(
  "/api/tickets",
  async (ctx) => {
    requirePerm(ctx.user, "tickets.view");
    if (!rateLimit(`ticket-create:${ctx.user.id}`, 10, 10 * 60_000))
      throw bad("Zu viele neue Tickets. Bitte in einigen Minuten erneut versuchen.", 429, "RATE_LIMITED");
    const ct = ctx.req.headers.get("content-type") || "";
    let fields: any;
    let files: { field: string; file: File }[] = [];
    if (ct.includes("multipart/form-data")) {
      const parsed = await parseForm(ctx.req);
      fields = parsed.fields;
      files = parsed.files;
      if (files.length > 10) throw bad("Es können höchstens 10 Dateien gleichzeitig angehängt werden.", 400, "TOO_MANY_FILES");
    } else {
      fields = await ctx.body();
    }
    const category = q<any>("SELECT * FROM ticket_categories WHERE key = ? AND enabled = 1").get(String(fields.category || ""));
    if (!category) throw bad("Bitte eine gültige Ticketkategorie wählen.", 400, "INVALID_CATEGORY");
    const title = String(fields.title || "").trim();
    const description = String(fields.description || "").trim();
    if (title.length < 4) throw bad("Bitte einen kurzen Titel eingeben (mindestens 4 Zeichen).", 400, "INVALID_TITLE");
    if (description.length < 10) throw bad("Bitte das Problem beschreiben (mindestens 10 Zeichen).", 400, "INVALID_DESCRIPTION");
    const itemId = fields.item_id ? String(fields.item_id) : null;
    const itemRow = itemId ? q<any>("SELECT * FROM items WHERE id = ? AND archived = 0").get(itemId) : null;
    if (itemId && !itemRow) throw bad("Das gewählte Gerät wurde nicht gefunden.", 400, "INVALID_ITEM");
    let roomId = fields.room_id ? String(fields.room_id) : null;
    if (!roomId && itemRow?.storage_id) {
      const storage = q<any>("SELECT room_id FROM storages WHERE id = ?").get(itemRow.storage_id);
      if (storage?.room_id) roomId = storage.room_id;
    }
    if (category.requires_room && !roomId) throw bad("Diese Kategorie erfordert einen Raum.", 400, "ROOM_REQUIRED");
    if (roomId && !q<any>("SELECT id FROM rooms WHERE id = ? AND archived = 0").get(roomId)) throw bad("Raum nicht gefunden.", 400, "INVALID_ROOM");
    const templateId = fields.template_id && q<any>("SELECT id FROM ticket_templates WHERE id = ?").get(String(fields.template_id)) ? String(fields.template_id) : null;
    const priority = PRIORITIES.includes(fields.priority) ? fields.priority : category.default_priority || "normal";
    const settings = getSetting("tickets");
    const resolveMinutes = Number(settings.resolve_minutes?.[priority]) || 2880;
    const id = uid();
    const ts = now();
    const code = nextCode("TIC", 4);
    q(
      `INSERT INTO tickets (id, code, category, title, description, room_id, item_id, template_id, priority, status, created_by,
        escalation_level, created_at, updated_at, due_at, network_sample_id, source)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,0,?,?,?,?,?)`
    ).run(id, code, category.key, title, description, roomId, itemId, templateId, priority, "open", ctx.user.id, ts, ts, ts + resolveMinutes * 60000, null, "web");

    // A browser measurement is accepted only for the ticket just created, the
    // ticket's own room and a category that offers the network diagnosis.
    // Parsing failures never block ticket creation.
    if (fields.sample && roomId && category.auto_network_test) {
      try {
        const parsed = typeof fields.sample === "string" ? JSON.parse(fields.sample) : fields.sample;
        const measurements = readNetworkMeasurements(parsed);
        const recorded = recordNetworkSample(
          {
            room_id: roomId,
            ...measurements,
            source: "ticket",
            kind: "speedtest",
            note: `Ticket ${code}`,
          },
          ctx.user.id
        );
        q("UPDATE tickets SET network_sample_id = ? WHERE id = ?").run(recorded.id, id);
      } catch {
        /* Malformed measurements must not prevent the ticket from being created. */
      }
    }
    for (const entry of files.filter((f) => f.field === "photos" || f.field === "photo")) {
      const saved = await saveUpload(entry.file, "tickets", { allowed: ["jpg", "jpeg", "png", "webp", "heic", "pdf"] });
      q(
        "INSERT INTO attachments (id, entity_type, entity_id, file, name, mime, kind, size, uploaded_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)"
      ).run(uid(), "ticket", id, saved.file, saved.name, saved.mime, "photo", saved.size, ctx.user.id, now());
    }
    audit(ctx.user.id, "ticket.created", "ticket", id, { code, category: category.key, priority, roomId, itemId, templateId }, ctx.ip);
    notifyStaff(
      "ticket.new",
      `Neues Ticket (${PRIORITY_LABELS[priority] || priority}) ${code}: ${title}`,
      `${ctx.user.display_name} · ${category.name}${roomId ? " · " + (q<any>("SELECT name FROM rooms WHERE id = ?").get(roomId)?.name || "") : ""}`,
      `/tickets/${id}`,
      priority === "urgent" ? "crit" : "info",
      `ticket-new:${id}`
    );
    changed("tickets");
    return ctx.json({ ok: true, id, code }, 201);
  }
);

GET(
  "/api/tickets/:id",
  async (ctx) => {
    requirePerm(ctx.user, "tickets.view");
    const ticket = ticketDetail(ctx.params.id, ctx.user);
    if (!ticket) throw bad("Ticket nicht gefunden.", 404);
    if (!canSeeTicket(ctx.user, ticket, can(ctx.user, "tickets.view_all"))) throw bad("Sie dürfen dieses Ticket nicht ansehen.", 403);
    const manage = can(ctx.user, "tickets.manage");
    return ctx.json({
      ticket,
      staff: manage ? q<any>("SELECT id, display_name, role FROM users WHERE active = 1 AND role IN ('staff','admin') ORDER BY display_name").all() : [],
      categories: q<any>("SELECT * FROM ticket_categories WHERE enabled = 1 ORDER BY sort").all(),
      reply_templates: q<any>("SELECT id, name, reply_body, category_key FROM ticket_templates WHERE kind = 'reply' ORDER BY sort, name").all(),
    });
  }
);

PATCH(
  "/api/tickets/:id",
  async (ctx) => {
    requirePerm(ctx.user, "tickets.manage");
    const ticket = q<any>("SELECT * FROM tickets WHERE id = ?").get(ctx.params.id);
    if (!ticket) throw bad("Ticket nicht gefunden.", 404);
    const b = await ctx.body();
    assertFreshUpdate(b, ticket.updated_at, "Das Ticket");
    const updates: string[] = [];
    const args: any[] = [];
    const notes: string[] = [];
    if (b.status && STATUSES.includes(b.status) && b.status !== ticket.status) {
      updates.push("status = ?");
      args.push(b.status);
      if (b.status === "resolved" && !ticket.resolved_at) {
        updates.push("resolved_at = ?");
        args.push(now());
        updates.push("resolution = ?");
        args.push(String(b.resolution || ticket.resolution || "").trim() || null);
      }
      if (b.status === "closed") {
        updates.push("closed_at = ?");
        args.push(now());
      }
      if (["open", "in_progress", "waiting"].includes(b.status)) {
        updates.push("resolved_at = NULL", "closed_at = NULL");
      }
      notes.push(`Status → ${TICKET_STATUS_LABELS[b.status] || b.status}`);
      notify({
        userId: ticket.created_by,
        kind: "ticket.status",
        title: `Ticket ${ticket.code}: ${TICKET_STATUS_LABELS[b.status] || b.status}`,
        body: b.resolution || `Aktualisiert von ${ctx.user.display_name}.`,
        link: `/tickets/${ticket.id}`,
        level: b.status === "resolved" || b.status === "closed" ? "success" : "info",
      });
    }
    if (b.priority && PRIORITIES.includes(b.priority) && b.priority !== ticket.priority) {
      updates.push("priority = ?");
      args.push(b.priority);
      notes.push(`Priorität → ${PRIORITY_LABELS[b.priority] || b.priority}`);
    }
    if ("assigned_to" in b) {
      const assigneeId = b.assigned_to ? String(b.assigned_to) : null;
      const assignee = assigneeId
        ? q<any>("SELECT id, display_name FROM users WHERE id = ? AND active = 1 AND role IN ('staff','admin')").get(assigneeId)
        : null;
      if (assigneeId && !assignee) throw bad("Die ausgewählte Person ist nicht mehr verfügbar.", 400, "INVALID_ASSIGNEE");
      updates.push("assigned_to = ?");
      args.push(assigneeId);
      if (!ticket.first_response_at && assigneeId) {
        updates.push("first_response_at = " + now());
      }
      if (assigneeId && ticket.status === "open") {
        updates.push("status = 'in_progress'");
      }
      notes.push(assignee ? `zugewiesen an ${assignee.display_name}` : "Zuweisung entfernt");
      if (assigneeId && assigneeId !== ctx.user.id) {
        notify({
          userId: assigneeId,
          kind: "ticket.assigned",
          title: `Ticket ${ticket.code} wurde Ihnen zugewiesen`,
          body: ticket.title,
          link: `/tickets/${ticket.id}`,
          level: "info",
        });
      }
    }
    if (b.category) {
      const cat = q<any>("SELECT key, requires_room FROM ticket_categories WHERE key = ?").get(b.category);
      if (!cat) throw bad("Unbekannte Kategorie.", 400);
      updates.push("category = ?");
      args.push(b.category);
    }
    if (b.item_id !== undefined) {
      const nextItemId = b.item_id ? String(b.item_id) : null;
      if (nextItemId && !q<any>("SELECT id FROM items WHERE id = ? AND archived = 0").get(nextItemId))
        throw bad("Das gewählte Gerät wurde nicht gefunden.", 400, "INVALID_ITEM");
      updates.push("item_id = ?");
      args.push(nextItemId);
    }
    let nextRoomId = ticket.room_id ?? null;
    if (b.room_id !== undefined) {
      nextRoomId = b.room_id ? String(b.room_id) : null;
      if (nextRoomId && !q<any>("SELECT id FROM rooms WHERE id = ? AND archived = 0").get(nextRoomId))
        throw bad("Raum nicht gefunden.", 400, "INVALID_ROOM");
      updates.push("room_id = ?");
      args.push(nextRoomId);
      if (nextRoomId !== ticket.room_id)
        updates.push("network_sample_id = NULL");
    }
    const category = q<any>("SELECT requires_room FROM ticket_categories WHERE key = ?").get(b.category || ticket.category);
    if (category?.requires_room && !nextRoomId)
      throw bad("Diese Kategorie erfordert einen Raum.", 400, "ROOM_REQUIRED");
    if (b.resolution !== undefined) {
      updates.push("resolution = ?");
      args.push(String(b.resolution).trim() || null);
    }
    if (b.escalate) {
      updates.push("escalation_level = escalation_level + 1");
      notes.push("eskaliert");
      notifyStaff(
        "ticket.escalated",
        `Ticket ${ticket.code} eskaliert`,
        String(b.escalate_reason || ticket.title),
        `/tickets/${ticket.id}`,
        "crit",
        `ticket-esc:${ticket.id}:${ticket.escalation_level + 1}`
      );
    }
    if (!updates.length) return ctx.json({ ok: true, ticket: ticketDetail(ticket.id) });
    updates.push("updated_at = ?");
    args.push(now(), ticket.id);
    q(`UPDATE tickets SET ${updates.join(", ")} WHERE id = ?`).run(...args);
    if (notes.length) {
      q("INSERT INTO comments (id, entity_type, entity_id, author_id, body, internal, created_at) VALUES (?,?,?,?,?,1,?)").run(
        uid(),
        "ticket",
        ticket.id,
        ctx.user.id,
        `— ${notes.join(", ")}`,
        now()
      );
    }
    audit(ctx.user.id, "ticket.updated", "ticket", ticket.id, b, ctx.ip);
    changed("tickets");
    return ctx.json({ ok: true, ticket: ticketDetail(ticket.id) });
  },
  { permission: "tickets.manage" }
);

POST(
  "/api/tickets/:id/comments",
  async (ctx) => {
    requirePerm(ctx.user, "tickets.view");
    if (!rateLimit(`ticket-comment:${ctx.user.id}`, 30, 60_000))
      throw bad("Zu viele Kommentare. Bitte eine Minute warten.", 429, "RATE_LIMITED");
    const ticket = q<any>("SELECT * FROM tickets WHERE id = ?").get(ctx.params.id);
    if (!ticket) throw bad("Ticket nicht gefunden.", 404);
    if (!canSeeTicket(ctx.user, ticket, can(ctx.user, "tickets.view_all"))) throw bad("Sie dürfen dieses Ticket nicht kommentieren.", 403);
    const b = await ctx.body();
    const text = String(b.body || "").trim();
    if (!text) throw bad("Der Kommentar darf nicht leer sein.", 400);
    const internal = b.internal && can(ctx.user, "tickets.manage") ? 1 : 0;
    q("INSERT INTO comments (id, entity_type, entity_id, author_id, body, internal, created_at) VALUES (?,?,?,?,?,?,?)").run(
      uid(),
      "ticket",
      ticket.id,
      ctx.user.id,
      text,
      internal,
      now()
    );
    if (can(ctx.user, "tickets.manage")) {
      q("UPDATE tickets SET first_response_at = coalesce(first_response_at, ?), updated_at = ?, status = CASE WHEN status = 'open' THEN 'in_progress' ELSE status END WHERE id = ?").run(
        now(),
        now(),
        ticket.id
      );
    }
    if (!internal && ticket.created_by !== ctx.user.id) {
      notify({
        userId: ticket.created_by,
        kind: "ticket.comment",
        title: `Neue Antwort auf ${ticket.code}`,
        body: text.slice(0, 180),
        link: `/tickets/${ticket.id}`,
      });
    }
    audit(ctx.user.id, "ticket.commented", "ticket", ticket.id, { internal: Boolean(internal) }, ctx.ip);
    changed("tickets");
    return ctx.json({ ok: true, ticket: ticketDetail(ticket.id, ctx.user) });
  }
);

POST(
  "/api/tickets/:id/attachments",
  async (ctx) => {
    requirePerm(ctx.user, "tickets.view");
    if (!rateLimit(`ticket-attachment:${ctx.user.id}`, 30, 60 * 60_000))
      throw bad("Zu viele Uploads. Bitte später erneut versuchen.", 429, "RATE_LIMITED");
    const ticket = q<any>("SELECT * FROM tickets WHERE id = ?").get(ctx.params.id);
    if (!ticket) throw bad("Ticket nicht gefunden.", 404);
    if (!canSeeTicket(ctx.user, ticket, can(ctx.user, "tickets.view_all"))) throw bad("Nicht erlaubt.", 403);
    const { files } = await parseForm(ctx.req);
    if (!files.length) throw bad("Keine Datei hochgeladen.", 400);
    if (files.length > 10) throw bad("Es können höchstens 10 Dateien gleichzeitig angehängt werden.", 400, "TOO_MANY_FILES");
    const savedFiles: any[] = [];
    for (const entry of files) {
      const saved = await saveUpload(entry.file, "tickets", { allowed: ["jpg", "jpeg", "png", "webp", "heic", "pdf"] });
      const id = uid();
      q(
        "INSERT INTO attachments (id, entity_type, entity_id, file, name, mime, kind, size, uploaded_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)"
      ).run(id, "ticket", ticket.id, saved.file, saved.name, saved.mime, "photo", saved.size, ctx.user.id, now());
      savedFiles.push({ id, ...saved });
    }
    changed("tickets");
    return ctx.json({ ok: true, attachments: savedFiles });
  }
);

GET(
  "/api/tickets/:id/report",
  async (ctx) => {
    requirePerm(ctx.user, "tickets.view");
    const ticket = ticketDetail(ctx.params.id, ctx.user);
    if (!ticket) throw bad("Ticket nicht gefunden.", 404);
    if (!canSeeTicket(ctx.user, ticket, can(ctx.user, "tickets.view_all"))) throw bad("Nicht erlaubt.", 403);
    return ctx.json({ ticket, school: getSetting("school"), generated_at: now() });
  }
);

GET(
  "/api/tickets-export",
  async (ctx) => {
    requirePerm(ctx.user, "export.data");
    requirePerm(ctx.user, "tickets.view_all");
    const rows = q<any>(
      `SELECT t.code, t.title, t.category, t.priority, t.status, t.created_at, t.resolved_at,
              u.display_name AS requester, a.display_name AS assignee, r.name AS room, t.escalation_level
       FROM tickets t LEFT JOIN users u ON u.id = t.created_by LEFT JOIN users a ON a.id = t.assigned_to
       LEFT JOIN rooms r ON r.id = t.room_id ORDER BY t.created_at DESC`
    ).all();
    return csvResponse(
      rows.map((r) => ({ ...r, created_at: new Date(r.created_at).toISOString(), resolved_at: r.resolved_at ? new Date(r.resolved_at).toISOString() : "" })),
      `tickets-${new Date().toISOString().slice(0, 10)}.csv`
    );
  },
  { permission: "export.data" }
);

/* ------------------------------------------------------------------ network */

GET(
  "/api/network/ping",
  async () => new Response("pong", { headers: { "content-type": "text/plain", "cache-control": "no-store" } }),
  { auth: false }
);

GET(
  "/api/network/download",
  async (ctx) => {
    if (!rateLimit(`network-download:${ctx.user.id}`, 30, 60_000))
      throw bad("Zu viele Netzwerktests. Bitte eine Minute warten.", 429, "RATE_LIMITED");
    const bytes = intParam(ctx.query.get("bytes"), 2_000_000, 10_000, 5_000_000);
    const buffer = new Uint8Array(bytes);
    const chunk = new Uint8Array(65536);
    for (let i = 0; i < bytes; i += 65536) buffer.set(chunk.subarray(0, Math.min(65536, bytes - i)), i);
    return new Response(buffer, { headers: { "content-type": "application/octet-stream", "cache-control": "no-store" } });
  },
  { permission: "inventory.view" }
);

POST(
  "/api/network/upload",
  async (ctx) => {
    if (!rateLimit(`network-upload:${ctx.user.id}`, 30, 60_000))
      throw bad("Zu viele Netzwerktests. Bitte eine Minute warten.", 429, "RATE_LIMITED");
    const length = Number(ctx.req.headers.get("content-length") || 0);
    if (length > 5_000_000) throw bad("Der Test-Upload ist zu groß (maximal 5 MB).", 413, "TOO_LARGE");
    let total = 0;
    if (ctx.req.body) {
      const reader = ctx.req.body.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > 5_000_000) {
            await reader.cancel();
            throw bad("Der Test-Upload ist zu groß (maximal 5 MB).", 413, "TOO_LARGE");
          }
        }
      } finally {
        try {
          reader.releaseLock();
        } catch {
          /* stream already cancelled */
        }
      }
    }
    return ctx.json({ ok: true, bytes: total });
  },
  { permission: "inventory.view" }
);

POST(
  "/api/network/samples",
  async (ctx) => {
    requirePerm(ctx.user, "monitoring.manage");
    if (!rateLimit(`network-sample:${ctx.user.id}`, 30, 60_000))
      throw bad("Zu viele Messungen. Bitte eine Minute warten.", 429, "RATE_LIMITED");
    const b = await ctx.body();
    if (!b.room_id) throw bad("Bitte einen Raum angeben.", 400);
    if (!q<any>("SELECT id FROM rooms WHERE id = ? AND archived = 0").get(b.room_id)) throw bad("Raum nicht gefunden.", 404);
    const ticket = b.ticket_id
      ? q<any>("SELECT id, room_id, created_by, assigned_to FROM tickets WHERE id = ?").get(b.ticket_id)
      : null;
    if (b.ticket_id && (!can(ctx.user, "tickets.view") || !ticket || !canSeeTicket(ctx.user, ticket, can(ctx.user, "tickets.view_all"))))
      throw bad("Ticket nicht gefunden.", 404);
    if (ticket && ticket.room_id !== b.room_id)
      throw bad("Die Messung gehört nicht zum Raum des Tickets.", 400, "ROOM_MISMATCH");
    const { id, quality } = recordNetworkSample(
      {
        room_id: b.room_id,
        ...readNetworkMeasurements(b),
        source: "web",
        kind: "speedtest",
        note: b.note || null,
      },
      ctx.user.id
    );
    if (b.ticket_id) {
      q("UPDATE tickets SET network_sample_id = ?, updated_at = ? WHERE id = ?").run(id, now(), b.ticket_id);
      q("INSERT INTO comments (id, entity_type, entity_id, author_id, body, internal, created_at) VALUES (?,?,?,?,?,0,?)").run(
        uid(),
        "ticket",
        b.ticket_id,
        ctx.user.id,
        `Automatischer Netzwerktest: ${Math.round(Number(b.latency_ms) || 0)} ms Latenz, ${(Number(b.loss_pct) || 0).toFixed(1)} % Verlust, ${(Number(b.down_mbps) || 0).toFixed(1)} Mbit/s Download → Qualität ${quality.score}/100 (${({ good: "gut", warn: "beeinträchtigt", crit: "kritisch" } as Record<string, string>)[quality.level] || quality.level}).`,
        now()
      );
      changed("tickets");
    }
    changed("network");
    return ctx.json({ ok: true, id, quality });
  },
  { permission: "monitoring.manage" }
);

GET(
  "/api/network/samples",
  async (ctx) => {
    requirePerm(ctx.user, "monitoring.view");
    const hours = intParam(ctx.query.get("hours"), 24, 1, 24 * 30);
    const roomId = ctx.query.get("room_id");
    const rows = q<any>(
      `SELECT ns.*, CASE WHEN trim(coalesce(r.name,'')) GLOB '[0-9]*' AND trim(coalesce(r.name,'')) NOT GLOB '*[^0-9A-Za-z]*' THEN 'R' || trim(r.name) ELSE r.name END AS room_name FROM network_samples ns LEFT JOIN rooms r ON r.id = ns.room_id
       WHERE ns.ts > ? ${roomId ? "AND ns.room_id = ?" : ""} ORDER BY ns.ts DESC LIMIT 500`
    ).all(now() - hours * 3600000, ...(roomId ? [roomId] : []));
    return ctx.json({ samples: rows.map((r) => ({ ...r, quality: scoreSample(r) })) });
  },
  { permission: "monitoring.view" }
);
