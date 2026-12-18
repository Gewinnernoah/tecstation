/*
 * Event HTTP routes are split by responsibility:
 * - event-core-routes: event list, templates and CRUD,
 * - event-planning-routes: tasks, schedule and crew,
 * - event-resource-routes: equipment, materials, budget, documents, comments
 *   and the loan/export bridge.
 *
 * This module stays the single import point for the server index.
 */
import "./event-core-routes";
import "./event-planning-routes";
import "./event-resource-routes";

export {
  DOC_EXTENSIONS,
  EVENT_PRIORITIES,
  MATERIAL_AREAS,
  SCHEDULE_KINDS,
  TASK_PRIORITIES,
  TASK_STATUSES,
  applyTemplate,
  ensureTemplates,
  eventDetail,
  eventRow,
  insertRow,
  milestoneSchedule,
  notifyMentions,
  techWindow,
} from "./event-service";
