import { audit, now, q, requirePerm, uid } from "../../db";
import { bad, GET, PATCH, POST, DEL } from "../../http";
import { changed } from "../../realtime";
import { intParam } from "../../domain";

GET(
  "/api/filaments",
  async (ctx) => {
    requirePerm(ctx.user, "prints.request");
    const filaments = q<any>("SELECT * FROM filaments ORDER BY active DESC, material, color").all();
    const transactions = q<any>(
      `SELECT ft.*, f.name AS filament_name, f.material, f.color, f.color_hex, p.code AS job_code
       FROM filament_transactions ft LEFT JOIN filaments f ON f.id = ft.filament_id
       LEFT JOIN print_jobs p ON p.id = ft.job_id ORDER BY ft.created_at DESC LIMIT 60`
    ).all();
    return ctx.json({ filaments: filaments.map((f) => ({ ...f, low: f.remaining_g <= f.low_g })), transactions });
  },
  { permission: "prints.request" }
);

POST(
  "/api/filaments",
  async (ctx) => {
    requirePerm(ctx.user, "prints.configure");
    const b = await ctx.body();
    if (!String(b.name || "").trim() || !String(b.color || "").trim()) throw bad("Name und Farbe sind erforderlich.", 400);
    const spoolG = intParam(b.spool_g, 1000, 50, 10000);
    const remainingRaw = Number(b.remaining_g ?? b.spool_g ?? 1000);
    const remainingG = Number.isFinite(remainingRaw) ? Math.max(0, Math.min(spoolG, remainingRaw)) : spoolG;
    const id = uid();
    q(
      "INSERT INTO filaments (id, name, material, color, color_hex, brand, spool_g, remaining_g, low_g, price_cents, active, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?)"
    ).run(
      id,
      String(b.name).trim(),
      String(b.material || "PLA").toUpperCase(),
      String(b.color).trim(),
      String(b.color_hex || "#888888"),
      String(b.brand || "").trim() || null,
      spoolG,
      remainingG,
      intParam(b.low_g, 150, 0, 10000),
      intParam(b.price_cents, 2000, 0, 1000000),
      now()
    );
    audit(ctx.user.id, "filament.created", "filament", id, { name: b.name, color: b.color }, ctx.ip);
    return ctx.json({ ok: true, id }, 201);
  },
  { permission: "prints.configure" }
);

PATCH(
  "/api/filaments/:id",
  async (ctx) => {
    requirePerm(ctx.user, "prints.configure");
    const f = q<any>("SELECT * FROM filaments WHERE id = ?").get(ctx.params.id);
    if (!f) throw bad("Filament nicht gefunden.", 404);
    const b = await ctx.body();
    const spoolG = b.spool_g === undefined ? f.spool_g : intParam(b.spool_g, f.spool_g, 50, 10000);
    const remainingRaw = b.remaining_g === undefined ? Number(f.remaining_g) : Number(b.remaining_g);
    const remainingG = Number.isFinite(remainingRaw) ? Math.max(0, Math.min(spoolG, remainingRaw)) : Number(f.remaining_g) || 0;
    q(
      "UPDATE filaments SET name=?, material=?, color=?, color_hex=?, brand=?, spool_g=?, remaining_g=?, low_g=?, price_cents=?, active=? WHERE id=?"
    ).run(
      b.name ?? f.name,
      b.material ?? f.material,
      b.color ?? f.color,
      b.color_hex ?? f.color_hex,
      b.brand ?? f.brand,
      spoolG,
      remainingG,
      b.low_g === undefined ? f.low_g : intParam(b.low_g, f.low_g, 0, 10000),
      b.price_cents === undefined ? f.price_cents : intParam(b.price_cents, f.price_cents, 0, 1000000),
      b.active === undefined ? f.active : b.active ? 1 : 0,
      f.id
    );
    audit(ctx.user.id, "filament.updated", "filament", f.id, b, ctx.ip);
    return ctx.json({ ok: true });
  },
  { permission: "prints.configure" }
);

POST(
  "/api/filaments/:id/refill",
  async (ctx) => {
    requirePerm(ctx.user, "prints.configure");
    const f = q<any>("SELECT * FROM filaments WHERE id = ?").get(ctx.params.id);
    if (!f) throw bad("Filament nicht gefunden.", 404);
    const b = await ctx.body();
    const requested = Number(b.grams);
    const add = Number.isFinite(requested) && requested > 0 ? requested : Number(f.spool_g) || 1000;
    const remaining = Math.min(f.spool_g, Number(f.remaining_g) + add);
    const added = Math.max(0, Math.round((remaining - Number(f.remaining_g)) * 10) / 10);
    q("UPDATE filaments SET remaining_g = ? WHERE id = ?").run(remaining, f.id);
    if (added > 0) {
      q(
        "INSERT INTO filament_transactions (id, filament_id, job_id, grams, kind, user_id, note, created_at) VALUES (?,?,NULL,?,?,?,?,?)"
      ).run(uid(), f.id, added, "refill", ctx.user.id, String(b.note || "Nachgefüllt").trim(), now());
    }
    audit(ctx.user.id, "filament.refilled", "filament", f.id, { grams: add, remaining }, ctx.ip);
    changed("filaments");
    return ctx.json({ ok: true, remaining_g: remaining, added });
  },
  { permission: "prints.configure" }
);

DEL(
  "/api/filaments/:id",
  async (ctx) => {
    requirePerm(ctx.user, "prints.configure");
    q("UPDATE filaments SET active = 0 WHERE id = ?").run(ctx.params.id);
    return ctx.json({ ok: true });
  },
  { permission: "prints.configure" }
);
