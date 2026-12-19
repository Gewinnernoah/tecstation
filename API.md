# TEC Station API – ausführliche Referenz

Diese Referenz beschreibt die HTTP-API von TEC Station, die Authentifizierung, Berechtigungen, alle Endpunkte, den WebSocket, die Datei- und Kalender-Endpunkte sowie die API für Erweiterungen (Plugins).

- Basis-URL lokal: `http://127.0.0.1:8787`
- API-Präfix: `/api`
- Format: JSON (UTF-8), Uploads als `multipart/form-data`
- Alle Zeitstempel sind **Millisekunden seit 1970 (Unix-Zeit)**. Datumsfelder wie `purchase_date` oder `warranty_end` sind Zeichenketten im Format `JJJJ-MM-TT`.
- IDs sind UUID-Zeichenketten. Lesbare Codes (`INV-2026-0001`, `L-2026-0001`, `TIC-2026-0001`, `PRN-2026-0001`) werden automatisch erzeugt.
- Voraussetzungen und Betrieb: siehe [README.md](README.md), [INSTALLATION.md](INSTALLATION.md), [BETRIEB.md](BETRIEB.md) und [DATENBANK.md](DATENBANK.md).

## Inhalt

1. Grundlagen · 2. Authentifizierung und Sitzungen · 3. Rollen und Berechtigungen · 4. System und Gesundheit · 5. Inventar · 6. Ausleihe · 7. Support-Tickets · 8. 3D-Druck · 9. Gebäude und Netzwerk · 10. Dashboard und Auswertungen · 11. Hilfe · 12. Veranstaltungen · 13. Aufgaben und Projekte · 14. Administration · 15. CSV-Import · 16. Passwortmanager · 17. Persönlicher Bereich und Kalender · 18. Plugins über HTTP · 19. WebSocket · 20. Plugin-API · 21. Schnellreferenz · 22. Änderungen und Prüfung

## 1. Grundlagen

### 1.1 Anfragen und Antworten

- JSON-Anfragen brauchen `Content-Type: application/json`. Der JSON-Body darf höchstens 2 MB groß sein.
- Uploads senden `multipart/form-data`. Die allgemeine Obergrenze ist `TEC_MAX_UPLOAD_MB` (Standard 250 MB). Einzelne Endpunkte haben kleinere Grenzen (z. B. Modell-Uploads, Bilder, CSV-Import).
- Antworten sind JSON, sofern nicht anders angegeben (CSV, ICS, SVG, PDF, Dateien).
- Listen-Endpunkte liefern in der Regel ein Objekt mit einem Array, zum Beispiel `{ "items": [...] }`, `{ "loans": [...], "total": 12 }` oder `{ "tickets": [...], "total": 4 }`.

### 1.2 Fehlerformat

Fehler haben diese Form:

```json
{
  "error": "Für diese Aktion fehlt die Berechtigung.",
  "code": "FORBIDDEN",
  "details": {}
}
```

`details` ist optional. Bei unerwarteten Serverfehlern kommt zusätzlich eine `request_id` für das Serverprotokoll.

| HTTP-Status | Bedeutung | Typische Codes |
| --- | --- | --- |
| 400 | Ungültige Eingabe | `BAD_REQUEST`, `INVALID_JSON`, `WRONG_PASSWORD`, `WEAK_PASSWORD`, `ROOM_REQUIRED`, `OVERRIDE_REASON_REQUIRED`, `MISSING_MAPPING`, `INVALID_TITLE` |
| 401 | Nicht angemeldet, Sitzung abgelaufen oder Konto gesperrt | `UNAUTHENTICATED`, `SESSION_EXPIRED`, `INVALID_CREDENTIALS`, `PASSKEY_FAILED`, `INVALID_2FA_CODE`, `LOCKED` |
| 403 | Keine Berechtigung oder Cross-Origin blockiert | `FORBIDDEN`, `CROSS_ORIGIN`, `AUDIENCE_RESTRICTED`, `PASSWORD_LOGIN_DISABLED` |
| 404 | Datensatz nicht gefunden | `NOT_FOUND` |
| 409 | Konflikt mit dem aktuellen Datenstand | `DOUBLE_BOOKED`, `STALE_UPDATE`, `INVALID_STATE`, `OUTSIDE_BREAK`, `LAST_ADMIN`, `NOT_ENOUGH_FILAMENT`, `WIP_LIMIT`, `DEPENDENCY_OPEN` |
| 410 | Import-Sitzung abgelaufen | `IMPORT_EXPIRED` |
| 413 | Datei oder Anfrage zu groß | `FILE_TOO_LARGE`, `TOO_LARGE` |
| 415 | Dateityp nicht erlaubt | `UNSUPPORTED_TYPE` |
| 422 | Inhalt kann nicht verarbeitet werden | `INVALID_MODEL`, `MODEL_TOO_BIG`, `MODEL_DOES_NOT_FIT` |
| 429 | Zu viele Versuche | `RATE_LIMITED`, `LOCKED` |
| 500 | Unerwarteter Serverfehler | `SERVER_ERROR` |

### 1.3 Same-Origin-Schutz

Alle schreibenden Anfragen (`POST`, `PUT`, `PATCH`, `DELETE`) müssen vom selben Ursprung kommen wie die Anwendung. Der Server prüft den Header `Origin` und `Sec-Fetch-Site`. Bei einer anderen Website antwortet er mit `403 CROSS_ORIGIN`.

- Es gibt keine CORS-Freigaben für fremde Websites.
- `GET`, `HEAD` und `OPTIONS` sind von dieser Prüfung ausgenommen.
- Beim Zugriff über einen Reverse-Proxy muss der Proxy `Origin` unverändert weitergeben. Details stehen in [README.md](README.md) unter **Production deployment**.

### 1.4 Sitzung und Nebenläufigkeit

- Die Anmeldung setzt das Cookie `tec_session` (`HttpOnly`, `SameSite=Lax`, bei HTTPS zusätzlich `Secure`).
- Die Sitzung läuft nach Inaktivität ab (`security.session_idle_minutes`, Standard 20 Minuten) und nach Ablauf der Höchstdauer (`security.session_max_hours`, Standard 12 Stunden). Ausgenommene Konten (`auto_logout_exempt` oder Admins bei aktivem `admin_idle_exempt`) überspringen beide Grenzen und laufen nicht automatisch ab.
- Bearbeitbare Datensätze (Geräte, Ausleihen, Tickets, Räume, Veranstaltungen, Aufgaben, Projekte, Hilfeartikel, Passwort-Einträge) prüfen bei `PATCH` optional `updated_at` oder `version` aus dem zuletzt geladenen Datensatz. Stimmt der Wert nicht, antwortet der Server mit `409 STALE_UPDATE` und `details.current_updated_at`.
- Änderungen werden über den WebSocket als `data:changed` gemeldet (Abschnitt 19).

### 1.5 Wiederholversuche und Ratenbegrenzung

Die Web-App wiederholt lesende Anfragen nach Netzwerkfehlern oder `408`, `425`, `429`, `500`, `502`, `503`, `504` einmal. Schreibende Anfragen werden nicht automatisch wiederholt. Der Server begrenzt unter anderem Anmeldungen, 2FA-Versuche, Kommentare, Uploads, Passwort-Abfragen und Kalender-Feeds pro Konto und IP-Adresse. Bei Überschreitung antwortet er mit `429 RATE_LIMITED`. Gesperrte Konten erhalten `401 LOCKED`.

## 2. Authentifizierung und Sitzungen

### 2.1 Ablauf der Anmeldung

1. `POST /api/auth/login` mit `username` und `password`.
2. Ohne aktive Zwei-Faktor-Authentifizierung enthält die Antwort `user`, `unread`, `schedule`, `security` und setzt das Sitzungscookie.
3. Mit aktiver Zwei-Faktor-Authentifizierung antwortet der Server mit `requires_2fa: true`, `challenge_token` und `expires_at`. Danach `POST /api/auth/2fa/login` mit `challenge_token` und `code` (TOTP oder Wiederherstellungscode) senden. Erst diese Antwort setzt das Sitzungscookie.
4. Alternativ ist die Anmeldung per Passkey/Fingerabdruck möglich (`POST /api/auth/webauthn/login-options` und `POST /api/auth/webauthn/login`).

Beispiel mit Cookie-Datei:

```bash
curl -sS -c cookies.txt -X POST http://127.0.0.1:8787/api/auth/login \
  -H "Content-Type: application/json" \
  -H "Origin: http://127.0.0.1:8787" \
  -d '{"username":"a.meyer","password":"IhrPasswort"}'

curl -sS -b cookies.txt http://127.0.0.1:8787/api/auth/me
```

### 2.2 Endpunkte

| Methode | Pfad | Zugriff | Beschreibung |
| --- | --- | --- | --- |
| GET | `/api/setup/status` | öffentlich | Prüft, ob die Ersteinrichtung nötig ist. Liefert Version, Schulname, Demo-Hinweis, Passwort-Mindestlänge und Zeitzonenvorschlag. |
| POST | `/api/setup` | öffentlich | Ersteinrichtung: `school_name`, `display_name`, `username`, `password`, `timezone`, optional `load_demo`. Legt den ersten Administrator an, meldet ihn an und setzt das Sitzungscookie. Nur einmal möglich (`409 ALREADY_SETUP`). |
| POST | `/api/auth/login` | öffentlich | Passwort-Anmeldung: `username`, `password`. Antwortet mit Sitzungsdaten oder `requires_2fa`. |
| POST | `/api/auth/2fa/login` | öffentlich | Zweiter Schritt der Anmeldung: `challenge_token`, `code`. Setzt das Sitzungscookie. |
| POST | `/api/auth/webauthn/login-options` | öffentlich | Erzeugt Optionen und `challenge_id` für die Passkey-Anmeldung. Optional `username`; die Antwort verrät nicht, ob ein Konto existiert. |
| POST | `/api/auth/webauthn/login` | öffentlich | Schließt die Passkey-Anmeldung ab: `challenge_id`, `response`. Setzt das Sitzungscookie. |
| POST | `/api/auth/kiosk-login-options` | öffentlich | Optionen für die Passkey-Anmeldung am Kiosk sowie `has_staff_passkey`. |
| POST | `/api/auth/logout` | öffentlich | Widerruft die aktuelle Sitzung und löscht das Cookie. |
| GET | `/api/auth/me` | angemeldet | Liefert `user`, `unread`, `schedule` und `security`-Einstellungen der aktuellen Sitzung. Ohne Sitzung `401`. |
| POST | `/api/auth/heartbeat` | angemeldet | Aktualisiert die Sitzungsaktivität. Liefert `server_time`, `idle_minutes`, `exempt`, `unread`, `session_started`. |
| POST | `/api/auth/password` | angemeldet | Ändert das eigene Passwort: `current`, `next`. Widerruft andere Sitzungen des Kontos. |
| GET | `/api/auth/2fa` | angemeldet | Status der Zwei-Faktor-Authentifizierung: `enabled`, `confirmed_at`, `recovery_codes_remaining`, `required`, `required_until`, `required_roles`, `grace_days`. |
| POST | `/api/auth/2fa/setup` | angemeldet | Startet die 2FA-Einrichtung. Braucht das aktuelle Passwort `password`. Liefert `secret`, `otpauth`, `issuer` und QR-Code als Daten-URL (`qr`). |
| POST | `/api/auth/2fa/enable` | angemeldet | Aktiviert 2FA nach Prüfung des Codes `code`. Liefert die neuen Wiederherstellungscodes (`recovery_codes`) einmalig. |
| POST | `/api/auth/2fa/disable` | angemeldet | Deaktiviert 2FA: `password` und `code` (TOTP oder Wiederherstellungscode). |
| POST | `/api/auth/2fa/recovery-codes` | angemeldet | Erzeugt neue Wiederherstellungscodes nach Prüfung von `code`. |
| GET | `/api/auth/passkeys` | angemeldet | Listet die eigenen Passkeys. |
| POST | `/api/auth/webauthn/registration-options` | angemeldet | Erzeugt Optionen (`options`, `challenge_id`) zum Hinterlegen eines Passkeys. |
| POST | `/api/auth/webauthn/register` | angemeldet | Speichert einen Passkey: `challenge_id`, `response`, optional `label`. |
| DELETE | `/api/auth/passkeys/:id` | angemeldet | Entfernt einen eigenen Passkey. |
| GET | `/api/auth/sessions` | angemeldet | Listet die aktiven Sitzungen des Kontos. |
| DELETE | `/api/auth/sessions/:id` | angemeldet | Widerruft eine eigene Sitzung. |

### 2.3 Hinweise zur Sicherheit

- Das Sitzungscookie wird nie in JavaScript gespeichert und nie in Antworten zurückgegeben.
- Passwörter werden mit Argon2id gehasht. Nach zu vielen Fehlversuchen wird das Konto zeitweise gesperrt.
- 2FA-Seeds werden verschlüsselt und an das Benutzerkonto gebunden gespeichert.
- Passkey-Anmeldungen sind an den Host gebunden. Nach einem Domainwechsel müssen Passkeys neu eingerichtet werden.
- Für externe Programme gibt es **keine allgemeinen API-Schlüssel**. Ohne Sitzung erreichbar sind die öffentlichen Endpunkte (z. B. Einrichtung, Anmeldung, Gesundheit), Drucker-Heartbeats (`x-printer-token`), öffentliche Kalender-Feeds (Token in der URL) und Erweiterungen mit eigenen Routen. Ein Skript kann sich wie ein Browser mit Cookie-Sitzung anmelden; dafür denselben Same-Origin-Schutz beachten.

## 3. Rollen und Berechtigungen

Die Tabellen nennen den Zugriff jeder Route. Es bedeutet:

- **öffentlich**: keine Anmeldung nötig.
- **angemeldet**: jede aktive Sitzung, zusätzlich gelten die fachlichen Sichtbarkeitsregeln (z. B. eigene Ausleihen oder eigene Tickets).
- **`inventory.view`** usw.: diese Berechtigung ist nötig.

Administratoren (`admin`) bestehen jede Berechtigungsprüfung. Für alle anderen gilt:

1. Grundrechte aus der Rolle (`admin`, `staff`, `teacher`, `student`).
2. Zusätzlich gewährte Rechte (`permissions`).
3. Abgezogene Rechte (`denied_permissions`) haben Vorrang.
4. Kategorie-Rechte im Passwortmanager können `passwords.view` ergeben.

| Bereich | Berechtigungen |
| --- | --- |
| Inventar | `inventory.view`, `inventory.manage`, `inventory.audit` |
| Ausleihe | `lending.request`, `lending.process`, `lending.approve`, `lending.return`, `lending.override_break`, `lending.view_all` |
| Support | `tickets.view_all`, `tickets.manage`, `tickets.configure` |
| 3D-Druck | `prints.request`, `prints.manage`, `prints.configure` |
| Gebäude & Netzwerk | `monitoring.view`, `monitoring.manage` |
| Auswertungen | `analytics.view`, `insights.view` |
| Veranstaltungen | `events.view`, `events.manage` |
| Aufgaben | `tasks.view`, `tasks.manage` |
| Wissen | `kb.manage` |
| Passwortmanager | `passwords.view`, `passwords.manage`, `passwords.view_all`, `passwords.manage_all`, `passwords.category.<kategorie>`, `passwords.category_manage.<kategorie>` mit `external`, `subprogram`, `service`, `network`, `other` |
| Administration | `users.manage`, `settings.manage`, `audit.view`, `diagnostics.view`, `kiosk.use`, `export.data` |

Standardrechte der Rollen:

- `admin`: alle Rechte.
- `staff`: Inventar, Ausleihe, Support, Druck, Überwachung, Auswertungen, Veranstaltungen, Aufgaben, Hilfe, Passwortmanager (eigene/berechtigte), Kiosk, Hinweise, Export.
- `teacher` und `student`: `inventory.view`, `lending.request`, `prints.request`, `events.view`, `tasks.view`.

## 4. System, Gesundheit und statische Dateien

| Methode | Pfad | Zugriff | Beschreibung |
| --- | --- | --- | --- |
| GET | `/healthz` | öffentlich | Gesundheitscheck: `ok`, `status`, `database`, `version`, `uptime_seconds`, `time`. HTTP 200 bei gesunder Datenbank, sonst 503. |
| GET | `/readyz` | öffentlich | Wie `/healthz`. |
| GET | `/api/health` | öffentlich | Kompakte Gesundheitsantwort mit Version, Datenbankstatus, Clients und Laufzeit. |
| GET | `/api/schedule` | öffentlich | Aktueller Stundenplan-/Pausenzustand für die Anzeige. |
| GET | `/metrics` | Bearer-Token | Prometheus-Metriken, nur aktiv wenn `TEC_METRICS_TOKEN` gesetzt ist. Header `Authorization: Bearer <token>`. Ohne gesetztes Token gibt es 404, bei falschem Token 401 mit `WWW-Authenticate: Bearer`. |
| GET | `/files/uploads/…`, `/files/signatures/…` | angemeldet + Datensatzrecht | Liefert Uploads und Signaturen nur aus, wenn das Konto den zugehörigen Datensatz lesen darf. Andere Pfade sind gesperrt. |
| GET | `/ws` | angemeldet | WebSocket für Echtzeitereignisse (Abschnitt 19). |
| GET | `/*` | öffentlich | Web-Oberfläche und statische Dateien. Unbekannte Pfade ohne Dateiendung liefern die SPA (`index.html`). |

Alle Antworten tragen Sicherheitsheader wie `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN` und `Referrer-Policy`. Über HTTPS wird zusätzlich `Strict-Transport-Security` gesetzt.

## 5. Inventar

| Methode | Pfad | Berechtigung | Beschreibung |
| --- | --- | --- | --- |
| GET | `/api/inventory/items` | `inventory.view` | Geräteliste mit Filtern `q`, `status` (kommagetrennt), `category`, `storage_id`, `building`, `charge=1`, `archived=1`, `limit` (1–500, Standard 100), `offset`, `sort`. Antwort: `items`, `total`, `status_counts`, `categories`, `buildings`. |
| GET | `/api/inventory/summary` | `inventory.view` | Kennzahlen: Status, Kategorien, Gesamtwert, Ladebedarf, Lagerorte, Wartungen, Garantien, offene Reparaturen. |
| GET | `/api/inventory/items/:id` | `inventory.view` | Gerätedetail inklusive Ausleihen, Reparaturen, Kommentaren, Hilfeartikeln, Ereignisverlauf, Tickets und Kosten. |
| POST | `/api/inventory/items` | `inventory.manage` | Legt ein Gerät an. JSON oder Multipart. Pflicht: `name`, `category`. Optional: `inv_no`, `manufacturer`, `model`, `serial`, `barcode`, `nfc_uid`, `status`, `condition`, `audience`, `storage_id`, `value_cents`, `purchase_date`, `warranty_end`, `next_maintenance_at`, `maintenance_interval_days`, `notes`, `requires_charge`, Datei `photo`. Antwort 201 mit `item`. |
| PATCH | `/api/inventory/items/bulk` | `inventory.manage` | Massenänderung: `ids` oder `snapshots` sowie z. B. `status`, `storage_id`, `category`, `archived`, `kit_id`. |
| PATCH | `/api/inventory/items/:id` | `inventory.manage` | Ändert erlaubte Felder (Name, Kategorie, Hersteller, Modell, Seriennummer, Barcode, NFC, Lagerort, Notizen, Kauf/Garantie/Wartung, Zustand, Zielgruppe, Status, Wert, Ladepflicht). Optional `updated_at` für Konfliktschutz. |
| GET | `/api/inventory/duplicates` | `inventory.view` | Findet mögliche Dubletten (z. B. gleiche Seriennummer, Barcode oder Name). |
| POST | `/api/inventory/duplicates/merge` | `inventory.manage` | Führt Dubletten zusammen: `primary_id`, `duplicate_ids`. |
| POST | `/api/inventory/items/:id/photo` | `inventory.manage` | Lädt ein Gerätefoto hoch (Multipart, Feld `photo`; JPG/PNG/WebP). |
| POST | `/api/inventory/items/:id/status` | `inventory.manage` | Setzt den Status: `status`, optional `note`. |
| POST | `/api/inventory/items/:id/charge` | `inventory.manage` | Markiert ein Gerät als geladen bzw. aktualisiert den Ladezeitpunkt. |
| POST | `/api/inventory/items/:id/maintenance` | `inventory.manage` | Trägt eine Wartung ein: `note`, `vendor`, `cost_cents`, `maintenance_interval_days`, `next_maintenance_at`. |
| GET | `/api/inventory/maintenance-due` | `inventory.view` | Geräte mit fälliger oder bald fälliger Wartung. |
| POST | `/api/inventory/items/:id/comments` | `inventory.view` | Fügt einen Kommentar zum Gerät hinzu (`body`). |
| GET | `/api/inventory/lookup` | `inventory.view` | Sucht per Code (`code`) nach Inventarnummer, Barcode, `TEC:`-Code oder NFC. |
| GET | `/api/inventory/items/:id/qr.svg` | `inventory.view` | Liefert ein QR-Code-Bild für das Gerät. |
| GET | `/api/inventory/labels` | `inventory.view` | Druckvorlage für Etiketten: `ids` (kommagetrennt) und `template`. |
| GET | `/api/inventory/storages` | `inventory.view` | Lagerorte (Gebäude, Raum, Schrank, Regal) mit Labels. |
| GET | `/api/inventory/map` | `inventory.view` | Kartenansicht der Geräte nach Gebäude, Raum und Lagerort. |
| POST | `/api/inventory/storages` | `inventory.manage` | Legt einen Lagerort an: `building` (Pflicht), `room`, `cabinet`, `shelf`, `code`, `notes`. |
| PATCH | `/api/inventory/storages/:id` | `inventory.manage` | Ändert einen Lagerort. |
| DELETE | `/api/inventory/storages/:id` | `inventory.manage` | Löscht einen Lagerort. |
| GET | `/api/inventory/kits` | `inventory.view` | Listet Geräte-Sets. |
| POST | `/api/inventory/kits` | `inventory.manage` | Legt ein Set an: `name`, `description`, `room_type`, `items`. |
| PATCH | `/api/inventory/kits/:id` | `inventory.manage` | Ändert Name, Beschreibung, Raumtyp, Aktivstatus oder die enthaltenen Geräte (`items`). |
| DELETE | `/api/inventory/kits/:id` | `inventory.manage` | Löscht ein Set. |
| GET | `/api/inventory/kits/:id/check` | `inventory.view` | Prüft die Vollständigkeit eines Sets. |
| POST | `/api/inventory/kits/:id/scan` | `inventory.view` | Prüft gescannte Codes gegen das Set: `codes` als Array von Zeichenketten oder `code` als einzelner Wert. |
| GET | `/api/inventory/consumables` | `inventory.view` | Listet Verbrauchsmaterial. |
| POST | `/api/inventory/consumables` | `inventory.manage` | Legt Verbrauchsmaterial an: `name`, `category`, `unit`, `qty`, `min_qty`, `reorder_qty`, `supplier`, `storage_id`, `price_cents`, `notes`. |
| PATCH | `/api/inventory/consumables/:id` | `inventory.manage` | Ändert Verbrauchsmaterial. |
| POST | `/api/inventory/consumables/:id/adjust` | `inventory.manage` | Bucht eine Bestandsänderung (Zu-/Abgang) mit Notiz. |
| GET | `/api/inventory/repairs` | `inventory.manage` | Listet Reparaturen, optional nach `status`. |
| POST | `/api/inventory/repairs` | `inventory.manage` | Meldet eine Reparatur (Gerät, Beschreibung, Status, Kosten). |
| PATCH | `/api/inventory/repairs/:id` | `inventory.manage` | Aktualisiert eine Reparatur (Status, Notizen, Kosten). |
| GET | `/api/inventory/repairs/:id` | `inventory.view` | Reparaturdetail. |
| GET | `/api/inventory/audits` | `inventory.audit` | Listet Inventuren. |
| POST | `/api/inventory/audits` | `inventory.audit` | Startet eine Inventur, optional für einen Lagerort (`storage_id`). |
| GET | `/api/inventory/audits/:id` | `inventory.audit` | Inventurdetail mit gefundenen, fehlenden und unerwarteten Geräten, Risiko und fehlendem Wert. |
| POST | `/api/inventory/audits/:id/scan` | `inventory.audit` | Erfasst einen Scan in der Inventur: `code`. |
| POST | `/api/inventory/audits/:id/finish` | `inventory.audit` | Schließt die Inventur ab, optional `notes`. |
| GET | `/api/inventory/export` | `export.data` + `inventory.view` | CSV-Export der Geräte. |
| GET | `/api/inventory/needs-charging` | `inventory.view` | Geräte, die geladen werden müssen. |

Beispiel: Gerät anlegen

```bash
curl -sS -b cookies.txt -X POST http://127.0.0.1:8787/api/inventory/items \
  -H "Content-Type: application/json" -H "Origin: http://127.0.0.1:8787" \
  -d '{
    "name": "Beamer Epson EB-970",
    "category": "Beamer",
    "manufacturer": "Epson",
    "model": "EB-970",
    "serial": "X4F123456",
    "storage_id": "<lagerort-id>",
    "audience": "all",
    "requires_charge": false
  }'
```

## 6. Ausleihe

| Methode | Pfad | Berechtigung | Beschreibung |
| --- | --- | --- | --- |
| GET | `/api/lending/loans` | `lending.request` | Listet Ausleihen. Ohne `lending.view_all` nur eigene. Filter: `status`, `mine=1`, `room_id`, `item_id`, `overdue=1`, `from`, `to`, `limit` (1–200). |
| GET | `/api/lending/queue` | `lending.process` | Thekenansicht: offene Anfragen (`pending`), Abholungen (`pickups`), Rückgaben (`returns`), überfällige Anzahl, Pausenstatus. |
| GET | `/api/lending/conflict-check` | `lending.request` | Prüft `starts_at`/`due_at` (oder `from`/`to`), `item_ids`, `room_id`, optional `exclude_loan_id`, `exclude_event_id`. Liefert Konflikte, Alternativgeräte, Alternativräume, Zeitfenster. |
| GET | `/api/lending/overdue` | `lending.process` | Überfällige Ausleihen, nach Lehrkraft gruppiert, mit Eskalationsstufe. |
| GET | `/api/lending/loans/:id` | `lending.request` | Ausleihdetail mit Geräten, Schule und Stundenplan; eigene oder alle mit `lending.view_all`. |
| POST | `/api/lending/loans` | `lending.request` | Legt eine Reservierung an. Pflicht: `items` (Liste von IDs oder `{ item_id }`). Optional: `teacher_id` (nur mit `lending.process` für andere), `room_id`, `starts_at`, `due_at`, `duration_minutes`, `purpose`, `notes`, `auto_approve`. Antwort 201 mit `loan`. |
| POST | `/api/lending/loans/:id/approve` | `lending.approve` | Genehmigt eine Anfrage: optional `due_at`, `room_id`. Prüft Verfügbarkeit erneut. |
| POST | `/api/lending/loans/:id/reject` | `lending.approve` | Lehnt eine Anfrage ab: `reason` (Pflicht). |
| POST | `/api/lending/loans/:id/cancel` | `lending.request` | Storniert eine eigene Ausleihe. |
| POST | `/api/lending/loans/:id/issue` | `lending.process`; außerhalb der Pause zusätzlich `lending.override_break` | Gibt Geräte aus. Optional: `signature` (Daten-URL), `condition_out`, `items` mit `loan_item_id` oder `item_id`, `condition`, `photos`; `due_at`. Außerhalb der Pause ist `override_reason` Pflicht (sonst `409 OUTSIDE_BREAK` bzw. `400 OVERRIDE_REASON_REQUIRED`). |
| POST | `/api/lending/loans/:id/return` | `lending.return`; außerhalb der Pause zusätzlich `lending.override_break` | Nimmt Geräte zurück. Optional: `signature`, `condition_in`, `items` mit Zustand/Fotos. Außerhalb der Pause ist `override_reason` Pflicht. |
| POST | `/api/lending/loans/:id/notes` | `lending.request` | Fügt eine Notiz hinzu: `body`, optional `internal`. |
| GET | `/api/lending/availability` | `inventory.view` | Verfügbarkeit für ein Zeitfenster (`from`, `to`, `category`, `room_id`). |
| GET | `/api/lending/calendar` | `inventory.view` | Kalenderansicht der Ausleihen (`from`, `to`, `room_id`). |
| GET | `/api/lending/recommendations` | `inventory.view` | Empfehlungen für Geräte/Zeiträume (`starts_at`, `due_at`, `room_id`). |
| GET | `/api/lending/scan` | `lending.process` | Sucht ein Gerät per Scan-Code (`code`) und liefert dessen aktive oder reservierte Ausleihe. |
| GET | `/api/lending/scan-user` | `lending.process` | Sucht eine Person per Code (`code`), geprüft gegen `username`, `card_code` und `email`. |
| GET | `/api/lending/today` | `lending.process` | Heutige Abholungen und Rückgaben. |
| GET | `/api/lending/history` | `lending.request` | Verlauf der eigenen Ausleihen (oder alle mit `lending.view_all`). |

Ablauf einer Ausleihe:

1. `POST /api/lending/loans` mit `items` und Zeitfenster.
2. Falls `lending.approve` fehlt oder `require_approval` aktiv ist: `POST /api/lending/loans/:id/approve`.
3. `POST /api/lending/loans/:id/issue` mit Unterschrift und Zustand.
4. `POST /api/lending/loans/:id/return` mit Rückgabezustand.

## 7. Support-Tickets

| Methode | Pfad | Berechtigung | Beschreibung |
| --- | --- | --- | --- |
| GET | `/api/tickets` | angemeldet | Ticketliste. Sichtbar: eigene oder zugewiesene; mit `tickets.view_all` alle. Filter: `status`, `category`, `room_id`, `assigned=me` oder `assigned=none`, `q`, `open=1`, `limit`, `offset`. |
| GET | `/api/tickets/categories` | öffentlich | Ticketkategorien. Ohne Anmeldung nur die aktivierten; Angemeldete mit `tickets.configure` sehen alle. |
| POST | `/api/tickets/categories` | `tickets.configure` | Legt eine Ticketkategorie an. |
| PATCH | `/api/tickets/categories/:key` | `tickets.configure` | Ändert eine Kategorie (Name, Icon, Raumzwang, Netzwerktest, Priorität, Sortierung, aktiv). |
| GET | `/api/ticket-templates` | angemeldet | Listet Ticket- und Antwortvorlagen, optional `kind`, `category`. |
| POST | `/api/ticket-templates` | `tickets.configure` | Legt eine Vorlage an. |
| PATCH | `/api/ticket-templates/:id` | `tickets.configure` | Ändert eine Vorlage. |
| DELETE | `/api/ticket-templates/:id` | `tickets.configure` | Löscht eine Vorlage. |
| GET | `/api/tickets/suggestions` | angemeldet | Vorschläge beim Erfassen (z. B. ähnliche Tickets, Hilfeartikel). |
| GET | `/api/tickets/team` | `tickets.view_all` | Teamansicht offener Tickets. |
| POST | `/api/tickets` | angemeldet | Erstellt ein Ticket. JSON oder Multipart. Pflicht: `category`, `title` (min. 4 Zeichen), `description` (min. 10 Zeichen). Optional: `room_id`, `item_id`, `template_id`, `priority`, `photos`/`photo` (JPG, PNG, WebP, HEIC, PDF), `sample` (Netzwerkmessung, nur bei passender Kategorie). Antwort 201 mit `id`, `code`. |
| GET | `/api/tickets/:id` | angemeldet (Sichtbarkeit) | Ticketdetail mit Kommentaren, Anhängen, Verlauf; für Bearbeiter zusätzlich Team- und Antwortvorlagen. |
| PATCH | `/api/tickets/:id` | `tickets.manage` | Ändert `status`, `assigned_to`, `priority`, `category`, `item_id`, `room_id`, `resolution`, `escalate`, `escalate_reason`. Optional `updated_at`. |
| POST | `/api/tickets/:id/comments` | angemeldet (Sichtbarkeit) | Kommentar: `body`, optional `internal: true` (nur für Bearbeiter). |
| POST | `/api/tickets/:id/attachments` | angemeldet (Sichtbarkeit) | Lädt bis zu 10 Dateien als Anhang hoch (Multipart; JPG, PNG, WebP, HEIC, PDF). |
| GET | `/api/tickets/:id/report` | angemeldet (Sichtbarkeit) | Daten für den Druckbericht: `ticket`, `school`, `generated_at`. |
| GET | `/api/tickets-export` | `export.data` + `tickets.view_all` | CSV-Export aller Tickets. |

## 8. 3D-Druck, Drucker und Filamente

| Methode | Pfad | Berechtigung | Beschreibung |
| --- | --- | --- | --- |
| GET | `/api/prints` | `prints.request` | Druckaufträge. Ohne `prints.manage` nur eigene. Filter: `status` (kommagetrennt), `q`. Liefert zudem `counts`, `printers`, `filaments`, `filament_transactions`, `pickup_ready`, `can_manage`. |
| GET | `/api/prints/:id` | `prints.request` | Auftragsdetail mit Verlauf, Warteschlangenposition, Druckern, Filamenten, FAQ und `can_manage`. |
| POST | `/api/prints` | `prints.request` | Lädt eine Modelldatei hoch (Multipart, Feld `file`) und legt einen Auftrag an. Pflicht: `file`. `title` ist optional und wird sonst aus dem Dateinamen ohne Endung gebildet; mindestens 3 Zeichen. Optional: `material_id`, `copies`, `layer_height`, `infill`, `grams`, `notes`. Erlaubte Formate aus den Druckeinstellungen (Standard `stl`, `obj`, `3mf`, `gcode`). Antwort 201 mit `id`, `code`, `job`, `validation`. |
| GET | `/api/prints/:id/file` | `prints.request` | Liefert die Modelldatei (eigener Auftrag oder `prints.manage`). |
| POST | `/api/prints/:id/approve` | `prints.manage` | Genehmigt einen Auftrag: optional `grams`, `notes`. |
| POST | `/api/prints/:id/reject` | `prints.manage` | Lehnt einen Auftrag ab: `reason` (Pflicht). |
| POST | `/api/prints/:id/start` | `prints.manage` | Startet den Druck auf einem Drucker: `printer_id` (Pflicht), optional `eta_minutes`, `total_layers`. |
| POST | `/api/prints/:id/progress` | `prints.manage` | Aktualisiert den Fortschritt: `progress`, `layer`, `total_layers`, `message`, optional `status` (`printing`/`paused`). Die Restzeit (`eta_at`) berechnet der Server aus Startzeit, Schicht und Gesamtschichten. |
| POST | `/api/prints/:id/pause` | `prints.manage` | Pausiert einen laufenden Druck: `reason`. |
| POST | `/api/prints/reorder` | `prints.manage` | Ändert die Reihenfolge der Warteschlange: `ids` (Liste der Auftrags-IDs). |
| POST | `/api/prints/:id/complete` | `prints.manage` | Schließt einen Druck als fertig ab: optional `actual_grams` (oder `grams`), `pickup_location`. Antwortet mit `pickup_code` und `pickup_location`. |
| POST | `/api/prints/:id/pickup` | `prints.manage` | Bestätigt die Abholung: optional `code` (Abholcode). Ohne Code wird die Abholung direkt bestätigt. |
| POST | `/api/prints/:id/fail` | `prints.request` | Meldet einen fehlgeschlagenen Druck: `reason`, `category` (oder `failure_category`), optional `actual_grams`. Antwort: `category`, `used_grams`, `job`. |
| POST | `/api/prints/:id/retry` | `prints.manage` | Setzt einen fehlgeschlagenen Auftrag für einen neuen Versuch zurück. |
| GET | `/api/prints/stats/summary` | `prints.request` | Druckstatistiken, optional `days` (1–365). |
| GET | `/api/printers` | `prints.manage` | Listet Drucker inklusive Wartungs- und Reinigungszählern. |
| POST | `/api/printers` | `prints.configure` | Legt einen Drucker an: `name` (Pflicht), `model`, `nozzle`, `bed` (`XxYxZ` in mm), `notes`, `maintenance_interval_hours`, `cleaning_interval_hours`. Antwort 201 enthält das **Drucker-Token einmalig** (`token`). |
| PATCH | `/api/printers/:id` | `prints.configure` | Ändert Druckerfelder (Name, Modell, Status, Düse, Bauraum, Notizen, Intervalle). |
| POST | `/api/printers/:id/maintenance` | `prints.configure` | Trägt Wartung, Reinigung, Düsenwechsel oder alles ein: `type` = `maintenance`, `cleaning`, `nozzle`, `all`, optional `notes`. |
| POST | `/api/printers/:id/token` | `prints.configure` | Rotiert das Drucker-Token. Neues Token wird einmalig zurückgegeben. |
| DELETE | `/api/printers/:id` | `prints.configure` | Löscht einen Drucker (nur ohne laufenden Auftrag). |
| GET | `/api/printers/public` | `prints.request` | Öffentliche Druckerliste für die Auftragsansicht. |
| POST | `/api/printer/heartbeat` | Drucker-Token | Heartbeat eines Druckhosts (Abschnitt 8.1). |
| GET | `/api/filaments` | `prints.request` | Listet Filamente und die letzten Verbrauchsbuchungen. |
| POST | `/api/filaments` | `prints.configure` | Legt ein Filament an: `name`, `color` (Pflicht), `material`, `color_hex`, `brand`, `spool_g`, `remaining_g`, `low_g`, `price_cents`. |
| PATCH | `/api/filaments/:id` | `prints.configure` | Ändert ein Filament (auch `active`). |
| POST | `/api/filaments/:id/refill` | `prints.configure` | Füllt Filament nach: `grams`, optional `note`. Antwortet mit `remaining_g`, `added`. |
| DELETE | `/api/filaments/:id` | `prints.configure` | Deaktiviert ein Filament. |

### 8.1 Drucker-Heartbeat

Druckhosts melden ihren Status mit `POST /api/printer/heartbeat`. Das Token wird beim Anlegen oder Rotieren eines Druckers erzeugt und nur als SHA-256-Hash gespeichert.

```bash
curl -sS -X POST http://127.0.0.1:8787/api/printer/heartbeat \
  -H "Content-Type: application/json" \
  -H "x-printer-token: <drucker-token>" \
  -d '{
    "status": "printing",
    "job_id": "<print-job-id>",
    "progress": 42.5,
    "layer": 128,
    "total_layers": 300,
    "message": "Layer 128 gemeldet von PrusaLink"
  }'
```

- `job_id` ist optional. Ohne `job_id` nutzt der Server den aktuell laufenden Auftrag des Druckers (`current_job_id`).
- `progress` ist optional, wenn `layer` und `total_layers` angegeben sind; der Fortschritt wird dann aus dem Schichtverhältnis berechnet.
- `status` setzt den Druckerstatus (z. B. `printing`, `paused`, `idle`, `maintenance`, `offline`). Für den Auftrag übernimmt der Server nur `printing` oder `paused`; andere Werte lassen den Auftragsstatus unverändert.
- Eine Restzeit (`eta_minutes`) wird nicht gesendet. Der Server berechnet `eta_at` aus Startzeit, aktueller Schicht und Gesamtschichten und gibt sie in der Antwort zurück.
- Antwort: `{ "ok": true, "printer": "Name", "job": { "id", "status", "progress", "eta_at" } }` oder `job: null`.
- Das Token wird im Header `x-printer-token` gesendet, nicht als Cookie. Dieser Endpunkt ist von der Sitzungsanmeldung ausgenommen.

## 9. Gebäude, Räume und Netzwerk

| Methode | Pfad | Berechtigung | Beschreibung |
| --- | --- | --- | --- |
| GET | `/api/rooms` | `monitoring.view` | Listet Räume. |
| GET | `/api/rooms/:id` | `monitoring.view` | Raumdetail mit Technik, Verbindungen, Netzwerkstatus, Tickets und Fotos. |
| POST | `/api/rooms` | `monitoring.manage` | Legt einen Raum an (Name, Gebäude, Etage, Planposition, Plätze, Technik, Anschluss, Notizen). |
| PATCH | `/api/rooms/:id` | `monitoring.manage` | Ändert einen Raum. Optional `updated_at`. |
| DELETE | `/api/rooms/:id` | `monitoring.manage` | Archiviert oder löscht einen Raum (Baseline-Räume werden archiviert). |
| GET | `/api/rooms/:id/qr.svg` | `monitoring.view` | QR-Code für den Raum. |
| POST | `/api/rooms/:id/photo` | `monitoring.manage` | Lädt ein Raumfoto hoch (Multipart, Feld `photo`). |
| GET | `/api/facilities/monitor` | `monitoring.view` | Überwachungsübersicht: Raumzustände, Problemräume, Ausfälle, Ticketlast, Sonden, Uptime, Einstellungen. |
| GET | `/api/facilities/plan` | `monitoring.view` | Etagenpläne und Raumpositionen, optional `floor`. |
| POST | `/api/facilities/plan` | `monitoring.manage` | Lädt einen Plan hoch (Multipart, Feld `plan`, `floor`; PNG/JPG/WebP/SVG). |
| DELETE | `/api/facilities/plan` | `monitoring.manage` | Setzt einen Etagenplan zurück oder entfernt ihn (`floor`). |
| POST | `/api/facilities/outages` | `monitoring.manage` | Meldet einen Ausfall: `room_id` (Pflicht), optional `started_at`, `severity` (`minor`, `major`, `critical`), `cause`. |
| PATCH | `/api/facilities/outages/:id` | `monitoring.manage` | Aktualisiert oder beendet einen Ausfall (`ended_at`, `cause`, `severity`). |
| POST | `/api/facilities/samples` | `monitoring.manage` | Speichert eine Raummessung (`room_id` und Messwerte wie Latenz, Jitter, Download, Verlust). |
| GET | `/api/facilities/heatmap` | `monitoring.view` | Heatmap der Räume: `hours` (1–336), `metric` (Qualität, Latenz, Download, Verlust). |
| GET | `/api/facilities/export/network` | `export.data` + `monitoring.view` | CSV-Export der Netzwerkmessungen, optional `hours` (1–2160). |
| GET | `/api/network/ping` | öffentlich | Einfacher Erreichbarkeitstest. Antwortet mit Text `pong` und `Cache-Control: no-store`. |
| GET | `/api/network/download` | `inventory.view` | Download-Messung: `bytes` von 10.000 bis 5.000.000 (Standard 2.000.000). Antwortet mit Binärdaten (`application/octet-stream`, `no-store`). |
| POST | `/api/network/upload` | `inventory.view` | Upload-Messung (max. 5 MB). Antwort: `{ "ok": true, "bytes": Anzahl }`. |
| GET | `/api/network/samples` | `monitoring.view` | Listet Netzwerkmessungen. |
| POST | `/api/network/samples` | `monitoring.manage` | Speichert eine Netzwerkmessung. |

## 10. Dashboard, Auswertungen, Hinweise und Suche

| Methode | Pfad | Berechtigung | Beschreibung |
| --- | --- | --- | --- |
| GET | `/api/dashboard` | angemeldet | Rollenabhängige Dashboard-Daten: aktive Ausleihen, Druckaufträge, Tickets, Aufgaben, Ereignisse, Kennzahlen und Systemstatus. |
| GET | `/api/analytics` | `analytics.view` | Auswertungen für Ausleihe, Druck, Netzwerk, Tickets und Inventar. Parameter: `days` (7–365), optional `from`, `to` (Millisekunden). |
| GET | `/api/insights` | `insights.view` | Automatisch erkannte Hinweise und Auffälligkeiten. |
| GET | `/api/notifications` | angemeldet | Eigene Benachrichtigungen, optional `unread=1`. |
| POST | `/api/notifications/read` | angemeldet | Markiert Benachrichtigungen als gelesen (alle oder Auswahl). |
| DELETE | `/api/notifications/:id` | angemeldet | Löscht eine eigene Benachrichtigung. |
| GET | `/api/search` | angemeldet | Globale Suche (`q`): Geräte, Tickets, Räume, Hilfeartikel, Veranstaltungen, Aufgaben. |
| GET | `/api/refs` | angemeldet | Nachschlagelisten für Formulare (Räume, Kategorien, Personen, Filamente usw.). |
| GET | `/api/badges` | angemeldet | Zähler für die Navigation (offene Tickets, Ausleihen, Aufgaben, Hinweise). |

## 11. Hilfe und Wissensbasis

| Methode | Pfad | Berechtigung | Beschreibung |
| --- | --- | --- | --- |
| GET | `/api/kb` | angemeldet | Listet veröffentlichte Hilfeartikel. Filter: `q`, `category`, `item_category`. |
| GET | `/api/kb/categories` | angemeldet | Listet Hilfe-Kategorien. |
| GET | `/api/kb/:slug` | angemeldet | Artikel nach Slug (mit Inhalt, Video, Anhängen). |
| POST | `/api/kb` | `kb.manage` | Legt einen Artikel an (Titel, Slug, Kategorie, Inhalt, Video, Veröffentlichung). |
| PATCH | `/api/kb/:id` | `kb.manage` | Ändert einen Artikel. Optional `updated_at`. |
| DELETE | `/api/kb/:id` | `kb.manage` | Löscht einen Artikel. |

## 12. Veranstaltungen

| Methode | Pfad | Berechtigung | Beschreibung |
| --- | --- | --- | --- |
| GET | `/api/events` | `events.view` | Veranstaltungen im Zeitraum `from`/`to` (Standard -365 bis +180 Tage), optional `status`, `type`. |
| GET | `/api/event-templates` | `events.view` | Listet Veranstaltungsvorlagen. |
| POST | `/api/event-templates` | `events.manage` | Legt eine Vorlage an. |
| DELETE | `/api/event-templates/:id` | `events.manage` | Löscht eine Vorlage. |
| GET | `/api/events/conflicts` | `events.view` | Prüft Konflikte: `starts_at`, `ends_at`, `room_id`, `item_ids`, `crew_user_ids`, `exclude_id`, `check_loans`. |
| GET | `/api/events/:id` | `events.view` | Veranstaltungsdetail mit Planung, Aufgaben, Ablauf, Crew, Material, Budget, Anhängen, Protokoll und Kommentaren. |
| POST | `/api/events` | `events.manage` | Legt eine Veranstaltung an. Pflicht: `title`, `starts_at`. Optional: `ends_at`, `description`, `event_type`, `priority`, `room_id`, `organizer_id`, `rehearsal_at`, `setup_at`, `soundcheck_at`, `doors_at`, `teardown_at`, `status`, `tech_requirements`, `stage_plan`, `notes`, `budget_cents`, Sicherheitsfelder, `approval_status`, `template_id`, `tasks`. Antwort 201 mit `event`, `conflicts`. |
| PATCH | `/api/events/:id` | `events.manage` | Ändert eine Veranstaltung. Optional `updated_at`. |
| POST | `/api/events/:id/copy` | `events.manage` | Kopiert eine Veranstaltung (optional neues Startdatum). |
| DELETE | `/api/events/:id` | `events.manage` | Löscht eine Veranstaltung. |
| POST | `/api/events/:id/tasks` | `events.manage` | Legt eine Veranstaltungsaufgabe an. |
| PATCH | `/api/events/:id/tasks/:taskId` | `events.view` | Aktualisiert eine Aufgabe (Status, Zuständigkeit, Beschreibung). |
| DELETE | `/api/events/:id/tasks/:taskId` | `events.manage` | Löscht eine Veranstaltungsaufgabe. |
| POST | `/api/events/:id/tasks/:taskId/comments` | `events.view` | Kommentiert eine Veranstaltungsaufgabe. |
| POST | `/api/events/:id/tasks/:taskId/attachments` | `events.manage` | Hängt Dateien an eine Veranstaltungsaufgabe an. |
| POST | `/api/events/:id/schedule` | `events.manage` | Fügt einen Ablaufpunkt hinzu (Aufbau, Soundcheck, Einlass, Beginn, Abbau usw.). |
| PATCH | `/api/events/:id/schedule/:entryId` | `events.manage` | Ändert einen Ablaufpunkt. |
| DELETE | `/api/events/:id/schedule/:entryId` | `events.manage` | Löscht einen Ablaufpunkt. |
| POST | `/api/events/:id/crew` | `events.manage` | Plant eine Person ein. |
| PATCH | `/api/events/:id/crew/:crewId` | `events.manage` | Ändert eine Crew-Zuweisung. |
| DELETE | `/api/events/:id/crew/:crewId` | `events.manage` | Entfernt eine Crew-Zuweisung. |
| POST | `/api/events/:id/equipment` | `events.manage` | Fügt Gerätebedarf hinzu. |
| DELETE | `/api/events/:id/equipment/:eqId` | `events.manage` | Entfernt Gerätebedarf. |
| POST | `/api/events/:id/materials` | `events.manage` | Fügt Material hinzu. |
| PATCH | `/api/events/:id/materials/:materialId` | `events.manage` | Ändert Material. |
| DELETE | `/api/events/:id/materials/:materialId` | `events.manage` | Entfernt Material. |
| POST | `/api/events/:id/budget` | `events.manage` | Fügt eine Budgetposition hinzu. |
| PATCH | `/api/events/:id/budget/:budgetLineId` | `events.manage` | Ändert eine Budgetposition. |
| DELETE | `/api/events/:id/budget/:budgetLineId` | `events.manage` | Löscht eine Budgetposition. |
| POST | `/api/events/:id/attachments` | `events.manage` | Hängt Dateien an die Veranstaltung an. |
| DELETE | `/api/events/:id/attachments/:attachmentId` | `events.manage` | Entfernt einen Anhang. |
| POST | `/api/events/:id/logs` | `events.manage` | Fügt einen Protokolleintrag hinzu. |
| DELETE | `/api/events/:id/logs/:logId` | `events.manage` | Löscht einen Protokolleintrag. |
| POST | `/api/events/:id/comments` | `events.view` | Kommentiert die Veranstaltung. |
| POST | `/api/events/:id/reserve-equipment` | `events.manage` | Reserviert Geräte für die Veranstaltung. |
| GET | `/api/events/:id/report` | `events.view` | Druckbericht der Veranstaltung. |
| GET | `/api/events-export` | `export.data` | CSV-Export der Veranstaltungen. |

## 13. Aufgaben und Projekte

| Methode | Pfad | Berechtigung | Beschreibung |
| --- | --- | --- | --- |
| GET | `/api/tasks/dashboard` | `tasks.view` | Aufgaben-Dashboard: eigene offene/überfällige/heutige Aufgaben, aktive Sprints, Auslastung, Kennzahlen. |
| GET | `/api/tasks/projects` | `tasks.view` | Zugängliche Projekte und Personenliste. |
| POST | `/api/tasks/projects` | `tasks.manage` | Legt ein Projekt an. |
| GET | `/api/tasks/projects/:id` | `tasks.view` | Projektdetail mit Boards, Spalten, Sprints, Labels, Mitgliedern und Aufgaben. |
| PATCH | `/api/tasks/projects/:id` | `tasks.view` + Projektrolle `manage` | Ändert Name, Beschreibung, Farbe, Sichtbarkeit, Status. Optional `updated_at`. Nur Projektleitung/Admin. |
| DELETE | `/api/tasks/projects/:id` | `tasks.view` + Projektrolle `manage` | Löscht ein Projekt. Nur Projektleitung/Admin. |
| POST | `/api/tasks/projects/:id/boards` | `tasks.view` + Projektrolle `manage` | Legt ein Board an. |
| POST | `/api/tasks/boards/:boardId/columns` | `tasks.view` + Projektrolle `manage` | Legt eine Spalte an. |
| PATCH | `/api/tasks/columns/:columnId` | `tasks.view` + Projektrolle `manage` | Ändert eine Spalte (Name, WIP-Limit, Sortierung). |
| DELETE | `/api/tasks/columns/:columnId` | `tasks.view` + Projektrolle `manage` | Löscht eine Spalte. |
| POST | `/api/tasks/projects/:id/sprints` | `tasks.view` + Projektrolle `manage` | Legt einen Sprint an. |
| PATCH | `/api/tasks/sprints/:sprintId` | `tasks.view` + Projektrolle `manage` | Ändert einen Sprint. |
| DELETE | `/api/tasks/sprints/:sprintId` | `tasks.view` + Projektrolle `manage` | Löscht einen Sprint. |
| POST | `/api/tasks/projects/:id/labels` | `tasks.view` + Projektrolle `manage` | Legt ein Label an. |
| DELETE | `/api/tasks/labels/:labelId` | `tasks.view` + Projektrolle `manage` | Löscht ein Label. |
| POST | `/api/tasks/projects/:id/members` | `tasks.view` + Projektrolle `manage` | Fügt ein Mitglied hinzu. |
| PATCH | `/api/tasks/projects/:id/members/:userId` | `tasks.view` + Projektrolle `manage` | Ändert die Rolle eines Mitglieds. |
| DELETE | `/api/tasks/projects/:id/members/:userId` | `tasks.view` + Projektrolle `manage` | Entfernt ein Mitglied. |
| GET | `/api/tasks` | `tasks.view` | Aufgabenliste. Filter: `project`, `board`, `sprint`, `assignee`, `creator`, `status`, `priority`, `due`, `label`, `event`, `q`, `include_done=0`, `limit`, `offset`. Antwort: `tasks`, `limit`, `offset`. |
| POST | `/api/tasks` | `tasks.view` + Projektrolle `contribute` | Legt eine Aufgabe an. Pflicht: `project_id`; dazu Felder wie `title`, `description`, `assignee_id`, `column_id`/`status`, `priority`, `due_at`, `recurrence`, `tags` (Liste von Zeichenketten), `label_ids` (Liste von Label-IDs), `checklist`. Antwort 201 mit `id`, `task`. |
| GET | `/api/tasks/:id` | `tasks.view` | Aufgabendetail mit Kommentaren, Anhängen, Abhängigkeiten, Checkliste, Zeiteinträgen und Verlauf. |
| PATCH | `/api/tasks/:id` | `tasks.view` + Projektrolle `contribute` | Ändert Aufgabe (Titel, Beschreibung, Status/Spalte, Priorität, Zuständigkeit, Fälligkeit, `tags`, `label_ids`, Schätzung, Sichtbarkeit). `force` übergeht WIP-Limits. Optional `updated_at`. |
| DELETE | `/api/tasks/:id` | `tasks.view` + Projektrolle `contribute` | Archiviert/löscht eine Aufgabe. |
| POST | `/api/tasks/:id/duplicate` | `tasks.view` + Projektrolle `contribute` | Dupliziert eine Aufgabe. |
| POST | `/api/tasks/:id/checklist` | `tasks.view` + Projektrolle `contribute` | Fügt einen Checklistenpunkt hinzu. |
| PATCH | `/api/tasks/checklist/:itemId` | `tasks.view` + Projektrolle `contribute` | Hakt einen Checklistenpunkt ab oder ändert ihn. |
| DELETE | `/api/tasks/checklist/:itemId` | `tasks.view` + Projektrolle `contribute` | Löscht einen Checklistenpunkt. |
| POST | `/api/tasks/:id/comments` | `tasks.view` + Projektrolle `contribute` | Kommentiert eine Aufgabe (mit Erwähnungen). |
| DELETE | `/api/tasks/comments/:commentId` | `tasks.view` (eigener Kommentar oder Leitung/Admin) | Löscht einen Aufgabenkommentar. |
| POST | `/api/tasks/:id/attachments` | `tasks.view` + Projektrolle `contribute` | Hängt Dateien an (Multipart). |
| DELETE | `/api/tasks/:id/attachments/:attachmentId` | `tasks.view` + Projektrolle `contribute` | Entfernt einen Anhang (eigener Upload oder Leitung/Admin). |
| POST | `/api/tasks/:id/dependencies` | `tasks.view` + Projektrolle `contribute` | Setzt eine Abhängigkeit (`depends_on_id`). |
| DELETE | `/api/tasks/:id/dependencies/:dependsOnId` | `tasks.view` + Projektrolle `contribute` | Entfernt eine Abhängigkeit. |
| POST | `/api/tasks/:id/time/start` | `tasks.view` + Projektrolle `contribute` | Startet einen Zeiteintrag. |
| POST | `/api/tasks/:id/time/stop` | `tasks.view` + Projektrolle `contribute` | Stoppt den laufenden Zeiteintrag. |
| POST | `/api/tasks/:id/time` | `tasks.view` + Projektrolle `contribute` | Trägt Zeit manuell ein (`minutes`, optional `note`, `started_at`). |
| POST | `/api/tasks/projects/:id/templates` | `tasks.view` + Projektrolle `manage` | Speichert eine Aufgaben-Vorlage. |
| POST | `/api/tasks/templates/:templateId/apply` | `tasks.view` + Projektrolle `contribute` | Wendet eine Vorlage an. |
| DELETE | `/api/tasks/templates/:templateId` | `tasks.view` + Projektrolle `manage` | Löscht eine Vorlage. |
| POST | `/api/tasks/projects/:id/import-event` | `tasks.view` + `events.view` + Projektrolle `manage` | Erstellt Aufgaben aus einer Veranstaltung (`event_id`). |
| GET | `/api/tasks/projects/:id/stats` | `tasks.view` | Projektstatistiken. |

Hinweis: Aufgaben und Projekte prüfen zusätzlich die Projektrolle (`guest`, `viewer`, `member`, `lead`, `admin`). Lesen ist bei öffentlichen Projekten möglich; Schreiben nur für Mitglieder, Projektleitung oder Administratoren.

## 14. Administration

| Methode | Pfad | Berechtigung | Beschreibung |
| --- | --- | --- | --- |
| GET | `/api/admin/meta` | `users.manage` | Metadaten für die Verwaltung: Rollen, Berechtigungen, Berechtigungsgruppen und Labels. |
| GET | `/api/system-check` | `diagnostics.view` | Systemcheck mit allen Prüfpunkten (Datenbank, Backups, Updates, Erweiterungen, Sicherheit usw.). |
| GET | `/api/admin/permission-presets` | `users.manage` | Listet Berechtigungsvorlagen. |
| POST | `/api/admin/permission-presets` | `users.manage` | Legt eine Vorlage an. |
| PATCH | `/api/admin/permission-presets/:id` | `users.manage` | Ändert eine Vorlage. |
| DELETE | `/api/admin/permission-presets/:id` | `users.manage` | Löscht eine Vorlage (nicht bei eingebauten Vorlagen). |
| GET | `/api/admin/users` | `users.manage` | Listet alle Benutzer mit Rollen, Rechten, Sperrstatus, Passkey- und Sitzungsanzahl. |
| POST | `/api/admin/users` | `users.manage` | Legt ein Konto an: `username`, `display_name`, `role`, `password` (Pflicht); optional `email`, `permissions`, `denied_permissions`, `auto_logout_exempt`, `idle_minutes`, `subject`, `class_code`, `card_code`, `must_change_password`. Antwort 201 mit `id`. |
| PATCH | `/api/admin/users/:id` | `users.manage` | Ändert Kontodaten, Rolle, Aktivstatus, Rechte, Abwesenheitsregeln, Karte. |
| POST | `/api/admin/users/:id/password` | `users.manage` | Setzt ein neues Passwort (`password`), optional `require_change: false`. Widerruft Sitzungen des Kontos. |
| POST | `/api/admin/users/:id/unlock` | `users.manage` | Hebt Kontosperre und 2FA-Sperre auf. |
| GET | `/api/admin/users/:id/activity` | `users.manage` | Aktivitätsübersicht eines Kontos: Audit, Anmeldungen, Ausleihen, Tickets, Passkeys, Sitzungen. |
| DELETE | `/api/admin/users/:id/passkeys/:passkeyId` | `users.manage` | Entfernt einen Passkey eines Kontos. |
| DELETE | `/api/admin/users/:id/2fa` | `users.manage` | Setzt die Zwei-Faktor-Authentifizierung eines Kontos zurück. |
| DELETE | `/api/admin/users/:id` | `users.manage` | Deaktiviert ein Konto. Der letzte aktive Administrator kann nicht entfernt werden. |
| GET | `/api/admin/settings` | `settings.manage` | Liefert alle Einstellungen, die Gruppen als Namensliste (`groups`) und die Standardwerte (`defaults`). |
| PATCH | `/api/admin/settings` | `settings.manage` | Ändert Einstellungen: entweder `{ "group": "security", "patch": { … } }` oder `{ "settings": { "security": { … }, … } }`. Antwortet mit `applied` und den neuen Einstellungen. |
| POST | `/api/admin/settings/reset` | `settings.manage` | Setzt eine Einstellungsgruppe (`group`) auf die Standardwerte zurück. |
| GET | `/api/admin/audit` | `audit.view` | Audit-Protokoll mit Filtern `user_id`, `action`, `entity`, `from`, `to`, `q`, `limit` (1–200), `offset`. |
| GET | `/api/admin/audit/export` | `audit.view` + `export.data` | CSV-Export des Audit-Protokolls. |
| GET | `/api/admin/logins` | `audit.view` | Anmeldehistorie. |
| GET | `/api/admin/sessions` | `users.manage` | Alle aktiven Sitzungen. |
| DELETE | `/api/admin/sessions/:id` | `users.manage` | Widerruft eine Sitzung. |
| GET | `/api/admin/diagnostics` | `diagnostics.view` | Ausführliche Diagnose: App, Datenbank, Speicher, Uploads, Backups, Scheduler, Pfade, Logs, letzte Fehler und Systemcheck. |
| POST | `/api/admin/notifications/test` | `settings.manage` | Sendet eine Testnachricht über die eingerichteten Benachrichtigungskanäle. |
| POST | `/api/admin/maintenance` | `diagnostics.view` | Wartungsaktion: `action` = `checkpoint`, `vacuum`, `integrity`, `optimize`, `verify-backup`, `prune`. |
| POST | `/api/admin/backup` | `diagnostics.view` | Erstellt und prüft ein vollständiges Backup-Bundle und räumt alte Backups gemäß Aufbewahrung auf. |
| POST | `/api/admin/probe` | `diagnostics.view` | Führt die Netzwerk-Sonden sofort aus. |
| GET | `/api/admin/logs` | `diagnostics.view` | Liefert die letzten Logzeilen (`lines`, max. 1000) und die Logdateiliste. |
| POST | `/api/admin/demo/load` | `users.manage` | Lädt die Demo-Schule (nur wenn noch keine Geräte/Demo-Räume vorhanden sind). |
| POST | `/api/admin/demo/purge` | `users.manage` | Entfernt Demo-Daten. Bestätigung im Body: `{ "confirm": "PURGE" }`. |
| GET | `/api/export/:entity` | `export.data` + Fachrecht | CSV-Export: `entity` = `loans` (zusätzlich `lending.view_all`), `audit` (`audit.view`), `users` (`users.manage`), `prints` (`prints.manage`). |

Einstellungsgruppen: `school`, `branding`, `security`, `schedule`, `lending`, `monitoring`, `prints`, `inventory`, `retention`, `notifications`, `tickets`, `facilities` (Standardwerte in `src/server/defaults.ts`). Die Antwort enthält keine SMTP-Passwörter (das Passwort kommt aus `TEC_SMTP_PASSWORD`). Eine `webhook_url` kann jedoch eingebettete Zugangs-Tokens enthalten; gehen Sie mit der Einstellungsantwort entsprechend sorgfältig um.

## 15. CSV-Import

Der Import läuft in drei Schritten und ist für die Entitäten `users`, `rooms`, `devices` und `consumables` verfügbar. Die Berechtigung richtet sich nach der Entität: `users.manage` für Benutzer, `monitoring.manage` für Räume, `inventory.manage` für Geräte und Verbrauchsmaterial.

| Methode | Pfad | Zugriff | Beschreibung |
| --- | --- | --- | --- |
| POST | `/api/imports/analyze` | Entitätsrecht | Lädt eine CSV-/TXT-Datei hoch (Multipart, Feld `file` und `entity`; max. 3 MB, max. 1000 Zeilen, bei Benutzern max. 100 Zeilen). Antwort: `token`, `columns`, `row_count`, `sample_rows`, `fields`, `suggested_mapping`. |
| POST | `/api/imports/preview` | Entitätsrecht | Prüft die Zuordnung ohne Schreiben: `token`, `mapping`. Antwort: Zeilen mit Status `ready`, `duplicate`, `error`, Meldungen und `summary`. |
| POST | `/api/imports/commit` | Entitätsrecht | Importiert die gültigen Zeilen in einer Transaktion: `token`, `mapping`, optional `allow_partial: true`. Antwort enthält `batch_id`, Anzahl und bei Benutzern einmalig die erzeugten Zugangsdaten. |
| GET | `/api/imports/batches` | Entitätsrecht | Listet Import-Batches. |
| POST | `/api/imports/batches/:id/undo` | Entitätsrecht | Macht einen Import rückgängig. |
| GET | `/api/imports/template/:entity` | Entitätsrecht | Liefert eine CSV-Vorlage für die Entität. |

Import-Sitzungen sind 30 Minuten gültig, an das Konto gebunden und liegen im Arbeitsspeicher (maximal 40 gleichzeitig, nach einem Neustart müssen Sie neu hochladen). Abgelaufene Tokens liefern `410 IMPORT_EXPIRED`. Fehlt eine Pflichtzuordnung, antwortet der Server mit `400 MISSING_MAPPING`. Bei Fehlern im Commit ohne `allow_partial` gibt es `409 IMPORT_HAS_ERRORS`.

Pflichtfelder für die Zuordnung: `users` braucht `username` und `display_name`, `rooms` braucht `name`, `devices` braucht `name` und `category`, `consumables` braucht `name`. Die Analyze-Antwort schlägt eine Zuordnung in `suggested_mapping` vor; Sie können sie unverändert an Preview und Commit senden.

## 16. Passwortmanager (Vault)

| Methode | Pfad | Berechtigung | Beschreibung |
| --- | --- | --- | --- |
| GET | `/api/vault` | `passwords.view` | Listet zugängliche Einträge. Filter `q` (Suche; Notizen nur im entsperrten Zustand). Antwort: `entries`, `counts`, `total`, `notes_unlocked`. Passwörter sind nie enthalten, nur `has_password`. |
| GET | `/api/vault/:id` | `passwords.view` | Einzeleintrag mit Zugriffsart; Notizen nur entsperrt. |
| POST | `/api/vault` | `passwords.manage` | Legt einen Eintrag an: `name` (Pflicht), `category`, `username`, `password`, `url`, `notes`. Antwort 201 mit `id`. |
| PATCH | `/api/vault/:id` | `passwords.view` + Zugriffsart `manage` | Ändert Eintrag (Name, Kategorie, Benutzername, Passwort, URL, Notizen). Optional `updated_at`. |
| POST | `/api/vault/:id/reveal` | `passwords.view` | Gibt das Passwort im Klartext zurück: `password` (Kontopasswort), bei aktiver 2FA zusätzlich `code`, außer die Sitzung ist bereits entsperrt. Antwort: `{ "password": "…" }` mit `Cache-Control: no-store`. Jeder bestätigte Aufruf liefert das Passwort erneut; der Aufruf öffnet zugleich das Notiz-Zeitfenster (bei 2FA nur mit verwendetem zweiten Faktor). Wird auditiert und begrenzt. |
| POST | `/api/vault/unlock` | `passwords.view` | Entsperrt Notizen für ein kurzes Zeitfenster (ca. 2 Minuten, sitzungsgebunden): `password`, bei 2FA zusätzlich `code`. |
| DELETE | `/api/vault/:id` | `passwords.view` + Zugriffsart `manage` | Löscht einen Eintrag. |

Kategorien: `external`, `subprogram`, `service`, `network`, `other`. Zugriff auf fremde Einträge über `passwords.view_all`/`passwords.manage_all` oder Kategorie-Rechte. Fehlgeschlagene Bestätigungen werden begrenzt (`REAUTH_FAILED`, `REAUTH_REQUIRED`, `SECOND_FACTOR_REQUIRED`, `INVALID_SECOND_FACTOR`).

## 17. Persönlicher Bereich, Kalender und gespeicherte Ansichten

| Methode | Pfad | Zugriff | Beschreibung |
| --- | --- | --- | --- |
| GET | `/api/my-day` | angemeldet | Persönlicher Tagesplan: Aufgaben, Veranstaltungen, Ausleihen (eigene und für Personal), Druckaufträge, Benachrichtigungen, Stundenplan. |
| GET | `/api/calendar/token` | angemeldet | Liefert das persönliche Kalender-Token (erzeugt es bei Bedarf) sowie `url` und `path`. |
| POST | `/api/calendar/token` | angemeldet | Erzeugt ein neues Kalender-Token; das alte wird ungültig. |
| DELETE | `/api/calendar/token` | angemeldet | Widerruft das Kalender-Token. |
| GET | `/api/calendar/export.ics` | angemeldet | Download des persönlichen Kalenders als ICS-Datei (`tecstation-kalender.ics`). |
| GET | `/api/calendar/:file` | öffentlich mit Token | Kalender-Feed `/api/calendar/<token>.ics` für Kalenderprogramme. Kein Cookie nötig; Token geheim halten. Bei ungültigem Token 404. |
| GET | `/api/saved-views` | angemeldet | Listet persönliche Ansichten, optional `scope` (`inventory`, `tickets`, `tasks`, `events`, `loans`, `prints`). |
| POST | `/api/saved-views` | angemeldet | Speichert eine Ansicht: `scope`, `name` (max. 60 Zeichen), `query`. Max. 20 Ansichten pro Konto; gleicher Name aktualisiert die Ansicht. |
| DELETE | `/api/saved-views/:id` | angemeldet | Löscht eine eigene Ansicht. |

Kalender-Feed-Beispiel:

```bash
curl -sS "http://127.0.0.1:8787/api/calendar/<token>.ics" -o tecstation.ics
```

## 18. Erweiterungen (Plugins) über HTTP

Die vollständige Plugin-Entwicklung steht in Abschnitt 20 sowie in [README.md](README.md) und [BETRIEB.md](BETRIEB.md). Die Verwaltungsrouten brauchen `settings.manage`; die Auslieferung an Benutzer prüft die Manifest-Berechtigung.

| Methode | Pfad | Zugriff | Beschreibung |
| --- | --- | --- | --- |
| GET | `/api/plugins/ui` | angemeldet | Liefert aktive Erweiterungen mit Oberfläche, die das Konto nutzen darf (`id`, `name`, `version`, `permission`, `client_url` usw.). |
| GET | `/api/plugins/:id/client.js` | Manifest-Berechtigung | Liefert das Client-Modul mit ETag und `Cache-Control: private, no-cache`. Mit passendem `If-None-Match` antwortet der Server mit 304. |
| GET | `/api/plugins/:id/assets/*` | Manifest-Berechtigung | Liefert erlaubte Paketdateien (CSS, `.woff2`, JSON/Text/Markdown, Rasterbilder; kein JavaScript oder SVG). |
| GET | `/api/plugins` | `settings.manage` | Status: `active`, `load_errors`, `failed_packages`, `folder`, `scan_seconds`, `max_bytes`. |
| POST | `/api/plugins/upload` | `settings.manage` | Lädt eine Plugin-ZIP hoch (Multipart, Feld `file`, max. `TEC_PLUGIN_MAX_MB`, Standard 5 MB). Prüft, entpackt und aktiviert sofort. Antwort 200 mit `plugin`, `action` (`installed`/`updated`) und Status. Fehler: 400 `INVALID_UPLOAD`/`FILE_REQUIRED`/`EMPTY_FILE`/`PLUGIN_INVALID`, 413 `FILE_TOO_LARGE`, 415 `UNSUPPORTED_TYPE` (nicht `.zip`). |
| POST | `/api/plugins/rescan` | `settings.manage` | Prüft den Plugin-Ordner sofort und wendet wartende ZIPs an. |
| DELETE | `/api/plugins/failed` | `settings.manage` | Leert die Liste abgelehnter Pakete (`plugins/failed/`). |
| DELETE | `/api/plugins/:id` | `settings.manage` | Entfernt eine Erweiterung samt Routen, Code und gespeicherten Daten. |

Plugin-eigene Routen liegen unter `/api/plugins/<id>/…`. Sie werden im Namen der Erweiterung registriert, beim Update entfernt und mit der Manifest-Berechtigung geprüft. Eine Erweiterung kann keine fremden Routen überschreiben. Der Plugin-Ordner ist standardmäßig `data/plugins` (`TEC_PLUGIN_DIR`).

## 19. WebSocket für Echtzeitereignisse

- Verbindung: `ws://127.0.0.1:8787/ws` (bzw. `wss://…` hinter HTTPS).
- Authentifizierung über das Sitzungscookie. Der Handshake wird bei fehlender Sitzung mit 401 und bei fremdem Ursprung mit 403 abgelehnt.
- Beim Verbinden sendet der Server:

```json
{ "type": "hello", "payload": { "connected": true, "at": 1766000000000 } }
```

- Der Client kann die Textnachricht `ping` senden. Der Server antwortet `{ "type": "pong", "at": 1766000000000 }`.
- Bei Datenänderungen sendet der Server:

```json
{ "type": "data:changed", "payload": { "resource": "tickets", "id": "optional-datensatz-id" }, "at": 1766000000000 }
```

Ressourcen sind unter anderem `inventory`, `consumables`, `loans`, `tickets`, `prints`, `filaments`, `rooms`, `network`, `events`, `tasks`, `kb`, `vault`, `users`, `settings`, `plugins` und `plugin:<id>` (letztere von Erweiterungen über `api.changed()`). Die Web-App lädt betroffene Ansichten automatisch neu. Bei `plugins` lädt der Browser die Erweiterungsliste neu; offene Plugin-Seiten werden danach aktualisiert.

## 20. Plugin-API für Erweiterungen

### 20.1 Paketformat

Ein Plugin ist eine ZIP-Datei mit `plugin.json` im Wurzelverzeichnis oder in einem einzelnen übergeordneten Ordner. Erlaubte Dateien: `plugin.json`, `.js`, `.mjs`, `.css`, `.json`, `.txt`, `.md`, `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.ico`, `.woff2`. Grenzen: 100 Dateien, 2 MB pro Datei, 8 MB entpackt, ZIP maximal `TEC_PLUGIN_MAX_MB` (Standard 5 MB). Abgelehnt werden unter anderem `..`, absolute Pfade, Backslashes, versteckte Pfade, symbolische Links, verschlüsselte Einträge, unbekannte Kompressionsverfahren und fehlerhafte Prüfsummen.

```json
{
  "id": "demo-helper",
  "name": "Demo-Helfer",
  "version": "1.0.0",
  "description": "Kurze Beschreibung",
  "author": "Name",
  "permission": "inventory.view",
  "server": "server.js",
  "client": "client.js"
}
```

- `id`: 2–40 Zeichen, Kleinbuchstaben, Ziffern und `-`; wird Ordnername und URL-Teil.
- `version`: `x.y.z`.
- `permission`: vorhandene TEC-Station-Berechtigung oder `authenticated` für alle angemeldeten Konten. Ohne Angabe gilt `settings.manage` (nur Administration).
- `server` und `client`: optional, relative Pfade zu `.js`/`.mjs`-Dateien.

### 20.2 Server-API (`server.js`)

```js
export default function activate(api) {
  api.get("/items", (ctx) => {
    return ctx.json({ items: api.store.get("items", []), user: ctx.user.username });
  });

  api.post("/items", async (ctx) => {
    const body = await ctx.body();
    const items = [...api.store.get("items", []), body.name];
    api.store.set("items", items);
    api.changed();
    return ctx.json({ ok: true, items });
  });

  return () => api.log("info", "demo-helper beendet");
}
```

- `api.get(path, handler)`, `api.post`, `api.patch`, `api.put`, `api.del`, `api.route(method, path, handler)` registrieren Routen unter `/api/plugins/<id>/<path>`. Der Pfad muss mit `/` beginnen, einen eigenen Unterpfad haben und darf nicht `/client.js` oder `/assets…` sein.
- Handler erhalten den normalen Anfrage-Kontext (`ctx.req`, `ctx.url`, `ctx.params`, `ctx.query`, `ctx.user`, `ctx.ip`, `ctx.origin`, `ctx.json()`, `ctx.body()`, `ctx.file()`).
- Authentifizierung und Manifest-Berechtigung prüft der Server zentral für jede Route. Eine Erweiterung kann die Rechte nicht erweitern.
- `api.store.get(key, fallback)`, `api.store.set(key, value)`, `api.store.delete(key)` speichern JSON in der Tabelle `meta` unter `plugin:<id>:<key>` (max. 256 KB pro Wert). Die Daten sind in Backups enthalten und werden beim Entfernen gelöscht.
- `api.store.getFrom(pluginId, key, fallback)` liest schreibgeschützt einen Wert aus dem Speicher einer anderen Erweiterung (z. B. `api.store.getFrom("duty-roster", "entries", [])`).
- `api.notify({ userId?, role?, kind, title, body?, level?, link?, dedupeKey?, dedupeHours? })` legt eine Benachrichtigung in TEC Station an (gleiche Felder wie die Kernfunktion `notify`, `link` beginnt mit `/`).
- `api.can(user, permission)` prüft eine Kernberechtigung für ein Konto, etwa um optionale Bereiche einer Seite nur mit `inventory.view` zu zeigen.
- `api.changed(resource?)` sendet ein Echtzeitereignis; Standard ist `plugin:<id>`.
- `api.log(level, message, fields?)` schreibt ins Anwendungsprotokoll (`info`, `warn`, `error`).
- Rückgabewert von `activate`: optionale Aufräumfunktion. Alternativ `export function deactivate(api)` exportieren. Beides wird bei Update, Entfernen und beim Herunterfahren aufgerufen.

### 20.3 Client-API (`client.js`)

```js
export default function register(host) {
  host.registerNav({ label: "Demo-Helfer", icon: "star" });
  host.registerPage({
    title: "Demo-Helfer",
    async load() {
      return host.api.get("/items");
    },
    render(data) {
      return `<div class="page" id="demo-helper-page"><div class="card"><div class="card-body">
        <h3>${host.esc(host.plugin.name)}</h3>
        <p>${host.esc(data.user)} · ${data.items.length} Einträge</p>
      </div></div></div>`;
    },
    mount(root) {
      // Optional: Ereignislistener binden; optional Aufräumfunktion zurückgeben.
    }
  });
}
```

- `host.registerPage(view)`: legt eine Seite an. `path` muss mit `/plugins/<id>` beginnen (Standard `/plugins/<id>`). `title`, `load`, `render`, `mount`, `unmount`, `refreshOn`, `fullscreen` entsprechen der normalen Ansicht. Die Manifest-Berechtigung gilt auch für die Seite.
- `host.registerNav({ label, icon, path })`: ergänzt die Navigationsgruppe **Erweiterungen**. `path` nutzt dieselbe Pfadprüfung; eingebaute Icons sind z. B. `star`, `activity`, `calendar`, `check`, `box`, `list`, `chart`, `book`, `wrench`, `shield`, `layers`, `tag` (sonst `star`).
- `host.api.get/post/patch/put/del/upload(path, …)`: ruft `/api/plugins/<id><path>` mit Sitzungscookie und Same-Origin-Schutz auf.
- `host.assetUrl(path)`: liefert `/api/plugins/<id>/assets/<path>` für erlaubte Dateien.
- `host.plugin`: `{ id, name, version, description, author, permission }`.
- `host.esc(html)`, `host.toast(message, level?)`, `host.navigate(path)`.
- `host.printDocument(title, bodyHtml, { landscape?, schoolName? }?)` öffnet die Druckvorlage der Anwendung mit Kopf, Tabellen, Unterschriftszeilen und Fußzeile.

### 20.4 Lebenszyklus und Fehler

- Neue ZIPs im Plugin-Ordner werden nach stabiler Größe/Änderungszeit über zwei Prüfläufe automatisch angewendet. Ungültige Pakete werden kurz erneut versucht und dann nach `plugins/failed/` verschoben.
- Ein Paket mit derselben `id` ersetzt die Erweiterung; die gespeicherten Daten bleiben erhalten. Schlägt das Laden fehl, wird die vorherige Version wiederhergestellt. Ihre Sicherung liegt währenddessen unter `plugins/recovery/`.
- Entfernen löscht Code, Routen und Plugin-Daten. Der Server sendet `data:changed` mit `resource: "plugins"`.
- Ein Vorschau-Beispiel und das vollständige Paketformat stehen in [README.md](README.md) unter **Plugins (extensions)** und in [BETRIEB.md](BETRIEB.md) unter **Erweiterungen (Plugins)**.

## 21. Schnellreferenz für typische Abläufe

### Ticket anlegen und kommentieren

```bash
curl -sS -b cookies.txt -X POST http://127.0.0.1:8787/api/tickets \
  -H "Content-Type: application/json" -H "Origin: http://127.0.0.1:8787" \
  -d '{"category":"wifi","title":"Kein WLAN in B203","description":"Die Verbindung bricht im Unterricht immer wieder ab.","room_id":"<raum-id>"}'

curl -sS -b cookies.txt -X POST http://127.0.0.1:8787/api/tickets/<ticket-id>/comments \
  -H "Content-Type: application/json" -H "Origin: http://127.0.0.1:8787" \
  -d '{"body":"Wir prüfen den Accesspoint."}'
```

### Druckauftrag einreichen

```bash
curl -sS -b cookies.txt -X POST http://127.0.0.1:8787/api/prints \
  -H "Origin: http://127.0.0.1:8787" \
  -F "file=@modell.stl" \
  -F "title=Halterung für Whiteboard" \
  -F "material_id=<filament-id>" \
  -F "copies=2" \
  -F "infill=20"
```

### Import in drei Schritten

```bash
# CSV-Kopfzeile: Name,Kategorie,Hersteller,Seriennummer
curl -sS -b cookies.txt -X POST http://127.0.0.1:8787/api/imports/analyze \
  -H "Origin: http://127.0.0.1:8787" \
  -F "entity=devices" -F "file=@geraete.csv"

# mapping entspricht der Analyze-Antwort (suggested_mapping) oder dem Beispiel unten
curl -sS -b cookies.txt -X POST http://127.0.0.1:8787/api/imports/preview \
  -H "Content-Type: application/json" -H "Origin: http://127.0.0.1:8787" \
  -d '{"token":"<import-token>","mapping":{"name":"Name","category":"Kategorie","manufacturer":"Hersteller","serial":"Seriennummer"}}'

curl -sS -b cookies.txt -X POST http://127.0.0.1:8787/api/imports/commit \
  -H "Content-Type: application/json" -H "Origin: http://127.0.0.1:8787" \
  -d '{"token":"<import-token>","mapping":{"name":"Name","category":"Kategorie","manufacturer":"Hersteller","serial":"Seriennummer"}}'
```

### Passwort anzeigen

```bash
curl -sS -b cookies.txt -X POST http://127.0.0.1:8787/api/vault/<eintrag-id>/reveal \
  -H "Content-Type: application/json" -H "Origin: http://127.0.0.1:8787" \
  -d '{"password":"IhrKontopasswort"}'
```

Bei aktiver 2FA zusätzlich `"code": "123456"` (oder ein Wiederherstellungscode) senden, sofern die Vault-Sitzung nicht schon entsperrt ist.

### CSV-Export

```bash
curl -sS -b cookies.txt "http://127.0.0.1:8787/api/export/loans" -o ausleihen.csv
```

## 22. Änderungen und Prüfung

Diese Referenz beschreibt den Stand der Anwendung im Projekt. Wenn neue Routen hinzukommen, gehören sie in die passende Tabelle und in die Rechteübersicht. Die Route `/api/admin/diagnostics` zeigt die aktuelle Anzahl registrierter Routen. Für Erweiterungen gelten zusätzlich die Regeln in Abschnitt 20 und die Sicherheitshinweise in [README.md](README.md) und [BETRIEB.md](BETRIEB.md).
