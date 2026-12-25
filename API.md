# TEC Station API – ausführliche Referenz

Diese Referenz beschreibt die HTTP-API von TEC Station, die Authentifizierung, Berechtigungen, alle Endpunkte, den WebSocket, die Datei- und Kalender-Endpunkte sowie die API für Erweiterungen (Plugins).

- Basis-URL lokal: `http://127.0.0.1:8787`
- API-Präfix: `/api`
- Format: JSON (UTF-8), Uploads als `multipart/form-data`
- Alle Zeitstempel sind **Millisekunden seit 1970 (Unix-Zeit)**. Datumsfelder wie `purchase_date` oder `warranty_end` sind Zeichenketten im Format `JJJJ-MM-TT`.
- IDs sind UUID-Zeichenketten. Lesbare Codes (`INV-2026-0001`, `L-2026-0001`, `TIC-2026-0001`, `PRN-2026-0001`) werden automatisch erzeugt.
- Voraussetzungen und Betrieb: siehe [README.md](README.md), [INSTALLATION.md](INSTALLATION.md), [BETRIEB.md](BETRIEB.md) und [DATENBANK.md](DATENBANK.md).

## Inhalt

1. Grundlagen · 2. Authentifizierung und Sitzungen · 3. Rollen und Berechtigungen · 4. System und Gesundheit · 5. Inventar · 6. Ausleihe · 7. Support-Tickets · 8. 3D-Druck · 9. Gebäude und Netzwerk · 10. Dashboard und Auswertungen · 11. Hilfe · 12. Veranstaltungen · 13. Aufgaben und Projekte · 14. Administration · 15. CSV-Import (nur CLI) · 16. Passwortmanager · 17. Persönlicher Bereich und Kalender · 18. Plugins über HTTP · 19. WebSocket · 20. Plugin-API · 21. Schnellreferenz · 22. Änderungen und Prüfung

## 1. Grundlagen

### 1.1 Anfragen und Antworten

- JSON-Anfragen brauchen `Content-Type: application/json`. Der JSON-Body darf höchstens 2 MB groß sein.
- Uploads senden `multipart/form-data`. Die allgemeine Obergrenze ist `TEC_MAX_UPLOAD_MB` (Standard 250 MB). Einzelne Endpunkte haben kleinere Grenzen (z. B. Modell-Uploads, Bilder).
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
| 400 | Ungültige Eingabe | `BAD_REQUEST`, `INVALID_JSON`, `WRONG_PASSWORD`, `WEAK_PASSWORD`, `INVALID_SETTINGS`, `SETTING_CLI_ONLY`, `ROOM_REQUIRED`, `OVERRIDE_REASON_REQUIRED`, `MISSING_MAPPING`, `INVALID_TITLE` |
| 401 | Nicht angemeldet, Sitzung abgelaufen oder Konto gesperrt | `UNAUTHENTICATED`, `SESSION_EXPIRED`, `INVALID_CREDENTIALS`, `PASSKEY_FAILED`, `INVALID_2FA_CODE`, `LOCKED` |
| 403 | Keine Berechtigung oder Cross-Origin blockiert | `FORBIDDEN`, `CROSS_ORIGIN`, `AUDIENCE_RESTRICTED`, `PASSWORD_LOGIN_DISABLED` |
| 404 | Datensatz nicht gefunden | `NOT_FOUND` |
| 409 | Konflikt mit dem aktuellen Datenstand | `DOUBLE_BOOKED`, `STALE_UPDATE`, `INVALID_STATE`, `OUTSIDE_BREAK`, `LAST_ADMIN`, `NOT_ENOUGH_FILAMENT`, `WIP_LIMIT`, `DEPENDENCY_OPEN` |
| 413 | Datei oder Anfrage zu groß | `FILE_TOO_LARGE`, `TOO_LARGE` |
| 415 | Dateityp nicht erlaubt | `UNSUPPORTED_TYPE` |
| 422 | Inhalt kann nicht verarbeitet werden | `INVALID_MODEL`, `MODEL_TOO_BIG`, `MODEL_DOES_NOT_FIT` |
| 429 | Zu viele Versuche | `RATE_LIMITED`, `LOCKED` |
| 500 | Unerwarteter Serverfehler | `SERVER_ERROR` |

### 1.3 Same-Origin-Schutz

Alle schreibenden Anfragen (`POST`, `PUT`, `PATCH`, `DELETE`) müssen vom selben Ursprung kommen wie die Anwendung. Der Server prüft den Header `Origin` und `Sec-Fetch-Site`. Bei einer anderen Website antwortet er mit `403 CROSS_ORIGIN`.

- Es gibt keine CORS-Freigaben für fremde Websites.
- `GET`, `HEAD` und `OPTIONS` sind von dieser Prüfung ausgenommen.
- Beim Zugriff über einen Reverse-Proxy muss der Proxy `Origin` unverändert weitergeben. Details stehen in [README.md](README.md) unter **Produktivbetrieb**.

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
4. Alternativ ist die Anmeldung per Passkey/Fingerabdruck möglich (`POST /api/auth/webauthn/login-options` und `POST /api/auth/webauthn/login`) – nur für Ausleihteam und Administration.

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
| GET | `/api/setup/status` | öffentlich | Prüft, ob die Ersteinrichtung nötig ist. Liefert Version, Schulname (`school_name`), Kurzname (`school_short_name`), Branding inklusive `branding.logo_url` (nur gesetzte, gültige Logo-URL oder leer), die Anmeldeseiten-Einstellungen (`login`), Demo-Hinweis, Passwort-Mindestlänge, Zeitzonenvorschlag und `defaults` (Standardwerte aller Einstellungsgruppen für den Assistenten). |
| GET | `/api/branding/logo` | öffentlich | Liefert ausschließlich das aktuell gesetzte Schullogo (`branding.logo`, Rückfall `school.logo`) für Anmelde- und Einrichtungsseite mit korrektem Content-Type, `Cache-Control: no-store` und `X-Content-Type-Options: nosniff`. Ohne Logo `404 NOT_FOUND`. Andere Uploads bleiben unter `/files/…` geschützt. |
| POST | `/api/setup` | öffentlich | Ersteinrichtung: `username`, `display_name`, `password`, `school_name`, optional `timezone` (Standard `Europe/Berlin`), `settings` (Einstellungsgruppen, siehe 2.2.1) und `load_demo`. Legt den ersten Administrator an, speichert alle Einstellungsgruppen, meldet an und setzt das Sitzungscookie. Nur einmal möglich (`409 ALREADY_SETUP`). |
| POST | `/api/auth/login` | öffentlich | Passwort-Anmeldung: `username`, `password`. Antwortet mit Sitzungsdaten oder `requires_2fa`. |
| POST | `/api/auth/2fa/login` | öffentlich | Zweiter Schritt der Anmeldung: `challenge_token`, `code`. Setzt das Sitzungscookie. |
| POST | `/api/auth/webauthn/login-options` | öffentlich | Erzeugt Optionen und `challenge_id` für die Passkey-Anmeldung. Optional `username`; die Antwort verrät nicht, ob ein Konto existiert. Fingerabdrücke gelten nur für Ausleihteam und Administration. |
| POST | `/api/auth/webauthn/login` | öffentlich | Schließt die Passkey-Anmeldung ab: `challenge_id`, `response`. Setzt das Sitzungscookie. Konten anderer Rollen werden abgelehnt. |
| POST | `/api/auth/kiosk-login-options` | öffentlich | Optionen für die Passkey-Anmeldung am Kiosk sowie `has_staff_passkey`. |
| POST | `/api/auth/logout` | öffentlich | Widerruft die aktuelle Sitzung und löscht das Cookie. |
| GET | `/api/auth/me` | angemeldet | Liefert `user`, `unread`, `schedule` und `security`-Einstellungen der aktuellen Sitzung. Ohne Sitzung `401`. |
| POST | `/api/auth/heartbeat` | angemeldet | Aktualisiert die Sitzungsaktivität. Liefert `server_time`, `idle_minutes`, `exempt`, `unread`, `session_started`. |
| POST | `/api/auth/password` | angemeldet | Ändert das eigene Passwort: `next` und im Normalfall `current`. Bei Konten mit erzwungenem Passwortwechsel (`must_change_password`, z. B. nach einem Einmalpasswort) genügt `next`; das aktuelle Passwort wird nicht abgefragt. Widerruft andere Sitzungen des Kontos. |
| PATCH | `/api/account/profile` | angemeldet | Ändert die eigene Avatar-Farbe (`avatar_color` als `#rrggbb`). |
| POST | `/api/account/avatar` | angemeldet | Lädt das eigene Profilbild als Multipart-Feld `file` hoch (PNG, JPG oder WebP, max. 2 MB). Ersetzt eine vorhandene Datei. |
| DELETE | `/api/account/avatar` | angemeldet | Entfernt das eigene Profilbild und löscht die gespeicherte Datei. |
| GET | `/api/auth/2fa` | angemeldet | Status der Zwei-Faktor-Authentifizierung: `enabled`, `confirmed_at`, `recovery_codes_remaining`, `required`, `required_until`, `required_roles`, `grace_days`. |
| POST | `/api/auth/2fa/setup` | angemeldet | Startet die 2FA-Einrichtung. Braucht das aktuelle Passwort `password`. Liefert `secret`, `otpauth`, `issuer` und QR-Code als Daten-URL (`qr`). |
| POST | `/api/auth/2fa/enable` | angemeldet | Aktiviert 2FA nach Prüfung des Codes `code`. Liefert die neuen Wiederherstellungscodes (`recovery_codes`) einmalig. |
| POST | `/api/auth/2fa/disable` | angemeldet | Deaktiviert 2FA: `password` und `code` (TOTP oder Wiederherstellungscode). |
| POST | `/api/auth/2fa/recovery-codes` | angemeldet | Erzeugt neue Wiederherstellungscodes nach Prüfung von `code`. |
| GET | `/api/auth/passkeys` | angemeldet | Listet die eigenen Passkeys (für Lehrkräfte und Schüler leer). |
| POST | `/api/auth/webauthn/registration-options` | angemeldet (nur `admin`/`staff`) | Erzeugt Optionen (`options`, `challenge_id`) zum Hinterlegen eines Passkeys. Verlangt `password` (Bestätigung des aktuellen Passworts) und bei aktiver 2FA `code` (TOTP- oder Recovery-Code); Fehler: `400 WRONG_PASSWORD`, `400 INVALID_TOTP_CODE`. Die Bestätigung erfolgt vor der Geräteabfrage. Andere Rollen erhalten `403 FORBIDDEN`. |
| POST | `/api/auth/webauthn/register` | angemeldet (nur `admin`/`staff`) | Speichert einen Passkey: `challenge_id`, `response`, optional `label`. Die Challenge muss aus einer zuvor bestätigten Registrierungsoption stammen. Andere Rollen erhalten `403 FORBIDDEN`; ungültige Antworten `400 WEBAUTHN_FAILED`. |
| DELETE | `/api/auth/passkeys/:id` | angemeldet | Entfernt einen eigenen Passkey. Verlangt im JSON-Body `password` und bei aktiver 2FA `code` (TOTP- oder Recovery-Code); Fehler: `400 WRONG_PASSWORD`, `400 INVALID_TOTP_CODE`. |
| GET | `/api/auth/sessions` | angemeldet | Listet die aktiven Sitzungen des Kontos. |
| DELETE | `/api/auth/sessions/:id` | angemeldet | Widerruft eine eigene Sitzung. |

### 2.2.1 Ersteinrichtung und Einstellungen

`POST /api/setup` legt den ersten Administrator an und speichert alle dreizehn Einstellungsgruppen in einer Transaktion. Pflichtfelder sind `username`, `password` und `school_name`; `display_name` fällt auf `username` zurück, `timezone` ist optional und fällt auf `Europe/Berlin` zurück. Optional sind `load_demo` und `settings`.

`settings` ist ein JSON-Objekt mit Einstellungsgruppen. Jede übergebene Gruppe wird mit den Standardwerten aus `src/server/defaults.ts` zusammengeführt (verschachtelte Objekte werden ergänzt, Listen ersetzt) und danach streng validiert. Unbekannte Gruppen oder Felder, falsche Typen und Werte außerhalb der Grenzen lehnen den Antrag mit `400 INVALID_SETTINGS` ab; es wird nichts gespeichert. Fehlende Gruppen und Felder bleiben auf den Standardwerten. `settings.school.name` muss `school_name` entsprechen, `settings.schedule.timezone` muss `timezone` entsprechen. Ein leerer `school.short_name` wird aus `school_name` abgeleitet. Die gewählte `security.password_min_length` gilt auch für das hier angelegte Administratorkonto (sonst `400 WEAK_PASSWORD`).

| Gruppe | Felder (Standardwerte und Grenzen) |
| --- | --- |
| `school` | `name` (muss `school_name` entsprechen), `short_name` (max. 24, leer = aus Schulname), `address`, `city`, `website`, `contact_email`, `logo` (nur `uploads/branding/…` oder leer), `lending_desk` |
| `branding` | `accent`, `accent_soft` (Hex-Farben `#rrggbb` oder `#rgb`), `logo`, `wall_title` (max. 80 Zeichen) |
| `login` | `badge` (max. 6), `portal_title` (max. 50), `welcome_title` (max. 80), `welcome_text` (max. 240), `login_note` (max. 240), `side_title` (max. 140), `side_text` (max. 600), `footer_left` (max. 120), `footer_note` (max. 200), `features` (0–6 Objekte aus `icon` (scan, printer, wifi, shield, calendar, ticket, book, users, chart, monitor, search, lock, tag, toolbox, wrench), `title` max. 60, `text` max. 120), `layout` (`split` oder `centered`), `show_side` (bool); Platzhalter `{school}` und `{short_name}` werden auf der Anmeldeseite durch Schulname bzw. Kurznamen ersetzt |
| `security` | `session_idle_minutes` 1–1440, `admin_idle_exempt`, `staff_fingerprint_required`, `max_failed_logins` 3–20, `lockout_minutes` 1–240, `password_min_length` 8–64 (Standard 8), `allow_password_login` (bei der Einrichtung nur `true`), `webauthn_rp_name` (max. 100), `kiosk_idle_minutes` 1–240, `audit_retention_days` 1–3650, `session_max_hours` 1–720, `require_2fa_roles` (Liste aus `admin`, `staff`, `teacher`, `student`), `require_2fa_grace_days` 0–365 (mindestens 1 bei gewählten 2FA-Rollen) |
| `schedule` | `timezone` (muss `timezone` entsprechen), `school_days` (Liste 1–7 oder `Mo`…`So`), `day_start` und `day_end` (`HH:MM`, Beginn vor Ende), `periods` (Liste aus `key`, `label`, `start`, `end`, optional `break`), `pickup_in_breaks_only`, `break_grace_minutes` 0–240, `lesson_presets` (Liste aus `key`, `label`, `minutes`) |
| `lending` | `require_approval`, `max_items_per_request` 1–365, `max_advance_days` 0–365, `default_duration_minutes` 15–43200, `overdue_grace_minutes` 0–365, `auto_cancel_unpicked_minutes` 1–10080, `require_signature_issue`, `require_signature_return`, `allow_teacher_cancel`, `require_condition_on_return`, `max_active_loans_per_teacher` 0–365 |
| `monitoring` | `auto_probe`, `probe_interval_seconds` 60–86400, `probe_timeout_ms` 100–60000, `latency_warn_ms` und `latency_crit_ms` 1–60000, `loss_warn_pct` und `loss_crit_pct` 0–100, `down_warn_mbps` und `down_crit_mbps` 0–100000, `outage_after_failures` 1–100, `wifi_warn_dbm` und `wifi_crit_dbm` −120–0, `targets` (Liste aus `key`, `label`, `type` = `http`/`dns`/`tcp`, `url`) |
| `prints` | `allowed_extensions` (Liste aus Endungen ohne Punkt), `max_file_mb` 1–10000, `require_approval`, `default_layer_height` 0.01–10, `default_infill` 0–100, `max_copies` 1–100, `queue_alert_minutes` 1–10080, `default_grams` 0–100000, `pickup_location` |
| `inventory` | `label_template` (`small`/`medium`/`large`), `duplicate_similarity` 0.5–1 |
| `retention` | `orphan_uploads_days`, `import_files_days`, `read_notifications_days` (jeweils 1–3650) |
| `notifications` | `low_stock`, `overdue`, `due_soon_minutes` 0–10080, `reservation_prep_minutes` 0–10080, `repair_reminder_days` 0–365, `charge_reminders`, `ticket_sla`, `outage`, `digest_hour` 0–23, `overdue_staff_after_hours` 1–720, `overdue_admin_after_hours` 1–1440, `external_enabled`, `webhook_url` (http/https oder leer), `webhook_min_level` (`info`/`success`/`warn`/`crit`), `email_enabled`, `email_to`, `smtp_host`, `smtp_port` 1–65535, `smtp_secure`, `smtp_user`, `smtp_from`, `channel_rules` (Objekt mit Regeln für `webhook`, `email` und optional `plugin:<id>` oder `plugin:*`; jede Regel hat `enabled`, `categories` aus `loans`/`inventory`/`tickets`/`prints`/`events`/`tasks`/`system`, `quiet_start`/`quiet_end` als `HH:MM` oder leer und `digest_minutes` 0–1440; fehlende Regeln ergänzt die Validierung mit Standardwerten) |
| `tickets` | `first_response_minutes` und `resolve_minutes` (Objekte mit `urgent`, `high`, `normal`, `low`, jeweils 1–525600), `escalation_after_minutes` 1–525600, `allow_requester_close` |
| `facilities` | `plans` (Liste aus `key`, `label`, `url`, optional `building`, `name`, `uploaded_at`, `uploaded_by`) |

Beispiel mit einem Teil der Einstellungen:

```json
POST /api/setup
{
  "username": "a.meyer",
  "display_name": "Alex Meyer",
  "password": "SicheresPasswort2026!",
  "school_name": "Kant-Gymnasium",
  "timezone": "Europe/Berlin",
  "settings": {
    "school": { "short_name": "Kant", "city": "Musterstadt", "lending_desk": "Raum TEC" },
    "branding": { "accent": "#5be3a6", "wall_title": "Kant Technik" },
    "security": { "password_min_length": 12, "require_2fa_roles": ["admin", "staff"] },
    "schedule": { "school_days": [1, 2, 3, 4, 5], "day_start": "07:45", "day_end": "16:30" },
    "notifications": { "due_soon_minutes": 30, "smtp_port": 587 },
    "tickets": { "first_response_minutes": { "high": 45 } }
  },
  "load_demo": false
}
```

Für die Ersteinrichtung gelten zwei zusätzliche Schutzregeln: `security.allow_password_login` muss `true` bleiben, sonst könnte sich der erste Administrator nach dem Abmelden nicht mehr anmelden. `security.require_2fa_grace_days` muss mindestens `1` betragen, sobald `require_2fa_roles` Rollen enthält, sonst wäre das neue Administratorkonto sofort durch die 2FA-Frist gesperrt. Verstöße lehnen mit `400 INVALID_SETTINGS` ab. Beide Werte lassen sich später in der Verwaltung ändern, sobald ein Passkey registriert bzw. 2FA eingerichtet ist; der Assistent zeigt `allow_password_login` deshalb deaktiviert und aktiviert an.

Der Browser-Assistent sendet alle skalaren Einstellungen der Gruppen `school`, `branding`, `login` (ohne `features`), `security`, `schedule` (ohne `periods`/`lesson_presets`), `lending`, `monitoring` (ohne `targets`), `prints`, `inventory`, `retention`, `notifications` und `tickets` mit den vorbelegten Standardwerten. Logo-Uploads, die Infokarten der Anmeldeseite, Stundenplan-Perioden und -Voreinstellungen, Monitoring-Messziele und Gebäudepläne bleiben bei der Einrichtung auf den Standardwerten und werden später in der Oberfläche bzw. per CLI geändert. Über die API können auch diese komplexen Listen vollständig mitgegeben werden. Die Antwort entspricht der Anmeldung (`ok`, Benutzer, Sitzungscookie); der Audit-Eintrag `setup.completed` nennt alle gespeicherten Gruppen. Nach erfolgreicher Einrichtung antwortet der Endpunkt mit `409 ALREADY_SETUP`; die Grenze liegt bei 10 Versuchen pro Minute und IP (`429 RATE_LIMITED`).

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
- **`admin`**: nur Benutzer mit der Rolle `admin`.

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
| Mitgliederbereich | `members.view` |
| Auswertungen | nur Rolle `admin` (Hinweise: `insights.view`) |
| Veranstaltungen | `events.view`, `events.manage` |
| Aufgaben | `tasks.view`, `tasks.manage` |
| Wissen | `kb.manage` |
| Passwortmanager | `passwords.view`, `passwords.manage`, `passwords.view_all`, `passwords.manage_all`, `passwords.category.<kategorie>`, `passwords.category_manage.<kategorie>` mit `external`, `subprogram`, `service`, `network`, `other` |
| Administration | `users.manage`, `settings.manage`, `audit.view`, `kiosk.use`, `export.data` (Diagnose und Systemcheck: nur Rolle `admin`) |
| Erweiterungen | `plugin.<id>.use` je aktiver Erweiterung |

Jede aktive Erweiterung erhält automatisch ihre eigene Berechtigung `plugin.<id>.use` (Label „Erweiterung „Name“ nutzen“). Sie ist standardmäßig nur der Administration zugewiesen; alle anderen Konten benötigen eine ausdrückliche Freigabe über `permissions` oder eine Berechtigungsgruppe. `/api/admin/meta` führt diese Rechte dynamisch in der Gruppe **Erweiterungen** auf. Zusätzlich gilt die Manifest-Berechtigung der Erweiterung, sofern sie nicht `authenticated` ist.

Standardrechte der Rollen:

- `admin`: alle Rechte.
- `staff`: Inventar, Ausleihe, Support, Druck, Mitgliederbereich (E-Mail, „Räume & Plan“), Überwachung, Veranstaltungen, Aufgaben, Hilfe, Passwortmanager (eigene/berechtigte), Kiosk, Hinweise, Export.
- `teacher`: `inventory.view`, `lending.request`, `prints.request`, `events.view`. In der Oberfläche sehen Lehrkräfte weder Inventar noch mobilen Scan noch die Ausstattung; die Aufgabenseite erscheint nur mit der zusätzlich vergebenen Berechtigung `tasks.view`. `inventory.view` bleibt für Kalender und Reservierungen erhalten.
- `student`: `inventory.view`, `lending.request`, `prints.request`, `events.view`, `tasks.view`.

## 4. System, Gesundheit und statische Dateien

| Methode | Pfad | Zugriff | Beschreibung |
| --- | --- | --- | --- |
| GET | `/healthz` | öffentlich | Gesundheitscheck: `ok`, `status`, `database`, `version`, `uptime_seconds`, `time`. HTTP 200 bei gesunder Datenbank, sonst 503. |
| GET | `/readyz` | öffentlich | Wie `/healthz`. |
| GET | `/api/health` | öffentlich | Kompakte Gesundheitsantwort mit Version, Datenbankstatus, Clients und Laufzeit. |
| GET | `/api/schedule` | öffentlich | Aktueller Stundenplan-/Pausenzustand für die Anzeige. |
| GET | `/metrics` | Bearer-Token | Prometheus-Metriken, nur aktiv wenn `TEC_METRICS_TOKEN` gesetzt ist. Header `Authorization: Bearer <token>`. Ohne gesetztes Token gibt es 404, bei falschem Token 401 mit `WWW-Authenticate: Bearer`. |
| GET | `/files/uploads/…` | angemeldet + Datensatzrecht | Liefert Uploads nur aus, wenn das Konto den zugehörigen Datensatz lesen darf. Profilbilder unter `uploads/avatars/…` sind nur sichtbar, solange sie in `users.avatar_file` referenziert sind. Andere Pfade sind gesperrt; alte Unterschriftsdateien unter `signatures/` werden nicht mehr ausgeliefert. |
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
| GET | `/api/inventory/storages/lookup` | `inventory.view` | Sucht einen Lagerort per Scan-Code (`TEC:STORAGE:<id>`, rohe ID oder eindeutiger Lagerort-Code). Mehrdeutige Codes `409 AMBIGUOUS_STORAGE`, unbekannte `404 NOT_FOUND`. |
| GET | `/api/inventory/storages/:id/qr.svg` | `inventory.view` | Liefert den QR-Code (`TEC:STORAGE:<id>`) eines Lagerorts als SVG. |
| GET | `/api/inventory/storage-labels` | `inventory.view` | Liefert druckbare Standort-Etiketten (`ids` kommagetrennt, max. 500): Lagerort, lesbares Label, `qr_payload` und `qr_svg`. |
| POST | `/api/inventory/items/:id/relocate` | `inventory.manage` | Umlagerung per Scan: `storage_code` (oder `code`/`scan_code`) oder `storage_id`. Aktualisiert `storage_id`, schreibt ein Geräteereignis und Audit `item.relocated`. Unverändertes Ziel wird mit `unchanged: true` beantwortet; archivierte oder ausgeliehene/reservierte Geräte `409 ITEM_ARCHIVED`/`ITEM_ON_LOAN`. |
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
| GET | `/api/inventory/audits/:id` | `inventory.audit` | Inventurdetail mit gefundenen, fehlenden und unerwarteten Geräten, Risiko und fehlendem Wert; enthält Name der startenden Person, Bereich und das gemeinsame Berichtsmodell `report` mit Art, Inventarnummer, Scan-Code, Bezeichnung, Kategorie, erwartetem und aktuellem Lagerort, Status, Wert und Hinweis für Druck und CSV. |
| GET | `/api/inventory/audits/:id/export.csv` | `inventory.audit` + `export.data` | CSV-Bericht der Inventur mit fehlenden Geräten, unerwarteten Geräten und unbekannten Scan-Codes (`Art`, `Inventarnummer`, `Scan-Code`, `Bezeichnung`, `Kategorie`, `Erwarteter Lagerort`, `Aktueller Lagerort`, `Status`, `Wert in EUR`, `Hinweis`). Auch ohne Abweichungen mit Kopfzeile. |
| POST | `/api/inventory/audits/:id/scan` | `inventory.audit` | Erfasst einen Scan in der Inventur: `code`. Derselbe unbekannte Code wird je Inventur nur einmal gezählt. |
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
| GET | `/api/lending/loans/:id` | `lending.request` | Ausleihdetail mit Geräten, Schule, Stundenplan und Unterschriftsregeln (`signature_required.issue`/`.return`); eigene oder alle mit `lending.view_all`. |
| POST | `/api/lending/loans` | `lending.request` | Legt eine Reservierung an. Pflicht: `items` (Liste von IDs oder `{ item_id }`). Optional: `teacher_id` (nur mit `lending.process` für andere), `room_id`, `starts_at`, `due_at`, `duration_minutes`, `purpose`, `notes`, `auto_approve`. Antwort 201 mit `loan`. |
| POST | `/api/lending/loans/:id/approve` | `lending.approve` | Genehmigt eine Anfrage: optional `due_at`, `room_id`. Prüft Verfügbarkeit erneut. |
| POST | `/api/lending/loans/:id/reject` | `lending.approve` | Lehnt eine Anfrage ab: `reason` (Pflicht). |
| POST | `/api/lending/loans/:id/cancel` | `lending.request` | Storniert eine eigene Ausleihe. |
| POST | `/api/lending/loans/:id/extend` | `lending.request` | Verlängert eine eigene ausgegebene oder überfällige Ausleihe (`due_at` oder `minutes`). Neues Ende muss nach dem bisherigen Ende und in der Zukunft liegen; Geräte und Raum werden für den Zeitraum ab dem bisherigen Ende auf Konflikte geprüft (`409 DOUBLE_BOOKED`). Bei offener Teilrückgabemeldung abgelehnt. |
| POST | `/api/lending/loans/:id/items/:loanItemId/return-request` | `lending.request` | Eigentümer meldet ein einzelnes Gerät eines Sets zur Rückgabe (optional `note`). Das Gerät bleibt bis zur Bestätigung durch das Team als ausgegeben markiert; Doppelmeldungen werden abgelehnt. |
| POST | `/api/lending/loans/:id/items/:loanItemId/return-confirm` | `lending.return` | Bestätigt die Rückgabe eines gemeldeten Geräts: optional `condition_in`, `note`, `status`. Markiert das Gerät als zurückgegeben, aktualisiert den Gerätestatus und legt bei Schaden eine Reparatur an. Sind alle Geräte zurückgegeben, wird die Ausleihe abgeschlossen. |
| POST | `/api/lending/series/check` | `lending.request` | Prüft eine wöchentliche Serie (`item_ids`, optional `room_id`, `teacher_id`, `starts_at`, `due_at` oder `duration_minutes`, `weeks` 2–26) für alle Termine auf Geräte-, Raum-, Veranstaltungs- und Ausleihkonflikte. Die Vorausfrist `lending.max_advance_days` gilt nur für den ersten Termin; spätere Wochentage dürfen darüber hinausgehen. Liefert `ok`, `occurrences` je Woche und die Gesamtliste `conflicts`. |
| POST | `/api/lending/series` | `lending.request` | Legt eine Serie und je Woche eine Ausleihe mit `series_id` an. Prüft alle Termine erneut; bei Konflikt `409 DOUBLE_BOOKED` ohne Teil-Anlage. Status je Termin `requested` (bei `require_approval`) oder `approved`. Antwort 201 mit `series`, `loans` und `count`. |
| GET | `/api/lending/series` | `lending.request` | Listet Serien der eigenen Person (mit `lending.view_all` alle) mit Terminen, Geräten und offenen/ausgegebenen Stückzahlen. |
| POST | `/api/lending/series/:id/cancel` | `lending.request` | Storniert alle offenen Termine einer eigenen Serie (mit `lending.process` auch fremde). Bereits ausgegebene oder überfällige Termine blockieren das Storno mit `409`. |
| POST | `/api/lending/loans/:id/issue` | `lending.process`; außerhalb der Pause zusätzlich `lending.override_break` | Gibt Geräte aus. Optional: `signature` (PNG-Daten-URL; mit `require_signature_issue` Pflicht), `condition_out`, `items` mit `loan_item_id` oder `item_id`, `condition`, `photos`; `due_at`. Die Unterschrift muss sichtbare Striche enthalten (sonst `400 SIGNATURE_EMPTY`) und wird nur geprüft, nicht gespeichert. Außerhalb der Pause ist `override_reason` Pflicht (sonst `409 OUTSIDE_BREAK` bzw. `400 OVERRIDE_REASON_REQUIRED`). |
| POST | `/api/lending/loans/:id/return` | `lending.return`; außerhalb der Pause zusätzlich `lending.override_break` | Nimmt Geräte zurück. Optional: `signature` (PNG-Daten-URL; mit `require_signature_return` Pflicht und nur geprüft, nicht gespeichert), `condition_in`, `items` mit Zustand/Fotos. Außerhalb der Pause ist `override_reason` Pflicht. |
| POST | `/api/lending/loans/:id/notes` | `lending.request` | Fügt eine Notiz hinzu: `body`, optional `internal`. |
| GET | `/api/lending/availability` | `inventory.view` | Verfügbarkeit für ein Zeitfenster (`from`, `to`, `category`, `room_id`). |
| GET | `/api/lending/calendar` | `inventory.view` | Kalenderansicht: Ausleihen, Veranstaltungen und Stundenplan (`from`, `to`). Die Druckwarteschlange ist nicht Teil des Kalenders. |
| GET | `/api/lending/recommendations` | `inventory.view` | Empfehlungen für Geräte/Zeiträume (`starts_at`, `due_at`, `room_id`). |
| GET | `/api/lending/scan` | `lending.process` | Sucht ein Gerät per Scan-Code (`code`) und liefert dessen aktive oder reservierte Ausleihe. |
| GET | `/api/lending/scan-user` | `lending.process` | Sucht eine Person per Code (`code`), geprüft gegen `username`, `card_code` und `email`. |
| GET | `/api/lending/today` | `lending.process` | Heutige Abholungen und Rückgaben. |
| GET | `/api/lending/history` | `lending.request` | Verlauf der eigenen Ausleihen (oder alle mit `lending.view_all`). |

Ablauf einer Ausleihe:

1. `POST /api/lending/loans` mit `items` und Zeitfenster.
2. Falls `lending.approve` fehlt oder `require_approval` aktiv ist: `POST /api/lending/loans/:id/approve`.
3. `POST /api/lending/loans/:id/issue` mit Zustand und – falls konfiguriert – nicht leerer Unterschrift zur Bestätigung (wird nicht gespeichert).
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
| GET | `/api/rooms` | `members.view` | Listet Räume. |
| GET | `/api/rooms/:id` | `members.view` | Raumdetail mit Technik, Verbindungen, Netzwerkstatus, Tickets und Fotos. |
| POST | `/api/rooms` | `members.view` + `monitoring.manage` (Planposition: `admin`) | Legt einen Raum an (Name, Gebäude, Etage, Plätze, Technik, Anschluss, Notizen). `plan_x` und `plan_y` dürfen nur Administratoren senden. |
| PATCH | `/api/rooms/:id` | `members.view` + `monitoring.manage` (Planposition: `admin`) | Ändert einen Raum. Optional `updated_at`. `plan_x` und `plan_y` dürfen nur Administratoren senden. |
| DELETE | `/api/rooms/:id` | `members.view` + `monitoring.manage` | Archiviert oder löscht einen Raum (Baseline-Räume werden archiviert). |
| GET | `/api/rooms/:id/qr.svg` | `members.view` | QR-Code für den Raum. |
| POST | `/api/rooms/:id/photo` | `members.view` + `monitoring.manage` | Lädt ein Raumfoto hoch (Multipart, Feld `photo`). |
| GET | `/api/facilities/monitor` | `monitoring.view` | Überwachungsübersicht: Raumzustände, Problemräume, Ausfälle, Ticketlast, Sonden, Uptime, Einstellungen. Wird von der Erweiterung `network-diagnostics` über `GET /api/plugins/network-diagnostics/proxy/monitor` gelesen. |
| GET | `/api/facilities/plan` | `members.view` | Etagenpläne und Raumpositionen, optional `floor`. Standard-Planbilder unter `/assets/plans/…` sind wie hochgeladene Pläne nur mit Anmeldung und `members.view` abrufbar. |
| POST | `/api/facilities/plan` | `admin` | Lädt einen Plan hoch (Multipart, Feld `plan`, `floor`; PNG/JPG/WebP/SVG). |
| DELETE | `/api/facilities/plan` | `admin` | Setzt einen Etagenplan zurück oder entfernt ihn (`floor`). |
| POST | `/api/facilities/outages` | `monitoring.manage` | Meldet einen Ausfall: `room_id` (Pflicht), optional `started_at`, `severity` (`minor`, `major`, `critical`), `cause`. |
| PATCH | `/api/facilities/outages/:id` | `monitoring.manage` | Aktualisiert oder beendet einen Ausfall (`ended_at`, `cause`, `severity`). |
| POST | `/api/facilities/samples` | `monitoring.manage` | Speichert eine Raummessung (`room_id` und Messwerte wie Latenz, Jitter, Download, Verlust). |
| GET | `/api/facilities/heatmap` | `members.view` | Heatmap der Räume: `hours` (1–336), `metric` (Qualität, Latenz, Download, Verlust). |
| GET | `/api/facilities/export/network` | `export.data` + `monitoring.view` | CSV-Export der Netzwerkmessungen, optional `hours` (1–2160). |
| GET | `/api/network/ping` | öffentlich | Einfacher Erreichbarkeitstest. Antwortet mit Text `pong` und `Cache-Control: no-store`. |
| GET | `/api/network/download` | `inventory.view` | Download-Messung: `bytes` von 10.000 bis 5.000.000 (Standard 2.000.000). Antwortet mit Binärdaten (`application/octet-stream`, `no-store`). |
| POST | `/api/network/upload` | `inventory.view` | Upload-Messung (max. 5 MB). Antwort: `{ "ok": true, "bytes": Anzahl }`. |
| GET | `/api/network/samples` | `monitoring.view` | Listet Netzwerkmessungen. |
| POST | `/api/network/samples` | `monitoring.manage` | Speichert eine Netzwerkmessung. |

## 10. Dashboard, Auswertungen, Hinweise und Suche

| Methode | Pfad | Berechtigung | Beschreibung |
| --- | --- | --- | --- |
| GET | `/api/dashboard` | angemeldet | Rollenabhängige Dashboard-Daten: aktive Ausleihen, Druckaufträge, Tickets, Aufgaben, Ereignisse, Kennzahlen und Systemstatus. Für Rollen mit `inventory.manage` enthält `maintenance` überfällige, heute fällige und kommende Wartungsaufgaben; `stats.maintenance_due` zählt die fälligen. |
| GET | `/api/maintenance` | `inventory.manage` | Listet Prüf- und Wartungsaufgaben mit zugehöriger Person, letztem Nachweis und Fälligkeitsstatus (`overdue`, `today`, `upcoming`, `inactive`); `include_inactive=1` nimmt inaktive auf. |
| POST | `/api/maintenance` | `inventory.manage` | Legt eine wiederkehrende Aufgabe an: `title`, `interval_days` 1–3650, `due_at`; optional `description`, `assignee_id` (aktive Person), `active`. |
| PATCH | `/api/maintenance/:id` | `inventory.manage` | Ändert Titel, Beschreibung, Intervall, Fälligkeit, Zuständigkeit oder Aktivstatus einer Aufgabe. |
| POST | `/api/maintenance/:id/complete` | `inventory.manage` | Schließt eine Aufgabe ab: `note` (mindestens 2 Zeichen, Pflichtnachweis), optional `photo` als Bild-Daten-URL. Speichert den Nachweis mit Person und Zeit und setzt die nächste Fälligkeit auf Abschlusszeitpunkt plus Intervall. |
| DELETE | `/api/maintenance/:id` | `inventory.manage` | Löscht eine Wartungsaufgabe samt Nachweishistorie. |
| GET | `/api/analytics` | `admin` | Auswertungen für Ausleihe, Druck, Netzwerk, Tickets und Inventar. Parameter: `days` (7–365), optional `from`, `to` (Millisekunden). |
| GET | `/api/insights` | `insights.view` | Automatisch erkannte Hinweise und Auffälligkeiten. |
| GET | `/api/notifications` | angemeldet | Eigene Benachrichtigungen, optional `unread=1`. |
| POST | `/api/notifications/read` | angemeldet | Markiert Benachrichtigungen als gelesen (alle oder Auswahl). |
| DELETE | `/api/notifications/:id` | angemeldet | Löscht eine eigene Benachrichtigung. |
| GET | `/api/search` | angemeldet | Globale Suche (`q`): Geräte, Tickets, Räume (nur mit `members.view`), Hilfeartikel, Veranstaltungen, Aufgaben. |
| GET | `/api/refs` | angemeldet | Nachschlagelisten für Formulare (Räume, Kategorien, Personen, Filamente usw.). Raumkoordinaten (`plan_x`, `plan_y`) nur mit `members.view`, sonst `null`. |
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

Die Oberfläche der Veranstaltungsseite ist die mitgelieferte Erweiterung `events` unter `#/plugins/events` (Berechtigungen `plugin.events.use` und `events.view`). Datenaufrufe und Änderungen der Erweiterung (JSON und Uploads) laufen über `/api/plugins/events/proxy/events...` und `/api/plugins/events/proxy/event-templates...`; direkte Downloads und Dateien (CSV unter `/api/events-export`, ICS unter `/api/calendar/export.ics`, Report unter `/api/events/:id/report`, Dateien unter `/files/...`) bleiben Kern-Endpunkte. Die Kern-APIs unter `/api/events...` und `/api/event-templates...` bleiben für Kalender, Übersicht, Aufgaben, Räume, Kalender-Abo und Benachrichtigungen bestehen. Alte Pfade `#/events...` leiten bei aktiver Erweiterung auf `#/plugins/events...` um.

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
| GET | `/api/admin/meta` | `users.manage` | Metadaten für die Verwaltung: Rollen, Berechtigungen, Berechtigungsgruppen und Labels, einschließlich der dynamischen Erweiterungsrechte (`plugin.<id>.use`) in der Gruppe **Erweiterungen**. |
| GET | `/api/admin/role-permissions` | `users.manage` | Liefert die gespeicherten Rollenrechte (`roles`: Objekt Rolle → Rechte-Liste) und Rollenbeschriftungen (`labels`). Die Administrator-Rolle enthält immer alle Rechte. |
| PATCH | `/api/admin/role-permissions/:role` | `users.manage` | Ersetzt die Rechte einer Rolle (`permissions`: Liste bekannter Rechte). Unbekannte Rolle `400 INVALID_ROLE`, Administrator-Rolle `400 ADMIN_ROLE_FIXED`; protokolliert `role_permissions.updated`. |
| GET | `/api/system-check` | nur `admin` | Systemcheck mit allen Prüfpunkten (Datenbank, Backups, Updates, Erweiterungen, Sicherheit usw.). |
| GET | `/api/admin/permission-presets` | `users.manage` | Listet Berechtigungsvorlagen inklusive `assigned_users` (Anzahl zugeordneter Benutzer). |
| POST | `/api/admin/permission-presets` | `users.manage` | Legt eine Vorlage an (`name`, optionale `description`, mindestens eine Berechtigung in `permissions`). |
| PATCH | `/api/admin/permission-presets/:id` | `users.manage` | Ändert eine Vorlage. Neue Rechte gelten sofort für alle zugeordneten Benutzer; Antwort enthält `affected_users`. Standardvorlagen sind schreibgeschützt (409). |
| DELETE | `/api/admin/permission-presets/:id` | `users.manage` | Löscht eine Vorlage (nicht bei eingebauten Vorlagen, 409). Entfernt Zuordnungen der Mitglieder und liefert `detached_users`. |
| GET | `/api/admin/users` | `users.manage` | Listet alle Benutzer mit Rollen, Rechten, Gruppen (`permission_preset_ids`, `permission_preset_names`) und kompatibel der ersten Gruppe (`permission_preset_id`, `permission_preset_name`), Sperrstatus, Passkey- und Sitzungsanzahl. |
| POST | `/api/admin/users` | `users.manage` | Legt ein Konto an: `username`, `display_name`, `role`, `password` (Pflicht); optional `email`, `permission_preset_ids` (Liste von Gruppen; alternativ `permission_preset_id` für eine Gruppe), `permissions`, `denied_permissions`, `auto_logout_exempt`, `idle_minutes`, `subject`, `class_code`, `card_code`, `must_change_password`. Antwort 201 mit `id`. |
| PATCH | `/api/admin/users/:id` | `users.manage` | Ändert Kontodaten, Rolle, Aktivstatus, Gruppen (`permission_preset_ids`; leere Liste oder `permission_preset_id: null` entfernt alle), Rechte, Abwesenheitsregeln, Karte. Die Rechte aller Gruppen werden vereinigt; ausdrückliche Verbote bleiben wirksam. |
| POST | `/api/admin/users/:id/password` | `users.manage` | Setzt ein neues Passwort (`password`), optional `require_change: false`. Widerruft Sitzungen des Kontos. |
| POST | `/api/admin/users/:id/unlock` | `users.manage` | Hebt Kontosperre und 2FA-Sperre auf. |
| GET | `/api/admin/users/:id/activity` | `users.manage` | Aktivitätsübersicht eines Kontos: Audit, Anmeldungen, Ausleihen, Tickets, Passkeys, Sitzungen. |
| GET | `/api/admin/users/:id/access-preview` | `users.manage` | Rechte-Vorschau („Was sieht diese Person?“): Rolle, Gruppen, Zusatz- und Verbotsrechte, wirksame Rechte mit Herkunft/Begründung, sichtbare und ausgeblendete Seiten (inkl. Erweiterungen) sowie erlaubte und gesperrte Aktionen. Unbekanntes Konto `404`. |
| DELETE | `/api/admin/users/:id/passkeys/:passkeyId` | `users.manage` | Entfernt einen Passkey eines Kontos. |
| DELETE | `/api/admin/users/:id/2fa` | `users.manage` | Setzt die Zwei-Faktor-Authentifizierung eines Kontos zurück. |
| DELETE | `/api/admin/users/:id` | `users.manage` | Deaktiviert ein Konto. Der letzte aktive Administrator kann nicht entfernt werden. |
| GET | `/api/admin/users/:id/personal-data` | `users.manage` | Exportiert die personenbezogenen Daten eines Kontos als strukturiertes JSON (Profil, Gruppen, Sitzungen, Passkeys, Anmeldungen, fachliche Verlaufsbezüge, Benachrichtigungen, Vault-Aktivität, Audit); ohne Passwort-Hash, TOTP-Seeds, Token oder Vault-Geheimnisse. Protokolliert `user.personal_data_exported`. |
| POST | `/api/admin/users/:id/erase` | `users.manage` | Anonymisiert (`mode: "anonymize"`) oder löscht (`mode: "delete"`) ein Konto nach Bestätigung durch den exakten Benutzernamen (`confirmation`). Anonymisieren behält die Benutzer-ID und alle Verlaufs-/Auditbezüge, entfernt Zugangsdaten, Sitzungen, Passkeys, 2FA, Gruppen und persönliche Daten und pseudonymisiert direkte Kennungen in Audit-Details. Endgültiges Löschen ist nur ohne fachlichen Verlauf (einschließlich Vault-Aktivität) möglich, sonst `409 HAS_HISTORY`; Auditdaten bleiben erhalten. Selbstlöschung `403`, letzter aktiver Administrator `409 LAST_ADMIN`. |
| GET | `/api/admin/settings` | `settings.manage` | Liefert alle Einstellungen lesend (`settings`), die in der Oberfläche änderbaren Gruppen als Namensliste (`groups`: `school`, `branding`, `login`, `security`) und die Standardwerte (`defaults`). |
| PATCH | `/api/admin/settings` | `settings.manage` | Ändert Einstellungen: entweder `{ "group": "security", "patch": { … } }` oder `{ "settings": { "security": { … }, … } }`. Antwortet mit `applied` und den neuen Einstellungen. Die Gruppen `schedule`, `lending`, `monitoring`, `prints`, `inventory`, `retention`, `notifications`, `tickets` und `facilities` werden mit `400 SETTING_CLI_ONLY` abgelehnt (nur CLI). |
| POST | `/api/admin/settings/reset` | `settings.manage` | Setzt eine Einstellungsgruppe (`group`) auf die Standardwerte zurück. Die Gruppen `schedule`, `lending`, `monitoring`, `prints`, `inventory`, `retention`, `notifications`, `tickets` und `facilities` werden mit `400 SETTING_CLI_ONLY` abgelehnt (nur CLI). |
| POST | `/api/admin/settings/logo` | `settings.manage` | Lädt ein Logo hoch (Multipart-Feld `file`; PNG, JPG oder WebP, max. 2 MB). Antwort: `logo` (Pfad `uploads/branding/…`) und `url`. Der Pfad wird danach über `PATCH /api/admin/settings` als `branding.logo` gespeichert (in der Oberfläche unter „Erscheinungsbild“); `school.logo` bleibt als kompatibler Rückfall gültig. |
| GET | `/api/admin/audit` | `audit.view` | Audit-Protokoll mit Filtern `user_id`, `action`, `entity`, `from`, `to`, `q`, `limit` (1–200), `offset`. |
| GET | `/api/admin/audit/export` | `audit.view` + `export.data` | CSV-Export des Audit-Protokolls. |
| GET | `/api/admin/logins` | `audit.view` | Anmeldehistorie. |
| GET | `/api/admin/sessions` | `users.manage` | Alle aktiven Sitzungen. |
| DELETE | `/api/admin/sessions/:id` | `users.manage` | Widerruft eine Sitzung. |
| GET | `/api/admin/diagnostics` | nur `admin` | Ausführliche Diagnose: App, Datenbank, Speicher, Uploads, Backups, Scheduler, Pfade, Logs, letzte Fehler und Systemcheck. |
| POST | `/api/admin/notifications/test` | `settings.manage` | Sendet eine Testnachricht über die eingerichteten Benachrichtigungskanäle. |
| GET | `/api/admin/notifications/deliveries` | nur `admin` | Liefert die Versandwarteschlange externer Benachrichtigungen: `counts` (`pending`, `failed`, `sent`, `filtered`) und `deliveries` (ausstehende und fehlgeschlagene zuerst, danach bei `offset=0` bis zu 15 neuere gesendete/gefilterte Einträge). `limit` 1–200 (Standard 50) und `offset` (Standard 0) blättern durch die ausstehenden/fehlgeschlagenen Einträge; `history=0` blendet den Verlauf aus. `page` enthält `limit`, `offset`, `unresolved_total`, `has_more`, `next_offset` und `history`. Einträge enthalten `id`, `channel`, `status`, `attempts`, `error`, `created_at`, `sent_at`, `title`, `kind`, `level`, `can_retry` und ein Anzeige-Ziel (`target`; bei Webhooks nur Protokoll/Host mit `/…`, ohne Pfad oder Query). Nachrichtentext und Payload werden nicht zurückgegeben. |
| POST | `/api/admin/notifications/deliveries/:id/retry` | nur `admin` | Sendet eine fehlgeschlagene Zustellung sofort erneut. Nutzt das aktuell konfigurierte Ziel (Webhook-URL, E-Mail-Empfänger bzw. Ziel des Erweiterungskanals) und prüft Kanalregeln für Aktivierung und Kategorie sowie die Aktivierungsschalter (`external_enabled`, `email_enabled`, Erweiterungskanal); ruhige Zeiten, Bündelung und Wiederholungspause werden übergangen. Antwort `{ ok, error, delivery }`; bei weiterem Fehler bleibt der Eintrag `failed` und die Versuche werden fortgezählt. Fehler: `404 DELIVERY_NOT_FOUND`, `409 DELIVERY_IN_PROGRESS`, `409 NOT_FAILED`, `409 CHANNEL_DISABLED`, `409 CATEGORY_DISABLED`, `409 CHANNEL_NOT_CONFIGURED`. Protokolliert `notifications.retried`. |
| POST | `/api/admin/maintenance` | nur `admin` | Wartungsaktion: `action` = `checkpoint`, `vacuum`, `integrity`, `optimize`, `verify-backup`, `prune`. |
| POST | `/api/admin/backup` | nur `admin` | Erstellt und prüft ein vollständiges Backup-Bundle (Datenbank, Key, Uploads und installierte Erweiterungen unter `plugins/<id>/`; ohne Verwaltungsordner/ZIP-Eingang) und räumt alte Backups gemäß Aufbewahrung auf. Ist `TEC_BACKUP_EXTERNAL_DIR` gesetzt, wird zusätzlich ein verschlüsseltes `.tecbackup`-Archiv gespiegelt; die Antwort enthält `plugins` (Liste mit ID, Version, Dateizahl) und `external` mit Ergebnis/Fehler. |
| POST | `/api/admin/backup/external-drill` | nur `admin` | Startet sofort einen vollständigen Wiederherstellungs-Probelauf des neuesten externen `.tecbackup`-Archivs (entschlüsseln, entpacken, Wiederherstellung mit Migrationen in einem isolierten Staging-Verzeichnis, Manifest-/Datei-/Erweiterungs-/SQLite-/Fremdschlüssel-/Vault-Prüfung). Fehler: `400 EXTERNAL_NOT_CONFIGURED`/`BACKUP_PASSPHRASE_MISSING`. Protokolliert `backup.external_drill`. |
| GET | `/api/admin/backup/external/latest/download` | nur `admin` | Lädt das neueste verschlüsselte externe Archiv als Anhang herunter (für USB-Laufwerk oder Offline-Ablage); protokolliert `backup.external_downloaded`. |
| POST | `/api/admin/probe` | nur `admin` | Führt die Netzwerk-Sonden sofort aus. |
| GET | `/api/admin/logs` | nur `admin` | Liefert die letzten Logzeilen (`lines`, max. 1000) und die Logdateiliste. |
| POST | `/api/admin/demo/load` | `users.manage` | Lädt die Demo-Schule (nur wenn noch keine Geräte/Demo-Räume vorhanden sind). |
| POST | `/api/admin/demo/purge` | `users.manage` | Entfernt Demo-Daten. Bestätigung im Body: `{ "confirm": "PURGE" }`. |
| GET | `/api/export/:entity` | `export.data` + Fachrecht | CSV-Export: `entity` = `loans` (zusätzlich `lending.view_all`), `audit` (`audit.view`), `users` (`users.manage`), `prints` (`prints.manage`). |

Einstellungsgruppen (HTTP): `school`, `branding`, `login`, `security` (Standardwerte in `src/server/defaults.ts`). `login` wird bei `PATCH /api/admin/settings` vollständig gegen die Grenzen aus Abschnitt 2.2.1 validiert (Teil-Patches werden mit den gespeicherten Werten zusammengeführt; ungültige Icons, Layouts, Farben oder mehr als 6 Bausteine lehnen mit `400 INVALID_SETTINGS` ab). Die übrigen Gruppen `schedule`, `lending`, `monitoring`, `prints`, `inventory`, `retention`, `notifications`, `tickets` und `facilities` sind nur über die CLI änderbar: `GET /api/admin/settings` liefert sie lesend unter `settings`, aber nicht in `groups`; `PATCH /api/admin/settings` und `POST /api/admin/settings/reset` lehnen sie mit `400 SETTING_CLI_ONLY` ab. Die getrennten Endpunkte `POST /api/facilities/plan` und `DELETE /api/facilities/plan` zum Ersetzen bzw. Entfernen von Planbildern bleiben weiterhin verfügbar (`admin`). `branding.logo` und `school.logo` akzeptieren nur hochgeladene Pfade aus `uploads/branding/…` (oder leer); in der Oberfläche gibt es nur ein Logo im Bereich „Erscheinungsbild“ (`branding.logo`), das in Seitenleiste, auf Anmelde- und Einrichtungsseite, in der Ausleihtheke, auf der Wandanzeige und in Druckvorlagen erscheint und Vorrang vor `school.logo` hat. Für Anmeldung und Einrichtung liefert der schmale öffentliche Endpunkt `/api/branding/logo` nur dieses Logo; `/files/uploads/branding/…` bleibt angemeldeten Konten vorbehalten. `branding.accent` und `branding.accent_soft` erwarten Hex-Farben (`#rrggbb` oder `#rgb`, werden normalisiert); bei `PATCH /api/admin/settings` fallen ungültige Werte auf den Standard zurück, bei der Ersteinrichtung (`POST /api/setup`) werden sie mit `400 INVALID_SETTINGS` abgelehnt. `branding.wall_title` ist der Titel der Monitoring-Wand (max. 80 Zeichen). Die Antwort enthält keine SMTP-Passwörter (das Passwort kommt aus `TEC_SMTP_PASSWORD`). Eine `webhook_url` kann jedoch eingebettete Zugangs-Tokens enthalten; gehen Sie mit der Einstellungsantwort entsprechend sorgfältig um.

**Änderungsbefehle der Oberflächen-Gruppen (HTTP):** `school`, `branding`, `login` und `security` werden in **Admin → Einstellungen** oder über die Settings-API geändert. Die Beispiele brauchen eine Admin-Sitzung (`cookies.txt`) und den Same-Origin-Header:

```bash
# Schule (alle Felder; logo nur als hochgeladener Pfad aus /api/admin/settings/logo)
curl -sS -b cookies.txt -X PATCH http://127.0.0.1:8787/api/admin/settings \
  -H "Content-Type: application/json" -H "Origin: http://127.0.0.1:8787" \
  -d '{"group":"school","patch":{"name":"Kant-Gymnasium","short_name":"Kant","address":"Schulstr. 1","city":"Musterstadt","website":"https://kant.example","contact_email":"info@kant.example","lending_desk":"Raum TEC"}}'

# Erscheinungsbild
curl -sS -b cookies.txt -X PATCH http://127.0.0.1:8787/api/admin/settings \
  -H "Content-Type: application/json" -H "Origin: http://127.0.0.1:8787" \
  -d '{"group":"branding","patch":{"accent":"#5be3a6","accent_soft":"#1f3d33","wall_title":"TEC-Raum"}}'

# Anmeldeseite (Teil-Patch; Platzhalter {school} und {short_name})
curl -sS -b cookies.txt -X PATCH http://127.0.0.1:8787/api/admin/settings \
  -H "Content-Type: application/json" -H "Origin: http://127.0.0.1:8787" \
  -d '{"group":"login","patch":{"badge":"KG","portal_title":"Medienzentrum {short_name}","welcome_title":"Willkommen am {short_name}","layout":"split","show_side":true}}'

# Sicherheit (alle Felder)
curl -sS -b cookies.txt -X PATCH http://127.0.0.1:8787/api/admin/settings \
  -H "Content-Type: application/json" -H "Origin: http://127.0.0.1:8787" \
  -d '{"group":"security","patch":{"session_idle_minutes":20,"admin_idle_exempt":false,"staff_fingerprint_required":false,"max_failed_logins":6,"lockout_minutes":10,"password_min_length":8,"allow_password_login":true,"webauthn_rp_name":"TEC Station","kiosk_idle_minutes":5,"audit_retention_days":730,"session_max_hours":12,"require_2fa_roles":[],"require_2fa_grace_days":14}}'

# Mehrere Gruppen gemeinsam
curl -sS -b cookies.txt -X PATCH http://127.0.0.1:8787/api/admin/settings \
  -H "Content-Type: application/json" -H "Origin: http://127.0.0.1:8787" \
  -d '{"settings":{"school":{"short_name":"Kant"},"security":{"password_min_length":12}}}'

# Gruppe auf Standardwerte zurücksetzen
curl -sS -b cookies.txt -X POST http://127.0.0.1:8787/api/admin/settings/reset \
  -H "Content-Type: application/json" -H "Origin: http://127.0.0.1:8787" -d '{"group":"security"}'

# Logo hochladen (Multipart-Feld file); Antwort liefert logo (Pfad), danach in branding.logo speichern
curl -sS -b cookies.txt -X POST http://127.0.0.1:8787/api/admin/settings/logo \
  -H "Origin: http://127.0.0.1:8787" -F "file=@logo.png"
```

`PATCH /api/admin/settings` nimmt auch Teil-Patches an (nur die genannten Felder werden geändert) und normalisiert bzw. begrenzt Werte wie bisher (ungültige Farben fallen auf den Standard zurück). Die Ersteinrichtung validiert dieselben Felder streng und lehnt ungültige Werte mit `400 INVALID_SETTINGS` ab; die Gruppe `login` wird auch bei `PATCH` streng validiert. `school.name` und `security`-Felder entsprechen der Tabelle in Abschnitt 2.2.1; `school.logo` und `branding.logo` nur über `POST /api/admin/settings/logo` (Multipart-Feld `file`) oder leer. Für die CLI-only-Gruppen antwortet `PATCH` bzw. `reset` mit `400 SETTING_CLI_ONLY`; die CLI lehnt `school`, `branding`, `login` und `security` umgekehrt mit einem Hinweis auf die Oberfläche ab.

**Systemeinstellungen (CLI):** Die Gruppen `schedule`, `lending`, `monitoring`, `prints`, `inventory`, `retention`, `notifications`, `tickets` und `facilities` werden direkt auf dem Server über die CLI im Programmordner geändert; die Datenbank wird dabei direkt im Datenverzeichnis (`TEC_DATA_DIR`, Standard `data/`) bearbeitet. Vorher den Server stoppen, danach wieder starten. Die CLI prüft die Berechtigung `settings.manage` des Kontos aus `--by <benutzer>` (Standard: erste aktive Administration), validiert alle Felder strikt (unbekannte oder fehlende Felder werden abgelehnt) und schreibt einen Audit-Eintrag `settings.updated` mit `source: cli` und den geänderten Feldpfaden. Für jede Gruppe gelten dieselben Befehle:

```bash
bun run settings -- --help
bun run settings -- list [--json]
bun run settings -- show <gruppe>
bun run settings -- export <gruppe> [datei.json]
bun run settings -- template <gruppe>
bun run settings -- set <gruppe> [datei.json] [--set feld=wert ...] [--dry-run] [--yes] [--by <benutzer>]
bun run settings -- reset <gruppe> [--set feld=wert ...] [--dry-run] [--yes] [--by <benutzer>]
```

`set` erwartet eine vollständige JSON-Datei (`export`-Format), `--set feld=wert` oder beides. `--set` nutzt Punktpfade (z. B. `tickets.first_response_minutes.high=90`); Werte werden als JSON gelesen (Zahlen, `true`/`false`, Listen, Objekte), sonst als Text. Leere Werte setzt man mit `--set feld=`. Listen und komplexe Felder (z. B. `periods`, `targets`, `plans`) bearbeitet man am besten über `export` → Datei ändern → `set <gruppe> datei.json`. Datei-Weg für jede Gruppe:

```bash
bun run settings -- export lending lending.json
# lending.json bearbeiten
bun run settings -- set lending lending.json --dry-run
bun run settings -- set lending lending.json --yes
```

`set` und `reset` ersetzen die Gruppe vollständig (Altfelder werden entfernt); `reset` setzt auf die Standardwerte zurück und wendet `--set` darauf an. `export` liefert das vollständige normalisierte Format, `template` die Standardwerte, `list` die Gruppenübersicht und `show` die gespeicherte Gruppe als JSON. `--dry-run` zeigt nur die Änderungen; ohne `--yes` ist eine Bestätigung nötig. Die Ersteinrichtung (`POST /api/setup`, Abschnitt 2.2.1) kann alle Gruppen einmalig vorbelegen; danach gelten die folgenden Änderungsbefehle.

**`schedule` (Stundenplan):** Felder: `timezone`, `school_days` (1–7 oder `Mo`…`So`), `day_start`, `day_end`, `periods` (`key`, `label`, `start`, `end`, optional `break`), `pickup_in_breaks_only`, `break_grace_minutes`, `lesson_presets` (`key`, `label`, `minutes`).

```bash
bun run settings -- show schedule
bun run settings -- export schedule schedule.json
# schedule.json bearbeiten (periods und lesson_presets)
bun run settings -- set schedule schedule.json --dry-run
bun run settings -- set schedule schedule.json --yes
bun run settings -- set schedule \
  --set timezone=Europe/Berlin \
  --set 'school_days=[1,2,3,4,5]' \
  --set day_start=07:45 --set day_end=16:30 \
  --set pickup_in_breaks_only=true --set break_grace_minutes=5 --yes
bun run settings -- reset schedule --yes
# Kurzbefehl für den Stundenplan
bun run schedule -- --help
bun run schedule -- show [--json]
bun run schedule -- export [schedule.json]
bun run schedule -- template
bun run schedule -- set [schedule.json] --timezone Europe/Berlin --school-days Mo,Di,Mi,Do,Fr --day-start 07:45 --day-end 16:30 --pickup-in-breaks-only true --break-grace-minutes 5 --yes
bun run schedule -- reset --timezone Europe/Berlin --yes
```

**`lending` (Ausleihe):** Felder: `require_approval`, `max_items_per_request`, `max_advance_days`, `default_duration_minutes`, `overdue_grace_minutes`, `auto_cancel_unpicked_minutes`, `require_signature_issue`, `require_signature_return`, `allow_teacher_cancel`, `require_condition_on_return`, `max_active_loans_per_teacher`. `require_signature_issue` und `require_signature_return` verlangen eine nicht leere Unterschrift zur Bestätigung; die Unterschrift wird weder als Datei noch in der Datenbank gespeichert.

```bash
bun run settings -- set lending \
  --set require_approval=true --set max_items_per_request=50 --set max_advance_days=30 \
  --set default_duration_minutes=90 --set overdue_grace_minutes=10 --set auto_cancel_unpicked_minutes=90 \
  --set require_signature_issue=true --set require_signature_return=true --set allow_teacher_cancel=true \
  --set require_condition_on_return=true --set max_active_loans_per_teacher=15 --yes
bun run settings -- reset lending --yes
```

**`monitoring`:** Felder: `auto_probe`, `probe_interval_seconds` (60–86400), `probe_timeout_ms`, `latency_warn_ms`, `latency_crit_ms`, `loss_warn_pct`, `loss_crit_pct`, `down_warn_mbps`, `down_crit_mbps`, `outage_after_failures`, `wifi_warn_dbm`, `wifi_crit_dbm`, `targets` (Liste aus `key`, `label`, `type` = `http`/`dns`/`tcp`, `url`).

```bash
bun run settings -- set monitoring \
  --set auto_probe=true --set probe_interval_seconds=300 --set probe_timeout_ms=4000 \
  --set latency_warn_ms=60 --set latency_crit_ms=140 --set loss_warn_pct=2 --set loss_crit_pct=6 \
  --set down_warn_mbps=25 --set down_crit_mbps=8 --set outage_after_failures=3 \
  --set wifi_warn_dbm=-67 --set wifi_crit_dbm=-75 --yes
bun run settings -- export monitoring monitoring.json
# monitoring.json bearbeiten: targets = [{"key":"internet","label":"Internet","type":"http","url":"https://example.org"}]
bun run settings -- set monitoring monitoring.json --yes
bun run settings -- reset monitoring --yes
```

**`prints` (3D-Druck):** Felder: `allowed_extensions` (Liste), `max_file_mb`, `require_approval`, `default_layer_height`, `default_infill`, `max_copies`, `queue_alert_minutes`, `default_grams`, `pickup_location`.

```bash
bun run settings -- set prints \
  --set 'allowed_extensions=["stl","obj","3mf","gcode"]' --set max_file_mb=200 \
  --set require_approval=true --set default_layer_height=0.2 --set default_infill=20 \
  --set max_copies=10 --set queue_alert_minutes=30 --set default_grams=40 \
  --set 'pickup_location=TEC-Raum, Regal A' --yes
bun run settings -- reset prints --yes
```

**`inventory` (Inventar & Etiketten):** Felder: `label_template` (`small`/`medium`/`large`), `duplicate_similarity` (0.5–1).

```bash
bun run settings -- set inventory --set label_template=medium --set duplicate_similarity=0.82 --yes
bun run settings -- reset inventory --yes
```

**`retention` (Aufbewahrung):** Felder: `orphan_uploads_days`, `import_files_days`, `read_notifications_days`.

```bash
bun run settings -- set retention \
  --set orphan_uploads_days=180 --set import_files_days=365 --set read_notifications_days=60 --yes
bun run settings -- reset retention --yes
```

**`notifications` (Benachrichtigungen):** Felder: `low_stock`, `overdue`, `due_soon_minutes`, `reservation_prep_minutes`, `repair_reminder_days`, `charge_reminders`, `ticket_sla`, `outage`, `digest_hour`, `overdue_staff_after_hours`, `overdue_admin_after_hours`, `external_enabled`, `webhook_url`, `webhook_min_level`, `email_enabled`, `email_to`, `smtp_host`, `smtp_port`, `smtp_secure`, `smtp_user`, `smtp_from`, `channel_rules`.

`channel_rules` legt je Kanal (`webhook`, `email` sowie optional `plugin:*` oder `plugin:<id>`) fest, welche Kategorien extern zugestellt werden, ob der Kanal aktiv ist, ob ruhige Zeiten gelten und ob Nachrichten gebündelt werden. Kategorien werden aus dem Benachrichtigungstyp abgeleitet: `loans` (Ausleihe, Überfällig, Reservierung), `inventory` (Gerät, Reparatur, Bestand, Wartung), `tickets`, `prints`, `events`, `tasks` und `system` (alles Übrige, z. B. Sicherung). Ruhige Zeiten (`quiet_start`/`quiet_end`, `HH:MM` oder leer) gelten in der Zeitzone aus `schedule.timezone` und dürfen über Mitternacht gehen. `digest_minutes` 0–1440 hält Nachrichten zurück und schickt sie danach je Kanal und Ziel als eine Zusammenfassung („Zusammenfassung: N Benachrichtigungen“); `0` schaltet die Bündelung ab. Fehlende Regeln werden mit allen Kategorien, deaktivierten ruhigen Zeiten und `digest_minutes: 0` ergänzt. Testnachrichten über `POST /api/admin/notifications/test` umgehen Regeln, ruhige Zeiten und Bündelung. Manuelles erneutes Senden über `POST /api/admin/notifications/deliveries/:id/retry` nutzt die aktuellen Ziele, hält Aktivierung und Kategoriefreigabe der Kanalregeln sowie die Aktivierungsschalter der Kanäle ein und übergeht ruhige Zeiten, Bündelung sowie die Wiederholungspause. Unbekannte Kanäle oder Kategorien lehnt die Validierung ab.

```bash
bun run settings -- set notifications \
  --set low_stock=true --set overdue=true --set due_soon_minutes=30 --set reservation_prep_minutes=60 \
  --set repair_reminder_days=7 --set charge_reminders=true --set ticket_sla=true --set outage=true \
  --set digest_hour=7 --set overdue_staff_after_hours=24 --set overdue_admin_after_hours=72 \
  --set external_enabled=false --set webhook_url= --set webhook_min_level=warn \
  --set email_enabled=false --set email_to= --set smtp_host= --set smtp_port=587 \
  --set smtp_secure=false --set smtp_user= --set smtp_from= --yes
# Beispiel: Webhook aktivieren (SMTP-Passwort kommt aus TEC_SMTP_PASSWORD)
bun run settings -- set notifications --set external_enabled=true --set 'webhook_url=https://example.org/hook' --yes
# Beispiel: Webhook nur für Ausleihe und System, nachts ruhig, alle 30 Minuten gebündelt
bun run settings -- set notifications \
  --set 'channel_rules.webhook.categories=["loans","system"]' \
  --set channel_rules.webhook.quiet_start=22:00 --set channel_rules.webhook.quiet_end=07:00 \
  --set channel_rules.webhook.digest_minutes=30 --yes
bun run settings -- reset notifications --yes
```

**`tickets`:** Felder: `first_response_minutes` und `resolve_minutes` (je `urgent`, `high`, `normal`, `low`), `escalation_after_minutes`, `allow_requester_close`.

```bash
bun run settings -- set tickets \
  --set first_response_minutes.urgent=15 --set first_response_minutes.high=60 \
  --set first_response_minutes.normal=240 --set first_response_minutes.low=1440 \
  --set resolve_minutes.urgent=120 --set resolve_minutes.high=480 \
  --set resolve_minutes.normal=2880 --set resolve_minutes.low=7200 \
  --set escalation_after_minutes=240 --set allow_requester_close=true --yes
bun run settings -- reset tickets --yes
```

**`facilities` (Räume & Gebäudepläne):** Feld: `plans` (Liste aus `key`, `label`, `url`, optional `building`, `name`, `uploaded_at`, `uploaded_by`). Planbilder selbst werden weiterhin über `POST /api/facilities/plan` und `DELETE /api/facilities/plan` ersetzt oder entfernt.

```bash
bun run settings -- export facilities facilities.json
# facilities.json bearbeiten: {"plans":[{"key":"eg","label":"Erdgeschoss","url":"/assets/plans/erdgeschoss.webp"}]}
bun run settings -- set facilities facilities.json --yes
bun run settings -- set facilities --set plans.0.label=Erdgeschoss --set plans.0.building=Hauptgebäude --yes
bun run settings -- reset facilities --yes
```

## 15. CSV-Import (nur CLI)

Der CSV-Import ist bewusst nicht über die Weboberfläche oder die HTTP-API erreichbar. Die Seite **Admin → Datenimport** wurde entfernt, und die früheren Endpunkte `/api/imports/*` existieren nicht mehr (Antwort `404`). Importe laufen direkt auf dem Server über die CLI im Programmordner; dabei gelten dieselben Prüfregeln und Transaktionen wie zuvor.

Unterstützte Typen: `users`, `rooms`, `devices` und `consumables`. Die CLI prüft die Berechtigung des angegebenen Kontos (`--by <benutzer>`, Standard: erste aktive Administration) bereits vor Vorschau und Bestätigung: `users.manage` für Benutzer, `monitoring.manage` für Räume, `inventory.manage` für Geräte und Verbrauchsmaterial. Grenzen: 3 MB Dateigröße, höchstens 1000 Zeilen (bei Benutzern 100).

```bash
bun run import -- --help
bun run import -- --template devices > vorlage.csv
bun run import -- devices geraete.csv --dry-run
bun run import -- devices geraete.csv --yes
bun run import -- users benutzer.csv --allow-partial --yes
bun run import -- --list
bun run import -- --undo <batch-id> --yes
```

- `--dry-run` prüft nur und zeigt Zeilen mit Fehlern, Duplikaten und Warnungen. Ohne `--dry-run` fragt die CLI vor dem Schreiben nach; `--yes` überspringt die Rückfrage für Skripte.
- `--map feld=spalte` ordnet eine CSV-Spalte einem Feld fest zu (mehrfach möglich; `--map feld=` entfernt die Zuordnung). Ohne `--map` schlägt die CLI die Zuordnung anhand der Spaltennamen vor, jede Spalte wird dabei höchstens einem Feld zugeordnet.
- `--allow-partial` importiert die gültigen Zeilen trotz fehlerhafter Zeilen. Ohne diese Option bricht die CLI bei Prüffehlern ab.
- Bei Benutzern werden die einmaligen Anfangspasswörter nur einmal auf der Konsole ausgegeben. Sie stehen danach nicht mehr im Klartext zur Verfügung.
- Importe und Rückgängig-Daten landen in `import_batches` und `import_batch_rows`; das Audit-Protokoll vermerkt `import.completed` bzw. `import.undone` (Feld `ip` = `cli`).
- Die Datenbank wird direkt im Datenverzeichnis (`TEC_DATA_DIR`, Standard `data/`) bearbeitet. Vorher den Server stoppen (ein Datenverzeichnis darf nur von einem TEC-Station-Prozess geöffnet werden), nach Import oder Undo wieder starten. Vor größeren Importen eine Sicherung anlegen; vor dem ersten Import muss die Datenbank eingerichtet sein. `--help` und `--template` brauchen keine Datenbank.

Pflichtfelder: `users` braucht `username` und `display_name`, `rooms` braucht `name`, `devices` braucht `name` und `category`, `consumables` braucht `name`.

## 16. Passwortmanager (Vault)

Die Oberfläche **Passwörter** ist die mitgelieferte Erweiterung `password-manager` unter `#/plugins/password-manager` (Berechtigungen `plugin.password-manager.use` und `passwords.view`). Der Client nutzt ausschließlich den Proxy `/api/plugins/password-manager/proxy/vault...` (`GET`, `POST`, `PATCH`, `DELETE`) auf die folgenden Kern-Endpunkte; direkte Aufrufe der Kern-APIs bleiben möglich. Tabellen, Verschlüsselung, Schlüsselrotation, Backup-Prüfung und Berechtigungen bleiben im Kern, alte Pfade `#/vault` leiten bei aktiver Erweiterung auf `#/plugins/password-manager` um.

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
| GET | `/api/my-day` | angemeldet | Persönlicher Tagesplan: Aufgaben, Veranstaltungen, Ausleihen (eigene und für Personal), Druckaufträge, Benachrichtigungen, Stundenplan. Für Rollen mit `inventory.manage` enthält `maintenance` eigene oder nicht zugewiesene fällige Wartungsaufgaben. Bei der Rolle `teacher` ist die Seite in die Übersicht integriert; die Oberfläche leitet `#/my-day` auf `#/dashboard` um. |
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

Die vollständige Plugin-Entwicklung steht in Abschnitt 20 sowie in [README.md](README.md) und [BETRIEB.md](BETRIEB.md). Die Verwaltungsrouten brauchen `settings.manage`. Die Auslieferung an Benutzer prüft die eigene Erweiterungsberechtigung `plugin.<id>.use` und zusätzlich die Manifest-Berechtigung, sofern diese nicht `authenticated` ist. Ohne ausdrückliche Freigabe sehen nur Administratoren eine Erweiterung.

| Methode | Pfad | Zugriff | Beschreibung |
| --- | --- | --- | --- |
| GET | `/api/plugins/ui` | angemeldet | Liefert aktive Erweiterungen mit Oberfläche, die das Konto nutzen darf (`id`, `name`, `version`, `permission`, `access_permission`, `access_permission_label`, `client_url`, `docs_url` usw.). |
| GET | `/api/plugins/:id/client.js` | `plugin.<id>.use` + Manifest-Berechtigung | Liefert das Client-Modul mit ETag und `Cache-Control: private, no-cache`. Mit passendem `If-None-Match` antwortet der Server mit 304. |
| GET | `/api/plugins/:id/assets/*` | `plugin.<id>.use` + Manifest-Berechtigung | Liefert erlaubte Paketdateien (CSS, HTML, `.woff2`, JSON/Text/Markdown, Rasterbilder; kein JavaScript oder SVG). |
| GET | `/api/plugins` | `settings.manage` | Status: `active` (je Eintrag u. a. `permission`, `access_permission`, `access_permission_label`, `docs_url`, `repository_url`, `source`, `update_available`), `load_errors`, `failed_packages`, `folder`, `scan_seconds`, `max_bytes`, `update_check_minutes`, `last_update_check_at`. |
| POST | `/api/plugins/github` | `settings.manage` | Installiert oder aktualisiert eine Erweiterung aus einem GitHub-Link (`{ "url": "https://github.com/OWNER/REPO" }`, auch `/releases/latest`, `/releases/tag/<tag>` oder `/releases/download/<tag>/<datei>.zip`). Liest das Release über die GitHub-API, lädt die ZIP-Datei (max. `TEC_PLUGIN_MAX_MB`), prüft und aktiviert sie sofort. Antwort 200 mit `plugin`, `action` (`installed`/`updated`), `release` (`repo`, `tag`, `asset`, `link`, `version`) und Status. Fehler: 400 `URL_REQUIRED`/`URL_TOO_LONG`/`INVALID_BODY`/`PLUGIN_INVALID`, 502 `GITHUB_ERROR` (GitHub nicht erreichbar, Rate-Limit oder Downloadfehler). |
| POST | `/api/plugins/check-updates` | `settings.manage` | Prüft alle Erweiterungen mit GitHub-Quelle, installiert aber nichts. Neuere Releases werden als ausstehend mit Version, Tag, Datei und Prüfsumme gespeichert. Antwort 200 mit `results` (`id`, `status`: `available`/`current`/`skipped`/`error`, Versionen, Tag, Datei, `approval_required`) und Status. |
| POST | `/api/plugins/:id/update` | `settings.manage` | Installiert ein geprüftes Update nur nach ausdrücklicher Freigabe: Body `{ "approve": true, "tag": "…", "asset": "…" }` (Tag/Asset/Prüfsumme optional als Bindung an die geprüfte Veröffentlichung). Ohne Freigabe `400 APPROVAL_REQUIRED` (auch per CLI-IP oder `X-Forwarded-For`); ohne ausstehendes Update und ohne explizit gepinnte Tag-/Asset-Bindung `409 NO_PENDING_UPDATE`; geändertes Release `409 RELEASE_CHANGED`; abweichende GitHub-Prüfsumme `409 CHECKSUM_MISMATCH`. Antwort 200 mit `result` (`status: "updated"`) und Status; 404 `NOT_FOUND`, 400 `NO_SOURCE`. Protokolliert Quelle, Release, Datei, SHA-256 und Freigabe. |
| POST | `/api/plugins/rescan` | `settings.manage` | Prüft den Plugin-Ordner sofort und wendet wartende ZIPs an (Serverbetrieb/API; die Oberfläche bietet diesen Befehl nicht mehr an). |
| DELETE | `/api/plugins/failed` | `settings.manage` | Leert die Liste abgelehnter Pakete (`plugins/failed/`). |
| DELETE | `/api/plugins/:id` | `settings.manage` | Entfernt eine Erweiterung samt Routen, Code und gespeicherten Daten. |

Plugin-eigene Routen liegen unter `/api/plugins/<id>/…`. Sie werden im Namen der Erweiterung registriert, beim Update entfernt und mit der eigenen Erweiterungsberechtigung `plugin.<id>.use` sowie der Manifest-Berechtigung (außer `authenticated`) geprüft. Eine Erweiterung kann keine fremden Routen überschreiben. Der Plugin-Ordner ist standardmäßig `data/plugins` (`TEC_PLUGIN_DIR`). Installierte Erweiterungen liegen direkt unter `plugins/<id>/`; eine alte Ablage unter `plugins/installed/<id>/` wird beim Start automatisch verschoben, während `failed/`, `tmp/`, `recovery/` und `.runs/` als Verwaltungsordner erhalten bleiben. Bleibt der alte Ordner stehen, weil der Zielordner bereits existiert, der Name reserviert ist oder das Verschieben fehlschlägt, wird er mit einer Warnung im Log unangetastet gelassen und muss von Hand geprüft werden. Neue Erweiterungen sind standardmäßig nur für Administratoren sichtbar; weitere Konten erhalten Zugriff über die Gruppe **Erweiterungen** in den Benutzer- oder Berechtigungsgruppen-Einstellungen.

Die Verwaltungsoberfläche liegt unter **Admin → Einstellungen → Erweiterungen** (`#/admin/settings?tab=plugins`). Dort werden Erweiterungen per GitHub-Link installiert, nach Prüfung ausdrücklich freigegeben und aktualisiert, entfernt und mit Doku-Link angezeigt. Einen Browser-ZIP-Upload gibt es nicht mehr; `/api/plugins/upload` wurde entfernt. Lokale Installation und Updates auf dem Server gehen per CLI: `bun run plugins -- install <GitHub-Link>`, `bun run plugins -- update [id]` und `bun run plugins -- list` (Server vorher stoppen). Plugin-Ordnerpfad und Ordner-Prüfung sind nicht Teil der Seite. Der alte Pfad `#/admin/plugins` leitet für alte Lesezeichen auf `#/admin/settings?tab=plugins` um. Jede aktive Erweiterung liefert `docs_url`: zuerst aus dem Manifestfeld `docs`, bei den mitgelieferten Erweiterungen die GitHub-Adresse ihrer `README.md`, sonst eine `README.md` im Paket. Die Karte zeigt „Doku (GitHub)“ für GitHub-URLs und sonst „Doku“; ohne Doku-Link öffnet der Button eine Info mit Beschreibung und Hinweis auf `docs` bzw. `README.md`.

Erweiterungen mit GitHub-Quelle werden beim Start und alle `TEC_PLUGIN_UPDATE_CHECK_MINUTES` (Standard 360, `0` schaltet den Timer aus) auf neuere Releases geprüft, aber **niemals automatisch installiert**. Geprüfte Updates werden als ausstehend gespeichert und erst nach ausdrücklicher Freigabe über die Oberfläche oder `POST /api/plugins/:id/update` mit `approve: true` installiert. Die Quelle (`link`, `repo`, `repository_url`, `release_tag`, `asset`, `installed_version`, `latest_version`, `latest_tag`, `latest_asset`, `latest_digest`, `latest_release_url`, `installed_sha256`, `update_available`, `approved_at`, `approved_by`, `last_checked_at`, `last_error`, `updated_at`) steht in `meta` unter `plugin-source:<id>` und erscheint im Status als `source`. GitHub-Prüfsummen (Asset-`digest`, sofern vorhanden) werden gegen die heruntergeladene Datei geprüft; schlägt ein Update fehl, bleibt die bisherige Version aktiv, `last_error` wird gespeichert und im Panel angezeigt. `TEC_GITHUB_TOKEN` ist optional für private Repositories oder höhere API-Limits; Download-Adressen werden auf GitHub-Hosts und HTTPS begrenzt.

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

Ein Plugin ist eine ZIP-Datei mit `plugin.json` im Wurzelverzeichnis oder in einem einzelnen übergeordneten Ordner. Erlaubte Dateien: `plugin.json`, `.js`, `.mjs`, `.css`, `.html`, `.json`, `.txt`, `.md`, `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.ico`, `.woff2`. Grenzen: 100 Dateien, 2 MB pro Datei, 8 MB entpackt, ZIP maximal `TEC_PLUGIN_MAX_MB` (Standard 5 MB). Abgelehnt werden unter anderem `..`, absolute Pfade, Backslashes, versteckte Pfade, symbolische Links, verschlüsselte Einträge, unbekannte Kompressionsverfahren und fehlerhafte Prüfsummen.

```json
{
  "id": "demo-helper",
  "name": "Demo-Helfer",
  "version": "1.0.0",
  "description": "Kurze Beschreibung",
  "author": "Name",
  "docs": "https://github.com/your-org/demo-helper#readme",
  "repository": "https://github.com/your-org/demo-helper",
  "permission": "inventory.view",
  "server": "server.js",
  "client": "client.js"
}
```

- `id`: 2–40 Zeichen, Kleinbuchstaben, Ziffern und `-`; wird Ordnername und URL-Teil.
- `version`: `x.y.z`.
- Eigene Berechtigung: Jede installierte Erweiterung erhält automatisch `plugin.<id>.use` (Label „Erweiterung „Name“ nutzen“). Sie ist standardmäßig nur der Administration zugewiesen. Andere Konten erhalten Zugriff ausdrücklich über `permissions` oder eine Berechtigungsgruppe in der Gruppe **Erweiterungen**. Beim Entfernen einer Erweiterung werden ihre Freigaben aus Benutzern und Berechtigungsgruppen gelöscht.
- `permission`: zusätzliche Kernberechtigung der Erweiterung, z. B. `inventory.view`, oder `authenticated` ohne zusätzliche Kernberechtigung. Ohne Angabe gilt `settings.manage`. Die eigene Erweiterungsberechtigung gilt unabhängig davon immer.
- `server` und `client`: optional, relative Pfade zu `.js`/`.mjs`-Dateien.
- `docs`: optional, `https://`-URL zur Dokumentation (z. B. GitHub), maximal 500 Zeichen; erscheint als Doku-Button auf der Karte. Ohne `docs` wird eine `README.md` aus dem Paket angeboten; die mitgelieferten Erweiterungen verweisen auf die README in ihrem eigenen GitHub-Repository `https://github.com/Gewinnernoah/tecstation-plugin-<id>`.
- `repository`: optional, `https://`-URL des eigenen GitHub-Repositories, maximal 500 Zeichen; erscheint als Repository-Link auf der Karte.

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
- Authentifizierung, eigene Erweiterungsberechtigung `plugin.<id>.use` und Manifest-Berechtigung prüft der Server zentral für jede Route. Eine Erweiterung kann die Rechte nicht erweitern.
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

- `host.registerPage(view)`: legt eine Seite an. `path` muss mit `/plugins/<id>` beginnen (Standard `/plugins/<id>`). `title`, `load`, `render`, `mount`, `unmount`, `refreshOn`, `fullscreen` entsprechen der normalen Ansicht. Für die Seite gilt die eigene Erweiterungsberechtigung `plugin.<id>.use`.
- `host.registerNav({ label, icon, path })`: ergänzt die Navigationsgruppe **Erweiterungen**. `path` nutzt dieselbe Pfadprüfung; eingebaute Icons sind z. B. `star`, `activity`, `calendar`, `check`, `box`, `list`, `chart`, `book`, `wrench`, `shield`, `layers`, `tag` (sonst `star`). Alle Seiteneinträge einer Erweiterung nutzen `plugin.<id>.use`.
- `host.api.get/post/patch/put/del/upload(path, …)`: ruft `/api/plugins/<id><path>` mit Sitzungscookie und Same-Origin-Schutz auf.
- `host.assetUrl(path)`: liefert `/api/plugins/<id>/assets/<path>` für erlaubte Dateien. HTML-Seiten (z. B. `erklaerung.html` der mitgelieferten Erklärung) lassen sich so in einem `<iframe>` einbetten; die globale CSP erlaubt dafür `frame-src 'self'`.
- `host.plugin`: `{ id, name, version, description, author, permission, access_permission, docs_url }`. `permission` ist die Manifest-Berechtigung, `access_permission` die eigene Erweiterungsberechtigung `plugin.<id>.use`.
- `host.esc(html)`, `host.toast(message, level?)`, `host.navigate(path)`.
- `host.printDocument(title, bodyHtml, { landscape?, schoolName?, logoUrl? }?)` öffnet die Druckvorlage der Anwendung mit Logo, Kopf, Tabellen, Unterschriftszeilen und Fußzeile. Ohne eigene Angabe nutzt sie das aktuelle Schullogo und den Schulnamen.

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

### CSV-Import per CLI

```bash
# CSV-Kopfzeile: Name;Kategorie;Hersteller;Seriennummer
bun run import -- devices geraete.csv --dry-run
bun run import -- devices geraete.csv --yes

# Abweichende Spaltennamen fest zuordnen
bun run import -- devices geraete.csv --map name=Bezeichnung --map category=Art --dry-run
```

Der Import ist nur auf dem Server per CLI möglich; es gibt keine HTTP-Endpunkte dafür. Details und weitere Optionen stehen in Abschnitt 15.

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

- Erweiterungen werden per GitHub-Link im Panel oder mit `bun run plugins -- install <GitHub-Link>` installiert; der Browser-ZIP-Upload und `/api/plugins/upload` sind entfernt. GitHub-Quellen werden automatisch geprüft und aktualisiert (`TEC_PLUGIN_UPDATE_CHECK_MINUTES`, Standard 360).
- Die 3D-Druck-Oberfläche ist die mitgelieferte Erweiterung `3d-print` (`#/plugins/3d-print`, Berechtigungen `plugin.3d-print.use` und `prints.request`); Kern-APIs, Tabellen, Dateien und Berechtigungen bleiben im Kern, `#/prints` und `#/prints/:id` leiten auf die Erweiterung um.
