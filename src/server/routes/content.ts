import { audit, can, getSetting, notify, notifyStaff, now, parseJson, q, requirePerm, uid } from "../db";
import { bad, csvResponse, GET, PATCH, POST, DEL } from "../http";
import { changed } from "../realtime";
import { assertFreshUpdate } from "../concurrency";
import { checkAvailability, intParam, parseTs, userById, userName } from "../domain";

function slugify(title: string) {
  return String(title)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || `article-${Date.now()}`;
}

/* ------------------------------------------------------------- knowledge base */

GET("/api/kb", async (ctx) => {
  const term = String(ctx.query.get("q") || "").trim().toLowerCase();
  const category = ctx.query.get("category");
  const itemCategory = ctx.query.get("item_category");
  const where: string[] = [];
  const args: any[] = [];
  if (!can(ctx.user, "kb.manage")) where.push("published = 1");
  if (category) {
    where.push("category = ?");
    args.push(category);
  }
  if (itemCategory) {
    where.push("(item_category = ? OR item_category IS NULL)");
    args.push(itemCategory);
  }
  if (term) {
    where.push("(lower(title) LIKE ? OR lower(body) LIKE ? OR lower(coalesce(tags,'')) LIKE ?)");
    args.push(`%${term}%`, `%${term}%`, `%${term}%`);
  }
  const articles = q<any>(
    `SELECT id, title, slug, category, tags, item_category, video_url, published, updated_at, views,
            substr(replace(replace(body, '#', ''), char(10), ' '), 1, 220) AS excerpt
     FROM knowledge_articles ${where.length ? "WHERE " + where.join(" AND ") : ""}
     ORDER BY category, title`
  ).all(...args);
  const categories = q<any>("SELECT category, count(*) AS c FROM knowledge_articles WHERE published = 1 GROUP BY category ORDER BY category").all();
  return ctx.json({ articles, categories });
});

GET("/api/kb/categories", async () => {
  return Response.json({ categories: q<any>("SELECT category, count(*) AS c FROM knowledge_articles WHERE published = 1 GROUP BY category ORDER BY category").all() });
});

GET("/api/kb/:slug", async (ctx) => {
  const article = q<any>("SELECT * FROM knowledge_articles WHERE slug = ? OR id = ?").get(ctx.params.slug, ctx.params.slug);
  if (!article) throw bad("Artikel nicht gefunden.", 404);
  if (!article.published && !can(ctx.user, "kb.manage")) throw bad("Artikel nicht gefunden.", 404);
  q("UPDATE knowledge_articles SET views = views + 1 WHERE id = ?").run(article.id);
  const related = q<any>(
    "SELECT id, title, slug, category FROM knowledge_articles WHERE published = 1 AND category = ? AND id != ? LIMIT 5"
  ).all(article.category, article.id);
  return ctx.json({ article: { ...article, updated_by_name: userName(article.author_id) }, related });
});

POST("/api/kb", async (ctx) => {
  requirePerm(ctx.user, "kb.manage");
  const b = await ctx.body();
  const title = String(b.title || "").trim();
  const body = String(b.body || "").trim();
  if (title.length < 4) throw bad("Der Titel muss mindestens 4 Zeichen lang sein.", 400);
  if (body.length < 20) throw bad("Der Artikeltext ist zu kurz.", 400);
  let slug = String(b.slug || slugify(title));
  if (q<any>("SELECT id FROM knowledge_articles WHERE slug = ?").get(slug)) slug = `${slug}-${Date.now().toString().slice(-4)}`;
  const id = uid();
  q(
    `INSERT INTO knowledge_articles (id, title, slug, category, body, video_url, tags, item_category, published, author_id, created_at, updated_at, views)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0)`
  ).run(
    id,
    title,
    slug,
    String(b.category || "General"),
    body,
    String(b.video_url || "") || null,
    String(b.tags || "") || null,
    String(b.item_category || "") || null,
    b.published === false ? 0 : 1,
    ctx.user.id,
    now(),
    now()
  );
  audit(ctx.user.id, "kb.created", "article", id, { title }, ctx.ip);
  changed("kb");
  return ctx.json({ ok: true, id, slug }, 201);
}, { permission: "kb.manage" });

PATCH("/api/kb/:id", async (ctx) => {
  requirePerm(ctx.user, "kb.manage");
  const article = q<any>("SELECT * FROM knowledge_articles WHERE id = ?").get(ctx.params.id);
  if (!article) throw bad("Artikel nicht gefunden.", 404);
  const b = await ctx.body();
  assertFreshUpdate(b, article.updated_at, "Der Hilfeartikel");
  q(
    `UPDATE knowledge_articles SET title=?, slug=?, category=?, body=?, video_url=?, tags=?, item_category=?, published=?, updated_at=? WHERE id=?`
  ).run(
    b.title ?? article.title,
    b.slug ?? article.slug,
    b.category ?? article.category,
    b.body ?? article.body,
    b.video_url === undefined ? article.video_url : String(b.video_url || "") || null,
    b.tags ?? article.tags,
    b.item_category === undefined ? article.item_category : String(b.item_category || "") || null,
    b.published === undefined ? article.published : b.published ? 1 : 0,
    now(),
    article.id
  );
  audit(ctx.user.id, "kb.updated", "article", article.id, b, ctx.ip);
  changed("kb");
  return ctx.json({ ok: true });
}, { permission: "kb.manage" });

DEL("/api/kb/:id", async (ctx) => {
  requirePerm(ctx.user, "kb.manage");
  q("DELETE FROM knowledge_articles WHERE id = ?").run(ctx.params.id);
  audit(ctx.user.id, "kb.deleted", "article", ctx.params.id, {}, ctx.ip);
  changed("kb");
  return ctx.json({ ok: true });
}, { permission: "kb.manage" });
