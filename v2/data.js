/* TEC Station V2 – Beispieldaten für die Vorschau (Schulzentrum Lintorf, fiktiver Schultag) */
(function () {
  'use strict';

  window.TEC_DATA = {
    today: '2026-12-10',
    user: { name: 'Frau Klein', initials: 'FK', role: 'Ausleihteam' },
    day: {
      date: 'Donnerstag, 10. Dezember',
      lesson: '2. Stunde',
      time: '08:50–09:35',
      nextBreak: 'Große Pause · 09:35–09:55'
    },
    stats: { devices: 412, rooms: 66, activeLoans: 38, serverUptime: '6 Tage, 4 Std.' },

    devices: [
      { id: 'd1', inv: 'TEC-2104', name: 'Tablet-Koffer 12', category: 'Tablets', room: 'R112', place: 'Schrank A · Regal 2', status: 'borrowed', note: 'an Frau Schneider · fällig 4. Stunde', serial: 'Koffer 12 / 12 Tablets', bought: 'Aug 2024', audited: '8. Dez 2026',
        history: [{ date: '8. Dez 2026', text: 'Inventur geprüft, alle 12 Ladekabel vorhanden' }, { date: '10. Nov 2026', text: 'Tablet 7 ausgetauscht' }] },
      { id: 'd2', inv: 'TEC-2105', name: 'iPad (9. Generation)', category: 'Tablets', room: 'R204', place: 'Schrank B · Regal 1', status: 'available', note: 'heute zurückgegeben', serial: 'DMPF4K2Q8M', bought: 'Mär 2023', audited: '8. Dez 2026',
        history: [{ date: '8. Dez 2026', text: 'Inventur geprüft' }, { date: '2. Okt 2026', text: 'Displayfolie erneuert' }] },
      { id: 'd3', inv: 'TEC-3150', name: 'Beamer Epson EB-FH52', category: 'Präsentation', room: 'R204', place: 'Deckenmontage', status: 'maintenance', note: 'kein Bild · Ticket TIC-2041 · Wartung läuft', serial: 'X4LQ3F019K', bought: 'Jan 2022', audited: '3. Dez 2026',
        history: [{ date: '10. Dez 2026', text: 'Kein Bild gemeldet, Ticket TIC-2041 · Wartung gestartet' }, { date: '14. Jun 2026', text: 'Lampe gereinigt' }] },
      { id: 'd4', inv: 'TEC-3155', name: 'Dokumentenkamera Aver U50', category: 'Präsentation', room: 'R118', place: 'Schrank 1', status: 'available', note: 'letzte Prüfung 12. Nov.', serial: 'AV50-2291', bought: 'Sep 2023', audited: '8. Dez 2026',
        history: [{ date: '12. Nov 2026', text: 'Funktionstest bestanden' }, { date: '12. Nov 2026', text: 'Inventur geprüft' }] },
      { id: 'd5', inv: 'TEC-4120', name: 'Notebook-Koffer 16', category: 'Notebooks', room: 'R204', place: 'Lehrerzimmer · Fach 2', status: 'borrowed', note: 'an Herrn Yilmaz · fällig 4. Stunde', serial: 'Koffer 16 / 16 Notebooks', bought: 'Mai 2024', audited: '8. Dez 2026',
        history: [{ date: '8. Dez 2026', text: 'Inventur geprüft' }, { date: '19. Sep 2026', text: 'Notebook 4 neu aufgesetzt' }] },
      { id: 'd6', inv: 'TEC-5121', name: 'Mikrofon-Set Rode Wireless Go', category: 'Ton', room: 'Aula', place: 'Tonraum · Regal 1', status: 'borrowed', note: 'an Frau Brandt · überfällig seit gestern', serial: 'RWGO-7712', bought: 'Feb 2024', audited: '8. Dez 2026',
        history: [{ date: '8. Dez 2026', text: 'Inventur geprüft' }, { date: '30. Sep 2026', text: 'Windschutz erneuert' }] },
      { id: 'd7', inv: 'TEC-6140', name: 'LEGO Education Spike Prime', category: 'Robotik', room: 'R305', place: 'Regal 3 · Kiste 2', status: 'available', note: 'vollständig · 528 Teile', serial: 'SP-0458', bought: 'Okt 2023', audited: '8. Dez 2026',
        history: [{ date: '8. Dez 2026', text: 'Vollständigkeit geprüft' }, { date: '8. Dez 2026', text: 'Inventur geprüft' }] },
      { id: 'd8', inv: 'TEC-7100', name: '3D-Drucker Prusa MK4', category: 'Werkstatt', room: 'TEC-Raum', place: 'Werkbank 1', status: 'available', note: 'druckt gerade · DRK-118', serial: 'MK4-31102', bought: 'Jan 2025', audited: '8. Dez 2026',
        history: [{ date: '10. Dez 2026', text: 'Druckauftrag DRK-118 gestartet' }, { date: '1. Dez 2026', text: 'Düse gereinigt' }] },
      { id: 'd9', inv: 'TEC-2230', name: 'Kamera Canon EOS 250D', category: 'Foto', room: 'TEC-Raum', place: 'Schrank 2 · Fach 1', status: 'borrowed', note: 'an Frau Neumann · fällig 6. Stunde', serial: 'CN-250D-88214', bought: 'Mär 2023', audited: '8. Dez 2026',
        history: [{ date: '8. Dez 2026', text: 'Inventur geprüft' }, { date: '21. Okt 2026', text: 'Objektiv gereinigt' }] },
      { id: 'd10', inv: 'TEC-1102', name: 'Presenter Logitech Spotlight', category: 'Zubehör', room: 'Sekretariat', place: 'Schrank 1 · Fach 3', status: 'available', note: 'Akku geladen', serial: 'LGS-9921', bought: 'Jun 2023', audited: '8. Dez 2026',
        history: [{ date: '8. Dez 2026', text: 'Inventur geprüft' }, { date: '14. Nov 2026', text: 'Akku geprüft' }] },
      { id: 'd11', inv: 'TEC-8410', name: 'WLAN-Accesspoint 2. OG', category: 'Netzwerk', room: '2. OG', place: 'Flur · Deckenmontage', status: 'defective', note: 'keine Verbindung seit 08:40 · TIC-2038', serial: 'U6-88123', bought: 'Aug 2022', audited: '8. Dez 2026',
        history: [{ date: '10. Dez 2026', text: 'Ausfall gemeldet, Ticket TIC-2038' }, { date: '2. Dez 2026', text: 'Firmware aktualisiert' }] },
      { id: 'd12', inv: 'TEC-2110', name: 'Tablet-Koffer 7', category: 'Tablets', room: 'R112', place: 'Schrank A · Regal 1', status: 'borrowed', note: 'an Herrn Okafor · überfällig seit gestern', serial: 'Koffer 7 / 10 Tablets', bought: 'Aug 2024', audited: '8. Dez 2026',
        history: [{ date: '8. Dez 2026', text: 'Inventur geprüft' }, { date: '5. Nov 2026', text: 'Tablet 3 neu eingerichtet' }] },
      { id: 'd13', inv: 'TEC-3160', name: 'Interaktives Display Samsung 65"', category: 'Präsentation', room: 'R305', place: 'Wandmontage', status: 'available', note: 'letzte Prüfung 20. Nov.', serial: 'SM65-44120', bought: 'Apr 2024', audited: '8. Dez 2026',
        history: [{ date: '20. Nov 2026', text: 'Panel und Stift funktionsfähig' }, { date: '8. Dez 2026', text: 'Inventur geprüft' }] },
      { id: 'd14', inv: 'TEC-5130', name: 'Aktiv-Lautsprecher-Anlage', category: 'Ton', room: 'Aula', place: 'Tonraum · Regal 2', status: 'maintenance', note: 'Brummen · Ticket TIC-2031', serial: 'QSC-K12-2x', bought: 'Okt 2021', audited: '8. Dez 2026',
        history: [{ date: '9. Dez 2026', text: 'Brummen gemeldet, Ticket TIC-2031' }, { date: '8. Dez 2026', text: 'Inventur geprüft' }] }
    ],

    loans: {
      pickups: [
        { id: 'p1', code: 'AUS-2421', teacher: 'Frau Schneider', items: 'Tablet-Koffer 5 · 12 Tablets', room: 'R112', slot: '2. Stunde · jetzt' },
        { id: 'p2', code: 'AUS-2422', teacher: 'Herr Yilmaz', items: 'Notebook-Koffer 11 · 16 Notebooks', room: 'R204', slot: '3. Stunde · 09:55' },
        { id: 'p3', code: 'AUS-2423', teacher: 'Frau Neumann', items: 'Kamera Sony Alpha 6400', room: 'R305', slot: '4. Stunde · 10:45' }
      ],
      returns: [
        { id: 'r1', code: 'AUS-2412', teacher: 'Frau Neumann', items: 'Tablet-Koffer 9 · 10 Tablets', room: 'R305', slot: '2. Stunde · 09:35' },
        { id: 'r2', code: 'AUS-2414', teacher: 'Herr Yilmaz', items: 'Presenter Logitech Spotlight', room: 'R204', slot: '2. Stunde · 09:35' },
        { id: 'r3', code: 'AUS-2416', teacher: 'Frau Schneider', items: 'Dokumentenkamera Aver U50', room: 'R112', slot: '3. Stunde · 10:40' }
      ],
      requests: [
        { id: 'q1', code: 'AUS-2426', teacher: 'Herr Yilmaz', items: 'Dokumentenkamera Aver U50 + Presenter', room: 'R118', slot: '4. Stunde · 10:45–11:30', ago: 'vor 18 Min.' },
        { id: 'q2', code: 'AUS-2427', teacher: 'Frau Schneider', items: 'Tablet-Koffer 3 · 10 Tablets', room: 'R112', slot: '4. Stunde · 10:45–11:30', ago: 'vor 26 Min.' },
        { id: 'q3', code: 'AUS-2428', teacher: 'Herr Okafor', items: 'Dokumentenkamera Aver U50', room: 'Aula', slot: '5.–6. Stunde · 11:45–13:20', ago: 'vor 41 Min.' },
        { id: 'q4', code: 'AUS-2429', teacher: 'Frau Neumann', items: 'LEGO Education Spike Prime', room: 'R305', slot: 'Morgen · 1.–2. Stunde', ago: 'vor 1 Std.' },
        { id: 'q5', code: 'AUS-2430', teacher: 'Frau Brandt', items: 'Presenter Logitech Spotlight', room: 'Aula', slot: 'Freitag · 1.–2. Stunde', ago: 'vor 2 Std.' }
      ],
      active: [
        { id: 'a1', code: 'AUS-2405', teacher: 'Frau Schneider', items: 'Tablet-Koffer 12 · 12 Tablets', room: 'R112', due: 'Heute, 4. Stunde (10:40)' },
        { id: 'a2', code: 'AUS-2409', teacher: 'Herr Yilmaz', items: 'Notebook-Koffer 16', room: 'R204', due: 'Heute, 4. Stunde (10:40)' },
        { id: 'a3', code: 'AUS-2411', teacher: 'Frau Neumann', items: 'Kamera Canon EOS 250D', room: 'R305', due: 'Heute, 6. Stunde (13:20)' },
        { id: 'a4', code: 'AUS-2402', teacher: 'Frau Schneider', items: 'Tablet-Koffer 8 · 12 Tablets', room: 'R112', due: 'Morgen, 2. Stunde (08:50)' }
      ],
      overdue: [
        { id: 'o1', code: 'AUS-2396', teacher: 'Herr Okafor', items: 'Tablet-Koffer 7 · 10 Tablets', room: 'R112', due: 'Gestern, 13:20', late: '1 Tag überfällig' },
        { id: 'o2', code: 'AUS-2398', teacher: 'Frau Brandt', items: 'Mikrofon-Set Rode Wireless Go', room: 'Aula', due: 'Gestern, 15:30', late: '1 Tag überfällig' },
        { id: 'o3', code: 'AUS-2401', teacher: 'Herr Yilmaz', items: 'Notebook-Koffer 7 · 14 Notebooks', room: 'R204', due: 'Gestern, 11:30', late: '1 Tag überfällig' }
      ]
    },

    tickets: [
      { id: 't1', code: 'TIC-2041', title: 'Beamer in R204 zeigt kein Bild', category: 'Beamer', room: 'R204', priority: 'Dringend', status: 'Offen', reporter: 'Frau Schneider', assignee: null, created: 'Heute, 08:05', ago: 'vor 1 Std.', sla: 'Erste Antwort überfällig seit 17 Min.',
        description: 'Seit heute Morgen bleibt die Projektion schwarz. Die Statusleuchte am Beamer ist grün, der Eingang steht auf HDMI 1. Ein Neustart über die Fernbedienung hat nichts geändert.',
        replies: [{ from: 'teacher', name: 'Frau Schneider', time: '08:05', text: 'Der Beamer in R204 zeigt kein Bild. Ich unterrichte dort ab der ersten Stunde.' }] },
      { id: 't2', code: 'TIC-2040', title: 'Dokumentenkamera wird nicht erkannt', category: 'Präsentation', room: 'R118', priority: 'Hoch', status: 'In Bearbeitung', reporter: 'Herr Yilmaz', assignee: 'T. Kaya', created: 'Heute, 07:52', ago: 'vor 1 Std.', sla: 'Erste Antwort am selben Tag',
        description: 'Die Dokumentenkamera liefert kein Bildsignal über HDMI. Das USB-Kabel wurde bereits getauscht, der Monitor bleibt schwarz.',
        replies: [{ from: 'teacher', name: 'Herr Yilmaz', time: '07:52', text: 'Die Dokumentenkamera in R118 wird nicht erkannt.' }, { from: 'staff', name: 'T. Kaya', time: '08:20', text: 'Ich habe das HDMI-Kabel getauscht. Bitte prüfen Sie, ob die Kamera jetzt ein Bild liefert.' }] },
      { id: 't3', code: 'TIC-2038', title: 'WLAN bricht im 2. OG regelmäßig ab', category: 'Netzwerk', room: '2. OG', priority: 'Dringend', status: 'In Bearbeitung', reporter: 'Frau Neumann', assignee: 'T. Kaya', created: 'Heute, 08:40', ago: 'vor 32 Min.', sla: 'Erste Antwort fällig in 28 Min.',
        description: 'Seit 08:40 meldet der Accesspoint an der Decke im 2. OG nicht mehr. Die Messung zeigt 22 Mbit/s und 64 ms Ping in R204.',
        replies: [{ from: 'teacher', name: 'Frau Neumann', time: '08:40', text: 'Im 2. OG bricht das WLAN bei allen Geräten ab.' }, { from: 'staff', name: 'T. Kaya', time: '08:52', text: 'Der Accesspoint ist nicht erreichbar. Ich prüfe die PoE-Versorgung.' }] },
      { id: 't4', code: 'TIC-2036', title: 'Tablet 7 aus Koffer 12 startet nicht', category: 'Tablets', room: 'R112', priority: 'Normal', status: 'Offen', reporter: 'Frau Schneider', assignee: null, created: 'Gestern, 14:10', ago: 'gestern', sla: 'Erste Antwort am selben Tag',
        description: 'Tablet 7 aus dem Koffer 12 bleibt beim Startbildschirm hängen. Ein Neustart mit Halten der Ein/Aus-Taste hat nichts gebracht.',
        replies: [{ from: 'teacher', name: 'Frau Schneider', time: '14:10', text: 'Tablet 7 startet nicht mehr. Die anderen elf Geräte laufen.' }] },
      { id: 't5', code: 'TIC-2035', title: 'Maus in R305 reagiert nicht', category: 'EDV', room: 'R305', priority: 'Normal', status: 'Offen', reporter: 'Herr Okafor', assignee: null, created: 'Gestern, 11:22', ago: 'gestern', sla: 'Erste Antwort am selben Tag',
        description: 'Die Maus am Lehrerarbeitsplatz in R305 reagiert nicht. Der Empfänger steckt hinten am Rechner, Batterien wurden gewechselt.',
        replies: [{ from: 'teacher', name: 'Herr Okafor', time: '11:22', text: 'Die Maus in R305 reagiert nicht.' }] },
      { id: 't6', code: 'TIC-2033', title: '3D-Drucker meldet Filament-Stau', category: '3D-Druck', room: 'TEC-Raum', priority: 'Normal', status: 'Wartet auf Antwort', reporter: 'Herr Okafor', assignee: 'T. Kaya', created: 'Gestern, 09:05', ago: 'gestern', sla: 'Antwort an die Lehrkraft gesendet',
        description: 'Der Prusa MK4 hat am Extruder einen Filament-Stau gemeldet. Der Druck wurde gestoppt, das Filament ließ sich nicht von Hand zurückziehen.',
        replies: [{ from: 'teacher', name: 'Herr Okafor', time: '09:05', text: 'Der Drucker meldet einen Filament-Stau.' }, { from: 'staff', name: 'T. Kaya', time: '09:40', text: 'Bitte das Hotend nicht weiter aufheizen. Ich komme in der großen Pause vorbei.' }] },
      { id: 't7', code: 'TIC-2031', title: 'Lautsprecher in der Aula brummt', category: 'Ton', room: 'Aula', priority: 'Normal', status: 'In Bearbeitung', reporter: 'Frau Brandt', assignee: 'T. Kaya', created: '8. Dez, 15:18', ago: 'vor 2 Tagen', sla: 'Rückmeldung bis Freitag',
        description: 'Beim Anschluss eines Mikrofons brummt die aktive Lautsprecheranlage in der Aula dauerhaft. Das Brummen verschwindet, sobald das Mikrofon getrennt wird.',
        replies: [{ from: 'teacher', name: 'Frau Brandt', time: '15:18', text: 'Die Lautsprecher in der Aula brummen.' }, { from: 'staff', name: 'T. Kaya', time: '08:10', text: 'Ich tausche zuerst das XLR-Kabel und prüfe danach den Verstärker.' }] },
      { id: 't8', code: 'TIC-2029', title: 'Neues Notebook-Konto für Frau Neumann', category: 'Geräte', room: 'Sekretariat', priority: 'Niedrig', status: 'Gelöst', reporter: 'Frau Klein', assignee: 'Frau Klein', created: '8. Dez, 10:02', ago: 'vor 2 Tagen', sla: 'Abgeschlossen am 8. Dez',
        description: 'Frau Neumann braucht ein neues Benutzerkonto für das Lehrer-Notebook in R305.',
        replies: [{ from: 'staff', name: 'Frau Klein', time: '11:30', text: 'Konto angelegt und auf dem Notebook eingerichtet.' }] }
    ],

    printers: [
      { id: 'mk4', name: 'Prusa MK4', location: 'Werkstatt', state: 'printing', jobId: 'j1' },
      { id: 'mini', name: 'Prusa MINI+', location: 'Ausgabe', state: 'idle', jobId: null }
    ],
    jobs: [
      { id: 'j1', code: 'DRK-118', title: 'Halterung für Tablet-Ständer', teacher: 'Herr Okafor', printerId: 'mk4', status: 'printing', progress: 64, layer: '148 / 230', eta: '10:42', filament: 'PLA Grün' },
      { id: 'j2', code: 'DRK-119', title: 'Ersatzteil Kabelklemme', teacher: 'Herr Yilmaz', printerId: 'mini', status: 'waiting', filament: 'PLA Schwarz' },
      { id: 'j3', code: 'DRK-120', title: 'Schlüsselanhänger Robotik-AG', teacher: 'Frau Schneider', printerId: null, status: 'pending', filament: 'PLA Grün' },
      { id: 'j4', code: 'DRK-117', title: 'Gehäuse für Feinstaubsensor', teacher: 'Frau Neumann', printerId: 'mk4', status: 'ready', filament: 'PETG Transparent', pickup: 'Ausgabe · Fach 3' }
    ],
    filaments: [
      { name: 'PLA Grün', grams: 640, min: 200, swatch: '#3f7f5f' },
      { name: 'PLA Schwarz', grams: 180, min: 200, swatch: '#2b302d' },
      { name: 'PETG Transparent', grams: 480, min: 200, swatch: '#d9d2c2' }
    ],

    network: {
      score: 86, target: 75, updated: '09:05', interval: '15 Minuten',
      floors: ['EG', '1. OG', '2. OG', '3. OG'],
      rooms: [
        { floor: 'EG', name: 'Aula', use: 'Veranstaltungen', speed: 48, ping: 24, score: 62, tip: 'Ping 24 ms im EG. Kanalbelegung durch Lehrer-WLAN prüfen.' },
        { floor: 'EG', name: 'Mensa', use: 'Mittagessen', speed: 64, ping: 14, score: 88 },
        { floor: 'EG', name: 'Sekretariat', use: 'Verwaltung', speed: 71, ping: 9, score: 96 },
        { floor: 'EG', name: 'Lehrerzimmer', use: 'Arbeitsraum', speed: 66, ping: 11, score: 92 },
        { floor: '1. OG', name: 'R104', use: 'Unterricht', speed: 70, ping: 10, score: 93 },
        { floor: '1. OG', name: 'R112', use: 'Unterricht', speed: 62, ping: 13, score: 89 },
        { floor: '1. OG', name: 'R118', use: 'Unterricht', speed: 39, ping: 28, score: 58, tip: 'Nur 39 Mbit/s im Durchschnitt. Accesspoint 1. OG Ost neu ausrichten.' },
        { floor: '1. OG', name: 'R121', use: 'Unterricht', speed: 58, ping: 15, score: 84 },
        { floor: '2. OG', name: 'R204', use: 'Unterricht', speed: 22, ping: 64, score: 41, tip: 'Accesspoint 2. OG Mitte sendet schwach. Kanalwechsel auf 36 und PoE prüfen.' },
        { floor: '2. OG', name: 'R211', use: 'Unterricht', speed: 57, ping: 16, score: 82 },
        { floor: '2. OG', name: 'R218', use: 'Unterricht', speed: 65, ping: 11, score: 94 },
        { floor: '2. OG', name: 'R224', use: 'Unterricht', speed: 60, ping: 13, score: 87 },
        { floor: '3. OG', name: 'R305', use: 'Informatik', speed: 63, ping: 12, score: 90 },
        { floor: '3. OG', name: 'R312', use: 'Unterricht', speed: 69, ping: 9, score: 95 },
        { floor: '3. OG', name: 'R318', use: 'Unterricht', speed: 27, ping: 52, score: 47, tip: 'Nur 27 Mbit/s im Durchschnitt. Accesspoint 3. OG West neu ausrichten.' },
        { floor: '3. OG', name: 'R324', use: 'Musik', speed: 54, ping: 17, score: 81 }
      ],
      outage: { floor: '2. OG', title: 'Accesspoint im 2. OG nicht erreichbar', text: 'Seit 08:40 meldet der Accesspoint an der Decke nicht. Ursache vermutlich PoE-Versorgung. Ticket TIC-2038 ist in Bearbeitung.', ticketId: 't3' }
    },

    tasks: [
      { id: 'w1', title: 'Beamer R204: Lampe prüfen und Filter reinigen', area: 'R204', interval: 180, due: '2026-12-08', assignee: 'T. Kaya' },
      { id: 'w2', title: 'Feuerlöscher TEC-Raum: Sichtprüfung', area: 'TEC-Raum', interval: 365, due: '2026-12-10', assignee: 'Frau Klein' },
      { id: 'w3', title: 'Tablet-Koffer 12: Ladekabel prüfen', area: 'R112', interval: 60, due: '2026-12-10', assignee: 'Herr Okafor' },
      { id: 'w4', title: '3D-Drucker Prusa MK4: Düse reinigen', area: 'TEC-Raum', interval: 90, due: '2026-12-18', assignee: 'Herr Okafor' },
      { id: 'w5', title: 'Aula-Ton: Mikrofone testen', area: 'Aula', interval: 90, due: '2026-12-22', assignee: 'Frau Klein' },
      { id: 'w6', title: 'R305: Beamer-Filter wechseln', area: 'R305', interval: 180, due: '2027-01-07', assignee: 'T. Kaya' }
    ],
    evidences: [
      { task: 'WLAN-Accesspoints 2. OG: Sichtprüfung', note: 'Alle drei Accesspoints leuchten grün, Kabel sitzen fest.', by: 'T. Kaya', date: '2026-12-04' },
      { task: 'Aula-Ton: Verkabelung prüfen', note: 'XLR-Kabel 3 getauscht, Brummen beseitigt.', by: 'T. Kaya', date: '2026-12-02' }
    ],

    notifications: [
      { title: '3 Ausleihen überfällig', text: 'Tablet-Koffer 7 ist seit gestern bei Herrn Okafor.', time: '09:02', tone: 'crit', route: 'ausleihe', tab: 'overdue' },
      { title: 'PLA Schwarz wird knapp', text: 'Nur noch 180 g im Bestand, Mindestbestand 200 g.', time: '08:45', tone: 'warn', route: 'druck' },
      { title: 'Beamer-Ausfall in R204', text: 'Ticket TIC-2041 wurde von Frau Schneider gemeldet.', time: '08:05', tone: 'warn', route: 'tickets', ticketId: 't1' }
    ]
  };
})();
