# TEC Station – Betriebsleitfaden

Dieser Leitfaden beschreibt die wiederkehrenden Aufgaben im Betrieb. Alle Daten bleiben lokal im Datenverzeichnis (`TEC_DATA_DIR`, standardmäßig `data/`). Eine einfache Schritt-für-Schritt-Anleitung für die erste Installation steht in [INSTALLATION.md](INSTALLATION.md). Aufbau, Tabellen, Sichten, Sicherheitsregeln und Beispielabfragen der Datenbank stehen in [DATENBANK.md](DATENBANK.md). Die ausführliche, abhakbare Checkliste für die Migration der Live-Datenbank von Schema 13 auf 27 mit Sicherung, Prüfung nach dem Start und Rückfallweg steht in [GO-LIVE-CHECKLISTE.md](GO-LIVE-CHECKLISTE.md). Alle HTTP-Endpunkte, Berechtigungen, WebSocket-Ereignisse, die Drucker-Heartbeat-Schnittstelle und die Plugin-API stehen in [API.md](API.md).

## 1. Täglicher Start und neue Arbeitsplätze

1. TEC Station starten: `bun run start` oder auf dem Bedienplatz `bun run desktop`.
   - Windows 11 Teststart mit eigenem Test-Datenordner: siehe [INSTALLATION.md](INSTALLATION.md), Abschnitt **Teststart auf Windows 11 (PowerShell)**.
   - Jede Installation über `install.cmd`, `install.sh` oder `bun run setup` lädt zuerst die neueste Version von GitHub (`main`) und ersetzt die Programmdateien; `--skip-update` nutzt die lokalen Dateien.
2. Im Browser `http://127.0.0.1:8787` öffnen und mit einem Administratorkonto anmelden.
3. Unter **Systemcheck** prüfen, ob Backups, Messwerte, Drucker und Warnungen in Ordnung sind.
4. Einen neuen Arbeitsplatz einrichten:
   - Chrome oder Edge öffnen und `http://<server>:8787` aufrufen.
   - Mit eigenem Konto anmelden. Für den Kiosk `bun run desktop` auf dem Bedienrechner verwenden.
   - Für die Anmeldung per Fingerabdruck (nur Ausleihteam und Administration) einen Passkey im Konto hinterlegen.
5. Öffentliche Freigaben nur über einen vertrauenswürdigen Reverse-Proxy einrichten. Dafür `TEC_TRUST_PROXY=true` setzen und ausschließlich loopback oder das Schulnetz erlauben.

## 2. Sicherung (Backup)

- Der Scheduler erstellt automatisch Sicherungen. Zusätzlich unter **Admin → Diagnose** eine Sicherung auslösen.
- Eine vollständige Sicherung besteht immer aus vier Teilen:
  - `backup-….sqlite` – Datenbank
  - `backup-….key` – passwortgeschützter Schlüssel für Passwörter und 2FA
  - `backup-….manifest.json` – Prüfsummen und Metadaten
  - `backup-….files/` – Uploads, Fotos, Pläne und installierte Erweiterungen unter `plugins/<id>/` (ohne Verwaltungsordner und ZIP-Eingang; bei alten Sicherungen ggf. noch Signaturen)
- Alle vier Teile gemeinsam an einen sicheren Ort kopieren (z. B. verschlüsselter USB-Stick oder Schulfreigabe).
- **Ohne `TEC_BACKUP_PASSPHRASE` wird kein Schlüsselteil geschrieben.** Dann gilt die Sicherung als ungeprüft und Passwörter lassen sich daraus nicht wiederherstellen. Der Scheduler meldet dies als Warnung, der Systemcheck warnt, und die Seite **Diagnose** zeigt die Sicherung als ungeprüft. Sobald eine Passphrase gesetzt ist, erstellt der Scheduler beim nächsten Start eine neue, geprüfte Sicherung. Passphrase in einem Passwortmanager und einem Offline-Notfallpaket aufbewahren. Im Produktivbetrieb `TEC_BACKUP_PASSPHRASE_FILE` mit Dateirechten `600` nutzen; der Systemcheck warnt bei zu offenen Rechten.
- Aufbewahrung steuert `TEC_BACKUP_KEEP` (Standard: 14 Sicherungen).
- **Zweite verschlüsselte Sicherung:** `TEC_BACKUP_EXTERNAL_DIR` auf ein gemountetes USB- oder Netzlaufwerk (oder einen Synchronisationsordner) setzen. Jede Sicherung wird dort zusätzlich als vollständiges `.tecbackup`-Archiv abgelegt und mit AES-256-GCM sowie scrypt aus `TEC_BACKUP_PASSPHRASE` verschlüsselt; ohne Passphrase wird keine Kopie geschrieben. Der Scheduler entschlüsselt und prüft standardmäßig alle 24 Stunden (`TEC_BACKUP_DRILL_HOURS`) das neueste externe Archiv in einem isolierten Probelauf vollständig (Manifest, alle Datei-Prüfsummen, vollständige Wiederherstellung einschließlich Migrationen und Erweiterungen im Staging, SQLite-Integrität, Fremdschlüssel, Vault-/TOTP-Werte). Fehler erscheinen in **Diagnose** und als Admin-Benachrichtigung. Dort sind auch ein manueller Probelauf und der Download des verschlüsselten Archivs möglich.

## 3. Wiederherstellung

Einen separaten Befehl `bun run restore-verify` gibt es nicht. Die Prüfung vor dem Austausch ist fester Bestandteil von `bun run restore`. Aufbau, Sicherungsformat und technische Details stehen in [DATENBANK.md](DATENBANK.md).

1. TEC Station stoppen. Der Server darf während der Wiederherstellung nicht laufen.
2. Vollständiges Sicherungspaket mit allen vier Teilen (`.sqlite`, `.key`, `.manifest.json` und `.files/`) gemeinsam an den Quellpfad legen, den du `bun run restore` übergibst. Der Restore liest alle Teile von dort.
3. Passphrase über `TEC_BACKUP_PASSPHRASE` oder `TEC_BACKUP_PASSPHRASE_FILE` bereitstellen. `TEC_VAULT_KEY` muss leer oder entfernt sein.
4. Wiederherstellung starten:
   ```bash
   TEC_BACKUP_PASSPHRASE="…" bun run restore -- data/backups/backup-….sqlite
   ```
   Ohne Pfad wird die neueste lokale Sicherung verwendet. Ein externes verschlüsseltes Archiv stellst du genauso wieder her: `TEC_BACKUP_PASSPHRASE="…" bun run restore -- <datei>.tecbackup --yes`; es wird zuerst in ein temporäres Verzeichnis entschlüsselt und entpackt und durchläuft danach dieselbe Prüfung und denselben Restore-Ablauf. Mit `--yes` läuft der Restore ohne Rückfrage.
   - `bun run restore` prüft Manifest, Prüfsummen, Datenbank, Schlüssel, Vault-Werte, TOTP-Seeds, Dateien und Erweiterungen.
   - Der Restore legt im Datenverzeichnis eine Sicherheitskopie `restore-safety-…` an (standardmäßig `data/restore-safety-…`, einschließlich der bisherigen installierten Erweiterungen), führt Migrationen, Erweiterungs- und Vault-Prüfungen im Staging aus und tauscht die Live-Dateien erst danach gemeinsam aus. Dabei werden die installierten Erweiterungsordner im Plugin-Ordner (`TEC_PLUGIN_DIR` bzw. `data/plugins`) durch den Stand der Sicherung ersetzt; `failed/`, `tmp/` und `recovery/` bleiben erhalten.
   - Schlägt ein Schritt fehl, bleibt der alte Stand erhalten oder wird aus der Sicherheitskopie zurückgespielt. Scheitert auch das Zurückspielen, meldet der Restore dies; stelle die Dateien dann manuell aus `restore-safety-…` wieder her.
5. Server starten und die Wiederherstellung prüfen:
   - `GET /healthz` muss HTTP `200` liefern; die Antwort enthält `"ok": true` und `"database": "ok"`.
   - Unter **Systemcheck** Datenbank-Integrität, Schema-Migrationen und Sicherung kontrollieren.
   - Unter **Admin → Diagnose** die Datenbank-Integrität kontrollieren, eine neue Sicherung des wiederhergestellten Stands erstellen und deren Wiederherstellungsprüfung abwarten.
   - Anmeldung, Passwortanzeige im Tresor und 2FA mit einem Testkonto prüfen.
6. Nach erfolgreicher Prüfung die Sicherheitskopie `restore-safety-…` im Datenverzeichnis löschen, sofern sie nicht als zusätzliche Rückversicherung aufbewahrt werden soll.

## 4. Schlüsselwechsel (Key Rotation)

- Schlüssel regelmäßig wechseln, nach Verlust eines Geräts sofort und nach einem Vorfall.
- Ablauf:
  1. Server stoppen, aktuelle Sicherung erstellen und prüfen.
  2. `TEC_BACKUP_PASSPHRASE="…" bun run rotate-key --yes` ausführen; `TEC_VAULT_KEY` muss leer sein.
  3. Neuen Schlüssel/Sidecar getrennt sichern.
  4. Server starten und Stichprobe machen: Passwort anzeigen, 2FA-Anmeldung testen.
- Alte Schlüssel bleiben im Schlüsselring (`data/vault.keys/`), bis alle Sicherungen mit alten Schlüsseln außer Betrieb sind.
- Passphrase für den neuen Sicherungs-Sidecar ebenfalls aktualisieren.

## 5. Systemcheck und Warnungen

- **Systemcheck** prüft unter anderem:
  - letzte Sicherung, Verifizierung und Backup-Passphrase inklusive Dateirechten
  - Schlüsseldatei, Produktionskonfiguration (`NODE_ENV`, `TEC_VAULT_KEY`, SQLite-Synchronität) und ausstehende Migrationen
  - 2FA-Pflicht für `admin` und `staff`, Anzahl aktiver Administratorkonten und noch nicht angemeldete 2FA-Konten
  - veraltete Netzwerkmesswerte und aktive Ausfälle
  - Drucker ohne Lebenszeichen und fällige Wartung
  - offene kritische Tickets, Reparaturen und niedrige Bestände
- Rote Punkte sofort bearbeiten. Gelbe Punkte in der nächsten ruhigen Minute prüfen.
- Der Scheduler erinnert Administratoren an fehlende Backup-Passphrase, fehlgeschlagene Verifizierung und fällige Druckerwartung.

## 6. Externe Benachrichtigungen (optional)

- Über die CLI konfigurieren und aktivieren: `bun run settings -- show notifications`, dann z. B. `bun run settings -- set notifications --set external_enabled=true --set webhook_url=https://… --yes`.
- **Webhook/Chat:** URL eines Chat- oder Automatisierungsdienstes eintragen. TEC Station sendet JSON mit `title`, `body`, `level`, `kind` und `link`.
- **E-Mail:** SMTP-Server, Port, Verschlüsselung, Benutzer, Absender und Empfänger eintragen. Das SMTP-Passwort kommt aus der Umgebungsvariable `TEC_SMTP_PASSWORD` und wird nicht in der Datenbank gespeichert.
- Schwelle `webhook_min_level` legt fest, ab welcher Stufe gesendet wird (`info`, `success`, `warn`, `crit`).
- `channel_rules` filtert je Kanal (Webhook, E-Mail, Erweiterungskanäle) nach Kategorien (`loans`, `inventory`, `tickets`, `prints`, `events`, `tasks`, `system`), hält Nachrichten in ruhigen Zeiten zurück und bündelt sie mit `digest_minutes` zu einer Zusammenfassung. Fehlende Regeln gelten mit allen Kategorien und ohne Einschränkungen. Details und Beispiele stehen in [API.md](API.md) Abschnitt 14.
- Mit `POST /api/admin/notifications/test` (Admin-Sitzung) eine Testnachricht auslösen und den Versandstatus prüfen. Testnachrichten umgehen Kanalregeln, ruhige Zeiten und Bündelung.
- **Admin → Diagnose** zeigt in der Versandwarteschlange ausstehende und fehlgeschlagene Zustellungen mit Versuchen, Anzeige-Ziel und letztem Fehler sowie die neuesten gesendeten und gefilterten Einträge. Webhook-Pfade und Query-Parameter werden in der Anzeige ausgeblendet, Nachrichtentexte nicht angezeigt. **Erneut senden** startet bei fehlgeschlagenen Einträgen sofort einen neuen Versuch mit dem aktuell konfigurierten Ziel (Webhook-URL, E-Mail-Empfänger oder Ziel des Erweiterungskanals). Kanalregeln für Aktivierung und Kategorien sowie die Aktivierungsschalter (`external_enabled`, `email_enabled`, Erweiterungskanal) bleiben wirksam; ein deaktivierter Kanal wird mit Hinweis abgelehnt. Ruhige Zeiten, Bündelung und Wiederholungspause gelten bei manuellem Senden nicht. Bei vielen offenen Einträgen lädt **Weitere laden** die nächste Seite. Jeder Versuch wird als `notifications.retried` im Audit-Protokoll erfasst.
- Direkt nach dem Aktivieren eine Testnachricht senden und den Empfang kontrollieren.

## 7. Aufbewahrung und Bereinigung

- Über die CLI einstellbar (`bun run settings -- show retention`, Änderungen mit `bun run settings -- set retention --set feld=wert --yes`):
  - `orphan_uploads_days` – nicht mehr verwendete Uploads und Fotos
  - `import_files_days` – alte Importdateien
  - `read_notifications_days` – gelesene Benachrichtigungen
- Das Audit-Protokoll folgt `security.audit_retention_days`.
- Die Bereinigung läuft automatisch im Scheduler. Vorher eine aktuelle Sicherung erstellen.
- Gelöschte Dateien werden nur entfernt, wenn kein Gerät, Raum, Ticket, Auftrag oder Ereignis mehr darauf verweist.

## 8. Automatischer Browser-Ablauftest

- Vor größeren Updates auf einem Testrechner:
  ```bash
  bun run test:e2e
  ```
- Der Test startet einen eigenen Server mit temporärem Datenverzeichnis und steuert Chrome oder Edge headless.
- Geprüft werden Ersteinrichtung, Dashboard, Navigation, Projekt- und Aufgabenanlage, Ticketvalidierung und -anlage, das Nachladen seltener Bereiche, Benutzer- und Gruppenverwaltung, eine Erweiterung, Ausleihe und Rückgabe mit Unterschrift, Inventur, 2FA mit Abmeldung und Anmeldung sowie Sicherung und Wiederherstellung über `tools/restore-backup.ts`.
- Ist kein Chrome/Edge installiert, meldet der Test dies und beendet sich ohne Fehler. Browserpfad bei Bedarf über `TECSTATION_BROWSER` setzen.
- Der Test verändert keine echten Daten.

## 9. Ersteinrichtung, CSV-Datenimport und Systemeinstellungen

### Ersteinrichtung (Browser oder API)

- Beim ersten Start öffnet sich der Einrichtungsassistent. Pflicht sind Schulname, eigener Name, Zeitzone und das erste Administratorkonto.
- Darunter liegen aufklappbare Bereiche mit allen Standardwerten: Schule & Kontakt, Erscheinungsbild, Anmeldeseite, Sicherheit, Stundenplan-Grunddaten, Ausleihe, Monitoring, 3D-Druck, Inventar & Etiketten, Aufbewahrung, Benachrichtigungen und Tickets & SLAs. Bereiche lassen sich einzeln oder mit **Alle aufklappen** öffnen; nicht geänderte Werte werden mit den Standardwerten gespeichert.
- Nicht im Assistenten enthalten sind Logo-Upload, die Infokarten der Anmeldeseite, Stundenplan-Perioden und -Voreinstellungen, Monitoring-Messziele und Gebäudepläne. Sie bleiben zunächst auf den Standardwerten und werden später unter **Administration** bzw. per CLI geändert.
- Die gewählte Passwort-Mindestlänge (`security.password_min_length`) gilt auch für das neu angelegte Administratorkonto. Standard und Minimum sind 8 Zeichen.
- Die Passwortanmeldung muss in der Einrichtung aktiv bleiben; bei verpflichtender 2FA muss die Einrichtungsfrist mindestens 1 Tag betragen. Sonst würde sich der erste Administrator sofort aussperren; die API lehnt das mit `400 INVALID_SETTINGS` ab.
- Dieselben Einstellungen können über `POST /api/setup` im Feld `settings` übergeben werden; Format, Felder und Fehlercodes stehen in [API.md](API.md) Abschnitt 2.2.1. Die Einrichtung speichert alle dreizehn Einstellungsgruppen in einer Transaktion und ist nur einmal möglich.

### CSV-Datenimport (nur CLI)

- Der Datenimport ist nur auf dem Server über die CLI möglich. Die Seite **Admin → Datenimport** wurde entfernt; es gibt keine HTTP-Endpunkte `/api/imports/*` mehr.
- Die Datenbank wird direkt im Datenverzeichnis (`TEC_DATA_DIR`, Standard `data/`) bearbeitet. Vorher den Server stoppen (ein Datenverzeichnis darf nur von einem TEC-Station-Prozess geöffnet werden), nach Import oder Undo wieder starten. Vor größeren Importen eine vollständige Sicherung anlegen und die CSV-Datei zuerst mit `--dry-run` prüfen.
- Rechte werden für das mit `--by <benutzer>` angegebene Konto geprüft (Standard: erste aktive Administration). Importe erscheinen im Audit-Protokoll und können mit `--undo <batch-id>` rückgängig gemacht werden.

```bash
bun run import -- --help
bun run import -- --template devices > vorlage.csv
bun run import -- devices geraete.csv --dry-run
bun run import -- devices geraete.csv --yes
bun run import -- users benutzer.csv --yes
bun run import -- --list
bun run import -- --undo <batch-id> --yes
```

Bei Benutzerimporten werden die erzeugten Anfangspasswörter nur einmal auf der Konsole angezeigt. Weitere Optionen (`--map`, `--allow-partial`) und Feldpflichten stehen in [API.md](API.md) Abschnitt 15.

### Systemeinstellungen (nur CLI)

- Alle Änderungsbefehle je Gruppe (CLI und HTTP für die Oberflächen-Gruppen) stehen gesammelt in [API.md](API.md) Abschnitt 14.
- In der Oberfläche **Admin → Einstellungen** bleiben nur `school`, `branding`, `login` und `security`. Die Gruppen `schedule`, `lending`, `monitoring`, `prints`, `inventory`, `retention`, `notifications`, `tickets` und `facilities` sind nicht mehr Teil der Einstellungsseite und nicht über HTTP änderbar; `PATCH /api/admin/settings` und `POST /api/admin/settings/reset` lehnen sie mit `400 SETTING_CLI_ONLY` ab. `GET /api/admin/settings` liefert sie lesend unter `settings`, aber nicht in `groups`. Planbilder werden weiterhin getrennt über die Oberfläche bzw. `/api/facilities/plan` ersetzt oder entfernt.
- Die Datenbank wird direkt im Datenverzeichnis bearbeitet: vorher den Server stoppen, danach wieder starten. Vorher eine Sicherung anlegen und die Änderung mit `--dry-run` prüfen.
- Rechte werden für das mit `--by <benutzer>` angegebene Konto geprüft (Standard: erste aktive Administration); Änderungen erscheinen als `settings.updated` mit Quelle `cli` im Audit-Protokoll.
- Gruppen werden vollständig ersetzt; unbekannte oder fehlende Felder lehnt die CLI ab. `--set feld=wert` nutzt Punktpfade und JSON-Werte für true/false, Zahlen und Listen.

```bash
bun run settings -- --help
bun run settings -- list
bun run settings -- show notifications
bun run settings -- export lending lending.json
# lending.json bearbeiten
bun run settings -- set lending lending.json --dry-run
bun run settings -- set lending lending.json --yes
bun run settings -- set tickets --set first_response_minutes.high=90 --yes
bun run settings -- reset retention --set orphan_uploads_days=90 --yes
```

Der Stundenplan hat zusätzlich einen Kurzbefehl:

```bash
bun run schedule -- --help
bun run schedule -- show
bun run schedule -- export schedule.json
# schedule.json bearbeiten (periods, breaks, lesson_presets …)
bun run schedule -- set schedule.json --dry-run
bun run schedule -- set schedule.json --yes
bun run schedule -- set --school-days Mo,Di,Mi,Do,Fr --day-end 15:30 --yes
bun run schedule -- reset --yes
```

## 10. Gespeicherte Ansichten und persönlicher Tagesplan

- Filter in Inventar, Tickets und Aufgaben lassen sich als persönliche Ansicht speichern (höchstens 20 pro Konto).
- **Mein Tag** bündelt eigene Aufgaben, Ausleihen, Thekendienste, Veranstaltungen, abholbereite Drucke und Benachrichtigungen. Rollen mit `inventory.manage` sehen zusätzlich fällige Prüf- und Wartungsaufgaben (zugewiesen oder nicht zugewiesen) sowie im Team-Dashboard eine Wartungskarte. Für die Rolle **Lehrkraft** ist dieser Punkt in die **Übersicht** integriert: Dort erscheinen zusätzlich Veranstaltungen und abholbereite Drucke; eigene Aufgaben erscheinen dort und auf der Aufgabenseite nur, wenn die Rolle oder Person die Berechtigung `tasks.view` besitzt (bei Lehrkräften standardmäßig nicht aktiv). `#/my-day` leitet auf `#/dashboard` um. Andere Rollen sehen weiterhin beide Seiten.
- Inhalte werden nur nach den Rechten des angemeldeten Kontos angezeigt. Die **Rechte-Vorschau** auf der Benutzerseite erklärt für jedes Konto sichtbare und ausgeblendete Seiten sowie Aktionen einschließlich der Herkunft der Rechte (Rolle, Gruppe, Zusatzrecht, Folgeberechtigung, Verbot, Erweiterung).

## 11. Schnelle Fehlerhilfe

| Symptom | Prüfung |
| --- | --- |
| Anmeldung unmöglich | Uhrzeit und Zeitzone des Servers prüfen; 2FA-Lockout unter Benutzer → Entsperren |
| Kein Ton beim Scan | Browser-Ton erlauben; visuelles Feedback bleibt verfügbar |
| Kamera-Scan fehlt | Browser muss `BarcodeDetector` unterstützen; Handscanner funktioniert immer |
| Sicherung ungeprüft | `TEC_BACKUP_PASSPHRASE` setzen und neue Sicherung erstellen |
| E-Mail/Webhook kommt nicht an | Testnachricht senden; SMTP-Passwort in `TEC_SMTP_PASSWORD`, URL und Port prüfen |
| Seite lädt nicht | Verbindungsanzeige oben rechts prüfen; „Erneut versuchen“ nutzen; Serverlog unter Admin → Diagnose |

## 12. Produktivstart und Go-Live-Migration (Schema 13 → 27)

Die Datenbank in `data/tecstation.sqlite` bleibt bis zum Go-Live unverändert. Die Migrationen 14–27 wurden an einer Kopie geprüft und laufen beim ersten Start der neuen Version automatisch. Die vollständige Schritt-für-Schritt-Checkliste mit abhakbaren Punkten, konkreten Prüfbefehlen, Abbruchkriterien und den beiden Rückfallwegen steht in [GO-LIVE-CHECKLISTE.md](GO-LIVE-CHECKLISTE.md). Für den Ablauf im Wartungsfenster ist die Checkliste maßgeblich; die folgenden Punkte fassen sie zusammen.

1. Wartungsfenster festlegen und TEC Station stoppen. Prüfen, dass kein Prozess mehr auf `TEC_DATA_DIR` zugreift.
2. Eine kalte Vollsicherung des kompletten Datenverzeichnisses anlegen (Kopie von `tecstation.sqlite*`, `vault.key`, `vault.keys/`, `uploads/`, `signatures/`, `imports/`) oder die vorhandene Sicherung der alten Version sichern. Diese Kopie getrennt und verschlüsselt aufbewahren.
3. Produktionsumgebung vorbereiten:
   - `NODE_ENV=production` setzen.
   - `TEC_VAULT_KEY` leer lassen oder entfernen.
   - Passphrase in eine eigene Datei schreiben, zum Beispiel `/etc/tecstation-backup.passphrase`, mit `chmod 600`, und `TEC_BACKUP_PASSPHRASE_FILE` darauf zeigen lassen. Die Passphrase zusätzlich offline im Notfallpaket aufbewahren.
   - Optional `TEC_SQLITE_SYNCHRONOUS=FULL` oder `EXTRA` setzen, wenn bestätigte Schreibvorgänge auch einen Stromausfall überstehen müssen. Standard ist `NORMAL`; Änderungen vorher auf einer Kopie testen.
4. Neue Version einmalig manuell im Vordergrund starten (ohne Supervisor und ohne automatischen Neustart; siehe Checkliste Abschnitt 5). Beim Start prüft TEC Station die Datenbank, erstellt automatisch eine verifizierte Pre-Migration-Sicherung unter `backups/pre-migration/` (inklusive verschlüsseltem Schlüssel-Sidecar, wenn die Passphrase gesetzt ist) und führt die Migrationen 13 → 27 aus. Die Pre-Migration-Sicherung nicht löschen, bis der neue Stand vollständig geprüft ist; die geprüften Dateien zusätzlich extern sichern.
5. Ersten Start prüfen:
   - `GET /healthz` muss HTTP 200 mit `ok: true` und `database: "ok"` liefern.
   - Als Administrator anmelden. Unter **Systemcheck** prüfen: Schema-Version 27, Datenbank-Integrität grün, keine verwaisten Verweise, Backup-Passphrase grün, alle Pflichtpunkte ohne Rot.
   - Unter **Admin → Diagnose** Integrität, Schema-Historie 1–27 und Pre-Migration-Sicherung kontrollieren. Eine neue vollständige Sicherung auslösen und die Wiederherstellungsprüfung abwarten.
   - Stichprobe an vorhandenen Daten (keine Testdaten in der Produktion anlegen): Anmeldung, Inventar, Ausleihe, Ticket, Anzeige eines vorhandenen Uploads, Tresor-Anzeige und 2FA testen. Schreibende Funktionen werden vor dem Go-live in der Entwicklung geprüft.
6. Erst nach erfolgreicher Prüfung die Arbeitsplätze auf die neue Adresse umstellen. Passkeys sind an die Web-Adresse gebunden und müssen bei neuer Adresse neu eingerichtet werden.
7. Die kalte Vollsicherung und die Pre-Migration-Sicherung erst nach einigen fehlerfreien Betriebstagen löschen. Danach regelmäßig vollständige Sicherungen an einen getrennten Ort kopieren.

## 13. Updates und Rollback

- Vor jedem Update: Server stoppen, vollständige Sicherung mit Passphrase erstellen und prüfen lassen, Pre-Migration-Sicherungen aufbewahren.
- Update auf einer Kopie oder Testumgebung mit `bun install --frozen-lockfile --ignore-scripts`, `bun run build`, `bun run check` und `bun run test:e2e` prüfen.
- Auf dem Produktivsystem die neue Version starten, Systemcheck und Diagnose kontrollieren und eine neue Sicherung erstellen. Die vorherige Version bis zur bestätigten Prüfung verfügbar halten.
- **Rollback bei Fehlern:** Server stoppen. Der sichere Weg ist die vollständige Sicherung vor dem Update: `bun run restore -- <backup.sqlite> --yes` spielt Datenbank, Schlüssel und Uploads (bei Altpaketen auch alte Signaturen) gemeinsam zurück. Danach die vorherige Programmversion starten und prüfen. Bei einem manuellen Schema-13-Go-live das Restore-Werkzeug der vorherigen Programmversion verwenden oder die kalte Vollsicherung wie in [GO-LIVE-CHECKLISTE.md](GO-LIVE-CHECKLISTE.md) beschrieben zurückspielen; ein Restore mit dem neuen Programmstand migriert ein Schema-13-Bundle erneut auf Schema 27.
- **Nur Pre-Migration-Sicherung vorhanden:** Die automatische Pre-Migration-Sicherung enthält Datenbank und Schlüssel-Sidecar, aber weder Manifest noch Uploads (oder alte Signaturen). Sie lässt sich deshalb nicht mit `bun run restore` einspielen. Notfallablauf bei gestopptem Server: aktuellen Stand vollständig wegsichern, `tecstation.sqlite-wal` und `tecstation.sqlite-shm` löschen, die Pre-Migration-`.sqlite` als `tecstation.sqlite` einsetzen und den Schlüssel mit `TEC_BACKUP_PASSPHRASE="…" bun run restore-key -- <pre-migration.key> --force` wiederherstellen. Danach die vorherige Programmversion starten und Systemcheck, Integrität und Tresor prüfen. Uploads und alte Signaturen bleiben dabei im aktuellen Stand; für einen vollständigen Rollback inklusive Dateien immer die vollständige Sicherung vor dem Update verwenden. Die genaue Reihenfolge und die Prüfung stehen in [GO-LIVE-CHECKLISTE.md](GO-LIVE-CHECKLISTE.md), Abschnitt 7.
- Einen Restore nie auf der einzigen Kopie testen. Vorher eine weitere Sicherung der aktuellen Dateien anlegen.

### Automatische Updates

Automatische Updates sind absichtlich **opt-in** und laufen nur über den Dienst-Wrapper `bun run service`. Ein normaler Start mit `bun run start` verändert keine Programmdateien. Der Wrapper startet den Server als Kindprozess, startet ihn nach Abstürzen neu und prüft im Wartungsfenster das signierte Update-Manifest.

**Einmalig vorbereiten:**

1. Signierschlüssel auf dem Release-Rechner erzeugen, **nicht** im Programmordner, Datenverzeichnis oder Repository:
   ```bash
   bun run release -- keygen --key-file ~/.config/tecstation-update/signing-key.pem
   ```
   Der Befehl zeigt `TEC_UPDATE_PUBLIC_KEY=<Base64>` und einen Fingerprint. Den privaten Schlüssel geheim und offline aufbewahren; er gehört nie auf den Produktionsserver. In CI als Repository-Secret `TEC_UPDATE_PRIVATE_KEY_BASE64` (Base64 der PEM-Datei) ablegen.
2. In `package.json` die neue Version im Format `x.y.z` eintragen (zum Beispiel `1.1.0`).
3. Release bauen und signieren:
   ```bash
   bun run release -- --key-file ~/.config/tecstation-update/signing-key.pem --out releases --notes-file RELEASE_NOTES.txt
   ```
   Es entstehen `tecstation-<version>.tar.gz` und das signierte Manifest `tecstation-update.json`. Beide Dateien werden als Assets eines GitHub-Release veröffentlicht. Der CI-Ablauf `.github/workflows/release.yml` erstellt dieses Release automatisch bei einem Tag `vX.Y.Z`, wenn das Secret `TEC_UPDATE_PRIVATE_KEY_BASE64` gesetzt ist; das Secret ist im Repository `Gewinnernoah/tecstation` eingerichtet. Das Repository ist öffentlich, damit der Server die Release-Dateien ohne Zugangsdaten laden kann; die Signatur schützt vor unerlaubten Änderungen. Bei einem neuen Release zuerst die Version in `package.json` erhöhen, committen, `main` pushen und den passenden Tag `vX.Y.Z` pushen.
4. Auf dem Server in der Umgebung des Dienstes setzen:
   ```ini
   TEC_UPDATE_URL=https://github.com/Gewinnernoah/tecstation/releases/latest/download/tecstation-update.json
   TEC_UPDATE_PUBLIC_KEY=+XQPvzD5iDbN/H3+qjI3ENO40h3DIpGHD7eU/8yHdeE=
   TEC_UPDATE_AUTO=true
   TEC_UPDATE_WINDOW=02:00-05:00
   ```
   Der Fingerprint des öffentlichen Schlüssels ist `d19159b4cee37f9f`; `bun run update -- check` zeigt ihn zur Kontrolle an.
   `TEC_UPDATE_WINDOW` ist ein lokales Zeitfenster (`HH:MM-HH:MM`, auch über Mitternacht wie `22:00-02:00`) oder `always` für Testsysteme. Standard ist `02:00-05:00`. Weitere Stellschrauben: `TEC_UPDATE_CHECK_MINUTES` (Standard 60), `TEC_UPDATE_INITIAL_DELAY_SECONDS` (Standard 60), `TEC_UPDATE_HEALTH_TIMEOUT_SECONDS` (Standard 90) und `TEC_UPDATE_ROLLBACK_KEEP` (Standard 3). Läuft der Server mit `TEC_UPDATE_AUTO=true`, aber nicht unter `bun run service`, meldet der Systemcheck eine Warnung; automatische Updates finden dann nicht statt.
5. Den Server als Dienst mit `bun run tools/service.ts` starten. Unter Linux im systemd-Beispiel `ExecStart=/usr/local/bin/bun run tools/service.ts`; unter Windows Task Scheduler oder NSSM mit `bun.exe run tools/service.ts` im Programmordner und denselben Umgebungsvariablen. Immer nur einen Server je Datenverzeichnis laufen lassen.

**Ablauf eines automatischen Updates:**

- Der Dienst prüft das Manifest nur im Wartungsfenster. Akzeptiert werden nur höhere Versionen `x.y.z`.
- Die Ed25519-Signatur über das Manifest muss zum öffentlichen Schlüssel passen. Größe und SHA-256 des Archivs müssen zum signierten Manifest passen. Das Archiv darf nur erlaubte Programmdateien enthalten (kein `data/`, keine `.env`, keine Schlüssel, keine `node_modules`).
- Das Release wird in einem temporären Staging-Verzeichnis entpackt und dort mit `bun install --frozen-lockfile --ignore-scripts`, `bun run build` und `bun test` in einer sauberen Testumgebung geprüft. In dieser Phase bleiben Live-Dateien und Daten unberührt.
- Vor dem Austausch stoppt der Dienst den Server, erstellt und verifiziert ein vollständiges Backup in `data/backups/` und sichert die bisherigen Programmdateien unter `data/updates/rollback/`. Von den Rollback-Snapshots bleiben standardmäßig die drei neuesten erhalten (`TEC_UPDATE_ROLLBACK_KEEP`); ältere werden nach Abschluss oder Rollback entfernt, der Snapshot einer ausstehenden Transaktion nie.
- Die verwalteten Programmteile (`src/`, `tools/`, `tests/`, `.github/`, `package.json`, `bun.lock`, Dokumentation und Installationsskripte) werden ersetzt und die Laufzeit-Abhängigkeiten installiert. Der Vorgang wird in `data/updates/status.json` als ausstehend markiert.
- Der Dienst startet die neue Version und wartet auf `/healthz` mit der erwarteten neuen Versionsnummer. Ist alles gesund, wird das Update abgeschlossen. Schlägt Start oder Healthcheck fehl, stellt der Dienst die alten Programmdateien wieder her, spielt das Backup vor dem Update mit dem alten Restore-Werkzeug zurück, installiert die alten Abhängigkeiten und startet die vorherige Version. Der Rollback wird im Systemcheck und in `data/logs/update.log` gemeldet.
- Nach Stromausfall oder Absturz mitten im Update erkennt der Dienst den ausstehenden Vorgang beim nächsten Start: Ein unvollständiger Austausch (`swapping`) wird zurückgerollt; ein fertiger Austausch (`swapped`) wird gestartet und bei gesundem Healthcheck abgeschlossen, sonst zurückgerollt.
- Eine Version, die beim Staging, beim Healthcheck oder beim Rollback fehlgeschlagen ist, wird nicht automatisch erneut versucht. Dadurch entstehen keine wiederholten Ausfälle durch ein defektes Release. Automatisch weiter geht es mit einer neueren Version oder nach `bun run update -- retry`. Der laufende Dienst-Wrapper selbst verwendet nach einem Update noch seinen beim Start geladenen Code; die neue Server- und Update-Logik ist sofort aktiv, der Wrapper-Code erst nach einem einmaligen Dienstneustart.
- `TEC_UPDATE_PRIVATE_KEY_FILE` wird nur auf dem Release-Rechner für `bun run release` gebraucht und gehört nicht in die Serverumgebung. Auf dem Server stehen nur URL, öffentlicher Schlüssel und Optionen.

**Manuelle Befehle und Diagnose:**

```bash
bun run update -- check          # Manifest prüfen und Versionen vergleichen
bun run update -- status         # ausstehendes/letztes Update und Konfigurationsfehler
bun run update -- apply --yes    # bei gestopptem Server: Staging, Tests, Backup, Austausch
bun run update -- finalize       # nach manuellem Start: /healthz mit neuer Version prüfen und Update abschließen
bun run update -- rollback --yes # bei gestopptem Server: App-Snapshot und Backup zurückrollen
bun run update -- retry          # automatische Wiederholung einer fehlgeschlagenen Version wieder erlauben
```

`apply` und `rollback` benötigen `TEC_BACKUP_PASSPHRASE` oder `TEC_BACKUP_PASSPHRASE_FILE`; `TEC_VAULT_KEY` muss leer sein. Ohne Dienst-Wrapper nach `apply --yes` den Dienst starten, `/healthz`, Systemcheck und Diagnose prüfen; bei gesunder neuer Version `finalize` ausführen, bei Problemen stoppen und `rollback --yes` ausführen. Der Systemcheck enthält den Punkt **Automatische Updates** für Konfigurationsfehler, ausstehende Transaktionen, fehlgeschlagene Prüfungen und zurückgerollte Updates. Statusdatei: `data/updates/status.json`; Protokoll: `data/logs/update.log`; Rollback-Snapshots: `data/updates/rollback/` (die neuesten `TEC_UPDATE_ROLLBACK_KEEP`, Standard 3, werden aufbewahrt); Backups bleiben in `data/backups/` und werden nicht automatisch gelöscht, bevor der Vorgang abgeschlossen ist. Nach einem fehlgeschlagenen Update ist die betroffene Version für automatische Versuche gesperrt, bis eine neuere Version erscheint oder `retry` ausgeführt wird; der Systemcheck zeigt den Hinweis.
- Einen Restore nie auf der einzigen Kopie testen. Vorher eine weitere Sicherung der aktuellen Dateien anlegen.

## 14. Erweiterungen (Plugins)

Jede mitgelieferte Erweiterung hat ein eigenes GitHub-Repository `https://github.com/Gewinnernoah/tecstation-plugin-<id>` mit Erklärung (`README.md`), Manifest und GitHub-Releases (`<id>-<version>.zip`). Im Panel unter **Admin → Einstellungen → Erweiterungen** werden Erweiterungen per GitHub-Link installiert, nach Prüfung ausdrücklich freigegeben und aktualisiert. Den Browser-ZIP-Upload gibt es nicht mehr; lokale Installationen erfolgen manuell per CLI bei gestopptem Server (`bun run plugins -- install <GitHub-Link>`). Zusätzlich überwacht TEC Station den **Plugin-Ordner** (Standard: `data/plugins/`, überschreibbar mit `TEC_PLUGIN_DIR`) für Serverbetrieb/Deployment; dort abgelegte ZIPs werden geprüft und ohne Neustart angewendet.

### Ablauf im Betrieb

- Die Seite **Einstellungen → Erweiterungen** installiert und aktualisiert Erweiterungen per GitHub-Link (Repository, Release-Tag oder direkter Release-ZIP-Link), entfernt Erweiterungen und zeigt Doku- und Repository-Link. Plugin-Ordnerpfad, Ordner-Prüfung und direkte Ablage erscheinen dort nicht; `POST /api/plugins/rescan`, das Ablegen im Ordner und die CLI sind Server-/CLI-Betrieb.
- Jede aktive Erweiterung erhält automatisch eine eigene Berechtigung `plugin.<id>.use` (Label „Erweiterung „Name“ nutzen“). Sie ist standardmäßig nur für Administratoren sichtbar; alle anderen Konten benötigen eine ausdrückliche Freigabe. Die Rechte stehen unter **Benutzer & Berechtigungen** in der Gruppe **Erweiterungen** für Benutzer und Berechtigungsgruppen bereit. Zusätzlich gilt die Manifest-Berechtigung, sofern sie nicht `authenticated` ist (z. B. `events.view` für Veranstaltungen).
- Ein GitHub-Link wird über die GitHub-API aufgelöst (neuestes Release, angegebener Tag oder angegebene ZIP-Datei). Die ZIP-Datei wird heruntergeladen, mit denselben Grenzen wie ein lokales Paket geprüft und sofort aktiviert. Die Quelle wird je Erweiterung gespeichert; ein erneutes Installieren vom selben Link aktualisiert Code und Routen und behält die gespeicherten Daten.
- Der Server prüft Erweiterungen mit GitHub-Quelle beim Start und alle `TEC_PLUGIN_UPDATE_CHECK_MINUTES` (Standard 360 Minuten, `0` schaltet den Timer aus), lädt aber ohne ausdrückliche Freigabe nichts herunter und installiert nichts automatisch. **Jetzt auf Updates prüfen** meldet nur verfügbare Releases; gespeichert werden Version, Release-Tag, Datei, Prüfsumme und Quelle. Die Karte zeigt installierte Version, verfügbares Update, GitHub-Quelle, Release, Datei und SHA-256; **Update freigeben** installiert genau die geprüfte Veröffentlichung nach Bestätigung. Ändert sich das Release zwischen Prüfung und Freigabe oder weicht die GitHub-Prüfsumme ab, wird nicht installiert. Schlägt eine Prüfung oder Installation fehl, bleibt die bisherige Version aktiv und der Fehler erscheint auf der Karte. `TEC_GITHUB_TOKEN` ist optional für private Repositories oder höhere API-Limits.
- Manuell per CLI (Server vorher stoppen): `bun run plugins -- install <GitHub-Link>`, `bun run plugins -- update [id]`, `bun run plugins -- list`. `update` ohne ID prüft nur und meldet ausstehende Updates; `update <id>` installiert ein ausstehendes geprüftes Update nach ausdrücklicher Freigabe. Ohne ausstehendes Update und ohne explizit gepinnte Version/Datei lehnt die CLI ab. Die CLI nutzt dieselbe GitHub-Auflösung und schreibt Audit-Einträge mit `--by <benutzer>` bzw. dem ersten aktiven Administratorkonto. Der Server prüft den Plugin-Ordner weiterhin alle `TEC_PLUGIN_SCAN_SECONDS` (Standard 2 Sekunden).
- Die Seite **3D-Druck** ist die mitgelieferte Erweiterung `3d-print` (`plugin.3d-print.use` und `prints.request`). Oberfläche, Modellvorschau und Proxy `/api/plugins/3d-print/proxy/...` für `prints`, `printers` und `filaments` liegen im Paket. Tabellen, Dateien, Heartbeat-API, Berechtigungen (`prints.manage`, `prints.configure`), Audit, Backups und Kern-APIs bleiben im Kern; Dashboard, „Mein Tag“, Suche und Auswertungen nutzen die Kerndaten weiter; der Kalender zeigt nur Ausleihen, Veranstaltungen und Stundenplan. Bei aktiver Erweiterung leiten `#/prints` und `#/prints/:id` auf `#/plugins/3d-print...` um; ohne Erweiterung erscheint ein Installationshinweis. Nach dem Entfernen bleiben Druckaufträge, Dateien, Drucker und Filamentdaten erhalten.
- Die Seite **Veranstaltungen** ist die mitgelieferte Erweiterung `events` (`plugin.events.use` und `events.view`). Ihre Daten und Kern-APIs bleiben im Kern, damit Kalender, Übersicht, Aufgaben, Räume und Benachrichtigungen weiter funktionieren. Bei aktiver Erweiterung leiten `#/events` und `#/events/:id` auf `#/plugins/events...` um; ohne Erweiterung zeigen diese Pfade einen Hinweis auf die fehlende Installation. Nach dem Entfernen bleiben die Veranstaltungsdaten in der Datenbank erhalten.
- Die mitgelieferte Erweiterung `baukasten` (`plugin.baukasten.use` und `authenticated`) personalisiert die Oberfläche für Konten mit dieser Berechtigung: Farben, Schrift, Dichte, Seitenleiste, Hinweisleiste, eigene Links, Ausblenden von Navigationspunkten und eigenes CSS. Die Bedienseite unter **Anpassung → Baukasten** und alle Schreibzugriffe sind nur mit `settings.manage` möglich; die Konfiguration liegt im Plugin-Speicher (`plugin:baukasten:config`).
- Die Seite **Netzwerk** ist die mitgelieferte Erweiterung `network-diagnostics` (`plugin.network-diagnostics.use` und `monitoring.view`). Räume, Gebäudeplan/Heatmap, Dashboard, Auswertungen, Hinweise, Wandanzeige und Scheduler bleiben im Kern und nutzen weiterhin `/api/rooms`, `/api/facilities/*`, `/api/network/*` und `/api/tickets`. Die Seite liest `/api/facilities/monitor` über `GET /api/plugins/network-diagnostics/proxy/monitor`. Bei aktiver Erweiterung leitet `#/monitoring` auf `#/plugins/network-diagnostics` um; ohne Erweiterung zeigt der Pfad einen Hinweis auf die fehlende Installation. Nach dem Entfernen bleiben Messwerte, Ausfälle, Räume und Einstellungen in der Datenbank erhalten.
- Raumpositionen (`plan_x`, `plan_y`) und Planbilder (`/api/facilities/plan`) dürfen nur Administratoren bearbeiten; die Raumpflege mit `monitoring.manage` bleibt für das Ausleihteam möglich. Die Bereiche **Räume & Plan** (`#/rooms`, `/api/rooms`, `/api/facilities/plan`, `/api/facilities/heatmap`, Raum-QR-Codes und Raum-/Planbilder) inklusive der Standard-Planbilder unter `/assets/plans/…` sowie die E-Mail-Zeile auf der Kontoseite benötigen die ankreuzbare Berechtigung `members.view` (Gruppe **Mitgliederbereich**; Standard bei Administration und Ausleihteam, Vorlage Hausmeister). `monitoring.view` gilt weiterhin für Netzwerküberwachung, Wandanzeige und `/api/facilities/monitor`. Die Seite **Auswertungen** (`#/analytics`, `/api/analytics`) ist nur für Administratoren sichtbar und erreichbar.
- Die Seite **Passwörter** ist die mitgelieferte Erweiterung `password-manager` (`plugin.password-manager.use` und `passwords.view`). Oberfläche, Styles und Seitennavigation liegen im Paket und nutzen den Proxy `/api/plugins/password-manager/proxy/vault...` auf die Kern-APIs `/api/vault...`. Tabellen, Verschlüsselung, Schlüsselrotation, Backup-Prüfung, Berechtigungen, Audit und Kern-APIs bleiben im Kern. Bei aktiver Erweiterung leitet `#/vault` auf `#/plugins/password-manager` um; ohne Erweiterung zeigt der Pfad einen Hinweis auf die fehlende Installation. Nach dem Entfernen bleiben Einträge, verschlüsselte Passwörter und Notizen in der Datenbank erhalten; nach erneutem Installieren sind sie wieder nutzbar.
- Jede aktive Erweiterung zeigt **Doku (GitHub)** bzw. **Doku** und bei GitHub-Quelle den Repository-Link samt Release-Tag. Die Doku-Adresse kommt aus `docs` in `plugin.json` (bei den mitgelieferten Erweiterungen die README im eigenen GitHub-Repository), das Repository aus `repository`; ohne `docs` wird eine `README.md` aus dem Paket angeboten. Fehlt beides, öffnet der Button eine Info mit Beschreibung und Hinweis auf `docs`/`README.md`.
- Ein gültiges Paket wird direkt nach `plugins/<id>/` entpackt, geladen und sofort aktiv. Eine alte Ablage unter `plugins/installed/<id>/` wird beim Start automatisch nach `plugins/<id>/` verschoben; bleibt der alte Ordner wegen eines vorhandenen Zielordners, eines reservierten Namens oder eines Fehlers beim Verschieben stehen, wird er mit einer Warnung im Log unangetastet gelassen und muss von Hand geprüft werden. Offene Browser-Registerkarten laden bei Änderungen automatisch neu, damit Navigation und Seiten zur aktuellen Erweiterungsliste passen.
- Direkt in den Ordner abgelegte ZIPs werden erst verarbeitet, wenn Größe und Änderungszeit über zwei Prüfläufe gleich geblieben sind. Ungültige Pakete werden kurz erneut versucht, bevor sie abgelehnt werden; so wird eine noch laufende Kopie nicht vorschnell nach `failed/` verschoben.
- Ein Paket mit derselben `id` (gleiche, ältere oder neuere Version) ersetzt Code, API-Routen und Oberfläche; die mit `api.store` gespeicherten Daten bleiben erhalten. Schlägt das Laden der neuen Version fehl, wird die bisherige Version wiederhergestellt und bleibt samt Routen aktiv. Ihre Sicherung liegt währenddessen unter `plugins/recovery/`; gelingt auch das Wiederherstellen nicht, bleibt sie dort erhalten und der Fehler erscheint unter **Probleme beim Laden**.
- Abgelehnte Pakete werden nach `plugins/failed/` verschoben, auf der Admin-Seite mit Fehlermeldung angezeigt und nicht endlos erneut versucht. Mit **Liste leeren** verschwinden sie aus der Anzeige; der Systemcheck-Punkt **Erweiterungen** wird wieder grün. Fehlerhaft installierte Erweiterungen unter **Probleme beim Laden** lassen sich dort direkt entfernen.
- **Entfernen** löscht die Erweiterung, ihre API-Routen, ihre gespeicherten Daten und die gespeicherte GitHub-Quelle. Die Erweiterung kann später erneut per GitHub-Link oder CLI installiert werden.
- Nur Konten mit `settings.manage` (Administration) dürfen Erweiterungen per GitHub-Link installieren, aktualisieren, entfernen oder die Fehlerliste leeren.
- Der Systemcheck enthält den Punkt **Erweiterungen** für Ladefehler und abgelehnte Pakete. Ladefehler und Installationen stehen im Anwendungsprotokoll `data/logs/app.log`; Audit-Ereignisse unter `plugin.installed`, `plugin.removed`, `plugin.failed`, `plugin.failed_cleared` und `plugin.rescan`.

### Paketformat

Ein Paket ist eine ZIP-Datei mit `plugin.json` im Wurzelverzeichnis (oder in genau einem übergeordneten Ordner). Beispiel:

```json
{
  "id": "demo-helper",
  "name": "Demo-Helfer",
  "version": "1.0.0",
  "description": "Kurze Beschreibung für die Admin-Seite",
  "author": "Name",
  "docs": "https://github.com/your-org/demo-helper#readme",
  "repository": "https://github.com/your-org/demo-helper",
  "permission": "inventory.view",
  "server": "server.js",
  "client": "client.js"
}
```

- `id`: 2–40 Zeichen, Kleinbuchstaben, Ziffern und `-`; bestimmt Installationsordner und URL-Pfad.
- `version`: Format `x.y.z`.
- Eigene Berechtigung: Jede Erweiterung erhält automatisch `plugin.<id>.use` und ist damit standardmäßig nur für Administratoren sichtbar. Weitere Konten erhalten Zugriff über die Gruppe **Erweiterungen** in den Benutzer- oder Berechtigungsgruppen-Einstellungen.
- `permission`: zusätzliche Kernberechtigung (z. B. `inventory.view`, `tickets.manage`, `settings.manage`) oder `authenticated` ohne zusätzliche Kernberechtigung. Standard ohne Angabe: `settings.manage`. Die eigene Erweiterungsberechtigung gilt zusätzlich immer.
- `server` und `client`: optionale relative Pfade zu `.js`- oder `.mjs`-Dateien im Paket.
- `docs`: optionale `https://`-URL zur Dokumentation (z. B. GitHub), maximal 500 Zeichen; erscheint als Doku-Button auf der Karte. Ohne `docs` wird eine `README.md` im Paket angeboten; die mitgelieferten Erweiterungen verweisen auf die README in ihrem eigenen GitHub-Repository `https://github.com/Gewinnernoah/tecstation-plugin-<id>`.
- `repository`: optionale `https://`-URL des eigenen GitHub-Repositories, maximal 500 Zeichen; erscheint als Repository-Link auf der Karte.
- Erlaubte Dateien: `plugin.json`, `.js`, `.mjs`, `.css`, `.html`, `.json`, `.txt`, `.md`, Bilder (`.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.ico`) und `.woff2`. Maximal 100 Dateien, 2 MB pro Datei, 8 MB entpackt und `TEC_PLUGIN_MAX_MB` (Standard 5 MB) für das ZIP.
- Der Import lehnt absolute Pfade, `..`, Backslashes, versteckte Pfade, symbolische Links, verschlüsselte ZIP-Einträge, unbekannte Komprimierung, zu große Einträge und falsche Prüfsummen ab.

### Server-API (`server.js`)

```js
export default function activate(api) {
  api.get("/items", (ctx) => ctx.json({ items: api.store.get("items", []), user: ctx.user.username }));
  api.post("/items", async (ctx) => {
    const body = await ctx.body();
    const items = [...api.store.get("items", []), body.name];
    api.store.set("items", items);
    api.changed();
    return ctx.json({ ok: true, items });
  });
}

export function deactivate(api) {
  api.log("info", "demo-helper beendet");
}
```

- `api.get/post/patch/put/del(path, handler)` und `api.route(method, path, handler)` registrieren Routen unter `/api/plugins/<id>/…`. Der Pfad braucht einen eigenen Unterpfad (z. B. `/items`; `/client.js` und `/assets/...` sind reserviert).
- Handler erhalten den normalen Anfrage-Kontext (`ctx.json`, `ctx.body`, `ctx.params`, `ctx.query`, `ctx.user`, `ctx.ip`, `ctx.req`). Anmeldung, die eigene Erweiterungsberechtigung `plugin.<id>.use` und die Manifest-Berechtigung prüft TEC Station zentral für jede Route; eine Erweiterung kann sich keine weitergehenden Rechte geben.
- `api.store.get(key, fallback)`, `api.store.set(key, value)`, `api.store.delete(key)` speichern JSON-Werte je Erweiterung in der SQLite-Tabelle `meta` (maximal 256 KB pro Wert). Die Daten sind in Datenbank-Sicherungen enthalten und werden beim Entfernen der Erweiterung gelöscht.
- `api.store.getFrom(pluginId, key, fallback)` liest schreibgeschützt einen Wert aus dem Speicher einer anderen Erweiterung. `api.notify({ userId?, role?, kind, title, body?, level?, link?, dedupeKey?, dedupeHours? })` legt eine Benachrichtigung in TEC Station an; `api.can(user, permission)` prüft eine Kernberechtigung.
- `api.log(level, message, fields)` schreibt ins Anwendungsprotokoll; `api.changed(resource)` sendet ein Echtzeit-Ereignis (Standard `plugin:<id>`).

### Oberfläche (`client.js`)

```js
export default function register(host) {
  host.registerNav({ label: "Demo-Helfer", icon: "star" });
  host.registerPage({
    title: "Demo-Helfer",
    async load() {
      return host.api.get("/items");
    },
    render(data) {
      return `<div class="page"><div class="card"><div class="card-body">
        <h3>${host.esc(host.plugin.name)}</h3>
        <p>${host.esc(data.user)} · ${data.items.length} Einträge</p>
      </div></div></div>`;
    }
  });
}
```

Eine Erweiterung mit mehreren Unterseiten und einer eigenen Navigationsgruppe:

```js
export default function register(host) {
  host.registerPage({ title: "Übersicht", path: "/plugins/demo-helper", render: renderOverview });
  host.registerPage({ title: "Archiv", path: "/plugins/demo-helper/archiv", render: renderArchive });
  host.registerNavSection({
    label: "Demo-Helfer",
    items: [
      { label: "Übersicht", icon: "star", path: "/plugins/demo-helper" },
      { label: "Archiv", icon: "list", path: "/plugins/demo-helper/archiv" },
    ],
  });
}
```

- `host.registerPage(view)` legt eine Seite an; Pfade müssen mit `/plugins/<id>` beginnen (Standard `/plugins/<id>`). Jede weitere Seite unter `/plugins/<id>/…` ist eine eigene Unterseite der Erweiterung, auch mit Parameter wie `/plugins/<id>/detail/:id`. `title`, `load`, `render`, `mount`, `unmount`, `refreshOn` und `fullscreen` entsprechen der normalen Ansicht.
- `host.registerNavSection({ label, items })` legt einen eigenen Abschnitt der Erweiterung in der linken Navigation an (vor der Gruppe **Erweiterungen**). `items` enthält die Navigationspunkte für die Unterseiten: `{ label, icon, path }`; jeder Pfad muss unter `/plugins/<id>` liegen. Weitere Aufrufe mit gleichem `label` oder `host.registerNav({ label, icon, path, section: "<label>" })` ergänzen den Abschnitt. Eigene Abschnittstitel, die bereits von der Kern-Navigation oder einer anderen Erweiterung verwendet werden, erhalten automatisch einen Zusatz mit der Erweiterungs-ID.
- `host.registerNav({ label, icon, path })` ohne `section` ergänzt weiterhin die gemeinsame Navigationsgruppe **Erweiterungen**; ohne `path` wird `/plugins/<id>` verwendet. Eingebaute Icon-Namen sind z. B. `star`, `box`, `list`, `chart`, `book`, `wrench`, `shield`, `layers` und `tag` (sonst `star`). Alle Navigationspunkte einer Erweiterung nutzen die eigene Berechtigung `plugin.<id>.use`.
- `host.api.get/post/patch/put/del/upload(path, …)` rufen die eigenen Routen mit automatischem Präfix `/api/plugins/<id>` auf.
- `host.assetUrl("logo.png")` liefert Paketdateien für Konten mit der Erweiterungs- und Manifest-Berechtigung (CSS, HTML, Schrift `.woff2`, JSON/Text/Markdown, Rasterbilder; kein JavaScript oder SVG).
- `host.esc`, `host.toast`, `host.navigate` und `host.plugin` stellen HTML-Escaping, Hinweise, Hash-Navigation und Plugin-Metadaten bereit.
- `host.printDocument(title, bodyHtml, { landscape?, schoolName?, logoUrl? }?)` öffnet die Druckvorlage der Anwendung mit Logo, Kopf, Tabellen, Unterschriftszeilen und Fußzeile. Ohne eigene Angabe nutzt sie das aktuelle Schullogo und den Schulnamen.

### Sicherheit und Sicherung

- Erweiterungen sind vertrauenswürdiger serverseitiger JavaScript-Code, der von einem Administrator installiert wird. Nur Pakete aus eigener Quelle oder von bekannten Herausgebern installieren. Die eigene Erweiterungsberechtigung `plugin.<id>.use` und die Manifest-Berechtigung (außer `authenticated`) gelten für alle Routen, Client-Dateien und Assets; die Admin-API selbst bleibt `settings.manage` vorbehalten. Standardmäßig sieht nur die Administration eine Erweiterung.
- Erweiterungen liegen im Datenverzeichnis und bleiben bei automatischen Updates und Wiederherstellungen erhalten. Das Backup-Bundle enthält die in der Datenbank gespeicherten Erweiterungsdaten, GitHub-Quellen und die installierten Paketdateien unter `plugins/<id>/`; Verwaltungsordner (`failed/`, `tmp/`, `recovery/`, `.runs/`) und ZIP-Eingang werden nicht gesichert. Nach einer Wiederherstellung sind die Erweiterungen ohne erneuten GitHub-Download aktiv; der Restore ersetzt die installierten Erweiterungsordner im Plugin-Ordner und bereinigt alte `installed/`-Altordner. Enthält eine ladbare Erweiterung neben erlaubten Dateien weitere Dateien (außer `Thumbs.db`/`desktop.ini`), bricht die Sicherung mit einer Fehlermeldung ab, statt die Erweiterung still auszulassen.
- Nach dem Entfernen einer Erweiterung bleiben keine Routen aktiv; ein Neustart ist nicht nötig.

## 15. Überwachung, Metriken und Protokolle

- `GET /healthz` (und `/readyz`) liefert HTTP 200 mit `ok: true` und `database: "ok"`, sonst 503. Einen Uptime-Monitor im Schulnetz darauf einrichten.
- Für Prometheus oder andere Monitoring-Systeme gibt es `GET /metrics`. Dafür `TEC_METRICS_TOKEN` auf einen langen Zufallswert setzen und den Monitor mit `Authorization: Bearer <token>` senden lassen. Ohne Token ist der Endpunkt deaktiviert (404), mit falschem Token antwortet er 401. Der Endpunkt liefert keine Geheimnisse und keine personenbezogenen Daten.
- Wichtige Metriken: `tecstation_up`, `tecstation_database_ok`, `tecstation_http_request_duration_seconds_*`, `tecstation_http_requests_total`, `tecstation_database_size_bytes`, `tecstation_database_schema_version`, `tecstation_sessions_active`, `tecstation_backup_verification_ok`, `tecstation_backup_latest_timestamp_seconds`, `tecstation_scheduler_failed_tasks`. Die Backup-Metrik liest den zuletzt gespeicherten Prüfstatus, ohne bei jedem Abruf eine neue Sicherung zu prüfen.
- Alarme einrichten für: Server nicht erreichbar, Backup-Prüfung fehlgeschlagen, letzte Sicherung zu alt, Scheduler-Aufgabe fehlgeschlagen, Datenbank- oder WAL-Größe steigt ungewöhnlich stark, Speicherplatz knapp, TLS-Zertifikat läuft ab.
- Logs sind JSON-Zeilen in `logs/app.log`. Logrotation einrichten (zum Beispiel `logrotate` unter Linux) und Speicherplatz überwachen. Optional die Logs zentral sammeln, damit Fehler über mehrere Tage auswertbar sind.
- Externe Benachrichtigungen (Webhook/E-Mail) per CLI einrichten (`bun run settings -- show notifications`) und mit `POST /api/admin/notifications/test` prüfen. Erweiterungskanäle wie schul.cloud (`stashcat`) oder E-Mail (`email-notify`) werden auf deren Einstellungsseite konfiguriert und ebenfalls über den Testversand geprüft. Zustellstatus und Fehler stehen unter **Admin → Diagnose** in der Versandwarteschlange; fehlgeschlagene Nachrichten lassen sich dort erneut senden.

## 16. Zuständigkeiten, Wartung und Notfallplan

Diese Angaben vor dem Produktivstart in der Schule festlegen und ausfüllen:

| Bereich | Zuständig / Vertretung | Kontakt / Ablage |
| --- | --- | --- |
| Serverbetrieb und Updates | … | … |
| Release-Signierschlüssel und Update-Veröffentlichung | … | Offline/CI-Secret: … |
| Sicherungen und Restore-Tests | … | … |
| Schlüsselwechsel und Passphrase | … | Offline-Notfallpaket: … |
| Administratorkonten und 2FA | … | Mindestens zwei geschulte Administratoren: … |
| Netzwerk, TLS und Reverse-Proxy | … | … |
| Datenschutz und Aufbewahrung | … | … |

- **Wartungsfenster:** Updates und Migrationen nur in einem angekündigten Zeitfenster mit vorheriger Sicherung durchführen.
- **Passwort- und Schlüsselwechsel:** Passphrase und Administratorkennwörter regelmäßig wechseln, nach Vorfall sofort. Schlüsselwechsel nach Abschnitt 4 testen und dokumentieren.
- **2FA-Pflicht:** In **Admin → Einstellungen → Sicherheit** bei `security.require_2fa_roles` mindestens `admin` und `staff` eintragen. Administratoren und Staff-Konten mit 2FA ausstatten. Wiederherstellungscodes offline verwahren. Den Ablauf für 2FA-Reset durch Admin, Anmeldung mit Wiederherstellungscode und Konto-Wiederherstellung einmal mit einem Testkonto üben.
- **Datenschutz bei Austritt:** Auf der Benutzerseite **Daten exportieren** auswählen und die JSON-Datei sicher übergeben. Danach **Konto anonymisieren**, damit Verlauf und Auditdaten erhalten bleiben und die Person nicht mehr erkennbar ist; direkte Kennungen in Audit-Details werden pseudonymisiert, und Vault-Aktivität zählt als Verlauf (ein Hard-Delete ist dann gesperrt). **Konto löschen** entfernt das Konto nur, wenn kein fachlicher Verlauf existiert; sonst meldet der Server einen Hinweis auf die Anonymisierung. Beides erfordert das Eintippen des Benutzernamens und wird im Audit protokolliert.
- **Totalausfall (Server defekt oder Stromausfall):**
  1. Schaden begrenzen und niemanden an beschädigten Daten arbeiten lassen.
  2. Ersatzsystem oder neue Installation mit derselben TEC-Station-Version und leerem Datenverzeichnis vorbereiten.
  3. Aktuellste vollständige Sicherung und Passphrase bereitstellen; `TEC_VAULT_KEY` muss leer sein.
  4. `TEC_BACKUP_PASSPHRASE="…" bun run restore -- <backup> --yes` ausführen.
  5. Server starten und `/healthz`, Systemcheck, Diagnose, Anmeldung, Tresor und 2FA prüfen.
  6. Vorfall und Wiederherstellungszeit dokumentieren; Ursache klären, bevor der alte Server wieder eingesetzt wird.
- **Datenbank beschädigt oder Datenverlust:** Sicherung nicht überschreiben. Falls der Server noch läuft, keine Schreibvorgänge mehr zulassen und die letzte geprüfte Sicherung über den Restore-Ablauf einspielen.
- **Passphrase verloren:** Ohne Passphrase lassen sich vorhandene Sicherungen nicht entschlüsseln. Neue Passphrase setzen, neue Sicherung erstellen und die alten Sicherungen kontrolliert außer Betrieb nehmen.

## 17. Prüfungen vor dem Produktivstart und wiederkehrende Qualitätschecks

- **Last- und Dauertest:** Mit mehreren Arbeitsplätzen gleichzeitig Anmeldung, Inventar-Scan, Ausleihe, Ticket, Upload und Druckauftrag testen. Laufzeit, Speicherbedarf, WAL-Größe und Backup-Dauer beobachten. Der wiederholbare Test `bun run load-test` nutzt ein temporäres Datenverzeichnis und verändert keine echten Daten; mit `LOAD_CLIENTS=12 LOAD_ROUNDS=3 bun run load-test` lässt er sich skalieren. Bei Updates wiederholen.
- **Abhängigkeiten:** Regelmäßig (zum Beispiel monatlich und vor jedem Update) `bun audit` ausführen. Ergebnisse dokumentieren und sicherheitsrelevante Updates zeitnah einspielen. Automatische Updates nur mit signierten Releases und aktiviertem Backup-Schutz einsetzen; der Test `bun test tests/update.test.ts` prüft Signaturprüfung, Staging, Backup, Rollback und den Dienst-Wrapper.
- **Versionierung und CI:** In einem sauberen Git-Repository arbeiten, Releases mit Versionsnummer markieren und `bun.lock` sowie die Bun-Version festlegen. Bei jeder Änderung `bun run check` (Build, Typprüfung mit `tsc --noEmit`, Lint mit Oxlint und Tests) und `bun run test:e2e` ausführen. Ein CI-Ablauf ist unter `.github/workflows/check.yml` vorbereitet.
- **Barrierefreiheit und Schulgeräte:** Bedienung mit Tastatur, Kontrast, Schriftgröße und Touch-Bedienung auf den tatsächlich verwendeten Schulgeräten und Beamern prüfen. Scanner, Kiosk, Passkey und Zeitplan auf den Zielgeräten testen.
- **Datenbank-Constraints:** Die Anwendung prüft verwaiste Verweise zusätzlich. Echte SQLite-`FOREIGN KEY`- und `CHECK`-Constraints sind als langfristige Migration geplant, siehe [DATENBANK.md](DATENBANK.md).
