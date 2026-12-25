# TEC Station – Datenbankleitfaden

Dieser Leitfaden erklärt die Datenbank von TEC Station für Betreiber, Entwickler, Support und externe Auswertungen. Er beschreibt, wo die Daten liegen, wie sie geschützt werden, welche Tabellen und Sichten es gibt und wie Sicherungen und Wiederherstellungen funktionieren.

## 1. Überblick

TEC Station nutzt eine lokale SQLite-Datenbank. Es gibt keinen separaten Datenbankserver und keine Cloud-Verbindung. Die Datenbank läuft im selben Bun-Prozess wie die Anwendung.

- **Datei:** `tecstation.sqlite` im Datenverzeichnis `TEC_DATA_DIR` (Standard: `data/`).
- **Modus:** WAL (Write-Ahead Log). Dadurch können Leser während eines Schreibvorgangs weiterarbeiten.
- **Schema-Version:** aktuell **27** (gespeichert in `PRAGMA user_version` und in der Tabelle `schema_migrations`).
- **Zugriff:** ausschließlich lokaler Dateizugriff. Ein Datenverzeichnis darf nur von einem TEC-Station-Prozess gleichzeitig geöffnet werden.
- **Basisschema:** `src/server/schema.ts`; Basistabellen (`SCHEMA_TABLES`) werden vor den Migrationen angelegt, Basisindizes (`SCHEMA_INDEXES`) erst danach. Änderungen an bestehenden Installationen laufen über `src/server/migrations.ts`.

### Dateien im Datenverzeichnis

| Datei / Ordner | Inhalt | Wichtig |
| --- | --- | --- |
| `tecstation.sqlite` | Hauptdatenbank | Nicht bei laufendem Server einfach kopieren |
| `tecstation.sqlite-wal` | ausstehende WAL-Seiten | Wird beim sauberen Stoppen in die Datenbank geschrieben |
| `tecstation.sqlite-shm` | WAL-Index für gemeinsamen Speicher | Temporär, gehört zum WAL |
| `vault.key` | aktiver AES-256-Schlüssel für Passwörter und 2FA | Geheim halten, nie in Sicherungen im Klartext kopieren |
| `vault.keys/` | Schlüsselring mit alten Schlüsseln nach einem Schlüsselwechsel | Für alte Ciphertexte und Rotation nötig |
| `backups/` | vollständige Sicherungen | Bestehen aus vier zusammengehörigen Teilen |
| `backups/pre-migration/` | geprüfte Schnappschüsse vor Schemaänderungen | Maximal die fünf neuesten werden aufbewahrt |
| `uploads/` | Dateien und Fotos | Gehören logisch zur Datenbank und werden mitgesichert |
| `signatures/` | alte Unterschriftsdateien früherer Versionen | Werden nicht mehr geschrieben oder ausgeliefert; Housekeeping entfernt sie. Alte Sicherungen können sie noch enthalten |
| `logs/app.log` | Anwendungsprotokoll | Enthält keine Passwörter oder Vault-Geheimnisse |
| `plugins/` | Plugin-Ordner: Eingang, installierte Erweiterungen direkt unter `<id>/`, abgelehnte Pakete (`failed/`), temporäre Pakete (`tmp/`), Laufzeitkopien (`.runs/`) und Sicherungen bei fehlgeschlagenem Rollback (`recovery/`); alte `installed/`-Ordner werden beim Start automatisch verschoben | Installierte Erweiterungen unter `<id>/` sind mit ihren erlaubten Dateien im Backup-Bundle unter `plugins/<id>/` enthalten; Verwaltungsordner (`failed/`, `tmp/`, `recovery/`, `.runs/`, `installed/`) und ZIP-Eingang nicht. Erweiterungsdaten liegen in `meta` und sind in der Datenbank gesichert; ein Restore ersetzt die installierten Erweiterungsordner |

## 2. Schutz- und Betriebseinstellungen

Beim Öffnen setzt `src/server/db.ts` diese SQLite-Einstellungen:

| Einstellung | Wert | Zweck |
| --- | --- | --- |
| `journal_mode` | `WAL` | Gleichzeitiges Lesen und Schreiben, schnelle Wiederherstellung nach Absturz |
| `synchronous` | `NORMAL` (Standard), `FULL`/`EXTRA` per `TEC_SQLITE_SYNCHRONOUS` | WAL bleibt bei `NORMAL` auch nach App-Absturz oder Stromausfall konsistent; `FULL` synchronisiert jeden Commit zusätzlich auf das Medium, `EXTRA` synchronisiert auch Verzeichniseinträge |
| `foreign_keys` | `ON` | Fremdschlüsselregeln werden geprüft |
| `busy_timeout` | `5000` ms | Schreibvorgänge warten bei kurzer Blockierung statt sofort abzubrechen |
| `secure_delete` | `ON` | Gelöschte Daten werden in freigegebenen Seiten überschrieben |
| `wal_autocheckpoint` | `1000` Seiten | WAL wird regelmäßig in die Hauptdatei übertragen |
| `journal_size_limit` | `67108864` Bytes (64 MiB) | Begrenzt die Größe des WAL nach einem Checkpoint |
| `cell_size_check` | `ON` | Zusätzliche Prüfung von Datenbankseiten |
| `trusted_schema` | `OFF` | Schemaobjekte erhalten keine unnötigen Ausführungsrechte |

Zusätzlich:

- Die Datenbankdateien erhalten auf Linux/macOS Rechte `0600`; das Datenverzeichnis und Unterordner erhalten `0700`. Unter Windows schützt die Installer-ACL das Verzeichnis.
- Beim Start wird `PRAGMA quick_check` ausgeführt. Schlägt die Prüfung fehl, startet die Anwendung nicht mit einer möglicherweise beschädigten Datenbank.
- Jede Schemaänderung läuft in einer eigenen Transaktion. Vor ausstehenden Migrationen wird eine geprüfte Sicherung unter `backups/pre-migration/` angelegt. Schlägt eine Migration fehl, wird sie zurückgerollt und der Start bricht ab.
- Beim Beenden werden Scheduler und HTTP-Server gestoppt, ein WAL-Checkpoint ausgeführt und die Datenbank geschlossen.
- **Keine vollständige Verschlüsselung der Datenbank:** Passwörter, Vault-Werte und TOTP-Seeds sind verschlüsselt; übrige Daten wie Inventar, Ausleihen und Tickets liegen im Klartext in der SQLite-Datei. Für Produktionssysteme deshalb Festplatten- oder Ordnerverschlüsselung des Betriebssystems verwenden und den Zugriff auf das Datenverzeichnis beschränken.

### Verschlüsselung und Geheimnisse

- Benutzerpasswörter: Argon2id-Hash über `Bun.password`; niemals Klartext.
- Vault-Passwörter und -Notizen: AES-256-GCM mit `vault.key`, Format `v3.<key-id>.<iv>.<tag>.<ciphertext>`. Die Entry-ID und das Feld (`secret_enc`/`notes_enc`) sind als Associated Data gebunden.
- TOTP-Seeds: AES-256-GCM im Format `v3.…` mit Benutzer-ID als Associated Data; Klartext und alte ungebundene Formate werden abgelehnt.
- Recovery-Codes: nur Hashes; Sitzungstoken: nur Hash; Drucker-API-Token: nur SHA-256-Hash.
- Sicherungs-Schlüssel: `TEC_BACKUP_PASSPHRASE` schützt den Key-Sidecar mit scrypt und AES-256-GCM. Ohne Passphrase gilt eine Sicherung als nicht wiederherstellbar.

## 3. Datenmodell auf einen Blick

Die zentralen Beziehungen:

```mermaid
erDiagram
  users ||--o{ loans : "leiht / gibt aus"
  loan_series ||--o{ loans : "enthält Termine"
  loans ||--|{ loan_items : "enthält"
  items ||--o{ loan_items : "wird gebucht"
  rooms ||--o{ storages : "Standort"
  storages ||--o{ items : "lagert"
  rooms ||--o{ tickets : "betrifft"
  tickets ||--o{ comments : "hat"
  tickets ||--o{ attachments : "hat"
  users ||--o{ print_jobs : "beauftragt"
  printers ||--o{ print_jobs : "druckt"
  filaments ||--o{ print_jobs : "Material"
  print_jobs ||--o{ print_events : "Verlauf"
  events ||--o{ event_tasks : "plant"
  events ||--o{ event_equipment : "nutzt"
  task_projects ||--o{ tasks : "enthält"
  task_projects ||--o{ task_members : "Mitglieder"
  users ||--o{ task_members : "gehört zu"
  task_boards ||--o{ task_columns : "Spalten"
  task_columns ||--o{ tasks : "ordnet zu"
  users ||--o{ vault_entries : "verwaltet"
  maintenance_tasks ||--o{ maintenance_evidence : "Nachweise"
  users ||--o{ maintenance_tasks : "zuständig"
```

Verknüpfungen erfolgen über ID-Spalten (`user_id`, `item_id`, `room_id`, `loan_id`, …). Die Anwendung validiert Referenzen vor dem Schreiben und führt Aufräumaktionen in Transaktionen aus. `PRAGMA foreign_keys` ist eingeschaltet, damit künftige `FOREIGN KEY`-Constraints sofort greifen; die bestehende Basistabelle wurde historisch ohne deklarative Fremdschlüssel angelegt. Zusätzlich prüft `databaseHealth()` die wichtigsten logischen Beziehungen auf verwaiste Verweise (z. B. `loan_items.item_id`, `tickets.room_id`, `tasks.project_id`); Systemcheck und Diagnose warnen bei Treffern. `PRAGMA foreign_key_check` bleibt Teil jeder Integritäts- und Backup-Prüfung. Echte `FOREIGN KEY`- und `CHECK`-Constraints per Tabellen-Neubau-Migration sind als langfristige Verbesserung vorgesehen; bis dahin bleiben anwendungsseitige Validierung und Orphan-Prüfung maßgeblich.

### Gruppen und Tabellen

#### Kern und Betrieb

| Tabelle | Zweck |
| --- | --- |
| `meta` | kleine Schlüssel/Wert-Ablage der Anwendung |
| `settings` | Einstellungsgruppen als JSON (Schule, Erscheinungsbild, Anmeldeseite und Sicherheit in der Oberfläche; Stundenplan, Lending, Monitoring, Druck, Inventar, Aufbewahrung, Benachrichtigungen, Tickets und Räume nur per CLI; Plugin-Konfigurationen wie `plugin:baukasten:config` liegen ebenfalls als JSON in dieser Tabelle) |
| `schema_migrations` | angewendete Migrationen mit Version, Name, Zeitpunkt und Dauer |
| `counters` | fortlaufende Nummern für Codes wie `LOAN-2026-0001` |
| `audit_log` | Audit-Spur aller Änderungen (Benutzer, Aktion, Entität, Details, IP, Zeit) |
| `logins` | Anmeldeversuche mit Erfolg, Methode, IP und Grund |

#### Benutzer, Sicherheit und Sitzungen

| Tabelle | Zweck |
| --- | --- |
| `users` | Konten, Rolle, Passwort-Hash, Berechtigungen, Spiegel der ersten Berechtigungsgruppe (`permission_preset_id`), Avatar-Farbe und Profilbild (`avatar_file`), Sperrstatus, 2FA-Felder, Zeitpunkt der Anonymisierung (`anonymized_at`) |
| `sessions` | serverseitige Sitzungen (Token nur als Hash) |
| `webauthn_credentials` | Passkeys / Windows Hello je Benutzer |
| `webauthn_challenges` | kurzlebige WebAuthn-Challenges |
| `two_factor_challenges` | ausstehende 2FA-Anmeldungen mit Ablauf und Fehlversuchen |
| `user_recovery_codes` | gehashte Einmal-Wiederherstellungscodes |
| `permission_presets` | benannte Berechtigungsvorlagen |
| `user_permission_presets` | Zuordnung von Benutzern zu mehreren Berechtigungsgruppen (`user_id`, `preset_id`, `assigned_at`) |
| `calendar_tokens` | persönliche Kalender-Feeds |

#### Passwort-Tresor

| Tabelle | Zweck |
| --- | --- |
| `vault_entries` | verschlüsselte Zugangsdaten und Notizen, Kategorie, URL, Aufrufstatistik |

#### Inventar und Bestand

| Tabelle | Zweck |
| --- | --- |
| `items` | Geräte mit Inventarnummer, Kategorie, Status, Zustand, Standort, Wartung, Wert in Cent |
| `storages` | Lagerorte (Gebäude, Raum, Schrank, Regal) mit optionalem Raumbezug |
| `kits` | Geräte-Sets |
| `kit_items` | Zuordnung Gerät zu Set mit Menge und Optional-Flag |
| `consumables` | Verbrauchsmaterial mit Bestand, Mindestbestand und Lieferant |
| `consumable_moves` | Bestandsänderungen mit Grund, Benutzer und Kontostand |
| `item_events` | Gerätehistorie (Wartung, Defekt, Hinweise, Fotos) |
| `repairs` | Reparaturaufträge mit Schweregrad, Status, Kosten und Fotos |
| `inventory_audits`, `audit_entries` | Inventurläufe und gescannte Erwartungswerte |
| `import_batches`, `import_batch_rows` | CSV-Importe per CLI mit Rückgängig-Daten (keine HTTP-Endpunkte) |

#### Ausleihen

| Tabelle | Zweck |
| --- | --- |
| `loans` | Ausleihvorgang mit Code, Status, Zeitraum, Zustand, Erinnerungsstatus und optionaler `series_id` für Serienbuchungen; die Felder `signature_issue` und `signature_return` bleiben aus Kompatibilitätsgründen leer (Migration 25) |
| `loan_items` | einzelne Geräte einer Ausleihe inkl. Zustand, Foto-Listen und Angaben zur gemeldeten/bestätigten Teilrückgabe (`return_requested_at/by/note`, `return_confirmed_at/by`) |
| `loan_series` | wöchentliche Serienbuchung mit Lehrkraft, Zeitraum, Wochenanzahl und optionalem Raum; die zugehörigen Einzelausleihen verweisen über `loans.series_id` darauf |
| `maintenance_tasks` | wiederkehrende Prüf- und Wartungsaufgaben mit Intervall, Fälligkeit, zuständiger Person und Aktivstatus |
| `maintenance_evidence` | Abschlussnachweise je Wartungsaufgabe mit Person, Zeit, Notiz, optionalem Foto und nächster Fälligkeit |

#### Räume und Netzwerk

| Tabelle | Zweck |
| --- | --- |
| `rooms` | Räume, Gebäude, Etage, Sitzplätze, Technik, Anschlüsse, Grundrissposition, Demo- und Archivkennzeichen |
| `network_samples` | Messwerte (Latenz, Jitter, Bandbreite, Verlust, Signal) |
| `outages` | Netzwerkstörungen mit Beginn, Ende, Schweregrad und Ursache |

#### Support-Tickets

| Tabelle | Zweck |
| --- | --- |
| `ticket_categories` | Ticketkategorien mit Pflichtraum, Auto-Netzwerktest, Priorität und Sortierung |
| `tickets` | Tickets mit Status, Priorität, Zuweisung, SLA-Zeiten, Eskalation und Verknüpfungen |
| `ticket_templates` | Vorlagen für Anfragen und Antworten |
| `comments` | Kommentare für Tickets und andere Entitäten (polymorph über `entity_type`/`entity_id`) |
| `attachments` | Dateianhänge für Tickets und andere Entitäten |

#### 3D-Druck

| Tabelle | Zweck |
| --- | --- |
| `printers` | Drucker inkl. Wartungs- und Reinigungsintervallen, Token-Hash und letztem Lebenszeichen |
| `filaments` | Filamentrollen mit Material, Farbe, Restmenge und Mindestmenge |
| `filament_transactions` | Verbrauch und Zugänge je Auftrag oder manueller Buchung |
| `print_jobs` | Druckaufträge mit Datei, Material, Status, Fortschritt, ETA, Fehlerdaten und Abholcode |
| `print_events` | Fortschritts- und Statusverlauf eines Druckauftrags |

#### Veranstaltungen

| Tabelle | Zweck |
| --- | --- |
| `events` | Veranstaltungen mit Zeitraum, Typ, Priorität, Budget, Sicherheitsplan und Freigabe |
| `event_tasks` | Aufgaben je Veranstaltung |
| `event_equipment` | benötigte Geräte je Veranstaltung |
| `event_schedule` | Ablaufplan (Aufbau, Soundcheck, Einlass, Abbau, …) |
| `event_materials` | Materialbedarf nach Bereich |
| `event_crew` | Helfer und Rollen |
| `event_budget` | Einnahmen und Ausgaben in Cent |
| `event_logs` | Notizen und Fotos zur Veranstaltung |
| `event_templates` | wiederverwendbare Veranstaltungsvorlagen |

#### Aufgaben und Projekte

| Tabelle | Zweck |
| --- | --- |
| `task_projects` | Projekte mit Schlüssel, Sichtbarkeit und Status |
| `task_members` | Projektmitglieder und Rollen |
| `task_boards` | Boards je Projekt |
| `task_columns` | Spalten mit WIP-Limit |
| `task_sprints` | Sprints mit Zeitraum und Ziel |
| `task_labels`, `task_label_links` | Labels und Zuordnung zu Aufgaben |
| `tasks` | Aufgaben mit Status, Priorität, Termin, Schätzung, Wiederholung und Archivstatus |
| `task_checklist` | Checklisteneinträge je Aufgabe |
| `task_dependencies` | Abhängigkeiten zwischen Aufgaben |
| `task_time_entries` | Zeiterfassung je Aufgabe und Benutzer |
| `task_activity` | Aktivitätsprotokoll für Projekte und Aufgaben |
| `task_templates` | Aufgabenvorlagen |
| `saved_views` | persönliche gespeicherte Filteransichten |

#### Wissen, Hinweise und externe Zustellung

| Tabelle | Zweck |
| --- | --- |
| `knowledge_articles` | Hilfeartikel mit Kategorie, Tags, Video und Veröffentlichungsstatus |
| `notifications` | interne Benachrichtigungen für Benutzer oder Rollen |
| `notification_reads` | gelesener Stand je Benachrichtigung und Benutzer (getrennt für Rollen-Benachrichtigungen) |
| `external_notifications` | Warteschlange für Webhook-, E-Mail- und Erweiterungszustellung (z. B. schul.cloud über `stashcat` oder E-Mail über `email-notify`); speichert Status, Versuche und letzten Fehler für die Anzeige und das erneute Senden in **Admin → Diagnose** |

### Sichten für Auswertungen

Seit Schema-Version 15 gibt es fünf lesende Sichten. Sie ändern keine Daten und enthalten keine Passwort-Hashes, Vault-Geheimnisse oder Abholcodes.

| Sicht | Inhalt |
| --- | --- |
| `report_inventory_items` | Geräte mit Inventarnummer, Kategorie, Status, Zustand, Barcode, NFC, Notizen, Foto, Standort, Raumbezug, Wartung, Ladezustand und Wert |
| `report_loans` | Ausleihen mit Lehrkraft, Raum, Zeitraum und Geräteanzahl |
| `report_tickets` | Tickets mit Kategoriename, Raum, Ersteller, Zugewiesenem, Beschreibung und SLA-Zeiten |
| `report_print_jobs` | Druckaufträge mit Lehrkraft, Drucker, Filament, Datei, Fortschritt, Fehlerdaten und Abholort |
| `report_rooms` | Räume mit Gebäude, Etage, Sitzplätzen, Status, Notizen, Grundrissposition und Zählwerten für Lagerorte, Geräte und offene Tickets |

Beispiele für den Einstieg:

```sql
SELECT inventory_number, name, status, barcode, building, storage_room, cabinet, shelf
FROM report_inventory_items
WHERE archived = 0
ORDER BY building, storage_room, name;

SELECT code, status, teacher_name, due_at, open_item_count
FROM report_loans
WHERE status IN ('issued', 'overdue')
ORDER BY due_at;

SELECT code, title, status, room_name, assigned_to_name, due_at
FROM report_tickets
WHERE status NOT IN ('resolved', 'closed')
ORDER BY priority, created_at;

SELECT name, building, floor, seats, item_count, open_ticket_count
FROM report_rooms
WHERE archived = 0
ORDER BY building, name;
```

## 4. Datenkonventionen

| Thema | Konvention |
| --- | --- |
| IDs | TEXT, meist UUID (`crypto.randomUUID()`); natürliche Codes sind eindeutig (`inv_no`, `code`, `slug`, `key`) |
| Zeitpunkte | INTEGER in Millisekunden seit 1970 (UTC), z. B. `1760000000000` |
| Datum ohne Uhrzeit | TEXT im Format `YYYY-MM-DD` (z. B. Kaufdatum, Garantieende) |
| Geld | INTEGER in Cent (`value_cents`, `price_cents`, `amount_cents`, `cost_cents`) |
| Wahrheitswerte | INTEGER `0` oder `1` |
| JSON-Listen/-Objekte | TEXT mit JSON (z. B. `permissions`, `tech`, `connections`, `photos`, `tags`) |
| Optional | `NULL`, sofern nicht anders angegeben |
| Statuswerte | TEXT, fachlich durch die Anwendung und gemeinsame Domain-Definitionen geprüft (z. B. `available`, `issued`, `open`, `resolved`) |
| Löschen | Fachliche Datensätze werden häufig archiviert (`archived = 1`, `active = 0`) statt gelöscht |
| Demo-Daten | `is_demo = 1` bei Demo-Räumen; Demo-Bereinigung lässt Basisdaten und Administratorkonten stehen |
| Basiszimmer | `seed_key` wie `lintorf:102` verhindert Duplikate bei Neustart und Umbenennung |

Zeitpunkte lesbar machen in SQLite:

```sql
SELECT code, datetime(due_at / 1000, 'unixepoch', 'localtime') AS due_local
FROM loans
ORDER BY due_at DESC;
```

## 5. Migrationen und Schemaänderungen

- Jede Änderung erhält eine neue, fortlaufende Nummer in `MIGRATIONS` in `src/server/migrations.ts`. Alte Migrationen werden nicht nachträglich verändert.
- Jede Migration läuft in einer eigenen Transaktion; bei einem Fehler wird sie komplett zurückgerollt.
- Vor der ersten ausstehenden Migration erzeugt TEC Station eine verifizierte Sicherung in `backups/pre-migration/`. Ist `TEC_BACKUP_PASSPHRASE` gesetzt, wird ein verschlüsselter Key-Sidecar mitgeprüft; sonst prüft die Anwendung Integrität und Verschlüsselung mit dem aktiven `vault.key`.
- Die aktuelle Version steht in `PRAGMA user_version` und in `schema_migrations`. Eine Datenbank mit höherer Version als die Anwendung wird abgelehnt.
- Beim Start werden zuerst fehlende Basistabellen aus `SCHEMA_TABLES` angelegt, dann die Migrationen ausgeführt und erst danach die Basisindizes aus `SCHEMA_INDEXES` erstellt. So kann ein Basisindex keine Spalte referenzieren, die auf älteren Tabellen erst eine Migration ergänzt.
- Frische Installationen erhalten das Basisschema aus `src/server/schema.ts`, wenden danach alle Migrationen an und legen anschließend die Basisindizes an.
- Neue Tabellen und Spalten immer mit `IF NOT EXISTS` bzw. Spaltenprüfung anlegen, damit Migrationen auf älteren Datenbeständen wiederholbar und ausfallsicher sind.
- Nach einer Schemaänderung: `bun run check` ausführen und diesen Leitfaden sowie bei Bedarf `report_*`-Sichten aktualisieren.

Version 15 ergänzt die lesenden `report_*`-Sichten; Version 16 legt die zusätzlichen Indizes für häufige Filter, Joins und Aufbewahrungsabfragen an; Version 17 ergänzt in `users` die Spalte `permission_preset_id` für die Zuordnung zu einer Berechtigungsgruppe; Version 18 ergänzt in `users` die Spalte `avatar_file` für das eigene Profilbild; Version 19 legt `notification_reads` für den gelesenen Stand je Benutzer an und übernimmt bestehende Lesestände; Version 20 senkt die gespeicherte Standard-Passwortmindestlänge von 10 auf 8 Zeichen und hebt gespeicherte Werte unter 8 auf 8 an, ohne andere Einstellungen zu verändern. Version 24 legt `user_permission_presets` für die gleichzeitige Zuordnung mehrerer Berechtigungsgruppen an und übernimmt bestehende Einzelzuordnungen aus `users.permission_preset_id`; die Spalte bleibt als Spiegel der ersten Gruppe erhalten. Version 25 entfernt gespeicherte Unterschriftsverweise. Version 26 ergänzt `loans.series_id`, die Teilrückgabe-Felder in `loan_items` sowie die Tabellen `loan_series`, `maintenance_tasks` und `maintenance_evidence`. Version 27 ergänzt `users.anonymized_at` als Zeitstempel für anonymisierte Konten; die Benutzer-ID bleibt dabei erhalten, damit Verlaufs- und Auditbezüge gültig bleiben.

## 6. Sicherung, Wiederherstellung und Notfallschutz

### Sicherung

Eine vollständige Sicherung besteht aus vier Teilen mit gleichem Basisnamen:

1. `backup-….sqlite` – konsistenter Datenbankschnappschuss über `VACUUM INTO`
2. `backup-….key` – mit der Backup-Passphrase verschlüsselter Vault-Schlüssel
3. `backup-….manifest.json` – Größen, SHA-256-Prüfsummen und Metadaten
4. `backup-….files/` – Uploads (bei alten Sicherungen ggf. noch Signaturen)

Die Sicherung schreibt die Datenbank zuerst in eine verborgene temporäre Datei, synchronisiert sie auf das Dateisystem und benennt sie erst danach um. So entsteht bei einem Absturz keine halbe Datei, die wie eine gültige Sicherung aussieht. Das Manifest wird ebenso atomar geschrieben. Neue Sicherungen erhalten bei Namenskollision einen Zähler (`-2`, `-3`, …).

Jede Sicherung wird direkt nach dem Erstellen mit `verifyBackupBundle` geprüft. Scheduler und Diagnose verwenden dieselbe vollständige Prüfung:

- Datei und Key-Sidecar vorhanden und gültig
- SQLite-`integrity_check` bestanden
- `PRAGMA foreign_key_check` ohne Verletzungen
- alle Vault-Werte und alle TOTP-Seeds lassen sich mit dem Sidecar-Schlüssel entschlüsseln
- Manifest, SHA-256-Prüfsummen der Datenbank und des Schlüssels sowie alle Upload-Dateien (bei alten Sicherungen auch Signaturen) stimmen

### Wiederherstellung

```bash
TEC_BACKUP_PASSPHRASE="…" bun run restore -- data/backups/backup-….sqlite
```

Der Server muss vorher gestoppt sein. Der Restore prüft Manifest und alle Prüfsummen, legt eine Sicherheitskopie an, spielt Datenbank, Schlüssel und Uploads (bei alten Sicherungen auch Signaturen) in ein Staging-Verzeichnis, führt dort Migrationen aus und entschlüsselt alle Vault-Werte und TOTP-Seeds. Erst wenn das gelingt, werden die Live-Dateien gemeinsam getauscht. Bei einem Fehler wird die Sicherheitskopie automatisch zurückgespielt. Details stehen in `BETRIEB.md` und `backup-pruefen-und-wiederherstellen.md`.

### Absturz- und Ausfallschutz

- WAL + `synchronous = NORMAL` hält die Datenbank bei einem App-Absturz oder Stromausfall konsistent. Für zusätzliche Stromausfall-Dauerhaftigkeit bestätigter Transaktionen `TEC_SQLITE_SYNCHRONOUS=FULL` setzen; der Standard bleibt für schnelle Schreibvorgänge auf Windows und Netzlaufwerken `NORMAL`.
- Ein Absturz mitten in einer Transaktion wird beim nächsten Öffnen automatisch zurückgerollt.
- Der Start prüft `PRAGMA quick_check` und bricht bei einem Fehler ab, statt beschädigte Daten zu bedienen.
- Die Admin-Seite **Diagnose** zeigt Integritätsstatus, Schema-Version, Migrationen, WAL-Größe, Tabellenstände und Sicherungsprüfung. Dort stehen auch Wartungsaktionen bereit: WAL-Checkpoint, `ANALYZE`/`PRAGMA optimize`, vollständige Integritätsprüfung, `VACUUM` und Aufbewahrungsbereinigung.
- **Systemcheck** prüft zusätzlich Datenbank-Integrität, ausstehende Migrationen, Backup-Passphrase inklusive Dateirechten, Produktionskonfiguration (`NODE_ENV`, `TEC_VAULT_KEY`, SQLite-Synchronität), 2FA-Pflicht und Administratorkonten, letzte Sicherung und Scheduler-Fehler.
- Aufbewahrungsfristen: konfigurierbar per CLI (`bun run settings -- show retention`); Audit-Log folgt `security.audit_retention_days` (Admin → Einstellungen → Sicherheit).

## 7. Sicherheit im Betrieb

- **Ein Prozess pro Datenverzeichnis.** Keine Netzwerkfreigabe mit gleichzeitigen Schreibern und keine zweite Instanz auf demselben `TEC_DATA_DIR` starten.
- **Datenverzeichnis schützen.** Nur der Dienstbenutzer darf lesen und schreiben. Unter Windows die Installer-ACL beibehalten; unter Linux/macOS `chmod 700` für das Verzeichnis und `600` für Dateien.
- **Kein direkter Schreibzugriff.** Externe Auswertungen öffnen die Datenbank nur lesend und am besten eine Kopie oder ein Backup, nicht die Live-Datei während des Betriebs.
- **Verschlüsselung der Datenträger.** Die SQLite-Datei ist nicht vollständig verschlüsselt. Für Produktionssysteme Betriebssystem-Verschlüsselung (BitLocker/LUKS/FileVault) oder verschlüsselte Datenträger nutzen.
- **Backup-Passphrase.** `TEC_BACKUP_PASSPHRASE` oder `TEC_BACKUP_PASSPHRASE_FILE` vor dem ersten Produktivstart setzen und offline aufbewahren. Ohne Passphrase fehlt der geschützte Schlüssel im Backup.
- **Backups getrennt aufbewahren.** Alle vier Teile einer Sicherung zusammen kopieren. `.sqlite` allein enthält keine Uploads und keinen Schlüssel; alte Sicherungen können noch Unterschriftsdateien enthalten.
- **Schlüssel regelmäßig wechseln.** Nach Verlust eines Geräts oder Vorfall `bun run rotate-key --yes` mit Backup-Passphrase ausführen; alte Schlüssel bleiben im Schlüsselring, bis alte Backups außer Betrieb sind.
- **Keine Geheimnisse in Abfragen oder Berichten.** Vault-Werte, TOTP-Seeds, Passwort-Hashes und Sitzungstoken nie in Tickets, Logs oder Chats kopieren.
- **Produktionsmodus.** `NODE_ENV=production` aktivieren; der Server warnt dann bei fehlender Backup-Passphrase oder unsicherem Bind außerhalb von Loopback.

## 8. Produktionscheckliste Datenbank

- [ ] `TEC_DATA_DIR` liegt außerhalb des Quellcodes und ist nur für den Dienstbenutzer zugänglich.
- [ ] Datenträger oder Datenverzeichnis sind verschlüsselt; Backups liegen zusätzlich offline.
- [ ] `TEC_BACKUP_PASSPHRASE` oder `TEC_BACKUP_PASSPHRASE_FILE` ist gesetzt; bei Datei sind die Rechte `600`; Passphrase ist offline gesichert.
- [ ] `NODE_ENV=production` ist gesetzt und `TEC_VAULT_KEY` ist im Normalbetrieb leer oder entfernt.
- [ ] Bei Bedarf `TEC_SQLITE_SYNCHRONOUS=FULL` oder `EXTRA` setzen, wenn bestätigte Schreibvorgänge auch einen Stromausfall überstehen müssen; auf einer Kopie getestet.
- [ ] `security.require_2fa_roles` umfasst `admin` und `staff`; mindestens zwei Administratorkonten sind getestet, Wiederherstellungscodes liegen offline.
- [ ] Für Monitoring ist `TEC_METRICS_TOKEN` gesetzt und `GET /metrics` nur mit Bearer-Token erreichbar; Alarme sind eingerichtet.
- [ ] Eine Sicherung wurde erstellt und mit `bun run restore -- <backup> --yes` auf einem Testsystem wiederhergestellt und geprüft.
- [ ] `GET /healthz` liefert `200` mit `{"ok":true,"database":"ok"}`.
- [ ] **Systemcheck** zeigt keine roten Punkte; Schema-Version ist aktuell, Datenbank-Integrität ist grün.
- [ ] Nur ein TEC-Station-Prozess nutzt das Datenverzeichnis; Dienstaufsicht (systemd, Windows-Dienst) startet bei Fehlern neu.
- [ ] Falls automatische Updates aktiv sind: `bun run service` ist der Dienstbefehl, `TEC_UPDATE_URL` nutzt HTTPS, `TEC_UPDATE_PUBLIC_KEY` ist gesetzt, der private Signierschlüssel liegt nicht auf dem Server und der Systemcheck-Punkt **Automatische Updates** ist grün.
- [ ] Erweiterungen: Plugin-Ordner (`TEC_PLUGIN_DIR` bzw. `<TEC_DATA_DIR>/plugins`) ist nur für den Dienstbenutzer zugänglich, nur geprüfte ZIP-Pakete werden abgelegt/hochgeladen, der Systemcheck-Punkt **Erweiterungen** ist grün und die ZIP-Pakete liegen zusätzlich außerhalb des Servers bereit.
- [ ] Aufbewahrungsregeln und Audit-Aufbewahrung sind mit der Schule abgestimmt.
- [ ] Zuständigkeit für Schlüsselwechsel, Backups und Restore-Tests ist benannt.

## 9. Häufige Fragen von Außenstehenden

**Wie lese ich die Datenbank ohne Risiko?**
Am sichersten eine Sicherung kopieren oder die Live-Datei bei gestopptem Server öffnen. Nur lesend geht es mit SQLite-Werkzeugen über `mode=ro` (zum Beispiel `sqlite3 "file:data/tecstation.sqlite?mode=ro"`). Bei laufendem Server kann `mode=ro` mit WAL weitere Dateien benötigen; ein Backup ist der saubere Weg.

**Warum sehe ich im Datenverzeichnis drei SQLite-Dateien?**
`tecstation.sqlite-wal` enthält noch nicht übertragene Änderungen, `tecstation.sqlite-shm` ist der zugehörige Index. Beide gehören zur Datenbank. Beim sauberen Beenden werden sie über einen Checkpoint zusammengeführt. Niemals einzelne Dateien während des Betriebs löschen oder kopieren.

**Wo stehen die lesbaren Namen für Auswertungen?**
In den fünf `report_*`-Sichten. Sie verbinden die normalisierten Tabellen mit Benutzer-, Raum-, Drucker- und Kategorienamen. Für eigene Abfragen die normalisierten Tabellen aus Abschnitt 3 verwenden.

**Warum sind manche Datensätze nur archiviert?**
Inventar, Räume und andere Stammdaten bleiben für Ausleihhistorie, Audits und Reparaturen erhalten. Deshalb werden sie über `archived` oder `active` ausgeblendet statt gelöscht. Nur Admin-Aktionen wie die Demo-Bereinigung entfernen Betriebsdaten.

**Was passiert bei einem beschädigten Backup?**
Die Wiederherstellungsprüfung erkennt fehlende Schlüssel, falsche Prüfsummen, beschädigte Datenbanken, nicht lesbare Vault-Werte und ungültige TOTP-Seeds. Der Restore bricht ab, bevor Live-Daten ersetzt werden. Deshalb regelmäßig **Wiederherstellung prüfen** ausführen und ein Test-Restore durchführen.
