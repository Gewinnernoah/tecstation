# Veranstaltungen

Mitgelieferte Erweiterung für die Veranstaltungsseite von TEC Station: Liste, Detailansicht und alle Dialoge für Planung, Aufgaben, Technik, Zeitplan, Personal, Material, Budget, Dokumente, Protokoll und Nachbereitung.

## Manifest

- `id`: `events`
- `permission`: `events.view` (Bearbeiten und Verwalten prüft weiterhin `events.manage` im Kern)
- `client`: `client.js`
- `server`: `server.js`

## Aufbau

- **Oberfläche:** `client.js` registriert die Navigation **Veranstaltungen** in der Gruppe **Erweiterungen** und die Seiten `/plugins/events` sowie `/plugins/events/:id`. Die Oberfläche nutzt die vorhandenen Kernmodule für UI-Hilfen, Formulare, Bestätigungsdialoge und das Kalender-Abo (`/js/ui.js`, `/js/form-modal.js`, `/js/views/shared.js`, `/js/views/calendar.js`, `/shared/domain.js`).
- **Quellen und Build:** Die lesbaren Quellmodule liegen im Hauptprojekt unter [`tools/plugin-src/events-src/`](https://github.com/Gewinnernoah/tecstation/tree/main/tools/plugin-src/events-src). `bun run tools/build-events-client.ts` bündelt sie zu `client.js` (Kernmodule bleiben extern).
- **API-Zugriff:** `server.js` stellt die Plugin-Routen `/api/plugins/events/proxy/events...` und `/api/plugins/events/proxy/event-templates...` bereit. Sie prüfen die Manifest-Berechtigung `events.view` und leiten die Anfrage intern an die Kern-APIs `/api/events...` und `/api/event-templates...` weiter (mit Sitzung, Same-Origin-Schutz und der ursprünglichen Client-Adresse für das Audit-Protokoll). Andere Pfade lehnt der Proxy ab. JSON-Aufrufe und Uploads der Oberfläche laufen über diesen Proxy; direkte Downloads und Dateien (CSV unter `/api/events-export`, ICS unter `/api/calendar/export.ics`, Report unter `/api/events/:id/report`, Dateien unter `/files/...`) bleiben Kern-Endpunkte.
- **Kern:** Datenbanktabellen, Berechtigungen und die Kern-APIs unter `/api/events...` bleiben im Kern. Kalender, Übersicht, Aufgaben, Räume, persönliches Kalender-Abo und Benachrichtigungen verwenden sie weiterhin. Die Tabellen `events`, `event_tasks`, `event_crew` und weitere Veranstaltungsdaten bleiben in der Datenbank.

## Installation und Entfernen

Das Release `events-1.0.0.zip` liegt im Repository. Im Panel unter **Admin → Einstellungen → Erweiterungen** den GitHub-Link installieren: `https://github.com/Gewinnernoah/tecstation-plugin-events`. Alternativ auf dem Server (vorher stoppen): `bun run plugins -- install https://github.com/Gewinnernoah/tecstation-plugin-events`. Nach dem Entfernen verschwindet die Navigation **Veranstaltungen**; die Veranstaltungsdaten bleiben erhalten und erscheinen nach erneuter Installation wieder. Alte Pfade `#/events` und `#/events/:id` leiten bei aktiver Erweiterung auf `#/plugins/events...` um (Query-Parameter wie `?tab=...` bleiben erhalten) und zeigen ohne Erweiterung einen Hinweis auf die fehlende Installation.

## Doku

[API-Referenz Veranstaltungen](https://github.com/Gewinnernoah/tecstation/blob/main/API.md#12-veranstaltungen)
