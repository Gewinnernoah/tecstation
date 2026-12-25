# Go-live-Checkliste: Live-Datenbank von Schema 13 auf 27

Diese Checkliste führt durch das Wartungsfenster für die Umstellung der Live-Datenbank von Schema 13 auf Schema 27. Sie enthält die Sicherung, den Trockenlauf an einer Kopie, den Start der neuen Version, die Prüfung danach und den Rückfallweg.

- Technischer Hintergrund: [DATENBANK.md](DATENBANK.md), Abschnitte 5 und 6
- Betrieb und Wiederherstellung: [BETRIEB.md](BETRIEB.md), Abschnitte 2, 3, 11 und 12
- Einrichtung und Diensteinrichtung: [INSTALLATION.md](INSTALLATION.md), [README.md](README.md)
- API für Diagnose und Sicherung: [API.md](API.md), Abschnitt 14

Die Migrationen 14–27 laufen beim ersten Start der neuen Version automatisch. Vorher erzeugt TEC Station eine verifizierte Sicherung. Schlägt eine Migration fehl, wird sie zurückgerollt und der Start bricht ab. Es gibt **keinen automatischen Rückweg auf Schema 13**: Die alte Programmversion lehnt eine Datenbank mit Schema 27 ab. Für einen Rückfall brauchen Sie die kalte Vollsicherung und die alte Programmversion (Abschnitt 7).

## 0. Einsatzdaten und Grundregeln

Vor dem Wartungsfenster ausfüllen:

| Feld | Eintrag |
| --- | --- |
| Datum und Wartungsfenster (von–bis) | |
| Verantwortliche Person | |
| Stellvertretung | |
| Freigabe durch (Schulleitung / IT) | |
| Datenverzeichnis `TEC_DATA_DIR` (absoluter Pfad) | |
| Alter Programmordner / Ablageort der alten Version | |
| Neuer Programmordner / neue Version | |
| Manueller Startbefehl für den ersten Start (z. B. `bun run start` im neuen Programmordner) | |
| Endgültiger Dienst / Supervisor (systemd-Unit, NSSM-Dienst, `bun run service`; erst nach erfolgreicher Prüfung starten) | |
| Ablageort der kalten Sicherung (getrennt, verschlüsselt; z. B. `/sicherung`) | |
| Passphrase-Datei `TEC_BACKUP_PASSPHRASE_FILE` (nur Pfad, nie die Passphrase) | |

Grundregeln für das ganze Fenster:

- Immer nur **ein** TEC-Station-Prozess pro Datenverzeichnis starten.
- Keine Dateien in `TEC_DATA_DIR` ändern, verschieben oder löschen, solange der Server läuft.
- Die Datenbank nur lesend prüfen. Keine manuellen `UPDATE`-, `DELETE`- oder `PRAGMA user_version`-Befehle.
- Kalte Sicherung, automatische Pre-Migration-Sicherung und die alte Programmversion nicht löschen, bevor das Go-live abgenommen ist.
- Der **erste Start** der neuen Version läuft manuell im Vordergrund und **nicht** unter einem Supervisor mit automatischem Neustart. Ein Supervisor würde nach einem Migrationsfehler sofort neu starten und weitere Pre-Migration-Sicherungen anlegen; die automatische Aufbewahrung löscht nach fünf Läufen die älteste. Erst nach erfolgreicher Prüfung auf den endgültigen Dienst wechseln (Abschnitt 6.1).

### Arbeitsvariablen für die Shell

Die Bash-Beispiele gelten für Git Bash, WSL, Linux und macOS. Vor dem ersten Befehl einmal in der Shell setzen und in einer neuen Shell erneut setzen. `TEC_DATA_DIR` muss auf das Live-Datenverzeichnis zeigen; wenn der neue Programmordner woanders liegt, vorher absolut setzen. Beispielpfade (`/sicherung`, `/etc/tecstation-backup.passphrase`) anpassen.

```bash
DATA="${TEC_DATA_DIR:-data}"
STAMP=$(date +%Y%m%d-%H%M%S)
SICHERUNG="/sicherung"                                         # sicheren, getrennten Ort eintragen
PASSFILE="${TEC_BACKUP_PASSPHRASE_FILE:-/etc/tecstation-backup.passphrase}"   # Pfad anpassen
KALT="$SICHERUNG/tec-kalt-$STAMP"
mkdir -p "$SICHERUNG"
```

PowerShell (falls nicht Git Bash verwendet wird; Zielpfade und Passphrasendatei anpassen):

```powershell
$data = if ($env:TEC_DATA_DIR) { $env:TEC_DATA_DIR } else { "data" }
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$sicherung = "E:\TEC-Backup"
$passfile = if ($env:TEC_BACKUP_PASSPHRASE_FILE) { $env:TEC_BACKUP_PASSPHRASE_FILE } else { "C:\TEC\tecstation-backup.passphrase" }
$kalt = Join-Path $sicherung "tec-kalt-$stamp"
New-Item -ItemType Directory -Force -Path $sicherung | Out-Null
```

Die übrigen Codeblöcke sind Bash-Befehle; in PowerShell die Variablen `$data`, `$stamp`, `$sicherung`, `$passfile`, `$kalt` und `$env:...` entsprechend verwenden oder die Schritte in Git Bash ausführen.

## 1. Vorbereitung (vor dem Wartungsfenster)

- [ ] **Neue Version ist vollständig vorhanden.** Der neue Programmordner ist vollständig, die Abhängigkeiten sind installiert und der Build ist erstellt (beim Installer automatisch). Die Versionsnummer steht in der Einsatzdaten-Tabelle.
- [ ] **Build und Tests der neuen Version sind grün.** Auf dem Entwicklungs- oder Testrechner wurden `bun run check` und nach Möglichkeit `bun run test:e2e` erfolgreich ausgeführt.
- [ ] **Alte Programmversion für den Rückfall gesichert.** Den bisherigen Programmordner (ohne `data/`) vollständig an einen sicheren Ort kopieren, inklusive `node_modules/`, `.build/`, `package.json`, `bun.lock` und Startskripten. Alternativ das Release-Archiv der alten Version bereithalten. Ohne diese Kopie ist ein Rückfall auf die alte Version nicht möglich.
- [ ] **Datenbankstand ist bekannt.** Der alte Systemcheck wurde zuletzt ohne rote Punkte geprüft. Falls schon vorher gelbe Punkte oder verwaiste Verweise bestanden, wurden sie notiert (Name und Anzahl), damit sie später nicht als Migrationsfehler gelten.
- [ ] **Backup-Passphrase ist eingerichtet.** `TEC_BACKUP_PASSPHRASE_FILE` zeigt auf eine Datei mit der Backup-Passphrase. Die Datei ist nur für das Dienstkonto lesbar (Linux/macOS `chmod 600`, Windows-Dateirechte auf das Dienstkonto beschränken). Die Passphrase liegt zusätzlich offline im Notfallpaket.
- [ ] **Sicherung funktioniert vor der Umstellung.** In der alten Version unter **Admin → Diagnose** eine vollständige Sicherung auslösen und warten, bis die Wiederherstellungsprüfung grün ist. Die vier Teile (`backup-….sqlite`, `.key`, `.manifest.json`, `.files/`) sind vorhanden. Das ist die Referenz, dass Passphrase und Schlüssel zusammenpassen.
- [ ] **Ausreichend Speicherplatz ist frei.** Richtwert: mindestens das Dreifache der Größe von `TEC_DATA_DIR` auf dem Datenlaufwerk, plus Platz für die getrennte Sicherung. Größe prüfen mit `du -sh "${TEC_DATA_DIR:-data}"` (Linux/macOS/Git Bash) oder `(Get-ChildItem -Recurse $data | Measure-Object Length -Sum).Sum` (PowerShell, `$data` aus dem Setup).
- [ ] **Automatische Updates und Neustarts sind im Fenster ausgeschaltet.** `TEC_UPDATE_AUTO` ist nicht aktiv, oder das Wartungsfenster liegt außerhalb des Update-Fensters (`TEC_UPDATE_WINDOW`). Der Dienst wird gestoppt und startet nicht automatisch neu. Der erste Start der neuen Version erfolgt manuell im Vordergrund, nicht über Supervisor, systemd, NSSM oder Task Scheduler.
- [ ] **Endadresse steht fest.** URL, Hostname, Port, TLS und Reverse-Proxy sind final. Passkeys sind an die Web-Adresse gebunden. Bei einem Adresswechsel müssen alle Benutzer ihre Passkeys neu einrichten.
- [ ] **Zugänge für die Prüfung sind verfügbar.** Mindestens ein Administratorkonto mit Passwort, ein zweites Konto für eine Anmeldeprüfung sowie Wiederherstellungscodes für 2FA liegen bereit. Die Anmeldung wurde kurz vor dem Fenster getestet.
- [ ] **Benutzer sind informiert.** Ausleihtheke und Arbeitsplätze werden im Fenster nicht benutzt. Das Desktop-Fenster (Kiosk) ist geschlossen und startet nicht automatisch neu.

## 2. Wartungsfenster beginnen: Dienst stoppen und Ausgangsstand prüfen

- [ ] **Beginn im Protokoll notieren** (Datum, Uhrzeit, Name).
- [ ] **TEC Station sauber stoppen.**
  - Dienst unter systemd: `systemctl stop <dienstname>`
  - Windows-Dienst unter NSSM: `nssm stop <dienstname>`
  - Task Scheduler oder manueller Start: Aufgabe beenden bzw. im Serverfenster `Strg+C` drücken. Auch das Desktop-/Kiosk-Fenster schließen.
  - Der Supervisor (`bun run service`) und der Serverprozess müssen beendet sein. Ein laufender Reverse-Proxy ist unkritisch, solange er keine eigene Serverinstanz startet.
  - Warten, bis der Prozess sauber beendet ist. `SIGTERM`/`SIGINT` schließen den Scheduler, den HTTP-Listener und checkpointen die WAL-Datei.
- [ ] **Prüfen, dass der Server wirklich aus ist.** `curl -sS --max-time 2 http://127.0.0.1:8787/healthz` muss fehlschlagen (Verbindung abgelehnt). Bei anderem Port oder Host die passende Adresse verwenden. Zusätzlich prüfen, dass kein Prozess den Port belegt:
  - Linux/macOS: `ss -ltnp | grep ':8787'` liefert keine Zeile (oder `lsof -i :8787`).
  - Windows PowerShell: `Get-NetTCPConnection -LocalPort 8787 -State Listen -ErrorAction SilentlyContinue` liefert keine Ausgabe.
  - Prüfen, dass auch kein `bun`-Prozess mit `TEC_DATA_DIR` läuft und der Dienst nicht sofort neu startet.
- [ ] **Dateien im Datenverzeichnis ansehen.** `ls -la "$DATA"` zeigt `tecstation.sqlite` (und vorhandene `-wal`/`-shm`), `vault.key`, `uploads/`, `signatures/`, `backups/` und `logs/`. Das Datenverzeichnis muss ein lokales Laufwerk sein, kein Netzlaufwerk mit gleichzeitigen Schreibzugriffen.
- [ ] **Abbruch, falls der Server nicht vollständig gestoppt werden kann.** Eine kalte Sicherung bei laufendem Server ist nicht zulässig.

## 3. Kalte Vollsicherung anlegen und Ausgangsstand prüfen

Die kalte Sicherung ist eine vollständige Kopie des Datenverzeichnisses bei gestopptem Server. Sie ist **kein** Restore-Bundle, sondern die Grundlage für den vollständigen Rückfall (Abschnitt 7, Variante A). Sie muss getrennt vom Datenverzeichnis liegen.

Die Variablen `DATA`, `STAMP`, `SICHERUNG`, `PASSFILE` und `KALT` aus dem Setup in Abschnitt 0 verwenden. In einer neuen Shell das Setup zuerst wiederholen.

```bash
cp -a "$DATA" "$KALT"
```

Windows-PowerShell (als Dienstkonto ausführen, damit die Dateirechte stimmen):

```powershell
Copy-Item -Recurse -Force $data $kalt
```

Danach prüfen:

- [ ] **Kalte Kopie ist vollständig.** `du -sh "$KALT"` zeigt ungefähr dieselbe Größe wie das Original. Im Kopieordner liegen `tecstation.sqlite`, vorhandene `tecstation.sqlite-wal`/`-shm`, `vault.key`, `vault.keys/` (falls vorhanden), `uploads/`, `signatures/`, `imports/`, `backups/` und `plugins/` (falls vorhanden). Der Kopierbefehl ist ohne Fehler durchgelaufen.
- [ ] **Dateirechte sind in Ordnung.** Der Kopierordner ist nur für das Dienstkonto und Administratoren lesbar. Die Kopie wird wie eine Sicherung mit Passwörtern behandelt und verschlüsselt aufbewahrt.
- [ ] **Baseline der kalten Kopie lesen.** Nur lesend ausführen (der Pfad ist die SQLite-Datei in der Kopie, nicht die Live-Datei):

```bash
bun -e '
import { Database } from "bun:sqlite";
const db = new Database(process.argv[1], { readonly: true });
const all = (sql, ...args) => db.query(sql).all(...args);
const tables = ["users","items","storages","rooms","loans","loan_items","tickets","print_jobs","printers","filaments","events","tasks","vault_entries"];
const counts = Object.fromEntries(tables.map((t) => [t, db.query(`SELECT count(*) AS c FROM "${t}"`).get().c]));
const result = {
  user_version: all("PRAGMA user_version")[0].user_version,
  integrity: all("PRAGMA integrity_check").map((r) => Object.values(r)[0]),
  foreign_key_violations: all("PRAGMA foreign_key_check").length,
  history: all("SELECT version, name FROM schema_migrations ORDER BY version"),
  views: all("SELECT name FROM sqlite_master WHERE type = ? AND name LIKE ? ORDER BY name", "view", "report_%").map((r) => r.name),
  new_indexes: all("SELECT name FROM sqlite_master WHERE type = ? AND name IN (?, ?, ?) ORDER BY name", "index", "idx_items_maintenance", "idx_loans_open_due", "idx_print_jobs_pickup").map((r) => r.name),
  counts
};
console.log(JSON.stringify(result, null, 2));
db.close();
' "$KALT/tecstation.sqlite" | tee "$SICHERUNG/baseline-vorher-$STAMP.json"
```

Erwartete Ausgabe für Schema 13 vor der Migration:

- `user_version`: `13`
- `integrity`: `["ok"]`
- `foreign_key_violations`: `0` (oder der zuvor dokumentierte Ausgangswert)
- `history`: 13 Einträge, Versionen 1 bis 13, zuletzt `13 storage-room-link`
- `views`: `[]` (noch keine `report_*`-Sichten)
- `new_indexes`: `[]`
- `counts`: die Ausgangszahlen der Kerntabellen. Die Ausgabe als Baseline aufbewahren.

- [ ] **Abbruch bei Abweichung.** Ist `user_version` nicht `13` oder ist `integrity` nicht `ok`, nicht mit der Migration beginnen. Ursache klären. (Bei einem schon früher migrated Stand ist diese Checkliste nicht die richtige.)
- [ ] **Dateibestand notieren.** Anzahl Dateien in Uploads notieren, zum Vergleich nach der Migration. `signatures/` wird beim Start der neuen Version planmäßig geleert und daher nicht verglichen:

```bash
find "$KALT/uploads" -type f 2>/dev/null | wc -l
```

## 4. Trockenlauf an einer Kopie (dringend empfohlen)

Dieser Schritt verändert die Live-Daten nicht. Er beweist im selben Wartungsfenster, dass die neue Version genau diesen Datenstand fehlerfrei auf Schema 27 bringt. Alle Befehle im neuen Programmordner ausführen. Der Probeordner enthält echte Daten und den Schlüssel und wird nach der Prüfung sicher gelöscht.

- [ ] **Probeordner anlegen:** `cp -a "$KALT" "/tmp/tec-probe-$STAMP"` (Windows: temporären Pfad verwenden, z. B. `C:\Temp\tec-probe-$STAMP`).
- [ ] **Neue Version nur gegen den Probeordner starten**, auf einem freien Port (z. B. `8899`) und mit denselben Produktionsvariablen, aber `TEC_DATA_DIR` = Probeordner:

```bash
TEC_DATA_DIR="/tmp/tec-probe-$STAMP" \
TEC_BACKUP_PASSPHRASE_FILE="/etc/tecstation-backup.passphrase" \
TEC_VAULT_KEY="" \
NODE_ENV="production" \
HOST="127.0.0.1" PORT="8899" \
bun run start
```

- [ ] **Probe-Server prüfen:** `curl -sS -i http://127.0.0.1:8899/healthz` liefert HTTP 200 mit `"ok":true`, `"database":"ok"` und der erwarteten neuen Version. Danach den Probe-Server mit `Strg+C` beenden und prüfen, dass Port `8899` frei ist.
- [ ] **Probe-Datenbank mit demselben Prüfbefehl wie in Abschnitt 6 prüfen**, aber mit `"/tmp/tec-probe-$STAMP/tecstation.sqlite"` als Pfad. Erwartet: `user_version: 27`, `integrity: ["ok"]`, `foreign_key_violations: 0`, 27 Einträge in der Historie (neu ab 14: 14 bis 27), fünf `report_*`-Sichten, die drei geprüften Indizes vorhanden, alle Kernzahlen identisch zur Baseline. Im Probeordner unter `backups/pre-migration/` liegt `pre-migration-v13-to-v27-….sqlite`, `.key` und `.json` mit `"verified": true` und `"key_included": true`.
- [ ] **Abbruch, falls der Trockenlauf scheitert.** Die Live-Datenbank bleibt unberührt. Ursache zuerst beheben; nicht mit der Live-Migration beginnen.
- [ ] **Probeordner nach dem Test sicher löschen** (er enthält eine Kopie von Daten und Schlüssel): `rm -rf "/tmp/tec-probe-$STAMP"`. Unter Windows den Ordner erst nach dem Stoppen des Probe-Servers löschen. Die Baseline-Datei und die Erkenntnisse bleiben erhalten.

## 5. Live-Migration starten

Vor dem Start letzte Kontrolle der Umgebung. Die Variablen müssen für den späteren Dienst genauso gesetzt sein wie hier:

- [ ] `TEC_DATA_DIR` zeigt auf das echte Datenverzeichnis (nicht auf den Probeordner).
- [ ] `NODE_ENV=production`.
- [ ] `TEC_VAULT_KEY` ist leer oder nicht gesetzt.
- [ ] `TEC_BACKUP_PASSPHRASE_FILE` zeigt auf die Passphrasendatei, die das Dienstkonto lesen kann.
- [ ] `HOST` und `PORT` passen zur endgültigen Adresse und zum Reverse-Proxy.
- [ ] Kein Serverprozess läuft auf `TEC_DATA_DIR`; Port ist frei.
- [ ] Kein Supervisor, Dienst oder Task-Scheduler-Job mit automatischem Neustart ist aktiv.
- [ ] Alte Programmversion liegt für den Rückfall bereit.

Ablauf des ersten Starts der neuen Version:

1. Die neue Version startet. Beim Start prüft sie die Datenbank, legt in `<TEC_DATA_DIR>/backups/pre-migration/` eine verifizierte Pre-Migration-Sicherung an und führt die Migrationen 14 bis 27 nacheinander in eigenen Transaktionen aus.
2. Jede Migration schreibt ihre Version in `schema_migrations` und `PRAGMA user_version`. Scheitert eine Migration, bleibt der Stand der letzten erfolgreichen Migration erhalten (z. B. Schema 14, wenn Migration 15 fehlschlägt).
3. Erst danach öffnet der Server den HTTP-Port.

**Wichtig:** Der erste Start muss manuell im Vordergrund laufen, ohne Supervisor und ohne automatischen Neustart. `bun run service`, systemd (`Restart=on-failure`), NSSM und Task Scheduler würden den Server nach einem Fehler sofort neu starten. Bei einem Fehler nach einer der ersten Migrationen (z. B. 14, 15 oder 16) entstehen dadurch weitere Sicherungen, und die automatische Aufbewahrung (fünf neueste) löscht nach wenigen Versuchen die ursprüngliche `v13-to-v27`-Sicherung. Deshalb zusätzlich die geprüfte Sicherung sofort extern kopieren.

- [ ] **Ersten Start manuell im Vordergrund ausführen** (im neuen Programmordner; `HOST`/`PORT` an die Einsatzdaten anpassen):
  ```bash
  TEC_DATA_DIR="$DATA" \
  TEC_BACKUP_PASSPHRASE_FILE="$PASSFILE" \
  TEC_VAULT_KEY="" \
  NODE_ENV="production" \
  HOST="127.0.0.1" PORT="8787" \
  bun run start
  ```
  Das Fenster geöffnet lassen und den Prozess nicht automatisch neu starten. Ein Supervisor oder Dienst startet erst in Abschnitt 6.1 nach erfolgreicher Prüfung.
- [ ] **Startprotokoll ansehen.** In `$DATA/logs/app.log` (bei Bedarf `tail -n 100 "$DATA/logs/app.log"`, Windows: Editor oder Admin → Diagnose) stehen:
  - `pre-migration backup created` mit `"from":13`, `"to":27`, `"key_included":true` und `"verification":"key-sidecar"`
  - vierzehnmal `schema migration applied` mit Version 14 bis 27
  - keine `[ERROR]`-Zeile zu Backup oder Migration
- [ ] **Pre-Migration-Sicherung auf der Platte prüfen:**
  ```bash
  ls -l "$DATA/backups/pre-migration"/pre-migration-v13-to-v27-*
  ```
  Es müssen drei Dateien mit gleichem Basisnamen existieren: `.sqlite`, `.key` und `.json`. Die `.json`-Datei prüfen: `"from_version": 13`, `"to_version": 27`, `"verified": true`, `"key_included": true`, `"error": null`. Die Dateien nicht löschen. Sie enthalten Datenbank und Schlüssel-Sidecar, aber **keine** Uploads, Signaturen oder Manifestdaten.
- [ ] **Pre-Migration-Sicherung sofort zusätzlich nach `$SICHERUNG` kopieren** (unabhängig von der automatischen Aufbewahrung im Datenverzeichnis):
  ```bash
  PRE=$(ls -t "$DATA/backups/pre-migration"/pre-migration-v13-to-v27-*.sqlite | head -n 1)
  PRE="${PRE%.sqlite}"
  mkdir -p "$SICHERUNG/pre-migration-$STAMP"
  cp -a "${PRE}.sqlite" "${PRE}.key" "${PRE}.json" "$SICHERUNG/pre-migration-$STAMP/"
  ```
  Wenn mehrere `v13-to-v27`-Sicherungen vorhanden sind, den Namen aus der eben geprüften JSON-Datei verwenden.
- [ ] **Startfehler einordnen.** Endet der manuelle Start mit Fehler oder bleibt er vor dem Healthcheck hängen, zuerst den Prozess mit `Strg+C` beenden (falls er noch läuft), Port prüfen und die Datenbank nur lesend abfragen:
  ```bash
  bun -e 'import { Database } from "bun:sqlite"; const db = new Database(process.argv[1], { readonly: true }); console.log(JSON.stringify(db.query("PRAGMA user_version").get())); db.close();' "$DATA/tecstation.sqlite"
  ```
  Zusätzlich das Log lesen (`pre-migration backup failed` oder `schema migration failed` mit Versionsnummer). Dann gezielt entscheiden:
  - `user_version` = 13: Die Datenbank ist unverändert. Das gilt bei einem Fehler der Pre-Migration-Sicherung, beim Abbruch der Migration 14 vor dem Commit und bei Startfehlern vor der Migration (z. B. Port belegt). Ursache beheben (Passphrase, Rechte, Speicherplatz, Port), Sicherung prüfen und erneut manuell starten. Kein Rückfall nötig; bei Unsicherheit Variante A oder B aus Abschnitt 7.
  - `user_version` = 14 bis 26 (Zwischenstand): Die Migration ist teilweise abgeschlossen. Die alte Programmversion kann auch diesen Zwischenstand nicht öffnen. Nicht weiter starten, sondern Variante A oder B aus Abschnitt 7 ausführen (die Sicherung nach `$SICHERUNG` kopieren, falls noch nicht geschehen).
  - `user_version` = 27: Die Migrationen sind abgeschlossen; der Fehler liegt danach (z. B. Port belegt oder Anmeldeproblem). Ursache beheben und erneut manuell starten. Es gibt keine neue Migration und keine neue Pre-Migration-Sicherung.

## 6. Prüfung nach dem Start (Go/No-Go)

Erst nach allen Pflichtprüfungen in 6.1 und den fachlichen Stichproben in 6.2 freigeben. Die Datenbank währenddessen nur lesend prüfen.

### 6.1 Technische Pflichtprüfungen

- [ ] **Healthcheck:** `curl -sS -i http://127.0.0.1:8787/healthz` liefert HTTP 200 mit `"ok":true`, `"status":"ok"`, `"database":"ok"` und der erwarteten neuen Versionsnummer. `curl -sS http://127.0.0.1:8787/api/health` liefert `"status":"ok"`, `"database":"ok"`. Falls ein Reverse-Proxy vorgeschaltet ist, auch die endgültige HTTPS-Adresse prüfen.
- [ ] **Datenbank unabhängig lesen und mit der Baseline vergleichen.** Diesen Befehl ausführen und die Ausgabe als `baseline-nachher-<STAMP>.json` aufbewahren:

```bash
bun -e '
import { Database } from "bun:sqlite";
const db = new Database(process.argv[1], { readonly: true });
const all = (sql, ...args) => db.query(sql).all(...args);
const tables = ["users","items","storages","rooms","loans","loan_items","tickets","print_jobs","printers","filaments","events","tasks","vault_entries"];
const counts = Object.fromEntries(tables.map((t) => [t, db.query(`SELECT count(*) AS c FROM "${t}"`).get().c]));
const result = {
  user_version: all("PRAGMA user_version")[0].user_version,
  integrity: all("PRAGMA integrity_check").map((r) => Object.values(r)[0]),
  foreign_key_violations: all("PRAGMA foreign_key_check").length,
  history: all("SELECT version, name FROM schema_migrations ORDER BY version"),
  views: all("SELECT name FROM sqlite_master WHERE type = ? AND name LIKE ? ORDER BY name", "view", "report_%").map((r) => r.name),
  new_indexes: all("SELECT name FROM sqlite_master WHERE type = ? AND name IN (?, ?, ?) ORDER BY name", "index", "idx_items_maintenance", "idx_loans_open_due", "idx_print_jobs_pickup").map((r) => r.name),
  report_counts: Object.fromEntries(["report_inventory_items","report_loans","report_tickets","report_print_jobs","report_rooms"].map((v) => [v, db.query(`SELECT count(*) AS c FROM "${v}"`).get().c])),
  counts
};
console.log(JSON.stringify(result, null, 2));
db.close();
' "$DATA/tecstation.sqlite" | tee "$SICHERUNG/baseline-nachher-$STAMP.json"
```

Erwartete Werte nach der Migration:

| Prüfung | Erwartung |
| --- | --- |
| `user_version` | `27` |
| `integrity` | `["ok"]` |
| `foreign_key_violations` | `0` (oder der dokumentierte Ausgangswert) |
| `history` | 27 Einträge, Versionen 1–27; neu: `14 feature-pack-maintenance-printing-ux`, `15 database-report-views`, `16 database-query-indexes`, `17 user-permission-preset`, `18 user-avatar-file`, `19 notification-read-state`, `20 password-min-length-8`, `21 device-requirements-room-number-role-permissions`, `22 teacher-task-page-opt-in`, `23 ticket-view-permission`, `24 multi-permission-presets`, `25 remove-stored-signatures`, `26 loan-self-service-recurring-series-and-maintenance`, `27 user-privacy-anonymized-at` |
| `views` | genau `report_inventory_items`, `report_loans`, `report_print_jobs`, `report_rooms`, `report_tickets` |
| `new_indexes` | `idx_items_maintenance`, `idx_loans_open_due`, `idx_print_jobs_pickup` sind vorhanden |
| `counts` | alle Kernzahlen identisch mit `baseline-vorher-<STAMP>.json` |
| `report_counts` | `report_inventory_items` = `counts.items`, `report_loans` = `counts.loans`, `report_tickets` = `counts.tickets`, `report_print_jobs` = `counts.print_jobs`, `report_rooms` = `counts.rooms` |

- [ ] **Admin → Diagnose öffnen und prüfen:**
  - Schema: `current: 27`, `latest: 27`, `pending: 0`; die Historie zeigt alle 27 Migrationen.
  - Letzte Pre-Migration-Sicherung: Pfad/Name `pre-migration-v13-to-v27-….sqlite`, `from_version: 13`, `to_version: 27`, `verified: true`, `key_included: true`.
  - Datenbank: `integrity_ok: true`, `foreign_key_violations: 0`, `orphan_records: 0` (oder unverändert zum vorher notierten Ausgangsstand).
  - Keine neuen Fehler in den letzten Logzeilen (`recent_errors`). Der Scheduler läuft.
- [ ] **Systemcheck öffnen:** keine roten Punkte. Schema-Version 27, Datenbank-Integrität grün, keine ausstehenden Migrationen, Backup-Passphrase grün. Gelbe Punkte prüfen und akzeptieren oder beheben; neue rote Punkte sind ein No-Go.
- [ ] **Auf den endgültigen Dienst umstellen:** Im Vordergrundfenster `Strg+C` drücken, warten bis der Prozess beendet ist, und prüfen, dass der Port frei ist. Danach den endgültigen Dienst/Supervisor (systemd, NSSM, Task Scheduler oder `bun run service`) mit denselben Umgebungsvariablen starten. Erneut prüfen: `/healthz` liefert HTTP 200 mit `"database":"ok"` und der neuen Version; Admin → Diagnose zeigt `current: 27`, `latest: 27`, `pending: 0`, dieselbe Pre-Migration-Sicherung und keine neue Sicherung; die Anmeldung funktioniert. Der Dienst bleibt jetzt dauerhaft aktiv und startet bei Absturz neu.
- [ ] **Neue vollständige Sicherung erstellen.** Unter **Admin → Diagnose** eine Sicherung auslösen und warten, bis die Wiederherstellungsprüfung grün ist. Danach prüfen, dass unter `$DATA/backups/` vier Teile mit gleichem Basisnamen liegen: `backup-….sqlite`, `backup-….key`, `backup-….manifest.json` und `backup-….files/`. Dateinamen notieren. Schlägt die Prüfung fehl, ist das ein No-Go; Passphrase, Schlüssel und Schreibrechte prüfen und die Sicherung wiederholen.
- [ ] **Dateibestand vergleichen:** Die Anzahl der Dateien in `uploads/` entspricht der notierten Zahl aus Abschnitt 3. (Die App kann durch Benutzung neue Dateien anlegen; direkt nach der Migration muss die Zahl gleich sein.) `signatures/` wird durch Migration 25 und die Aufräumroutine planmäßig geleert und nicht verglichen.

### 6.2 Fachliche Stichproben mit vorhandenen Daten

In der Produktion keine Testdatensätze anlegen und keine vorhandenen Datensätze ändern. Vorhandene Einträge öffnen, lesen und bei Bedarf herunterladen. Schreibende Funktionen werden in der Entwicklung geprüft; die Anmeldung selbst erzeugt bereits eine Sitzung und einen Protokolleintrag.

- [ ] **Anmeldung:** Anmeldung als Administrator mit Passwort funktioniert. Anmeldung mit einem zweiten Konto (z. B. Lehrkraft oder Ausleihteam) funktioniert. Abmelden funktioniert.
- [ ] **Zwei-Faktor-Anmeldung:** Mit einem Konto mit aktivem TOTP ist die 2FA-Anmeldung erfolgreich. Falls 2FA nicht genutzt wird, diesen Punkt mit „nicht vorhanden“ abhaken.
- [ ] **Passkey (falls verwendet):** Anmeldung per Passkey funktioniert unter der endgültigen Adresse. Bei neuer Adresse wurden die Passkeys vor der Freigabe neu eingerichtet.
- [ ] **Dashboard und Suche:** Dashboard lädt ohne Fehlermeldung; die globale Suche findet einen vorhandenen Geräte- oder Ticketnamen.
- [ ] **Inventar:** Geräteliste und ein vorhandenes Gerät öffnen; Foto/Bild wird angezeigt (falls vorhanden), Lagerort/Raum ist verknüpft, die neuen Wartungsfelder werden ohne Fehler dargestellt. Ein QR-Etikett wird angezeigt.
- [ ] **Ausleihe:** Liste und ein vorhandener Ausleihvorgang öffnen; Geräte, Frist und Zuständigkeit sind korrekt; vorhandene Zustandsfotos sind sichtbar (falls vorhanden). Die Ausleihübersicht zeigt keine unerwarteten Konflikte.
- [ ] **Tickets:** Liste und ein vorhandenes Ticket öffnen; Kommentare und ein vorhandener Anhang werden angezeigt.
- [ ] **3D-Druck:** Druckauftragsliste und ein vorhandener Auftrag öffnen; eine vorhandene Modelldatei lädt herunter; Drucker- und Filamentdaten werden angezeigt. Falls Drucker Heartbeats senden, kommen sie wieder an (Drucker nicht offline).
- [ ] **Räume und Netzwerk:** Raumliste, ein Raumdetail und die Überwachungsansicht laden (für die Überwachungsansicht die mitgelieferte Erweiterung **Netzwerkdiagnose** unter **Einstellungen → Erweiterungen** installieren; ohne sie zeigt `#/monitoring` den Installationshinweis); ein vorhandener Etagenplan wird angezeigt (falls vorhanden).
- [ ] **Veranstaltungen und Aufgaben:** Vorhandene Veranstaltungen und Aufgaben (falls vorhanden) öffnen ohne Fehler; Aufgabenprojekt und Board laden.
- [ ] **Hilfe und Wissensbasis:** Ein vorhandener Hilfeartikel öffnet sich (falls vorhanden).
- [ ] **Passwortmanager (falls Einträge vorhanden):** Die Erweiterung `password-manager` ist unter **Einstellungen → Erweiterungen** aktiv und die Seite **Passwörter** erscheint unter **Erweiterungen**. Ein Eintrag lässt sich mit Kontopasswort (und 2FA-Code, falls aktiv) anzeigen. Notizen sind erst nach dem Entsperren lesbar. Der Vorgang wird im Audit-Protokoll als `vault.revealed` geführt.
- [ ] **Browserkonsole:** In der Browser-Entwicklerkonsole (F12) erscheinen beim Laden der Hauptseiten keine roten Fehler. Offene alte Browser-Tabs einmal neu laden, damit die neue Oberfläche geladen wird.

### 6.3 Go/No-Go-Entscheidung

**Go**, wenn alle technischen Pflichtprüfungen erfüllt sind, alle fachlichen Stichproben funktionieren und keine neuen Fehler oder Warnungen auftreten. Abweichungen nur mit ausdrücklicher Freigabe der verantwortlichen Person akzeptieren und im Protokoll begründen.

**No-Go und Rückfall**, wenn einer dieser Punkte eintritt:

- `/healthz` liefert nicht innerhalb von 2–3 Minuten HTTP 200 mit `"database":"ok"`, oder der Prozess beendet sich mit Fehler.
- Migration oder Pre-Migration-Sicherung ist fehlgeschlagen; das Log enthält `schema migration failed` oder `pre-migration backup failed` (Einordnung nach Abschnitt 5, dann Rückfall nach Abschnitt 7).
- `integrity_check` ist nicht `ok`, `foreign_key_violations` sind neu aufgetreten oder Kernzahlen weichen unerklärlich von der Baseline ab.
- Die automatische Pre-Migration-Sicherung hat `"verified": false` oder `"key_included": false`.
- Kein Administrator kann sich anmelden, 2FA funktioniert für bestehende Konten nicht, oder der Passwortmanager kann bestehende Einträge nicht lesen.
- Zentrale Seiten oder vorhandene Upload-Dateien sind nicht nutzbar.
- Die neue vollständige Sicherung lässt sich nicht erstellen oder besteht die Wiederherstellungsprüfung nicht.

- [ ] **Entscheidung dokumentiert:** Go / No-Go (Zutreffendes eintragen).
- [ ] **Bei Go:** Freigabe durch die verantwortliche Person; Arbeitsplätze und Ausleihtheke wieder freigeben, Benutzer informieren. Die alte Programmversion und die Sicherungen bleiben bis zur endgültigen Abnahme aufbewahrt.

## 7. Rückfallweg

Ein Rückfall ist nur mit der **alten Programmversion (Schema 13)** und einer **Schema-13-Datenbank** möglich. Die neue Version hat kein automatisches Downgrade. Auch ein Zwischenstand zwischen Schema 14 und 26 ist für die alte Version unbrauchbar. Niemals versuchen, `PRAGMA user_version` oder `schema_migrations` manuell zu ändern, und niemals die alte Version auf einer Datenbank mit Schema 14 bis 26 starten.

> **Wichtig zum Restore-Werkzeug:** Ein `bun run restore` aus dem **neuen** Programmordner spielt ein Schema-13-Bundle im Staging ein und führt dort mit dem neuen Code sofort die Migrationen 14–27 aus. Die Datenbank wäre danach wieder Schema 27, und die alte Version würde den Start verweigern. Für den Rückfall auf die alte Version deshalb die kalte Verzeichniskopie verwenden (Variante A), das Restore-Werkzeug der **alten** Programmversion nutzen oder Variante B befolgen.

Merken Sie sich vor dem Rückfall: Alle Änderungen, die Benutzer nach dem Go-live in der neuen Version gespeichert haben (z. B. Tickets, Ausleihen, hochgeladene Dateien), fehlen in der kalten Sicherung und in der Pre-Migration-Sicherung. Wenn bereits produktiv gearbeitet wurde, verlieren diese Änderungen beim Rückfall. Entscheidung mit der verantwortlichen Person abstimmen und im Protokoll festhalten.

### Variante A: Vollständiger Rückfall auf die kalte Vollsicherung (Standard)

Diese Variante stellt Datenbank, Schlüssel, Uploads, Signaturen und Importe auf den Stand vor dem Wartungsfenster zurück und startet die alte Programmversion.

- [ ] **Neuen Dienst vollständig stoppen** (wie in Abschnitt 2) und prüfen, dass Port und Prozess frei sind. Kein Neustart durch Supervisor.
- [ ] **Fehlerstand aufbewahren.** Das aktuelle Datenverzeichnis vollständig kopieren, bevor es ersetzt wird:
  ```bash
  FEHLER="$SICHERUNG/ausfall-stand-$STAMP"   # getrennter Pfad
  cp -a "$DATA" "$FEHLER"
  ```
  Zusätzlich die Logdateien `$DATA/logs/app.log` und die Ausgabe der Prüfbefehle aufbewahren.
- [ ] **Altes Datenverzeichnis ersetzen.** Die Live-Dateien durch die kalte Sicherung ersetzen. Das aktuelle Verzeichnis wird beiseitegeschoben, nicht gelöscht:
  ```bash
  mv "$DATA" "${DATA}-neu-$STAMP"
  cp -a "$KALT" "$DATA"
  ```
  Windows-PowerShell (Variablen aus dem Setup in Abschnitt 0): `Rename-Item $data "$data-neu-$stamp"` und `Copy-Item -Recurse -Force $kalt $data`. Darauf achten, dass der Zielpfad exakt dem bisherigen `TEC_DATA_DIR` entspricht und der Ordner dem Dienstkonto gehört (ACL/Rechte prüfen).
- [ ] **Inhalt prüfen:** Im wiederhergestellten Datenverzeichnis liegen `tecstation.sqlite` (plus die damals vorhandenen `-wal`/`-shm` aus der Kopie), `vault.key`, `vault.keys/` (falls vorhanden), `uploads/`, `signatures/`, `imports/` und `backups/`.
- [ ] **Alte Programmversion startbereit machen.** Den vor dem Wartungsfenster gesicherten alten Programmordner an seinen ursprünglichen Platz zurücklegen oder direkt aus seinem Sicherungsordner starten. Der Startbefehl, die Umgebung (`TEC_DATA_DIR`, `HOST`, `PORT`, `NODE_ENV`, `TEC_BACKUP_PASSPHRASE_FILE`, `TEC_VAULT_KEY` leer) und der Dienstname müssen zur alten Version passen.
- [ ] **Alte Version starten und prüfen:**
  - `curl -sS -i http://127.0.0.1:8787/healthz` liefert HTTP 200 mit `"database":"ok"` und der alten Versionsnummer.
  - Die Leseprüfung aus Abschnitt 3 auf `"$DATA/tecstation.sqlite"` liefert `user_version: 13`, `integrity: ["ok"]`, keine `report_*`-Sichten und dieselben Kernzahlen wie die Baseline.
  - Anmeldung als Administrator, ein vorhandenes Gerät, eine vorhandene Ausleihe, ein Ticket und ein Passwort-Eintrag (mit 2FA-Code, falls aktiv) funktionieren.
  - Im Log stehen keine Fehler; der Scheduler und die Backups laufen wieder.
- [ ] **Alte Version für Benutzer freigeben** und die verlorenen Änderungen seit dem Go-live im Incident-Protokoll dokumentieren. Die neue Version erst wieder versuchen, wenn die Ursache behoben und die Migration erneut an einer Kopie geprüft wurde.

### Variante B: Notfall-Rückfall nur mit der automatischen Pre-Migration-Sicherung

Diese Variante ist für den Fall gedacht, dass der erste Start oder die Prüfung fehlschlägt, **bevor** produktiv mit der neuen Version gearbeitet wurde, und die kalte Sicherung gerade nicht erreichbar ist. Sie ersetzt nur Datenbank und Schlüssel. `uploads/`, `signatures/` und `imports/` bleiben im aktuellen Stand (Signaturen werden beim Start der neuen Version planmäßig geleert); die Migrationen ändern diese Dateien nicht. Wenn seit dem Start bereits Dateien geschrieben wurden oder die Sicherung nicht vollständig ist, Variante A verwenden.

Voraussetzungen: Die Datei `pre-migration-v13-to-v27-….sqlite` und die gleichnamige `.key`-Datei existieren, und die `.json`-Datei zeigt `"verified": true`, `"key_included": true`, `"from_version": 13`, `"to_version": 27`. Das gilt für die Sicherung im Datenverzeichnis (`$DATA/backups/pre-migration/`) oder für die sofort erstellte externe Kopie (`$SICHERUNG/pre-migration-$STAMP/`). Fehlt die `.key`-Datei oder ist `key_included` falsch, ist Variante B nicht zulässig.

- [ ] **Neuen Dienst vollständig stoppen** und prüfen, dass kein Prozess läuft.
- [ ] **Fehlerstand kopieren** (wie in Variante A): `cp -a "$DATA" "$SICHERUNG/ausfall-stand-$STAMP"` (mit dem `$SICHERUNG`-Pfad aus dem Setup; in einer neuen Shell zuerst das Setup wiederholen).
- [ ] **Namen der Pre-Migration-Sicherung ermitteln:**
  ```bash
  ls -lt "$DATA/backups/pre-migration"/pre-migration-v13-to-v27-* "$SICHERUNG"/pre-migration-$STAMP/pre-migration-v13-to-v27-* 2>/dev/null
  ```
  Die zusammengehörigen Dateien `.sqlite`, `.key` und `.json` mit demselben Basisnamen verwenden. Den vollständigen Pfad ohne Endung in die Variable `PRE` einsetzen (Beispiel unten; Datum, Uhrzeit und PID ersetzen; alternativ den Pfad in `$SICHERUNG/pre-migration-$STAMP/` verwenden):
  ```bash
  PRE="$DATA/backups/pre-migration/pre-migration-v13-to-v27-2026-12-18T10-15-00-12345"
  ```
- [ ] **WAL- und SHM-Dateien der fehlgeschlagenen Datenbank entfernen** und die Pre-Migration-Datenbank als Live-Datenbank einsetzen:
  ```bash
  rm -f "$DATA/tecstation.sqlite-wal" "$DATA/tecstation.sqlite-shm"
  cp "${PRE}.sqlite" "$DATA/tecstation.sqlite"
  ```
- [ ] **Passenden Schlüssel aus dem Sidecar wiederherstellen:**
  ```bash
  TEC_DATA_DIR="$DATA" \
  TEC_BACKUP_PASSPHRASE_FILE="$PASSFILE" \
  TEC_VAULT_KEY="" \
  bun run restore-key -- "${PRE}.key" --force
  ```
  Die Ausgabe muss `Vault-Key wiederhergestellt: …` und einen Fingerprint zeigen. Das Werkzeug kann aus einem Programmordner mit `tools/restore-vault-key.ts` gestartet werden (alte oder neue Kopie); es ändert nur die Schlüsseldatei. Die `.key`-Datei ist mit der Backup-Passphrase geschützt.
- [ ] **Alte Programmversion starten** (alter Programmordner, gleiche Umgebung wie vor dem Wartungsfenster). Die neue Version darf nicht auf der Schema-13-Datenbank weiterlaufen, sonst migriert sie erneut.
- [ ] **Rückfall prüfen:**
  - `/healthz` liefert HTTP 200 mit `"database":"ok"` und der alten Versionsnummer.
  - Die Leseprüfung aus Abschnitt 3 auf `"$DATA/tecstation.sqlite"` liefert `user_version: 13`, `integrity: ["ok"]` und die Kernzahlen der Baseline.
  - Anmeldung, ein vorhandenes Gerät, eine Ausleihe, ein Ticket sowie ein Passwort-Eintrag (mit 2FA) funktionieren.
- [ ] **Aufbewahren und dokumentieren:** Pre-Migration-Sicherung, Fehlerstand und Logs aufbewahren. Vor einem neuen Versuch die Ursache beheben und die Migration erneut an einer Kopie testen.

## 8. Nach dem Go-live (0 bis 5 Schultage)

- [ ] **Täglich prüfen:** `/healthz`, Systemcheck, Admin → Diagnose und `logs/app.log` auf neue Fehler, fehlgeschlagene Scheduler-Aufgaben oder Backups kontrollieren. Stichproben in Inventar, Ausleihe und Tickets durchführen.
- [ ] **Sicherungen kontrollieren:** Die automatischen Sicherungen laufen und die letzte Wiederherstellungsprüfung ist grün. Die neue vollständige Sicherung nach dem Go-live sowie die kalte und die Pre-Migration-Sicherung an einen getrennten, verschlüsselten Ort kopieren.
- [ ] **Zwischenstände aufräumen:** Den `restore-safety-…`-Ordner (falls vorhanden) sicher löschen. Den Fehlerstand aus einem Rückfall erst nach Abschluss des Incident-Berichts löschen.
- [ ] **Rückfallmaterial aufbewahren:** Kalte Vollsicherung, Pre-Migration-Sicherung, alte Programmversion und die Sicherung vor dem Wartungsfenster mindestens 5 fehlerfreie Schultage (oder länger nach Schulvorgabe) unverändert aufbewahren.
- [ ] **Abnahme dokumentieren:** Nach der Beobachtungszeit die Checkliste und das Protokoll ablegen. Erst dann die alten Rückfallmaterialien nach der schulischen Aufbewahrungsregel löschen. Die Backup-Passphrase bleibt dauerhaft im Passwortmanager und im Offline-Notfallpaket.

## 9. Abnahme und Unterschrift

| Prüfung | Ergebnis / Bemerkung |
| --- | --- |
| Kalte Vollsicherung erstellt und geprüft | |
| Trockenlauf an Kopie erfolgreich | |
| Migration 13 → 27 ohne Fehler | |
| Schema 27, Integrität und Kernzahlen geprüft | |
| Neue vollständige Sicherung verifiziert | |
| Fachliche Stichproben erfolgreich | |
| Abweichungen / Vorfälle | |
| Entscheidung | Go / No-Go / Rückfall (Variante A oder B) |

| Rolle | Name | Datum / Uhrzeit | Unterschrift oder Freigabe |
| --- | --- | --- | --- |
| Durchführung | | | |
| Freigabe Schulleitung / IT | | | |
| Abnahme nach Beobachtungszeit | | | |
