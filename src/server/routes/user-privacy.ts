// User privacy routes: personal-data export and account erasure.
// Imported by src/server/index.ts.
import { audit, q, requirePerm } from "../db";
import { bad, GET, POST } from "../http";
import { assertCanManageAccount } from "../account-policy";
import { log } from "../logger";
import { changed } from "../realtime";
import { buildPersonalDataExport, eraseUserAccount } from "../user-privacy";

function adminCount() {
  return q<{ c: number }>("SELECT count(*) AS c FROM users WHERE role = 'admin' AND active = 1").get()?.c || 0;
}

GET(
  "/api/admin/users/:id/personal-data",
  async (ctx) => {
    requirePerm(ctx.user, "users.manage");
    const target = q<any>("SELECT * FROM users WHERE id = ?").get(ctx.params.id);
    if (!target) throw bad("Benutzer nicht gefunden.", 404, "NOT_FOUND");
    assertCanManageAccount(ctx.user, target);
    const data = buildPersonalDataExport(target.id);
    audit(ctx.user.id, "user.personal_data_exported", "user", target.id, { format: "json" }, ctx.ip);
    return ctx.json(data, 200, { "cache-control": "no-store" });
  },
  { permission: "users.manage" },
);

POST(
  "/api/admin/users/:id/erase",
  async (ctx) => {
    requirePerm(ctx.user, "users.manage");
    const target = q<any>("SELECT * FROM users WHERE id = ?").get(ctx.params.id);
    if (!target) throw bad("Benutzer nicht gefunden.", 404, "NOT_FOUND");
    assertCanManageAccount(ctx.user, target);
    if (ctx.user.id === target.id) {
      throw bad("Sie können Ihr eigenes Konto nicht anonymisieren oder löschen.", 403, "SELF_ERASE");
    }

    const body = await ctx.body();
    const mode = String(body?.mode || "").trim();
    if (mode !== "anonymize" && mode !== "delete") {
      throw bad("Bitte den Modus „anonymize“ oder „delete“ angeben.", 400, "INVALID_MODE");
    }
    const confirmation = String(body?.confirmation ?? "").trim();
    if (!confirmation || confirmation !== String(target.username || "")) {
      throw bad("Bitte zur Bestätigung den Benutzernamen exakt eingeben.", 400, "CONFIRMATION_MISMATCH");
    }
    if (target.anonymized_at) {
      throw bad("Dieses Konto ist bereits anonymisiert.", 409, "ALREADY_ANONYMIZED");
    }
    if (target.role === "admin" && target.active && adminCount() <= 1) {
      throw bad("Mindestens ein aktiver Administrator muss erhalten bleiben.", 409, "LAST_ADMIN");
    }

    const result = eraseUserAccount(target, mode);
    audit(
      ctx.user.id,
      mode === "anonymize" ? "user.anonymized" : "user.deleted",
      "user",
      target.id,
      mode === "anonymize"
        ? { mode, anonymized: true, history: result.history }
        : { mode, deleted: true },
      ctx.ip,
    );
    log("info", mode === "anonymize" ? "user anonymized" : "user deleted", {
      by: ctx.user.username,
      target: target.id,
    });
    changed("users");
    return ctx.json(result);
  },
  { permission: "users.manage" },
);
