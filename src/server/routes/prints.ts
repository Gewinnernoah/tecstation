/*
 * Print HTTP routes are split by responsibility:
 * jobs and uploads, job lifecycle, analytics, printers, and filaments.
 *
 * This module stays the single registration point for the server index.
 */
import "./prints/jobs";
import "./prints/job-lifecycle";
import "./prints/analytics";
import "./prints/printers";
import "./prints/filaments";

export { applyProgress, recomputeEta } from "./prints/shared";
