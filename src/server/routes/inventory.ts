/*
 * Inventory HTTP routes are split by responsibility:
 * items, duplicate detection, item actions, storages, kits, consumables,
 * repairs, audits and reports.
 *
 * This module stays the single registration point for the server index.
 */
import "./inventory/items";
import "./inventory/duplicates";
import "./inventory/item-actions";
import "./inventory/storages";
import "./inventory/kits";
import "./inventory/consumables";
import "./inventory/repairs";
import "./inventory/audits";
import "./inventory/reports";
