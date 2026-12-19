# TEC Station – Betriebsleitfaden

Dieser Leitfaden beschreibt die wiederkehrenden Aufgaben im Betrieb. Alle Daten bleiben lokal im Datenverzeichnis (`TEC_DATA_DIR`, standardmäßig `data/`). Eine einfache Schritt-für-Schritt-Anleitung für die erste Installation steht in [INSTALLATION.md](INSTALLATION.md). Aufbau, Tabellen, Sichten, Sicherheitsregeln und Beispielabfragen der Datenbank stehen in [DATENBANK.md](DATENBANK.md). Die ausführliche, abhakbare Checkliste für die Migration der Live-Datenbank von Schema 13 auf 16 mit Sicherung, Prüfung nach dem Start und Rückfallweg steht in [GO-LIVE-CHECKLISTE.md](GO-LIVE-CHECKLISTE.md). Alle HTTP-Endpunkte, Berechtigungen, WebSocket-Ereignisse, die Drucker-Heartbeat-Schnittstelle und die Plugin-API stehen in [API.md](API.md).

## 1. Täglicher Start und neue Arbeitsplätze

1. TEC Station starten: `bun run start` oder auf dem Bedienplatz `bun run desktop`.
   - Windows 11 Teststart mit eigenem Test-Datenordner: siehe [INSTALLATION.md](INSTALLATION.md), Abschnitt **Teststart auf Windows 11 (PowerShell)**.
   - Jede Installation über `install.cmd`, `install.sh` oder `bun run setup` lädt zuerst die neueste Version von GitHub (`main`) und ersetzt die Programmdateien; `--skip-update` nutzt die lokalen Dateien.
2. Im Browser `http://127.0.0.1:8787` öffnen und mit einem Administratorkonto anmelden.
3. Unter **Systemcheck** prüfen, ob Backups, Messwerte, Drucker und Warnungen in Ordnung sind.
4. Einen neuen Arbeitsplatz einrichten:
   - Chrome oder Edge öffnen und `http://<server>:8787` aufrufen.
   - Mit eigenem Konto anmelden. Für den Kiosk `bun run desktop` auf dem Bedienrechner verwenden.
   - Für die Anmeldung per Fingerabdruck einen Passkey im Konto hinterlegen.
5. Öffentliche Freigaben nur über einen vertrauenswürdigen Reverse-Proxy einrichten. Dafür `TEC_TRUST_PROXY=true` setzen und ausschließlich loopback oder das Schulnetz erlauben.

## 2. Sicherung (Backup)

- Der Scheduler erstellt automatisch Sicherungen. Zusätzlich unter **Admin → Diagnose** eine Sicherung auslösen.
- Eine vollständige Sicherung besteht immer aus vier Teilen:
  - `backup-….sqlite` – Datenbank
  - `backup-….key` – passwortgeschützter Schlüssel für Passwörter und 2FA
  - `backup-….manifest.json` – Prüfsummen und Metadaten
  - `backup-….files/` – Uploads, Fotos, Signaturen und Pläne
- Alle vier Teile gemeinsam an einen sicheren Ort kopieren (z. B. verschlüsselter USB-Stick oder Schulfreigabe).
- **Ohne `TEC_BACKUP_PASSPHRASE` wird kein Schlüsselteil geschrieben.** Dann gilt die Sicherung als ungeprüft und Passwörter lassen sich daraus nicht wiederherstellen. Der Scheduler meldet dies als Warnung, der Systemcheck warnt, und die Seite **Diagnose** zeigt die Sicherung als ungeprüft. Sobald eine Passphrase gesetzt ist, erstellt der Scheduler beim nächsten Start eine neue, geprüfte Sicherung. Passphrase in einem Passwortmanager und einem Offline-Notfallpaket aufbewahren. Im Produktivbetrieb `TEC_BACKUP_PASSPHRASE_FILE` mit Dateirechten `600` nutzen; der Systemcheck warnt bei zu offenen Rechten.
- Aufbewahrung steuert `TEC_BACKUP_KEEP` (Standard: 14 Sicherungen).

## 3. Wiederherstellung

Einen separaten Befehl `bun run restore-verify` gibt es nicht. Die Prüfung vor dem Austausch ist fester Bestandteil von `bun run restore`. Aufbau, Sicherungsformat und technische Details stehen in [DATENBANK.md](DATENBANK.md).

1. TEC Station stoppen. Der Server darf während der Wiederherstellung nicht laufen.
2. Vollständiges Sicherungspaket mit allen vier Teilen (`.sqlite`, `.key`, `.manifest.json` und `.files/`) gemeinsam an den Quellpfad legen, den du `bun run restore` übergibst. Der Restore liest alle Teile von dort.
3. Passphrase über `TEC_BACKUP_PASSPHRASE` oder `TEC_BACKUP_PASSPHRASE_FILE` bereitstellen. `TEC_VAULT_KEY` muss leer oder entfernt sein.
4. Wiederherstellung starten:
   ```bash
   TEC_BACKUP_PASSPHRASE="…" bun run restore -- data/backups/backup-….sqlite
   ```
   Ohne Pfad wird die neueste Sicherung verwendet. Mit `--yes` läuft der Restore ohne Rückfrage.
   - `bun run restore` prüft Manifest, Prüfsummen, Datenbank, Schlüssel, Vault-Werte, TOTP-Seeds und Dateien.
   - Der Restore legt im Datenverzeichnis eine Sicherheitskopie `restore-safety-…` an (standardmäßig `data/restore-safety-…`), führt Migrationen und Prüfungen im Staging aus und tauscht die Live-Dateien erst danach gemeinsam aus.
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

- Unter **Admin → Einstellungen → Benachrichtigungen** aktivieren.
- **Webhook/Chat:** URL eines Chat- oder Automatisierungsdienstes eintragen. TEC Station sendet JSON mit `title`, `body`, `level`, `kind` und `link`.
- **E-Mail:** SMTP-Server, Port, Verschlüsselung, Benutzer, Absender und Empfänger eintragen. Das SMTP-Passwort kommt aus der Umgebungsvariable `TEC_SMTP_PASSWORD` und wird nicht in der Datenbank gespeichert.
- Schwelle `webhook_min_level` legt fest, ab welcher Stufe gesendet wird (`info`, `success`, `warn`, `crit`).
- Mit **Test senden** eine Testnachricht auslösen und den Versandstatus prüfen.
- Direkt nach dem Aktivieren eine Testnachricht senden und den Empfang kontrollieren.

## 7. Aufbewahrung und Bereinigung

- Unter **Admin → Einstellungen → Aufbewahrung** einstellbar:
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
- Geprüft werden Ersteinrichtung, Dashboard, Navigation, Projekt- und Aufgabenanlage, Ticketvalidierung und -anlage sowie das Nachladen seltener Bereiche.
- Ist kein Chrome/Edge installiert, meldet der Test dies und beendet sich ohne Fehler. Browserpfad bei Bedarf über `TECSTATION_BROWSER` setzen.
- Der Test verändert keine echten Daten.

## 9. Gespeicherte Ansichten und persönlicher Tagesplan

- Filter in Inventar, Tickets und Aufgaben lassen sich als persönliche Ansicht speichern (höchstens 20 pro Konto).
- **Mein Tag** bündelt eigene Aufgaben, Ausleihen, Thekendienste, Veranstaltungen, abholbereite Drucke und Benachrichtigungen.
- Inhalte werden nur nach den Rechten des angemeldeten Kontos angezeigt.

## 10. Schnelle Fehlerhilfe

| Symptom | Prüfung |
| --- | --- |
| Anmeldung unmöglich | Uhrzeit und Zeitzone des Servers prüfen; 2FA-Lockout unter Benutzer → Entsperren |
| Kein Ton beim Scan | Browser-Ton erlauben; visuelles Feedback bleibt verfügbar |
| Kamera-Scan fehlt | Browser muss `BarcodeDetector` unterstützen; Handscanner funktioniert immer |
| Sicherung ungeprüft | `TEC_BACKUP_PASSPHRASE` setzen und neue Sicherung erstellen |
| E-Mail/Webhook kommt nicht an | Testnachricht senden; SMTP-Passwort in `TEC_SMTP_PASSWORD`, URL und Port prüfen |
| Seite lädt nicht | Verbindungsanzeige oben rechts prüfen; „Erneut versuchen“ nutzen; Serverlog unter Admin → Diagnose |

## 11. Produktivstart und Go-Live-Migration (Schema 13 → 16)

Die Datenbank in `data/tecstation.sqlite` bleibt bis zum Go-Live unverändert. Die Migrationen 14–16 wurden an einer Kopie geprüft und laufen beim ersten Start der neuen Version automatisch. Die vollständige Schritt-für-Schritt-Checkliste mit abhakbaren Punkten, konkreten Prüfbefehlen, Abbruchkriterien und den beiden Rückfallwegen steht in [GO-LIVE-CHECKLISTE.md](GO-LIVE-CHECKLISTE.md). Für den Ablauf im Wartungsfenster ist die Checkliste maßgeblich; die folgenden Punkte fassen sie zusammen.

1. Wartungsfenster festlegen und TEC Station stoppen. Prüfen, dass kein Prozess mehr auf `TEC_DATA_DIR` zugreift.
2. Eine kalte Vollsicherung des kompletten Datenverzeichnisses anlegen (Kopie von `tecstation.sqlite*`, `vault.key`, `vault.keys/`, `uploads/`, `signatures/`, `imports/`) oder die vorhandene Sicherung der alten Version sichern. Diese Kopie getrennt und verschlüsselt aufbewahren.
3. Produktionsumgebung vorbereiten:
   - `NODE_ENV=production` setzen.
   - `TEC_VAULT_KEY` leer lassen oder entfernen.
   - Passphrase in eine eigene Datei schreiben, zum Beispiel `/etc/tecstation-backup.passphrase`, mit `chmod 600`, und `TEC_BACKUP_PASSPHRASE_FILE` darauf zeigen lassen. Die Passphrase zusätzlich offline im Notfallpaket aufbewahren.
   - Optional `TEC_SQLITE_SYNCHRONOUS=FULL` oder `EXTRA` setzen, wenn bestätigte Schreibvorgänge auch einen Stromausfall überstehen müssen. Standard ist `NORMAL`; Änderungen vorher auf einer Kopie testen.
4. Neue Version einmalig manuell im Vordergrund starten (ohne Supervisor und ohne automatischen Neustart; siehe Checkliste Abschnitt 5). Beim Start prüft TEC Station die Datenbank, erstellt automatisch eine verifizierte Pre-Migration-Sicherung unter `backups/pre-migration/` (inklusive verschlüsseltem Schlüssel-Sidecar, wenn die Passphrase gesetzt ist) und führt die Migrationen 13 → 16 aus. Die Pre-Migration-Sicherung nicht löschen, bis der neue Stand vollständig geprüft ist; die geprüften Dateien zusätzlich extern sichern.
5. Ersten Start prüfen:
   - `GET /healthz` muss HTTP 200 mit `ok: true` und `database: "ok"` liefern.
   - Als Administrator anmelden. Unter **Systemcheck** prüfen: Schema-Version 16, Datenbank-Integrität grün, keine verwaisten Verweise, Backup-Passphrase grün, alle Pflichtpunkte ohne Rot.
   - Unter **Admin → Diagnose** Integrität, Schema-Historie 1–16 und Pre-Migration-Sicherung kontrollieren. Eine neue vollständige Sicherung auslösen und die Wiederherstellungsprüfung abwarten.
   - Stichprobe an vorhandenen Daten (keine Testdaten in der Produktion anlegen): Anmeldung, Inventar, Ausleihe, Ticket, Anzeige eines vorhandenen Uploads, Tresor-Anzeige und 2FA testen. Schreibende Funktionen werden vor dem Go-live in der Entwicklung geprüft.
6. Erst nach erfolgreicher Prüfung die Arbeitsplätze auf die neue Adresse umstellen. Passkeys sind an die Web-Adresse gebunden und müssen bei neuer Adresse neu eingerichtet werden.
7. Die kalte Vollsicherung und die Pre-Migration-Sicherung erst nach einigen fehlerfreien Betriebstagen löschen. Danach regelmäßig vollständige Sicherungen an einen getrennten Ort kopieren.

## 12. Updates und Rollback

- Vor jedem Update: Server stoppen, vollständige Sicherung mit Passphrase erstellen und prüfen lassen, Pre-Migration-Sicherungen aufbewahren.
- Update auf einer Kopie oder Testumgebung mit `bun install --frozen-lockfile --ignore-scripts`, `bun run build`, `bun run check` und `bun run test:e2e` prüfen.
- Auf dem Produktivsystem die neue Version starten, Systemcheck und Diagnose kontrollieren und eine neue Sicherung erstellen. Die vorherige Version bis zur bestätigten Prüfung verfügbar halten.
- **Rollback bei Fehlern:** Server stoppen. Der sichere Weg ist die vollständige Sicherung vor dem Update: `bun run restore -- <backup.sqlite> --yes` spielt Datenbank, Schlüssel, Uploads und Signaturen gemeinsam zurück. Danach die vorherige Programmversion starten und prüfen. Bei einem manuellen Schema-13-Go-live das Restore-Werkzeug der vorherigen Programmversion verwenden oder die kalte Vollsicherung wie in [GO-LIVE-CHECKLISTE.md](GO-LIVE-CHECKLISTE.md) beschrieben zurückspielen; ein Restore mit dem neuen Programmstand migriert ein Schema-13-Bundle erneut auf Schema 16.
- **Nur Pre-Migration-Sicherung vorhanden:** Die automatische Pre-Migration-Sicherung enthält Datenbank und Schlüssel-Sidecar, aber weder Manifest noch Uploads/Signaturen. Sie lässt sich deshalb nicht mit `bun run restore` einspielen. Notfallablauf bei gestopptem Server: aktuellen Stand vollständig wegsichern, `tecstation.sqlite-wal` und `tecstation.sqlite-shm` löschen, die Pre-Migration-`.sqlite` als `tecstation.sqlite` einsetzen und den Schlüssel mit `TEC_BACKUP_PASSPHRASE="…" bun run restore-key -- <pre-migration.key> --force` wiederherstellen. Danach die vorherige Programmversion starten und Systemcheck, Integrität und Tresor prüfen. Uploads und Signaturen bleiben dabei im aktuellen Stand; für einen vollständigen Rollback inklusive Dateien immer die vollständige Sicherung vor dem Update verwenden. Die genaue Reihenfolge und die Prüfung stehen in [GO-LIVE-CHECKLISTE.md](GO-LIVE-CHECKLISTE.md), Abschnitt 7.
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

## 13. Erweiterungen (Plugins)

TEC Station hat einen überwachten **Plugin-Ordner** (Standard: `data/plugins/`, überschreibbar mit `TEC_PLUGIN_DIR`). Neue Erweiterungen werden als ZIP-Paket über **Admin → Erweiterungen** hochgeladen oder direkt in diesen Ordner gelegt. Sie werden geprüft und automatisch angewendet – ohne Neustart und ohne separaten Aktivierungsschritt.

### Ablauf im Betrieb

- Der Server prüft den Plugin-Ordner alle `TEC_PLUGIN_SCAN_SECONDS` (Standard 2 Sekunden). Ein Upload über die Admin-Seite wird sofort verarbeitet.
- Ein gültiges Paket wird nach `plugins/installed/<id>/` entpackt, geladen und sofort aktiv. Offene Browser-Registerkarten laden bei Änderungen automatisch neu, damit Navigation und Seiten zur aktuellen Erweiterungsliste passen.
- Direkt in den Ordner abgelegte ZIPs werden erst verarbeitet, wenn Größe und Änderungszeit über zwei Prüfläufe gleich geblieben sind. Ungültige Pakete werden kurz erneut versucht, bevor sie abgelehnt werden; so wird eine noch laufende Kopie nicht vorschnell nach `failed/` verschoben.
- Ein Paket mit derselben `id` (gleiche, ältere oder neuere Version) ersetzt Code, API-Routen und Oberfläche; die mit `api.store` gespeicherten Daten bleiben erhalten. Schlägt das Laden der neuen Version fehl, wird die bisherige Version wiederhergestellt und bleibt samt Routen aktiv. Ihre Sicherung liegt währenddessen unter `plugins/recovery/`; gelingt auch das Wiederherstellen nicht, bleibt sie dort erhalten und der Fehler erscheint unter **Probleme beim Laden**.
- Abgelehnte Pakete werden nach `plugins/failed/` verschoben, auf der Admin-Seite mit Fehlermeldung angezeigt und nicht endlos erneut versucht. Mit **Liste leeren** verschwinden sie aus der Anzeige; der Systemcheck-Punkt **Erweiterungen** wird wieder grün. Fehlerhaft installierte Erweiterungen unter **Probleme beim Laden** lassen sich dort direkt entfernen.
- **Entfernen** löscht die Erweiterung, ihre API-Routen und ihre gespeicherten Daten. Die ZIP-Datei kann später erneut hochgeladen werden.
- Nur Konten mit `settings.manage` (Administration) dürfen Erweiterungen hochladen, entfernen oder die Fehlerliste leeren.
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
  "permission": "inventory.view",
  "server": "server.js",
  "client": "client.js"
}
```

- `id`: 2–40 Zeichen, Kleinbuchstaben, Ziffern und `-`; bestimmt Installationsordner und URL-Pfad.
- `version`: Format `x.y.z`.
- `permission`: vorhandene TEC-Station-Berechtigung (z. B. `inventory.view`, `tickets.manage`, `settings.manage`) oder `authenticated` für alle angemeldeten Konten. Standard ohne Angabe: `settings.manage` (nur Administration).
- `server` und `client`: optionale relative Pfade zu `.js`- oder `.mjs`-Dateien im Paket.
- Erlaubte Dateien: `plugin.json`, `.js`, `.mjs`, `.css`, `.json`, `.txt`, `.md`, Bilder (`.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.ico`) und `.woff2`. Maximal 100 Dateien, 2 MB pro Datei, 8 MB entpackt und `TEC_PLUGIN_MAX_MB` (Standard 5 MB) für das ZIP.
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
- Handler erhalten den normalen Anfrage-Kontext (`ctx.json`, `ctx.body`, `ctx.params`, `ctx.query`, `ctx.user`, `ctx.ip`, `ctx.req`). Anmeldung und die Manifest-Berechtigung prüft TEC Station zentral für jede Route; eine Erweiterung kann sich keine weitergehenden Rechte geben.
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

- `host.registerPage(view)` legt eine Seite an; Pfade müssen mit `/plugins/<id>` beginnen (Standard `/plugins/<id>`). `title`, `load`, `render`, `mount`, `unmount`, `refreshOn` und `fullscreen` entsprechen der normalen Ansicht.
- `host.registerNav({ label, icon, path })` ergänzt die Navigationsgruppe **Erweiterungen**; ohne `path` wird `/plugins/<id>` verwendet. Eingebaute Icon-Namen sind z. B. `star`, `box`, `list`, `chart`, `book`, `wrench`, `shield`, `layers` und `tag` (sonst `star`).
- `host.api.get/post/patch/put/del/upload(path, …)` rufen die eigenen Routen mit automatischem Präfix `/api/plugins/<id>` auf.
- `host.assetUrl("logo.png")` liefert Paketdateien für Konten mit der Manifest-Berechtigung (CSS, Schrift `.woff2`, JSON/Text/Markdown, Rasterbilder; kein JavaScript oder SVG).
- `host.esc`, `host.toast`, `host.navigate` und `host.plugin` stellen HTML-Escaping, Hinweise, Hash-Navigation und Plugin-Metadaten bereit.
- `host.printDocument(title, bodyHtml, { landscape?, schoolName? }?)` öffnet die Druckvorlage der Anwendung mit Kopf, Tabellen, Unterschriftszeilen und Fußzeile.

### Sicherheit und Sicherung

- Erweiterungen sind vertrauenswürdiger serverseitiger JavaScript-Code, der von einem Administrator installiert wird. Nur Pakete aus eigener Quelle oder von bekannten Herausgebern hochladen. Die Manifest-Berechtigung gilt für alle Routen, Client-Dateien und Assets; die Admin-API selbst bleibt `settings.manage` vorbehalten.
- Erweiterungen liegen im Datenverzeichnis und bleiben bei automatischen Updates und Wiederherstellungen erhalten. Das Backup-Bundle enthält die in der Datenbank gespeicherten Erweiterungsdaten, aber nicht die installierten Paketdateien; die ZIP-Pakete deshalb separat aufbewahren und bei Bedarf erneut hochladen.
- Nach dem Entfernen einer Erweiterung bleiben keine Routen aktiv; ein Neustart ist nicht nötig.

## 14. Überwachung, Metriken und Protokolle

- `GET /healthz` (und `/readyz`) liefert HTTP 200 mit `ok: true` und `database: "ok"`, sonst 503. Einen Uptime-Monitor im Schulnetz darauf einrichten.
- Für Prometheus oder andere Monitoring-Systeme gibt es `GET /metrics`. Dafür `TEC_METRICS_TOKEN` auf einen langen Zufallswert setzen und den Monitor mit `Authorization: Bearer <token>` senden lassen. Ohne Token ist der Endpunkt deaktiviert (404), mit falschem Token antwortet er 401. Der Endpunkt liefert keine Geheimnisse und keine personenbezogenen Daten.
- Wichtige Metriken: `tecstation_up`, `tecstation_database_ok`, `tecstation_http_request_duration_seconds_*`, `tecstation_http_requests_total`, `tecstation_database_size_bytes`, `tecstation_database_schema_version`, `tecstation_sessions_active`, `tecstation_backup_verification_ok`, `tecstation_backup_latest_timestamp_seconds`, `tecstation_scheduler_failed_tasks`. Die Backup-Metrik liest den zuletzt gespeicherten Prüfstatus, ohne bei jedem Abruf eine neue Sicherung zu prüfen.
- Alarme einrichten für: Server nicht erreichbar, Backup-Prüfung fehlgeschlagen, letzte Sicherung zu alt, Scheduler-Aufgabe fehlgeschlagen, Datenbank- oder WAL-Größe steigt ungewöhnlich stark, Speicherplatz knapp, TLS-Zertifikat läuft ab.
- Logs sind JSON-Zeilen in `logs/app.log`. Logrotation einrichten (zum Beispiel `logrotate` unter Linux) und Speicherplatz überwachen. Optional die Logs zentral sammeln, damit Fehler über mehrere Tage auswertbar sind.
- Externe Benachrichtigungen (Webhook/E-Mail) einrichten und mit **Test senden** prüfen.

## 15. Zuständigkeiten, Wartung und Notfallplan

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
- **Totalausfall (Server defekt oder Stromausfall):**
  1. Schaden begrenzen und niemanden an beschädigten Daten arbeiten lassen.
  2. Ersatzsystem oder neue Installation mit derselben TEC-Station-Version und leerem Datenverzeichnis vorbereiten.
  3. Aktuellste vollständige Sicherung und Passphrase bereitstellen; `TEC_VAULT_KEY` muss leer sein.
  4. `TEC_BACKUP_PASSPHRASE="…" bun run restore -- <backup> --yes` ausführen.
  5. Server starten und `/healthz`, Systemcheck, Diagnose, Anmeldung, Tresor und 2FA prüfen.
  6. Vorfall und Wiederherstellungszeit dokumentieren; Ursache klären, bevor der alte Server wieder eingesetzt wird.
- **Datenbank beschädigt oder Datenverlust:** Sicherung nicht überschreiben. Falls der Server noch läuft, keine Schreibvorgänge mehr zulassen und die letzte geprüfte Sicherung über den Restore-Ablauf einspielen.
- **Passphrase verloren:** Ohne Passphrase lassen sich vorhandene Sicherungen nicht entschlüsseln. Neue Passphrase setzen, neue Sicherung erstellen und die alten Sicherungen kontrolliert außer Betrieb nehmen.

## 15. Prüfungen vor dem Produktivstart und wiederkehrende Qualitätschecks

- **Last- und Dauertest:** Mit mehreren Arbeitsplätzen gleichzeitig Anmeldung, Inventar-Scan, Ausleihe, Ticket, Upload und Druckauftrag testen. Laufzeit, Speicherbedarf, WAL-Größe und Backup-Dauer beobachten. Der wiederholbare Test `bun run load-test` nutzt ein temporäres Datenverzeichnis und verändert keine echten Daten; mit `LOAD_CLIENTS=12 LOAD_ROUNDS=3 bun run load-test` lässt er sich skalieren. Bei Updates wiederholen.
- **Abhängigkeiten:** Regelmäßig (zum Beispiel monatlich und vor jedem Update) `bun audit` ausführen. Ergebnisse dokumentieren und sicherheitsrelevante Updates zeitnah einspielen. Automatische Updates nur mit signierten Releases und aktiviertem Backup-Schutz einsetzen; der Test `bun test tests/update.test.ts` prüft Signaturprüfung, Staging, Backup, Rollback und den Dienst-Wrapper.
- **Versionierung und CI:** In einem sauberen Git-Repository arbeiten, Releases mit Versionsnummer markieren und `bun.lock` sowie die Bun-Version festlegen. Bei jeder Änderung `bun run check` und `bun run test:e2e` ausführen. Ein CI-Ablauf ist unter `.github/workflows/check.yml` vorbereitet.
- **Barrierefreiheit und Schulgeräte:** Bedienung mit Tastatur, Kontrast, Schriftgröße und Touch-Bedienung auf den tatsächlich verwendeten Schulgeräten und Beamern prüfen. Scanner, Kiosk, Passkey und Zeitplan auf den Zielgeräten testen.
- **Datenbank-Constraints:** Die Anwendung prüft verwaiste Verweise zusätzlich. Echte SQLite-`FOREIGN KEY`- und `CHECK`-Constraints sind als langfristige Migration geplant, siehe [DATENBANK.md](DATENBANK.md).
