import { can, q } from "./db";
import { canSeeTicket } from "./ticket-scope";

/**
 * Uploads are addressed through stable `/files/uploads/...` URLs. A valid
 * session alone is not enough: the referenced record decides who may read it.
 * Only the two public file areas are served at all; the database, backups,
 * logs and vault key stay outside the file route.
 */
export function normalizeStoredFile(rel: string): string | null {
  const cleaned = String(rel || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!cleaned || cleaned.includes("\0")) return null;
  const parts = cleaned.split("/");
  if (parts.some((part) => part === ".." || part === ".")) return null;
  if (!cleaned.startsWith("uploads/") && !cleaned.startsWith("signatures/")) return null;
  return cleaned;
}

function attachmentAccess(file: string, user: any): boolean {
  const attachment = q<any>("SELECT * FROM attachments WHERE file = ? LIMIT 1").get(file);
  if (!attachment) return false;
  const type = String(attachment.entity_type || "");
  const id = String(attachment.entity_id || "");

  if (type === "ticket") {
    const ticket = q<any>("SELECT created_by, assigned_to FROM tickets WHERE id = ?").get(id);
    return canSeeTicket(user, ticket, can(user, "tickets.view_all"));
  }
  if (type === "repair") {
    return can(user, "inventory.manage") || attachment.uploaded_by === user.id;
  }
  if (type === "event") {
    return can(user, "events.view");
  }
  if (type === "event_task") {
    if (!can(user, "events.view")) return false;
    return Boolean(
      q<any>(
        "SELECT 1 AS ok FROM event_tasks t JOIN events e ON e.id = t.event_id WHERE t.id = ?"
      ).get(id)
    );
  }
  if (type === "task") {
    const task = q<any>("SELECT project_id FROM tasks WHERE id = ? AND archived = 0").get(id);
    if (!task) return false;
    const project = q<any>("SELECT owner_id, visibility, status FROM task_projects WHERE id = ?").get(task.project_id);
    if (!project || project.status === "archived") return false;
    if (can(user, "tasks.manage") || project.owner_id === user.id) return true;
    const member = q<any>("SELECT 1 AS ok FROM task_members WHERE project_id = ? AND user_id = ?").get(
      project.id,
      user.id
    );
    return Boolean(member) || project.visibility === "public";
  }
  if (type === "item") return can(user, "inventory.view");
  if (type === "room") return can(user, "monitoring.view");
  return false;
}

export function canAccessStoredFile(user: any, rel: string): boolean {
  if (!user) return false;
  const file = normalizeStoredFile(rel);
  if (!file) return false;

  if (file.startsWith("signatures/")) {
    const loan = q<any>(
      "SELECT teacher_id FROM loans WHERE signature_issue = ? OR signature_return = ? LIMIT 1"
    ).get(file, file);
    if (!loan) return false;
    return (
      loan.teacher_id === user.id ||
      can(user, "lending.process") ||
      can(user, "lending.return") ||
      can(user, "lending.view_all")
    );
  }

  if (file.startsWith("uploads/plan/") || file.startsWith("uploads/rooms/")) {
    return can(user, "monitoring.view");
  }
  if (file.startsWith("uploads/items/")) {
    return can(user, "inventory.view");
  }
  if (file.startsWith("uploads/prints/")) {
    const job = q<any>("SELECT teacher_id FROM print_jobs WHERE file = ? LIMIT 1").get(file);
    if (job) return job.teacher_id === user.id || can(user, "prints.manage");
    return attachmentAccess(file, user);
  }
  if (file.startsWith("uploads/events/")) {
    if (attachmentAccess(file, user)) return true;
    if (!can(user, "events.view")) return false;
    return Boolean(q<any>("SELECT 1 AS ok FROM event_logs WHERE photo = ? LIMIT 1").get(file));
  }
  if (
    file.startsWith("uploads/tickets/") ||
    file.startsWith("uploads/repairs/") ||
    file.startsWith("uploads/tasks/")
  ) {
    return attachmentAccess(file, user);
  }

  // Unknown upload areas are not public just because a session exists.
  return false;
}
