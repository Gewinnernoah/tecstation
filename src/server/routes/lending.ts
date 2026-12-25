/*
 * Lending HTTP routes are split by responsibility:
 * loan requests, checkout and returns, and availability lookups.
 *
 * This module stays the single registration point for the server index.
 */
import "./lending/loans";
import "./lending/checkout";
import "./lending/lookup";
import "./lending/series";
