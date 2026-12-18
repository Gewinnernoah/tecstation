import { notify, now, q } from "../db";

export function taskReminders() {
  const ts = now();
  const open = q<any>(
    `SELECT t.id, t.title, t.due_at, t.assignee_id FROM tasks t
     WHERE t.archived = 0 AND t.status != 'done' AND t.due_at IS NOT NULL AND t.due_at < ? AND t.assignee_id IS NOT NULL
     ORDER BY t.due_at LIMIT 100`
  ).all(ts + 24 * 3600000);
  let sent = 0;
  for (const task of open) {
    const overdue = task.due_at < ts;
    const id = notify({
      userId: task.assignee_id,
      kind: overdue ? "task.overdue" : "task.due_soon",
      title: `${overdue ? "Überfällig" : "Bald fällig"}: ${task.title}`,
      body: `Fällig ${new Date(task.due_at).toLocaleString("de-DE")}.`,
      level: overdue ? "warn" : "info",
      link: `/tasks/task/${task.id}`,
      dedupeKey: `task-due:${task.id}:${overdue ? "overdue" : "soon"}`,
      dedupeHours: 18,
    });
    if (id) sent += 1;
  }
  return { sent };
}
