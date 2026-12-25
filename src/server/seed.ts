import { audit, db, getSetting, nextCode, now, q, uid } from "./db";
import { KB_SEED, PERMISSION_PRESETS, TICKET_CATEGORY_DEFAULTS, TICKET_TEMPLATE_DEFAULTS } from "./defaults";
import { refreshItemStatuses, resolveRoomId } from "./domain";
import { CONSUMABLE_CONSUME_REASON, CONSUMABLE_INITIAL_REASON } from "../shared/domain.js";
import { ensureSchoolRooms } from "./school-rooms";

/** Base content required for the platform to work: ticket categories and help articles. */
export function ensureBaseData() {
  if ((q<any>("SELECT count(*) AS c FROM ticket_categories").get()?.c || 0) === 0) {
    for (const cat of TICKET_CATEGORY_DEFAULTS) {
      q(
        "INSERT OR IGNORE INTO ticket_categories (key, name, icon, description, enabled, requires_room, auto_network_test, default_priority, sort) VALUES (?,?,?,?,1,?,?,?,?)"
      ).run(cat.key, cat.name, cat.icon, cat.description, cat.requires_room, cat.auto_network_test, cat.default_priority, cat.sort);
    }
  }
  if ((q<any>("SELECT count(*) AS c FROM knowledge_articles").get()?.c || 0) === 0) {
    for (const article of KB_SEED) {
      q(
        `INSERT INTO knowledge_articles (id, title, slug, category, body, video_url, tags, item_category, published, author_id, created_at, updated_at, views)
         VALUES (?,?,?,?,?,NULL,?,?,1,NULL,?,?,?)`
      ).run(
        uid(),
        article.title,
        article.slug,
        article.category,
        article.body,
        article.tags,
        (article as any).item_category || null,
        now(),
        now(),
        Math.floor(Math.random() * 120)
      );
    }
  }
  // Built-in articles that were never edited keep created_at === updated_at.
  // Replace those with the current localized seed without touching user edits.
  for (const article of KB_SEED) {
    const existing = q<any>(
      "SELECT id, created_at, updated_at FROM knowledge_articles WHERE slug = ?"
    ).get(article.slug);
    if (!existing || existing.created_at !== existing.updated_at) continue;
    q(
      "UPDATE knowledge_articles SET title=?, category=?, body=?, tags=?, item_category=?, updated_at=? WHERE id=?"
    ).run(
      article.title,
      article.category,
      article.body,
      article.tags,
      (article as any).item_category || null,
      now(),
      existing.id
    );
  }
  for (const template of TICKET_TEMPLATE_DEFAULTS) {
    q(
      `INSERT OR IGNORE INTO ticket_templates (id, name, kind, category_key, title, description, reply_body, sort, builtin, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,1,?,?)`
    ).run(
      template.id,
      template.name,
      template.kind,
      template.category_key,
      template.title,
      template.description,
      template.reply_body,
      template.sort,
      now(),
      now()
    );
  }
  for (const preset of PERMISSION_PRESETS) {
    q(
      `INSERT OR IGNORE INTO permission_presets (id, name, description, permissions, builtin, created_at, updated_at)
       VALUES (?,?,?,?,1,?,?)`
    ).run(preset.id, preset.name, preset.description, JSON.stringify(preset.permissions), now(), now());
    // Built-in presets are read-only in the UI. Existing installations pick up
    // newly introduced default permissions here (for example members.view).
    const stored = q<{ permissions: string }>("SELECT permissions FROM permission_presets WHERE id = ?").get(preset.id);
    let current: string[] = [];
    try {
      current = JSON.parse(stored?.permissions || "[]");
    } catch {
      current = [];
    }
    if (!Array.isArray(current)) continue;
    const missing = preset.permissions.filter((permission) => !current.includes(permission));
    if (missing.length) {
      q("UPDATE permission_presets SET permissions = ?, updated_at = ? WHERE id = ?").run(
        JSON.stringify([...current, ...missing]),
        now(),
        preset.id
      );
    }
  }
  ensureSchoolRooms(db);
}

/* ------------------------------------------------------------------ utility */

function mulberry32(seed: number) {
  let a = seed;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rand = mulberry32(20261124);
const pick = <T>(arr: T[]): T => arr[Math.floor(rand() * arr.length)];
const int = (min: number, max: number) => min + Math.floor(rand() * (max - min + 1));
const chance = (p: number) => rand() < p;

function dayAt(daysAgo: number, hour: number, minute = 0) {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(hour, minute, 0, 0);
  return d.getTime();
}

const PASSWORD = "TecStation2026!";

/* --------------------------------------------------------------- demo dataset */

export function seedDemoSchool(adminId: string) {
  ensureBaseData();
  const hash = Bun.password.hashSync(PASSWORD, { algorithm: "argon2id", memoryCost: 19456, timeCost: 2 });
  const ts = now();
  const colors = ["#5be3a6", "#7cc4ff", "#f6c177", "#f58ea8", "#b79bff", "#7fe3e3", "#ffb86b", "#9ee37d"];

  /* users */
  const teacherDefs = [
    ["m.schneider", "Martina Schneider", "Physics", "10a"],
    ["a.kaya", "Aylin Kaya", "German", "7c"],
    ["j.becker", "Jonas Becker", "History", "9b"],
    ["l.hoffmann", "Lea Hoffmann", "Biology", "11"],
    ["t.wagner", "Tobias Wagner", "Mathematics", "8a"],
    ["s.oezdemir", "Selin Özdemir", "English", "6d"],
    ["k.richter", "Katrin Richter", "Art", "12"],
    ["n.brandt", "Nils Brandt", "Music", "10c"],
    ["p.vogel", "Paula Vogel", "Geography", "5b"],
  ];
  const staffDefs = [
    ["f.klein", "Felix Klein"],
    ["m.arndt", "Mira Arndt"],
    ["d.sommer", "David Sommer"],
  ];
  const teacherIds: string[] = [];
  const staffIds: string[] = [];
  for (const [username, displayName, subject, classCode] of teacherDefs) {
    const id = uid();
    teacherIds.push(id);
    q(
      `INSERT INTO users (id, username, display_name, email, role, password_hash, must_change_password, active, permissions,
        denied_permissions, auto_logout_exempt, subject, class_code, avatar_color, created_at, last_login_at)
       VALUES (?,?,?,?, 'teacher', ?,0,1,'[]','[]',0,?,?,?,?,?)`
    ).run(id, username, displayName, `${username}@demo.local`, hash, subject, classCode, pick(colors), ts - int(30, 300) * 86400000, ts - int(1, 48) * 3600000);
  }
  for (const [username, displayName] of staffDefs) {
    const id = uid();
    staffIds.push(id);
    q(
      `INSERT INTO users (id, username, display_name, email, role, password_hash, must_change_password, active, permissions,
        denied_permissions, auto_logout_exempt, avatar_color, created_at, last_login_at)
       VALUES (?,?,?,?, 'staff', ?,0,1,'[]','[]',0,?,?,?)`
    ).run(id, username, displayName, `${username}@demo.local`, hash, pick(colors), ts - int(40, 280) * 86400000, ts - int(1, 12) * 3600000);
  }

  /* rooms */
  const roomDefs = [
    { name: "B101", building: "Gebäude A", floor: "Erdgeschoss", adapter: "VGA", x: 18, y: 62, seats: 30, tech: ["VGA-Beamer", "Whiteboard", "Kabel-LAN", "Dokumentenkamera"], connections: ["VGA", "HDMI (vorne)", "2× LAN", "Strom am Pult"] },
    { name: "B203", building: "Gebäude A", floor: "1. Obergeschoss", adapter: "HDMI", x: 34, y: 46, seats: 28, tech: ["Full-HD-Beamer", "Apple TV", "Soundbar"], connections: ["HDMI", "USB-C", "LAN"] },
    { name: "C105", building: "Gebäude C", floor: "Erdgeschoss", adapter: "USB-C", x: 68, y: 70, seats: 32, tech: ["4K-Beamer", "AirPlay", "Lautsprechersystem"], connections: ["USB-C", "HDMI", "LAN"] },
    { name: "Aula", building: "Gebäude B", floor: "Erdgeschoss", adapter: "HDMI", x: 62, y: 26, seats: 320, tech: ["Bühnenlicht", "PA-Anlage", "2 Beamer", "Funkmikrofone"], connections: ["HDMI", "XLR", "DMX", "LAN"] },
    { name: "A104", building: "Gebäude A", floor: "Erdgeschoss", adapter: "VGA", x: 14, y: 34, seats: 26, tech: ["VGA-Beamer", "CD-Player"], connections: ["VGA", "LAN"] },
    { name: "B210", building: "Gebäude A", floor: "1. Obergeschoss", adapter: null, x: 30, y: 20, seats: 24, tech: ["Interaktives Display", "HDMI"], connections: ["HDMI", "USB-C"] },
    { name: "C201", building: "Gebäude C", floor: "1. Obergeschoss", adapter: null, x: 82, y: 50, seats: 30, tech: ["Beamer", "Lautsprecher"], connections: ["HDMI", "LAN"] },
    { name: "Medienlabor", building: "Gebäude B", floor: "Untergeschoss", adapter: "HDMI", x: 50, y: 78, seats: 18, tech: ["3D-Drucker", "iMacs", "Green Screen"], connections: ["HDMI", "LAN", "USB-C"] },
  ];
  const roomIds: string[] = [];
  for (const room of roomDefs) {
    const id = uid();
    roomIds.push(id);
    q(
      `INSERT INTO rooms (id, name, building, floor, plan_x, plan_y, seats, tech, connections, status, notes, requires_adapter, is_demo, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?, 'ok', ?, ?, 1, ?, ?)`
    ).run(
      id,
      room.name,
      room.building,
      room.floor,
      room.x,
      room.y,
      room.seats,
      JSON.stringify(room.tech),
      JSON.stringify(room.connections),
      room.name === "C105" ? "Schwaches WLAN an der Fensterseite; Access Point ist zum Austausch eingeplant." : null,
      room.adapter,
      ts - 400 * 86400000,
      ts - int(1, 30) * 86400000
    );
  }

  /* storage locations */
  const storageDefs = [
    ["Gebäude A", "TEC-Raum", "Schrank B3", "Fach 1"],
    ["Gebäude A", "TEC-Raum", "Schrank B3", "Fach 2"],
    ["Gebäude A", "TEC-Raum", "Schrank B3", "Fach 3"],
    ["Gebäude A", "B101", "Schrank 1", "Fach 1"],
    ["Gebäude A", "B203", "Schrank 2", "Fach 1"],
    ["Gebäude A", "C105", "Schrank 1", "Fach 2"],
    ["Gebäude B", "Aula", "Stagebox", "Fach 1"],
    ["Gebäude B", "Medienlabor", "Schrank M1", "Fach 1"],
    ["Gebäude A", "Lagerraum", "Schrank S1", "Fach 2"],
  ];
  const storageIds: string[] = [];
  for (const [building, room, cabinet, shelf] of storageDefs) {
    const id = uid();
    storageIds.push(id);
    q("INSERT INTO storages (id, building, room, room_id, cabinet, shelf, code, notes) VALUES (?,?,?,?,?,?,?,NULL)").run(
      id,
      building,
      room,
      resolveRoomId(building, room),
      cabinet,
      shelf,
      [building, room, cabinet, shelf].join(" · ")
    );
  }

  /* items */
  const itemDefs = [
    { category: "Laptop", name: "Lenovo ThinkPad E14", count: 5, value: 78000, manufacturer: "Lenovo", model: "E14 Gen 5", charge: 0, serialPrefix: "PF" },
    { category: "Tablet", name: "iPad 10.9″", count: 8, value: 45000, manufacturer: "Apple", model: "iPad 10", charge: 1, serialPrefix: "DMP" },
    { category: "Beamer", name: "Epson EB-FH52", count: 5, value: 89000, manufacturer: "Epson", model: "EB-FH52", charge: 0, serialPrefix: "X8" },
    { category: "Lautsprecher", name: "Bose S1 Pro", count: 3, value: 62000, manufacturer: "Bose", model: "S1 Pro", charge: 1, serialPrefix: "BS" },
    { category: "Lautsprecher", name: "JBL Charge 5", count: 3, value: 15000, manufacturer: "JBL", model: "Charge 5", charge: 1, serialPrefix: "JL" },
    { category: "Adapter", name: "USB-C → HDMI adapter", count: 4, value: 3500, manufacturer: "Anker", model: "A8312", charge: 0, serialPrefix: "AK" },
    { category: "Adapter", name: "HDMI → VGA adapter", count: 3, value: 2500, manufacturer: "StarTech", model: "HD2VGA", charge: 0, serialPrefix: "ST" },
    { category: "Adapter", name: "Mini-DP → HDMI adapter", count: 2, value: 3000, manufacturer: "StarTech", model: "MDP2HD", charge: 0, serialPrefix: "ST" },
    { category: "Kabel", name: "HDMI-Kabel 5 m", count: 4, value: 1500, manufacturer: "PureLink", model: "HD500", charge: 0, serialPrefix: "PL" },
    { category: "Kabel", name: "VGA-Kabel 10 m", count: 2, value: 1800, manufacturer: "PureLink", model: "VG1000", charge: 0, serialPrefix: "PL" },
    { category: "Kabel", name: "Verlängerungskabel 10 m", count: 3, value: 2500, manufacturer: "Brennenstuhl", model: "XL10", charge: 0, serialPrefix: "BR" },
    { category: "Presenter", name: "Logitech Spotlight", count: 4, value: 12000, manufacturer: "Logitech", model: "Spotlight", charge: 1, serialPrefix: "LG" },
    { category: "Kamera", name: "Sony ZV-1", count: 2, value: 65000, manufacturer: "Sony", model: "ZV-1", charge: 1, serialPrefix: "SN" },
    { category: "Mikrofon", name: "Sennheiser EW-D", count: 4, value: 55000, manufacturer: "Sennheiser", model: "EW-D", charge: 1, serialPrefix: "SE" },
    { category: "Dokumentenkamera", name: "Elmo MX-1", count: 2, value: 42000, manufacturer: "Elmo", model: "MX-1", charge: 0, serialPrefix: "EM" },
    { category: "Ladecase", name: "iPad-Ladecase 10", count: 2, value: 30000, manufacturer: "LocknCharge", model: "CarryOn", charge: 0, serialPrefix: "LC" },
  ];
  const itemIds: string[] = [];
  const itemCategories = new Map<string, string[]>();
  let storageIndex = 0;
  for (const def of itemDefs) {
    for (let i = 1; i <= def.count; i++) {
      const id = uid();
      const invNo = nextCode("INV", 4);
      const storageId = storageIds[storageIndex % storageIds.length];
      if (def.category === "Beamer" || def.category === "Lautsprecher" || def.category === "Mikrofon") storageIndex += 1;
      itemIds.push(id);
      const list = itemCategories.get(def.category) || [];
      list.push(id);
      itemCategories.set(def.category, list);
      const serial = `${def.serialPrefix}${int(100000, 999999)}`;
      const highValue = def.value >= 40000;
      q(
        `INSERT INTO items (id, inv_no, name, category, manufacturer, model, serial, barcode, nfc_uid, status, condition,
          storage_id, value_cents, purchase_date, notes, requires_charge, last_charged_at, archived, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,'available',?,?,?,?,?,?,?,0,?,?)`
      ).run(
        id,
        invNo,
        def.count > 1 ? `${def.name} #${i}` : def.name,
        def.category,
        def.manufacturer,
        def.model,
        serial,
        invNo,
        highValue ? `04${int(100000, 999999)}${int(100000, 999999)}` : null,
        chance(0.12) ? "used" : "good",
        storageId,
        def.value,
        `20${int(19, 25)}-0${int(1, 9)}-1${int(0, 9)}`,
        null,
        def.charge,
        def.charge ? ts - int(1, 72) * 3600000 : null,
        ts - int(90, 700) * 86400000,
        ts - int(0, 20) * 86400000
      );
    }
  }

  /* kits */
  const kitDefs = [
    {
      name: "Präsentationsset · HDMI",
      description: "Beamer, HDMI-Kabel, Fernbedienung und Presenter für Räume mit HDMI-Eingang.",
      room_type: "HDMI",
      items: [itemCategories.get("Beamer")![0], itemCategories.get("Kabel")![0], itemCategories.get("Presenter")![0]],
    },
    {
      name: "Präsentationsset · VGA",
      description: "VGA-Beamer mit Adapter und langem VGA-Kabel für ältere Räume.",
      room_type: "VGA",
      items: [itemCategories.get("Beamer")![1], itemCategories.get("Adapter")![1], itemCategories.get("Kabel")![1]],
    },
    {
      name: "Aula-Tonset",
      description: "Funkmikrofon-Set und Lautsprecher für Veranstaltungen.",
      room_type: "Veranstaltung",
      items: [itemCategories.get("Mikrofon")![0], itemCategories.get("Lautsprecher")![0]],
    },
  ];
  for (const kit of kitDefs) {
    const kitId = uid();
    q("INSERT INTO kits (id, name, description, room_type, active, created_at) VALUES (?,?,?,?,1,?)").run(
      kitId,
      kit.name,
      kit.description,
      kit.room_type,
      ts - 200 * 86400000
    );
    for (const itemId of kit.items) {
      q("INSERT INTO kit_items (id, kit_id, item_id, qty, optional) VALUES (?,?,?,1,0)").run(uid(), kitId, itemId);
    }
  }

  /* consumables */
  const consumableDefs = [
    ["Gaffa-Tape 50 mm schwarz", "tape", "Rolle", 2, 4, 12, "Bürobedarf Nord", 690, storageIds[8]],
    ["AA-Akkus (wiederaufladbar)", "battery", "Stück", 26, 20, 40, "Elektro Klein", 250, storageIds[0]],
    ["AAA-Akkus (wiederaufladbar)", "battery", "Stück", 8, 12, 24, "Elektro Klein", 250, storageIds[0]],
    ["HDMI-Kabel 2 m", "adapter", "Stück", 6, 4, 8, "PureLink", 1200, storageIds[3]],
    ["VGA-Adapter", "adapter", "Stück", 1, 2, 6, "StarTech", 2100, storageIds[3]],
    ["USB-C-Adapter", "adapter", "Stück", 5, 2, 6, "Anker", 2800, storageIds[3]],
    ["Steckdosenleiste 6-fach", "other", "Stück", 4, 2, 4, "Brennenstuhl", 1900, storageIds[8]],
    ["Mikrofonbatterien AA", "battery", "Stück", 14, 10, 24, "Elektro Klein", 250, storageIds[6]],
  ];
  for (const [name, category, unit, qty, minQty, reorderQty, supplier, price, storageId] of consumableDefs) {
    const id = uid();
    q(
      `INSERT INTO consumables (id, name, category, unit, qty, min_qty, reorder_qty, supplier, storage_id, price_cents, last_restocked, active, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,1,?)`
    ).run(id, name, category, unit, qty, minQty, reorderQty, supplier, storageId, price, ts - int(3, 60) * 86400000, ts - 300 * 86400000);
    const startQty = Number(qty) + int(5, 30);
    q("INSERT INTO consumable_moves (id, consumable_id, ts, delta, reason, user_id, balance) VALUES (?,?,?,?,?,?,?)").run(
      uid(),
      id,
      ts - 90 * 86400000,
      startQty,
      CONSUMABLE_INITIAL_REASON,
      adminId,
      startQty
    );
    q("INSERT INTO consumable_moves (id, consumable_id, ts, delta, reason, user_id, balance) VALUES (?,?,?,?,?,?,?)").run(
      uid(),
      id,
      ts - int(1, 20) * 86400000,
      Number(qty) - startQty,
      CONSUMABLE_CONSUME_REASON,
      staffIds[0],
      Number(qty)
    );
  }

  /* filaments + printers */
  const filamentDefs = [
    ["PLA Prusament Galaxy Black", "PLA", "Galaxy Black", "#1a1a1a", 780, 1000, 150],
    ["PLA Prusament Signal White", "PLA", "Signal White", "#f2f2f0", 220, 1000, 150],
    ["PLA Rot", "PLA", "Rot", "#c8322b", 85, 1000, 150],
    ["PETG Grau", "PETG", "Grau", "#8b8f92", 640, 1000, 200],
    ["TPU Schwarz", "TPU", "Schwarz", "#222222", 320, 500, 100],
    ["PLA Blau", "PLA", "Blau", "#2e6fd6", 910, 1000, 150],
  ];
  const filamentIds: string[] = [];
  for (const [name, material, color, hex, remaining, spool, low] of filamentDefs) {
    const id = uid();
    filamentIds.push(id);
    q(
      "INSERT INTO filaments (id, name, material, color, color_hex, brand, spool_g, remaining_g, low_g, price_cents, active, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?)"
    ).run(id, name, material, color, hex, "Prusament", spool, remaining, low, 2490, ts - 180 * 86400000);
  }
  const printerDefs = [
    ["Prusa MK4 · Left", "Prusa MK4", 250, 210, 210],
    ["Prusa MK4 · Right", "Prusa MK4", 250, 210, 210],
    ["Bambu P1S", "Bambu Lab P1S", 256, 256, 256],
  ];
  const printerIds: string[] = [];
  for (const [name, model, x, y, z] of printerDefs) {
    const id = uid();
    printerIds.push(id);
    q(
      "INSERT INTO printers (id, name, model, status, nozzle, bed, hours, api_token, notes, created_at) VALUES (?,?,?, 'idle',0.4,?,?,NULL,NULL,?)"
    ).run(id, name, model, `${x}x${y}x${z}`, int(200, 2400), ts - 300 * 86400000);
  }

  /* loan history */
  let loanCount = 0;
  for (let daysAgo = 74; daysAgo >= 3; daysAgo--) {
    const date = new Date(ts - daysAgo * 86400000);
    if ([0, 6].includes(date.getDay())) continue;
    const count = int(1, 4);
    for (let n = 0; n < count; n++) {
      const teacherId = pick(teacherIds);
      const roomId = chance(0.85) ? pick(roomIds) : null;
      const setSize = chance(0.45) ? 2 : 1;
      const chosen = new Set<string>();
      while (chosen.size < setSize) chosen.add(pick(itemIds));
      const start = dayAt(daysAgo, int(8, 13), pick([0, 15, 30, 45]));
      const minutes = pick([45, 45, 90, 90, 180]);
      const due = start + minutes * 60000;
      const returnedAt = due + (chance(0.82) ? int(-6, 12) : int(15, 240)) * 60000;
      const id = uid();
      const code = nextCode("L", 4);
      const cancelled = chance(0.04);
      q(
        `INSERT INTO loans (id, code, teacher_id, requested_by, approved_by, issued_by, returned_by, status, purpose, room_id,
          starts_at, due_at, issued_at, returned_at, condition_out, condition_in, notes, overrides, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,'[]',?,?)`
      ).run(
        id,
        code,
        teacherId,
        teacherId,
        pick(staffIds),
        cancelled ? null : pick(staffIds),
        cancelled ? null : pick(staffIds),
        cancelled ? "cancelled" : "returned",
        pick(["Unterrichtspräsentation", "Projektwoche", "Prüfungsaufsicht", "Filmprojekt", "Elternabend", "Workshop"]),
        roomId,
        start,
        due,
        cancelled ? null : start,
        cancelled ? null : returnedAt,
        "good",
        cancelled ? null : chance(0.94) ? "good" : pick(["used", "worn", "damaged"]),
        start - 86400000,
        returnedAt
      );
      if (!cancelled) {
        for (const itemId of chosen) {
          q("INSERT INTO loan_items (id, loan_id, item_id, condition_out, condition_in, returned) VALUES (?,?,?,?,?,1)").run(
            uid(),
            id,
            itemId,
            "good",
            "good"
          );
        }
        loanCount += 1;
      }
    }
  }

  /* active loans */
  const activeDefs = [
    { status: "overdue", dueOffsetH: -26, teacher: teacherIds[0], room: roomIds[1] },
    { status: "overdue", dueOffsetH: -5, teacher: teacherIds[3], room: roomIds[2] },
    { status: "issued", dueOffsetH: 1, teacher: teacherIds[1], room: roomIds[0] },
    { status: "issued", dueOffsetH: 2, teacher: teacherIds[2], room: roomIds[3] },
    { status: "issued", dueOffsetH: 3, teacher: teacherIds[5], room: roomIds[6] },
    { status: "approved", dueOffsetH: 4, teacher: teacherIds[4], room: roomIds[4] },
    { status: "approved", dueOffsetH: 6, teacher: teacherIds[6], room: roomIds[7] },
    { status: "requested", dueOffsetH: 22, teacher: teacherIds[7], room: roomIds[2] },
    { status: "requested", dueOffsetH: 26, teacher: teacherIds[8], room: roomIds[1] },
  ];
  const usedForActive = new Set<string>();
  for (const def of activeDefs) {
    let chosen: string[] = [];
    for (let attempt = 0; attempt < 40 && chosen.length < 2; attempt++) {
      const candidate = pick(itemIds);
      if (!usedForActive.has(candidate)) {
        usedForActive.add(candidate);
        chosen.push(candidate);
      }
    }
    const due = ts + def.dueOffsetH * 3600000;
    const start = def.status === "requested" ? ts + 2 * 3600000 : due - 2 * 3600000;
    const id = uid();
    const code = nextCode("L", 4);
    q(
      `INSERT INTO loans (id, code, teacher_id, requested_by, approved_by, issued_by, status, purpose, room_id,
        starts_at, due_at, issued_at, condition_out, notes, overrides, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?, 'good', NULL, '[]', ?, ?)`
    ).run(
      id,
      code,
      def.teacher,
      def.teacher,
      def.status === "requested" ? null : pick(staffIds),
      ["issued", "overdue"].includes(def.status) ? pick(staffIds) : null,
      def.status,
      pick(["Unterrichtspräsentation", "Projektwoche", "Filmprojekt", "Elternabend"]),
      def.room,
      start,
      due,
      ["issued", "overdue"].includes(def.status) ? start : null,
      ts - int(1, 3) * 86400000,
      ts - int(0, 8) * 3600000
    );
    for (const itemId of chosen) {
      q("INSERT INTO loan_items (id, loan_id, item_id, condition_out, returned) VALUES (?,?,?, 'good',0)").run(uid(), id, itemId);
    }
    if (["issued", "overdue"].includes(def.status)) {
      q("UPDATE items SET status = 'borrowed' WHERE id = ?").run(chosen[0]);
      if (chosen[1]) q("UPDATE items SET status = 'borrowed' WHERE id = ?").run(chosen[1]);
    }
    loanCount += 1;
  }

  /* repairs */
  const repairItems = [itemIds[3], itemIds[14], itemIds[20], itemIds[31], itemIds[45]];
  const repairDefs = [
    { item: repairItems[0], severity: "major", issue: "Akku hält weniger als eine Unterrichtsstunde. Zellverschleiß im Laufzeittest bestätigt.", status: "in_repair" },
    { item: repairItems[1], severity: "minor", issue: "HDMI-Anschluss locker — Bild fällt aus, wenn das Kabel bewegt wird.", status: "open" },
    { item: repairItems[2], severity: "critical", issue: "Beamerlampe flackert und schaltet nach 20 Minuten ab.", status: "open" },
    { item: repairItems[3], severity: "minor", issue: "Lautsprechergitter eingedellt, Ton unbeeinträchtigt.", status: "done" },
    { item: repairItems[4], severity: "major", issue: "USB-C-Anschluss am Ladecase defekt, Gerät lädt nicht.", status: "done" },
  ];
  for (const repair of repairDefs) {
    const item = q<any>("SELECT * FROM items WHERE id = ?").get(repair.item);
    if (!item) continue;
    q(
      `INSERT INTO repairs (id, code, item_id, reported_by, created_at, severity, issue, status, serial, inv_no, photos, resolved_at, resolution, cost_cents)
       VALUES (?,?,?,?,?,?,?,?,?,?,'[]',?,?,?)`
    ).run(
      uid(),
      nextCode("REP", 4),
      item.id,
      pick(staffIds),
      ts - int(2, 45) * 86400000,
      repair.severity,
      repair.issue,
      repair.status,
      item.serial,
      item.inv_no,
      repair.status === "done" ? ts - int(1, 10) * 86400000 : null,
      repair.status === "done" ? "Im Haus repariert, getestet und zurück ins Lager gestellt." : null,
      repair.status === "done" ? int(1500, 9000) : 0
    );
    if (repair.status !== "done") {
      q("UPDATE items SET condition = 'damaged', status = ? WHERE id = ?").run(repair.status === "in_repair" ? "maintenance" : "defective", item.id);
    }
  }

  /* tickets */
  const categories = ["technical_problem", "technical_question", "wifi", "room", "event"];
  const ticketTitles = [
    ["Beamer zeigt kein Signal", "technical_problem", "Der Beamer in {room} meldet bei HDMI 1 mit zwei verschiedenen Laptops „kein Signal“."],
    ["Beamer-Fernbedienung fehlt", "technical_problem", "Die Fernbedienung für den Beamer in {room} liegt nicht in der Schublade."],
    ["Wie verbinde ich mein MacBook?", "technical_question", "Ich möchte mit einem MacBook Air ohne HDMI präsentieren. Welchen Adapter benötige ich?"],
    ["WLAN in der 3. Stunde sehr langsam", "wifi", "In {room} ist die Verbindung in der 3. Stunde unbrauchbar. Seiten brauchen Minuten zum Laden."],
    ["Videos laden ständig nach", "wifi", "Im Flur funktioniert Streaming, in {room} nicht."],
    ["Steckdose am Pult ohne Strom", "room", "Die Steckdose am Lehrkraftpult in {room} funktioniert nicht."],
    ["Jalousien lassen sich nicht schließen", "room", "Die Jalousien in {room} klemmen, das Beamerbild ist ausgewaschen."],
    ["Mikrofone für Schulkonzert", "event", "Wir benötigen zwei Funkmikrofone und einen Soundcheck für das Konzert in der Aula."],
    ["Bühnenlicht für die Probe", "event", "Die Probe braucht eine einfache warme Lichtstimmung und einen funktionierenden Monitorlautsprecher."],
    ["Dokumentenkamera unscharf", "technical_problem", "Die Dokumentenkamera in {room} ist auch nach dem Autofokus unscharf."],
    ["Smartboard-Stift wird nicht erkannt", "technical_problem", "Der interaktive Stift in {room} funktioniert seit dem Update nicht mehr."],
    ["Welches Kabel für die Aula?", "technical_question", "Wir möchten Ton von einem Laptop abspielen. XLR oder Klinke — was bietet die Stagebox?"],
  ];
  const ticketIds: string[] = [];
  for (let i = 0; i < 34; i++) {
    const [title, category, description] = pick(ticketTitles);
    const room = pick(roomDefs).name;
    const createdAt = ts - int(0, 60) * 86400000 - int(0, 20) * 3600000;
    const status = i < 2 ? "open" : chance(0.72) ? "resolved" : chance(0.5) ? "closed" : pick(["in_progress", "waiting", "open"]);
    const priority = pick(["low", "normal", "normal", "high", "urgent"]);
    const id = uid();
    ticketIds.push(id);
    const roomId = roomIds[roomDefs.findIndex((r) => r.name === room)];
    const resolved = ["resolved", "closed"].includes(status);
    const firstResponse = createdAt + int(5, 180) * 60000;
    q(
      `INSERT INTO tickets (id, code, category, title, description, room_id, priority, status, created_by, assigned_to,
        escalation_level, created_at, updated_at, resolved_at, closed_at, first_response_at, due_at, source)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'web')`
    ).run(
      id,
      nextCode("TIC", 4),
      category,
      title,
      description.replace("{room}", room) + (category === "wifi" ? " Eine kurze Messung wurde automatisch angehängt." : ""),
      category === "technical_question" ? null : roomId,
      priority,
      status,
      pick(teacherIds),
      status === "open" && chance(0.5) ? null : pick(staffIds),
      chance(0.15) ? 1 : 0,
      createdAt,
      resolved ? Math.min(ts - 3600000, createdAt + int(2, 48) * 3600000) : createdAt + int(1, 20) * 3600000,
      resolved ? Math.min(ts - 3600000, createdAt + int(2, 48) * 3600000) : null,
      status === "closed" ? createdAt + int(2, 72) * 3600000 : null,
      firstResponse,
      createdAt + int(2, 48) * 3600000
    );
    const staffId = pick(staffIds);
    q("INSERT INTO comments (id, entity_type, entity_id, author_id, body, internal, created_at) VALUES (?,?,?,?,?,0,?)").run(
      uid(),
      "ticket",
      id,
      staffId,
      pick([
        "Danke für die Meldung — wir prüfen den Raum noch heute.",
        "Wir konnten das Problem nachstellen und bestellen ein Ersatzteil.",
        "Behoben. Bitte das Ticket wieder öffnen, falls es erneut auftritt.",
        "Können Sie bestätigen, ob der zweite Laptop das Problem auch zeigt?",
      ]),
      firstResponse
    );
    if (resolved) {
      q("INSERT INTO comments (id, entity_type, entity_id, author_id, body, internal, created_at) VALUES (?,?,?,?,?,0,?)").run(
        uid(),
        "ticket",
        id,
        staffId,
        pick(["Vor Ort gelöst — Kabel ersetzt.", "Access Point neu gestartet und Kanal gewechselt.", "Lampe ersetzt und Bild neu kalibriert."]),
        Math.min(ts - 1800000, createdAt + int(3, 50) * 3600000)
      );
    }
    if (category === "wifi") {
      const sampleId = uid();
      q(
        `INSERT INTO network_samples (id, room_id, ts, source, kind, latency_ms, jitter_ms, down_mbps, up_mbps, loss_pct, note, user_id)
         VALUES (?,?,?, 'ticket','speedtest',?,?,?,?,?,?,NULL)`
      ).run(
        sampleId,
        roomId,
        createdAt,
        int(95, 260),
        int(20, 120),
        Math.round(chance(0.5) ? 3 + rand() * 12 : 40 + rand() * 120),
        int(2, 20),
        chance(0.5) ? Number((1 + rand() * 4).toFixed(1)) : 0,
        "Automatische Messung aus dem Ticketformular"
      );
      q("UPDATE tickets SET network_sample_id = ? WHERE id = ?").run(sampleId, id);
    }
  }

  /* 3D print jobs */
  const printTitles = [
    ["Herz-Modell für Biologie", 45, 120],
    ["Geometrie-Set Würfel & Tetraeder", 180, 380],
    ["Halterung für Dokumentenkamera", 28, 90],
    ["Namensschilder Jahrgang 5", 12, 40],
    ["Modell Brücke (Physik)", 210, 520],
    ["Roboter-Chassis Prototyp", 160, 430],
    ["Mikroskop-Adapter", 8, 35],
    ["Ersatzteil Beamer-Halterung", 65, 210],
    ["Kunstprojekt: Skulptur", 320, 900],
    ["Historische Münze (Scan)", 6, 18],
    ["Zahnrad-Demonstrator", 95, 260],
    ["Handy-Ständer", 38, 85],
  ];
  const jobDefs: any[] = [];
  for (let i = 0; i < 22; i++) {
    const [title, grams, totalLayers] = pick(printTitles);
    jobDefs.push({ title, grams, totalLayers, index: i });
  }
  for (const job of jobDefs) {
    const createdAt = ts - int(1, 60) * 86400000 - int(0, 12) * 3600000;
    const material = pick(filamentIds);
    const id = uid();
    let status = "completed";
    if (job.index === 0) status = "printing";
    else if (job.index < 4) status = "queued";
    else if (job.index < 6) status = "failed";
    else if (job.index < 8) status = "approved";
    const progress = status === "completed" ? 100 : status === "printing" ? int(18, 78) : 0;
    const started = ["printing", "completed", "failed"].includes(status) ? createdAt + int(1, 5) * 3600000 : null;
    const completed = status === "completed" ? started! + int(60, 420) * 60000 : status === "failed" ? started! + int(20, 90) * 60000 : null;
    q(
      `INSERT INTO print_jobs (id, code, teacher_id, title, file, file_name, file_size, file_format, triangles,
        material_id, layer_height, infill, copies, status, progress, current_layer, total_layers, grams, printer_id,
        reviewed_by, started_at, eta_at, completed_at, fail_reason, notes, dims, validated, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)`
    ).run(
      id,
      nextCode("PRN", 4),
      pick(teacherIds),
      job.title,
      null,
      `${job.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 30)}.stl`,
      int(400, 9000) * 1024,
      "stl",
      int(2000, 90000),
      material,
      pick([0.12, 0.2, 0.2, 0.28]),
      pick([15, 20, 20, 25, 40]),
      1,
      status,
      progress,
      status === "printing" ? Math.round((progress / 100) * job.totalLayers) : status === "completed" ? job.totalLayers : 0,
      job.totalLayers,
      job.grams,
      status === "printing" ? printerIds[0] : null,
      status === "queued" ? null : pick(staffIds),
      started,
      status === "printing" ? ts + int(30, 180) * 60000 : completed,
      completed,
      status === "failed" ? pick(["Filament verheddert auf der Spule", "Erste Schicht hat sich vom Bett gelöst", "Düse bei Schicht 40 verstopft"]) : null,
      chance(0.5) ? "Bitte nach Möglichkeit in Schulfarben drucken." : null,
      JSON.stringify({ x: int(20, 180), y: int(20, 160), z: int(5, 90) }),
      createdAt,
      completed || createdAt
    );
    q("INSERT INTO print_events (id, job_id, ts, progress, layer, status, message) VALUES (?,?,?,?,?,?,?)").run(
      uid(),
      id,
      createdAt,
      null,
      null,
      "queued",
      "Upload automatisch geprüft"
    );
    if (started) {
      q("INSERT INTO print_events (id, job_id, ts, progress, layer, status, message) VALUES (?,?,?,?,?,?,?)").run(
        uid(),
        id,
        started,
        0,
        0,
        "printing",
        "Gestartet auf Prusa MK4 · Links"
      );
      q("INSERT INTO print_events (id, job_id, ts, progress, layer, status, message) VALUES (?,?,?,?,?,?,?)").run(
        uid(),
        id,
        started + (completed ? (completed - started) / 2 : 3600000),
        Math.round(progress / 2),
        Math.round((progress / 200) * job.totalLayers),
        status === "failed" ? "failed" : "printing",
        status === "failed" ? "Fehler von der Lehrkraft gemeldet" : "Schichtfortschritt vom Drucker gemeldet"
      );
    }
  }
  const printingJob = q<any>("SELECT id FROM print_jobs WHERE status = 'printing' LIMIT 1").get();
  q("UPDATE printers SET current_job_id = ?, status = CASE WHEN ? IS NULL THEN 'idle' ELSE 'printing' END WHERE id = ?").run(
    printingJob?.id || null,
    printingJob?.id || null,
    printerIds[0]
  );

  /* network samples per room */
  for (const [roomIndex, roomId] of roomIds.entries()) {
    const room = roomDefs[roomIndex];
    const baseLatency = room.name === "C105" ? 165 : room.name === "C201" ? 95 : int(18, 45);
    const baseDown = room.name === "C105" ? 9 : room.name === "C201" ? 32 : int(120, 320);
    for (let daysAgo = 13; daysAgo >= 0; daysAgo--) {
      for (const hour of [8, 10, 12, 14]) {
        const date = new Date(ts - daysAgo * 86400000);
        if ([0, 6].includes(date.getDay())) continue;
        const spike = chance(room.name === "C105" ? 0.45 : 0.08);
        q(
          `INSERT INTO network_samples (id, room_id, ts, source, kind, latency_ms, jitter_ms, down_mbps, up_mbps, loss_pct, note, user_id)
           VALUES (?,?,?, 'monitor','continuous',?,?,?,?,?,?,NULL)`
        ).run(
          uid(),
          roomId,
          dayAt(daysAgo, hour, int(0, 55)),
          Math.round(baseLatency + (spike ? int(60, 180) : int(-8, 15))),
          Math.round(spike ? int(25, 90) : int(2, 12)),
          Number(Math.max(1, baseDown * (spike ? 0.25 : 1) + int(-20, 30)).toFixed(1)),
          Number((Math.max(1, baseDown * 0.25) + int(-5, 10)).toFixed(1)),
          Number((spike ? rand() * 4 : 0).toFixed(1)),
          null
        );
      }
    }
  }
  for (const roomId of [roomIds[2]]) {
    q("INSERT INTO outages (id, room_id, building, started_at, ended_at, severity, cause, auto) VALUES (?,?,?,?,?,?,?,0)").run(
      uid(),
      roomId,
      "Gebäude C",
      ts - 26 * 3600000,
      ts - 24 * 3600000,
      "major",
      "Access Point C-AP-03 nach Firmware-Update neu gestartet"
    );
  }
  for (let i = 0; i < 40; i++) {
    const failed = i === 0;
    q(
      `INSERT INTO network_samples (id, room_id, ts, source, kind, latency_ms, loss_pct, note, user_id)
       VALUES (?,NULL,?, 'probe','http',?,?,?,NULL)`
    ).run(uid(), ts - i * 15 * 60000, failed ? null : int(12, 48), failed ? 100 : 0, failed ? "internet:timeout" : "internet:ok");
  }

  /* events */
  const eventDefs = [
    {
      title: "Sommerkonzert",
      description: "Jährliches Schulkonzert mit Band, Chor und Solobeiträgen.",
      days: 12,
      room: "Aula",
      tech: ["2× Funkmikrofon", "PA-Anlage", "Bühnenlicht warm/kalt", "Monitorlautsprecher"],
      stage: "Bühnenplan: Band links, Chorpodest rechts, Klavier hinten mittig. Tonpult hinten links.",
      rehearsalOffset: -1,
      tasks: [
        ["Mikrofon- und PA-Reservierung bestätigen", 0, "Technik"],
        ["Soundcheck mit der Band", 0, "Probe"],
        ["Bühnenplan für Helfer drucken", 1, "Organisation"],
        ["Alle Handmikrofone laden", 2, "Technik"],
      ],
    },
    {
      title: "Theaterprobe Jahrgang 9",
      description: "Generalprobe mit Lichtstimmungen und Toneffekten.",
      days: 3,
      room: "Aula",
      tech: ["Bühnenlicht", "Toneffekt-Laptop", "2× Handmikrofon"],
      stage: "Die Probe konzentriert sich auf Lichtstimmungen 4–12. Frontlicht bei 60 % halten.",
      rehearsalOffset: 0,
      tasks: [
        ["Lichtstimmungen vorbereiten", 2, "Licht"],
        ["Toneffekt-Laptop testen", 1, "Ton"],
      ],
    },
    {
      title: "Elternabend Jahrgang 10",
      description: "Informationsabend zu Oberstufe und Praktika.",
      days: 6,
      room: "B203",
      tech: ["Beamer", "Presenter", "Lautsprecher"],
      stage: null,
      rehearsalOffset: -1,
      tasks: [
        ["Präsentationsset reservieren", 2, "Technik"],
        ["WLAN für die Vorführung prüfen", 1, "Netzwerk"],
      ],
    },
    {
      title: "Lehrerfortbildung 3D-Druck",
      description: "Praktische Schulung für Lehrkräfte, die neu an der Druckfarm sind.",
      days: 9,
      room: "Medienlabor",
      tech: ["3 Drucker", "Dokumentenkamera", "Laptopwagen"],
      stage: null,
      rehearsalOffset: 0,
      tasks: [
        ["Beispielmodelle vorbereiten", 3, "Inhalt"],
        ["Filamentbestand prüfen", 2, "Technik"],
        ["Präsentationsbildschirm aufbauen", 1, "Raum"],
      ],
    },
  ];
  for (const def of eventDefs) {
    const id = uid();
    const roomId = roomIds[roomDefs.findIndex((r) => r.name === def.room)];
    const starts = dayAt(-def.days, 18);
    q(
      `INSERT INTO events (id, title, description, room_id, organizer_id, starts_at, ends_at, rehearsal_at, status, tech_requirements, stage_plan, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      id,
      def.title,
      def.description,
      roomId,
      pick(staffIds),
      starts,
      starts + 2 * 3600000,
      starts + def.rehearsalOffset * 86400000,
      def.days > 10 ? "confirmed" : "planning",
      JSON.stringify(def.tech),
      def.stage,
      ts - int(3, 20) * 86400000,
      ts - int(0, 3) * 86400000
    );
    for (const [title, dueOffsetDays, category] of def.tasks) {
      q("INSERT INTO event_tasks (id, event_id, title, assignee_id, due_at, done, category, sort, created_at) VALUES (?,?,?,?,?,?,?,0,?)").run(
        uid(),
        id,
        title,
        pick(staffIds),
        starts - Number(dueOffsetDays) * 86400000,
        chance(0.35) ? 1 : 0,
        category,
        ts - 5 * 86400000
      );
    }
    for (const itemId of [pick(itemIds), pick(itemIds)]) {
      q("INSERT INTO event_equipment (id, event_id, item_id, qty, notes) VALUES (?,?,?,1,NULL)").run(uid(), id, itemId);
    }
  }

  /* notifications + audit trail */
  q(
    "INSERT INTO notifications (id, user_id, role, kind, title, body, level, link, read, created_at, dedupe_key) VALUES (?,NULL,?,?,?,?,?,?,0,?,NULL)"
  ).run(
    uid(),
    "staff",
    "stock.low",
    "2 Verbrauchsmaterialien unter Mindestbestand",
    "Gaffa-Tape und VGA-Adapter müssen vor der Projektwoche nachbestellt werden.",
    "warn",
    "/inventory?tab=consumables",
    ts - 4 * 3600000
  );
  q(
    "INSERT INTO notifications (id, user_id, role, kind, title, body, level, link, read, created_at, dedupe_key) VALUES (?,NULL,?,?,?,?,?,?,0,?,NULL)"
  ).run(
    uid(),
    "staff",
    "loan.overdue",
    "2 Ausleihen sind überfällig",
    "Ausleihtheke prüfen und die Lehrkräfte erinnern.",
    "warn",
    "/lending",
    ts - 2 * 3600000
  );
  for (let i = 0; i < 12; i++) {
    audit(staffIds[i % staffIds.length], pick(["item.updated", "loan.issued", "loan.returned", "ticket.updated", "print.approved"]), "system", null, { demo: true }, "127.0.0.1");
  }

  refreshItemStatuses();
  q("INSERT INTO meta (key, value) VALUES ('demo_seeded_at', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(
    String(now())
  );

  return {
    users: teacherIds.length + staffIds.length + 1,
    rooms: roomDefs.length,
    storages: storageDefs.length,
    items: itemIds.length,
    loans: loanCount,
    tickets: ticketIds.length,
    prints: jobDefs.length,
    password: PASSWORD,
  };
}

export function demoCredentials() {
  return { username: "m.schneider", password: PASSWORD, staff: "f.klein", admin_hint: "use your admin account" };
}
