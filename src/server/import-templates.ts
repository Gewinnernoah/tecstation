export type ImportEntity = "users" | "rooms" | "devices" | "consumables";

export const IMPORT_ENTITIES: ImportEntity[] = ["users", "rooms", "devices", "consumables"];

export const ENTITY_LABELS: Record<ImportEntity, string> = {
  users: "Benutzer",
  rooms: "Räume",
  devices: "Geräte",
  consumables: "Verbrauchsmaterial",
};

export const TEMPLATE_ROWS: Record<ImportEntity, Record<string, any>[]> = {
  users: [
    {
      username: "m.beispiel",
      display_name: "Maria Beispiel",
      email: "maria.beispiel@schule.example",
      role: "teacher",
      subject: "Physik",
      class_code: "10a",
      card_code: "STU-1001",
      active: "yes",
    },
  ],
  rooms: [
    {
      name: "204",
      building: "Gebäude A",
      floor: "2",
      seats: 30,
      gateway_ip: "10.20.4.1",
      requires_adapter: "HDMI",
      tech: "Beamer|Dokumentenkamera",
      connections: "HDMI|USB-C",
      notes: "Physikraum",
    },
  ],
  devices: [
    {
      inv_no: "",
      name: "Lenovo ThinkPad E14",
      category: "Laptop",
      manufacturer: "Lenovo",
      model: "E14 Gen 5",
      serial: "PF123456",
      barcode: "",
      nfc_uid: "",
      status: "available",
      condition: "good",
      value: "780.00",
      purchase_date: "2025-08-15",
      warranty_end: "2028-08-15",
      requires_charge: "no",
      building: "Gebäude A",
      room: "C105",
      cabinet: "Schrank 1",
      shelf: "Fach 2",
      notes: "",
    },
  ],
  consumables: [
    {
      name: "Gaffa-Tape 50 mm schwarz",
      category: "tape",
      unit: "Rolle",
      qty: 12,
      min_qty: 4,
      reorder_qty: 12,
      supplier: "Bürobedarf Nord",
      price: "6.90",
      building: "Gebäude A",
      room: "Lagerraum",
      cabinet: "Schrank S1",
      shelf: "Fach 2",
      notes: "",
    },
  ],
};
