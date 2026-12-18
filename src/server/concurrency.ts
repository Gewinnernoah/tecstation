/**
 * Enforce optimistic concurrency for editable records that expose `updated_at`.
 * Requests without a version stay compatible with older clients; updated
 * clients send the timestamp they loaded and receive 409 STALE_UPDATE when it
 * no longer matches.
 */
export function assertFreshUpdate(body: any, currentUpdatedAt: any, label = "Der Eintrag") {
  const expected = body?.updated_at ?? body?.version;
  if (expected === undefined || expected === null || expected === "") return;

  if (!currentUpdatedAt || Number(expected) !== Number(currentUpdatedAt)) {
    const error: any = new Error(
      `${label} wurde inzwischen von jemand anderem geändert. Bitte laden Sie den aktuellen Stand neu, bevor Sie speichern.`
    );
    error.status = 409;
    error.code = "STALE_UPDATE";
    error.details = { current_updated_at: currentUpdatedAt ?? null };
    throw error;
  }
}
