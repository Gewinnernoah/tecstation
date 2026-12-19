const STORE_KEY = "entries";
const MAX_ENTRIES = 500;
const MAX_USER_ID = 100;
const MAX_NAME = 120;
const MAX_TITLE = 80;
const MAX_NOTE = 240;
const MAX_STORE_CHARS = 230000;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const ID_PATTERN = /^[A-Za-z0-9._:-]+$/;

export default function activate(api) {
  const fail = (ctx, status, error) => ctx.json({ error }, status);
  const userName = (user) => user?.display_name || user?.username || "Unbekannt";
  const isManager = (user) => ["admin", "staff"].includes(String(user?.role || ""));
  const requireManager = (ctx) =>
    isManager(ctx.user) ? null : fail(ctx, 403, "Nur das TEC-Team oder die Administration darf den Dienstplan bearbeiten.");
  const viewerInfo = (user) => ({
    id: user.id,
    username: user.username,
    display_name: userName(user),
    role: user.role,
    can_manage: isManager(user),
  });

  const isValidDate = (value) => {
    if (!DATE_PATTERN.test(value)) return false;
    const [year, month, day] = value.split("-").map(Number);
    if (year < 2000 || year > 2100) return false;
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  };

  const readEntries = () => {
    const raw = api.store.get(STORE_KEY, []);
    if (!Array.isArray(raw)) return [];
    return raw
      .filter(
        (entry) =>
          entry &&
          typeof entry.id === "string" &&
          typeof entry.date === "string" &&
          isValidDate(entry.date) &&
          typeof entry.start === "string" &&
          TIME_PATTERN.test(entry.start) &&
          typeof entry.end === "string" &&
          TIME_PATTERN.test(entry.end) &&
          entry.end > entry.start &&
          typeof entry.user_id === "string" &&
          entry.user_id
      )
      .map((entry) => {
        const userId = entry.user_id.slice(0, MAX_USER_ID);
        const substituteCandidate =
          typeof entry.substitute_user_id === "string" ? entry.substitute_user_id.slice(0, MAX_USER_ID) : "";
        const substituteId = substituteCandidate && substituteCandidate !== userId ? substituteCandidate : null;
        return {
          id: entry.id,
          date: entry.date,
          start: entry.start,
          end: entry.end,
          title: String(entry.title || "Dienst").slice(0, MAX_TITLE) || "Dienst",
          user_id: userId,
          user_name: String(entry.user_name || "").slice(0, MAX_NAME) || "Unbekannt",
          note: String(entry.note || "").slice(0, MAX_NOTE),
          substitute_user_id: substituteId,
          substitute_name:
            substituteId && entry.substitute_name ? String(entry.substitute_name).slice(0, MAX_NAME) : null,
          substitute_note: substituteId ? String(entry.substitute_note || "").slice(0, MAX_NOTE) : "",
          substitute_set_by:
            substituteId && typeof entry.substitute_set_by === "string" ? entry.substitute_set_by : null,
          substitute_set_by_name:
            substituteId && entry.substitute_set_by_name
              ? String(entry.substitute_set_by_name).slice(0, MAX_NAME)
              : null,
          substitute_set_at:
            substituteId && entry.substitute_set_at ? Number(entry.substitute_set_at) || null : null,
          created_by: typeof entry.created_by === "string" ? entry.created_by : null,
          created_by_name: String(entry.created_by_name || "").slice(0, MAX_NAME),
          created_at: Number(entry.created_at) || 0,
        };
      });
  };

  const persist = (entries) => {
    if (JSON.stringify(entries).length > MAX_STORE_CHARS) return false;
    api.store.set(STORE_KEY, entries);
    return true;
  };

  const formatDate = (date) => {
    const parts = String(date || "").split("-");
    return parts.length === 3 ? `${parts[2]}.${parts[1]}.${parts[0]}` : String(date || "");
  };

  const compareChronological = (a, b) =>
    a.date.localeCompare(b.date) ||
    a.start.localeCompare(b.start) ||
    a.end.localeCompare(b.end) ||
    a.created_at - b.created_at;

  const sortEntries = (entries) =>
    entries.sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.start.localeCompare(b.start) ||
        a.end.localeCompare(b.end) ||
        a.title.localeCompare(b.title) ||
        a.created_at - b.created_at
    );

  const removeOldest = (entries) => {
    const oldest = [...entries].sort(compareChronological)[0];
    return oldest ? entries.filter((entry) => entry.id !== oldest.id) : null;
  };

  api.get("/entries", (ctx) => {
    return ctx.json({
      entries: sortEntries(readEntries()),
      viewer: viewerInfo(ctx.user),
      limits: { max_entries: MAX_ENTRIES, max_title: MAX_TITLE, max_note: MAX_NOTE },
    });
  });

  api.post("/entries", async (ctx) => {
    const denied = requireManager(ctx);
    if (denied) return denied;
    const body = await ctx.body();

    const date = String(body?.date ?? "").trim();
    if (!isValidDate(date)) return fail(ctx, 400, "Bitte ein gültiges Datum im Format JJJJ-MM-TT eingeben.");

    const start = String(body?.start ?? "").trim();
    if (!TIME_PATTERN.test(start)) return fail(ctx, 400, "Bitte einen Beginn im Format HH:MM eingeben.");
    const end = String(body?.end ?? "").trim();
    if (!TIME_PATTERN.test(end)) return fail(ctx, 400, "Bitte ein Ende im Format HH:MM eingeben.");
    if (end <= start) return fail(ctx, 400, "Das Ende muss nach dem Beginn liegen.");

    const title = String(body?.title ?? "").trim() || "Dienst";
    if (title.length > MAX_TITLE) return fail(ctx, 400, `Die Bezeichnung darf höchstens ${MAX_TITLE} Zeichen enthalten.`);

    const userId = String(body?.user_id ?? "").trim();
    if (!userId) return fail(ctx, 400, "Bitte eine Person auswählen.");
    if (userId.length > MAX_USER_ID || !ID_PATTERN.test(userId)) {
      return fail(ctx, 400, "Die Personen-Kennung ist ungültig.");
    }
    const userLabel = String(body?.user_name ?? "").trim();
    if (!userLabel) return fail(ctx, 400, "Bitte einen Namen für die eingeteilte Person übergeben.");
    if (userLabel.length > MAX_NAME) return fail(ctx, 400, `Der Name darf höchstens ${MAX_NAME} Zeichen enthalten.`);

    const note = String(body?.note ?? "").trim();
    if (note.length > MAX_NOTE) return fail(ctx, 400, `Die Notiz darf höchstens ${MAX_NOTE} Zeichen enthalten.`);

    let entries = readEntries();
    while (entries.length >= MAX_ENTRIES) {
      const next = removeOldest(entries);
      if (!next) break;
      entries = next;
    }

    const entry = {
      id: crypto.randomUUID(),
      date,
      start,
      end,
      title,
      user_id: userId,
      user_name: userLabel,
      note,
      substitute_user_id: null,
      substitute_name: null,
      substitute_note: "",
      substitute_set_by: null,
      substitute_set_by_name: null,
      substitute_set_at: null,
      created_by: ctx.user.id,
      created_by_name: userName(ctx.user),
      created_at: Date.now(),
    };
    entries.push(entry);
    while (!persist(entries)) {
      const oldest = [...entries].filter((candidate) => candidate.id !== entry.id).sort(compareChronological)[0];
      if (!oldest) {
        return fail(ctx, 413, "Der Dienstplan-Speicher ist voll. Bitte zuerst alte Dienste löschen.");
      }
      entries = entries.filter((candidate) => candidate.id !== oldest.id);
    }
    api.changed();
    api.log("info", "duty entry created", { id: entry.id, date: entry.date, user_id: entry.user_id, by: ctx.user.username });
    return ctx.json({ ok: true, entry }, 201);
  });

  api.post("/entries/:id/substitute", async (ctx) => {
    const denied = requireManager(ctx);
    if (denied) return denied;
    const entries = readEntries();
    const entry = entries.find((candidate) => candidate.id === ctx.params.id);
    if (!entry) return fail(ctx, 404, "Dienst nicht gefunden.");
    const body = await ctx.body();

    const substituteId = String(body?.substitute_user_id ?? "").trim();
    if (!substituteId) return fail(ctx, 400, "Bitte eine Vertretung auswählen.");
    if (substituteId.length > MAX_USER_ID || !ID_PATTERN.test(substituteId)) {
      return fail(ctx, 400, "Die Kennung der Vertretung ist ungültig.");
    }
    if (substituteId === entry.user_id) {
      return fail(ctx, 400, "Die Vertretung muss eine andere Person sein.");
    }
    const substituteName = String(body?.substitute_name ?? "").trim();
    if (!substituteName) return fail(ctx, 400, "Bitte einen Namen für die Vertretung übergeben.");
    if (substituteName.length > MAX_NAME) {
      return fail(ctx, 400, `Der Name der Vertretung darf höchstens ${MAX_NAME} Zeichen enthalten.`);
    }
    const note = String(body?.note ?? "").trim();
    if (note.length > MAX_NOTE) return fail(ctx, 400, `Der Grund darf höchstens ${MAX_NOTE} Zeichen enthalten.`);

    const previousSubstituteId = entry.substitute_user_id || null;
    entry.substitute_user_id = substituteId;
    entry.substitute_name = substituteName;
    entry.substitute_note = note;
    entry.substitute_set_by = ctx.user.id;
    entry.substitute_set_by_name = userName(ctx.user);
    entry.substitute_set_at = Date.now();
    if (!persist(entries)) return fail(ctx, 413, "Die Änderung konnte nicht gespeichert werden.");
    api.changed();
    api.log("info", "duty substitute set", {
      id: entry.id,
      substitute_user_id: substituteId,
      by: ctx.user.username,
    });
    if (previousSubstituteId !== substituteId && typeof api.notify === "function") {
      if (previousSubstituteId) {
        api.notify({
          userId: previousSubstituteId,
          kind: "duty.substitute",
          title: "Vertretung im TEC-Dienstplan entfallen",
          body: `${entry.title} am ${formatDate(entry.date)}, ${entry.start}–${entry.end} · Du bist nicht mehr als Vertretung eingetragen.`,
          link: "/plugins/duty-roster",
          level: "info",
        });
      }
      const reason = note ? ` · Grund: ${note}` : "";
      api.notify({
        userId: substituteId,
        kind: "duty.substitute",
        title: "Neue Vertretung im TEC-Dienstplan",
        body: `${entry.title} am ${formatDate(entry.date)}, ${entry.start}–${entry.end} · Vertretung für ${entry.user_name}${reason}`,
        link: "/plugins/duty-roster",
        level: "info",
      });
    }
    return ctx.json({ ok: true, entry });
  });

  api.del("/entries/:id/substitute", (ctx) => {
    const denied = requireManager(ctx);
    if (denied) return denied;
    const entries = readEntries();
    const entry = entries.find((candidate) => candidate.id === ctx.params.id);
    if (!entry) return fail(ctx, 404, "Dienst nicht gefunden.");
    if (!entry.substitute_user_id) return fail(ctx, 404, "Für diesen Dienst ist keine Vertretung eingetragen.");
    const previousSubstituteId = entry.substitute_user_id;
    entry.substitute_user_id = null;
    entry.substitute_name = null;
    entry.substitute_note = "";
    entry.substitute_set_by = null;
    entry.substitute_set_by_name = null;
    entry.substitute_set_at = null;
    if (!persist(entries)) return fail(ctx, 413, "Die Änderung konnte nicht gespeichert werden.");
    api.changed();
    api.log("info", "duty substitute removed", { id: entry.id, by: ctx.user.username });
    if (typeof api.notify === "function") {
      api.notify({
        userId: previousSubstituteId,
        kind: "duty.substitute",
        title: "Vertretung im TEC-Dienstplan entfallen",
        body: `${entry.title} am ${formatDate(entry.date)}, ${entry.start}–${entry.end} · Du bist nicht mehr als Vertretung eingetragen.`,
        link: "/plugins/duty-roster",
        level: "info",
      });
    }
    return ctx.json({ ok: true, entry });
  });

  api.del("/entries/:id", (ctx) => {
    const denied = requireManager(ctx);
    if (denied) return denied;
    const entries = readEntries();
    const entry = entries.find((candidate) => candidate.id === ctx.params.id);
    if (!entry) return fail(ctx, 404, "Dienst nicht gefunden.");
    const next = entries.filter((candidate) => candidate.id !== entry.id);
    if (!persist(next)) return fail(ctx, 413, "Die Änderung konnte nicht gespeichert werden.");
    api.changed();
    api.log("info", "duty entry deleted", { id: entry.id, date: entry.date, by: ctx.user.username });
    return ctx.json({ ok: true });
  });
}
