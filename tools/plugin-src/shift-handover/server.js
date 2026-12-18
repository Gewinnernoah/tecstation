const STORE_KEY = "notes";
const MAX_NOTES = 180;
const MAX_TEXT = 1000;
const MAX_STORE_CHARS = 240000;

export default function activate(api) {
  const fail = (ctx, status, error) => ctx.json({ error }, status);
  const userName = (user) => user?.display_name || user?.username || "Unbekannt";
  const isModerator = (user) => ["admin", "staff"].includes(String(user?.role || ""));

  const readNotes = () => {
    const raw = api.store.get(STORE_KEY, []);
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((note) => note && typeof note.id === "string" && typeof note.text === "string")
      .map((note) => ({
        id: note.id,
        text: note.text.slice(0, MAX_TEXT),
        important: Boolean(note.important),
        done: Boolean(note.done),
        created_by: typeof note.created_by === "string" ? note.created_by : null,
        created_by_name: typeof note.created_by_name === "string" ? note.created_by_name : "",
        created_at: Number(note.created_at) || 0,
        done_by: typeof note.done_by === "string" ? note.done_by : null,
        done_by_name: typeof note.done_by_name === "string" ? note.done_by_name : null,
        done_at: note.done_at ? Number(note.done_at) || null : null,
      }));
  };

  const persist = (notes) => {
    if (JSON.stringify(notes).length > MAX_STORE_CHARS) return false;
    api.store.set(STORE_KEY, notes);
    return true;
  };

  const sortNotes = (notes) =>
    notes.sort(
      (a, b) =>
        Number(a.done) - Number(b.done) ||
        Number(b.important) - Number(a.important) ||
        Number(b.created_at) - Number(a.created_at)
    );

  const viewerInfo = (user) => ({
    id: user.id,
    username: user.username,
    display_name: userName(user),
    role: user.role,
    can_clear: isModerator(user),
  });

  api.get("/notes", (ctx) => {
    const notes = sortNotes(readNotes());
    const open = notes.filter((note) => !note.done);
    return ctx.json({
      notes,
      viewer: viewerInfo(ctx.user),
      stats: {
        open: open.length,
        important: open.filter((note) => note.important).length,
        done: notes.length - open.length,
      },
      limits: { max_notes: MAX_NOTES, max_text: MAX_TEXT },
    });
  });

  api.post("/notes", async (ctx) => {
    const body = await ctx.body();
    const text = String(body?.text ?? "").trim();
    if (!text) return fail(ctx, 400, "Bitte einen Text eingeben.");
    if (text.length > MAX_TEXT) return fail(ctx, 400, `Der Text darf höchstens ${MAX_TEXT} Zeichen enthalten.`);

    let notes = readNotes();
    if (notes.length >= MAX_NOTES) {
      const oldestDone = [...notes].filter((note) => note.done).sort((a, b) => a.created_at - b.created_at)[0];
      if (!oldestDone) {
        return fail(ctx, 409, "Das Übergabebuch ist voll. Bitte zuerst erledigte Notizen löschen.");
      }
      notes = notes.filter((note) => note.id !== oldestDone.id);
    }

    const note = {
      id: crypto.randomUUID(),
      text,
      important: Boolean(body?.important),
      done: false,
      created_by: ctx.user.id,
      created_by_name: userName(ctx.user),
      created_at: Date.now(),
      done_by: null,
      done_by_name: null,
      done_at: null,
    };
    notes.unshift(note);
    while (!persist(notes)) {
      const oldestDone = notes
        .filter((entry) => entry.done && entry.id !== note.id)
        .sort((a, b) => a.created_at - b.created_at)[0];
      if (!oldestDone) {
        return fail(ctx, 413, "Die Notiz ist zu lang für das Übergabebuch. Bitte einen kürzeren Text verwenden.");
      }
      notes = notes.filter((entry) => entry.id !== oldestDone.id);
    }
    api.changed();
    api.log("info", "handover note created", { id: note.id, by: ctx.user.username });
    return ctx.json({ ok: true, note }, 201);
  });

  api.patch("/notes/:id", async (ctx) => {
    const body = await ctx.body();
    const notes = readNotes();
    const note = notes.find((entry) => entry.id === ctx.params.id);
    if (!note) return fail(ctx, 404, "Notiz nicht gefunden.");
    if (!body || (body.done === undefined && body.important === undefined)) {
      return fail(ctx, 400, "Keine Änderung angegeben.");
    }
    if (body.done !== undefined) {
      const done = Boolean(body.done);
      note.done = done;
      note.done_by = done ? ctx.user.id : null;
      note.done_by_name = done ? userName(ctx.user) : null;
      note.done_at = done ? Date.now() : null;
    }
    if (body.important !== undefined) {
      note.important = Boolean(body.important);
    }
    if (!persist(notes)) return fail(ctx, 413, "Die Änderung konnte nicht gespeichert werden.");
    api.changed();
    return ctx.json({ ok: true, note });
  });

  api.del("/notes/:id", (ctx) => {
    const notes = readNotes();
    const note = notes.find((entry) => entry.id === ctx.params.id);
    if (!note) return fail(ctx, 404, "Notiz nicht gefunden.");
    if (note.created_by !== ctx.user.id && !isModerator(ctx.user)) {
      return fail(ctx, 403, "Nur die Autorin, der Autor oder das TEC-Team darf diese Notiz löschen.");
    }
    const next = notes.filter((entry) => entry.id !== note.id);
    if (!persist(next)) return fail(ctx, 413, "Die Änderung konnte nicht gespeichert werden.");
    api.changed();
    api.log("info", "handover note deleted", { id: note.id, by: ctx.user.username });
    return ctx.json({ ok: true });
  });

  api.post("/notes/clear-done", (ctx) => {
    if (!isModerator(ctx.user)) {
      return fail(ctx, 403, "Nur das TEC-Team oder die Administration darf erledigte Notizen löschen.");
    }
    const notes = readNotes();
    const next = notes.filter((note) => !note.done);
    const removed = notes.length - next.length;
    if (!persist(next)) return fail(ctx, 413, "Die Änderung konnte nicht gespeichert werden.");
    if (removed) {
      api.changed();
      api.log("info", "handover notes cleared", { removed, by: ctx.user.username });
    }
    return ctx.json({ ok: true, removed });
  });
}
