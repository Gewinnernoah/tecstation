const STORE_KEY = "lists";
const MAX_LISTS = 40;
const MAX_ITEMS = 80;
const MAX_TITLE = 60;
const MAX_ITEM_TEXT = 140;
const MAX_STORE_CHARS = 240000;

export default function activate(api) {
  const fail = (ctx, status, error) => ctx.json({ error }, status);
  const userName = (user) => user?.display_name || user?.username || "Unbekannt";
  const isModerator = (user) => ["admin", "staff"].includes(String(user?.role || ""));
  const viewerInfo = (user) => ({
    id: user.id,
    username: user.username,
    display_name: userName(user),
    role: user.role,
    can_manage_all: isModerator(user),
  });

  const readLists = () => {
    const raw = api.store.get(STORE_KEY, []);
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((list) => list && typeof list.id === "string" && typeof list.title === "string" && Array.isArray(list.items))
      .map((list) => ({
        id: list.id,
        title: list.title.slice(0, MAX_TITLE),
        created_by: typeof list.created_by === "string" ? list.created_by : null,
        created_by_name: typeof list.created_by_name === "string" ? list.created_by_name : "",
        created_at: Number(list.created_at) || 0,
        updated_at: Number(list.updated_at) || Number(list.created_at) || 0,
        items: list.items
          .filter((item) => item && typeof item.id === "string" && typeof item.text === "string")
          .slice(0, MAX_ITEMS)
          .map((item) => ({
            id: item.id,
            text: item.text.slice(0, MAX_ITEM_TEXT),
            done: Boolean(item.done),
          })),
      }));
  };

  const persist = (lists) => {
    if (JSON.stringify(lists).length > MAX_STORE_CHARS) return false;
    api.store.set(STORE_KEY, lists);
    return true;
  };

  const sorted = (lists) => lists.sort((a, b) => b.updated_at - a.updated_at || b.created_at - a.created_at);
  const findList = (lists, id) => lists.find((list) => list.id === id);
  const touch = (list) => {
    list.updated_at = Date.now();
  };
  const canDeleteList = (list, user) => list.created_by === user.id || isModerator(user);

  api.get("/lists", (ctx) => {
    return ctx.json({
      lists: sorted(readLists()),
      viewer: viewerInfo(ctx.user),
      limits: { max_lists: MAX_LISTS, max_items: MAX_ITEMS, max_title: MAX_TITLE, max_item_text: MAX_ITEM_TEXT },
    });
  });

  api.post("/lists", async (ctx) => {
    const body = await ctx.body();
    const title = String(body?.title ?? "").trim();
    if (title.length < 2) return fail(ctx, 400, "Bitte einen Titel mit mindestens 2 Zeichen eingeben.");
    if (title.length > MAX_TITLE) return fail(ctx, 400, `Der Titel darf höchstens ${MAX_TITLE} Zeichen enthalten.`);
    const lists = readLists();
    if (lists.length >= MAX_LISTS) {
      return fail(ctx, 409, "Es gibt bereits zu viele Checklisten. Bitte zuerst eine alte Liste löschen.");
    }
    const items = [];
    if (Array.isArray(body?.items)) {
      for (const raw of body.items) {
        if (items.length >= MAX_ITEMS) break;
        const text = String(raw ?? "").trim();
        if (!text) continue;
        items.push({ id: crypto.randomUUID(), text: text.slice(0, MAX_ITEM_TEXT), done: false });
      }
    }
    const list = {
      id: crypto.randomUUID(),
      title,
      items,
      created_by: ctx.user.id,
      created_by_name: userName(ctx.user),
      created_at: Date.now(),
      updated_at: Date.now(),
    };
    lists.push(list);
    if (!persist(lists)) {
      return fail(ctx, 413, "Der Speicher der Checklisten ist voll. Bitte zuerst eine alte Liste löschen.");
    }
    api.changed();
    api.log("info", "checklist created", { id: list.id, by: ctx.user.username });
    return ctx.json({ ok: true, list }, 201);
  });

  api.patch("/lists/:id", async (ctx) => {
    const body = await ctx.body();
    const lists = readLists();
    const list = findList(lists, ctx.params.id);
    if (!list) return fail(ctx, 404, "Checkliste nicht gefunden.");
    const title = body?.title === undefined ? list.title : String(body.title ?? "").trim();
    if (title.length < 2) return fail(ctx, 400, "Bitte einen Titel mit mindestens 2 Zeichen eingeben.");
    if (title.length > MAX_TITLE) return fail(ctx, 400, `Der Titel darf höchstens ${MAX_TITLE} Zeichen enthalten.`);
    if (title !== list.title) {
      list.title = title;
      touch(list);
      if (!persist(lists)) return fail(ctx, 413, "Die Änderung konnte nicht gespeichert werden.");
      api.changed();
    }
    return ctx.json({ ok: true, list });
  });

  api.post("/lists/:id/items", async (ctx) => {
    const body = await ctx.body();
    const lists = readLists();
    const list = findList(lists, ctx.params.id);
    if (!list) return fail(ctx, 404, "Checkliste nicht gefunden.");
    const text = String(body?.text ?? "").trim();
    if (!text) return fail(ctx, 400, "Bitte einen Punkt eingeben.");
    if (text.length > MAX_ITEM_TEXT) return fail(ctx, 400, `Der Punkt darf höchstens ${MAX_ITEM_TEXT} Zeichen enthalten.`);
    if (list.items.length >= MAX_ITEMS) {
      return fail(ctx, 409, `Eine Checkliste kann höchstens ${MAX_ITEMS} Punkte enthalten.`);
    }
    const item = { id: crypto.randomUUID(), text, done: false };
    list.items.push(item);
    touch(list);
    if (!persist(lists)) return fail(ctx, 413, "Der Speicher der Checklisten ist voll. Bitte zuerst eine alte Liste löschen.");
    api.changed();
    return ctx.json({ ok: true, item, list }, 201);
  });

  api.patch("/lists/:id/items/:itemId", async (ctx) => {
    const body = await ctx.body();
    const lists = readLists();
    const list = findList(lists, ctx.params.id);
    if (!list) return fail(ctx, 404, "Checkliste nicht gefunden.");
    const item = list.items.find((entry) => entry.id === ctx.params.itemId);
    if (!item) return fail(ctx, 404, "Punkt nicht gefunden.");
    if (!body || (body.done === undefined && body.text === undefined)) {
      return fail(ctx, 400, "Keine Änderung angegeben.");
    }
    if (body.done !== undefined) item.done = Boolean(body.done);
    if (body.text !== undefined) {
      const text = String(body.text ?? "").trim();
      if (!text) return fail(ctx, 400, "Bitte einen Punkt eingeben.");
      if (text.length > MAX_ITEM_TEXT) return fail(ctx, 400, `Der Punkt darf höchstens ${MAX_ITEM_TEXT} Zeichen enthalten.`);
      item.text = text;
    }
    touch(list);
    if (!persist(lists)) return fail(ctx, 413, "Die Änderung konnte nicht gespeichert werden.");
    api.changed();
    return ctx.json({ ok: true, item, list });
  });

  api.del("/lists/:id/items/:itemId", (ctx) => {
    const lists = readLists();
    const list = findList(lists, ctx.params.id);
    if (!list) return fail(ctx, 404, "Checkliste nicht gefunden.");
    const index = list.items.findIndex((entry) => entry.id === ctx.params.itemId);
    if (index < 0) return fail(ctx, 404, "Punkt nicht gefunden.");
    list.items.splice(index, 1);
    touch(list);
    if (!persist(lists)) return fail(ctx, 413, "Die Änderung konnte nicht gespeichert werden.");
    api.changed();
    return ctx.json({ ok: true });
  });

  api.post("/lists/:id/reset", (ctx) => {
    const lists = readLists();
    const list = findList(lists, ctx.params.id);
    if (!list) return fail(ctx, 404, "Checkliste nicht gefunden.");
    for (const item of list.items) item.done = false;
    touch(list);
    if (!persist(lists)) return fail(ctx, 413, "Die Änderung konnte nicht gespeichert werden.");
    api.changed();
    api.log("info", "checklist reset", { id: list.id, by: ctx.user.username });
    return ctx.json({ ok: true, list });
  });

  api.del("/lists/:id", (ctx) => {
    const lists = readLists();
    const list = findList(lists, ctx.params.id);
    if (!list) return fail(ctx, 404, "Checkliste nicht gefunden.");
    if (!canDeleteList(list, ctx.user)) {
      return fail(ctx, 403, "Nur die erstellende Person oder das TEC-Team darf diese Liste löschen.");
    }
    const next = lists.filter((entry) => entry.id !== list.id);
    if (!persist(next)) return fail(ctx, 413, "Die Änderung konnte nicht gespeichert werden.");
    api.changed();
    api.log("info", "checklist deleted", { id: list.id, by: ctx.user.username });
    return ctx.json({ ok: true });
  });
}
