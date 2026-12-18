/** Minimal RFC 5545 calendar writer for events, task due dates and loan due dates. */

export type IcsEntry = {
  uid: string;
  title: string;
  starts_at: number;
  ends_at?: number | null;
  description?: string | null;
  location?: string | null;
  url?: string | null;
};

export function icsTime(ts: number): string {
  const date = new Date(ts);
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

function escapeText(value: string): string {
  return String(value || "")
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

function foldLine(line: string): string {
  if (line.length <= 74) return line;
  const chunks: string[] = [];
  let current = line;
  chunks.push(current.slice(0, 74));
  current = current.slice(74);
  while (current.length) {
    chunks.push(" " + current.slice(0, 73));
    current = current.slice(73);
  }
  return chunks.join("\r\n");
}

export function buildCalendarIcs(calendarName: string, entries: IcsEntry[], origin = ""): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//TEC Station//TEC Station//DE",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeText(calendarName)}`,
  ];
  const stamp = icsTime(Date.now());
  for (const entry of entries) {
    const ends = entry.ends_at && entry.ends_at > entry.starts_at ? entry.ends_at : entry.starts_at + 3600000;
    lines.push(
      "BEGIN:VEVENT",
      `UID:${entry.uid}`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${icsTime(entry.starts_at)}`,
      `DTEND:${icsTime(ends)}`,
      `SUMMARY:${escapeText(entry.title)}`
    );
    if (entry.description) lines.push(`DESCRIPTION:${escapeText(entry.description)}`);
    if (entry.location) lines.push(`LOCATION:${escapeText(entry.location)}`);
    if (entry.url && origin) lines.push(`URL:${origin}${entry.url.startsWith("#") ? "/" + entry.url : entry.url}`);
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}

export function icsResponse(ics: string, filename: string): Response {
  return new Response(ics, {
    headers: {
      "content-type": "text/calendar; charset=utf-8",
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "no-store",
    },
  });
}
