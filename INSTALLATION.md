# TEC Station installieren – einfache Anleitung

Diese Anleitung beschreibt die Installation auf einem Windows-PC oder einem Linux-/Mac-Rechner. Du brauchst dafür keine Administratorrechte.

TEC Station ist eine lokale Schulsoftware. Alle Daten bleiben auf deinem Rechner. Es gibt kein Cloud-Konto und keine Anmeldung bei einem externen Dienst.

## Was du brauchst

- Einen Computer mit Windows 10/11, Linux oder macOS.
- Eine Internetverbindung für jede Installation. Der Installer lädt jedes Mal die neueste Version von GitHub.
- Google Chrome, Microsoft Edge oder einen anderen modernen Browser.
- Den entpackten TEC-Station-Ordner.
- Etwas freien Speicherplatz für Programm und Daten.

## Schritt 1: Bun installieren

TEC Station nutzt **Bun**. Bun ist die Laufzeitumgebung, die den Server und die Web-App startet.

### Windows

1. Öffne das Startmenü, tippe **PowerShell** und öffne die App mit einem normalen Klick.
2. Füge diesen Befehl ein und drücke die Eingabetaste:

   ```powershell
   powershell -c "irm bun.sh/install.ps1 | iex"
   ```

3. Warte, bis die Installation fertig ist.
4. Schließe das Fenster und öffne ein neues PowerShell-Fenster.
5. Prüfe die Version mit:

   ```powershell
   bun --version
   ```

Die Anzeige muss mit **1.2** oder höher beginnen.

### Linux oder macOS

1. Öffne ein Terminal.
2. Füge diesen Befehl ein und drücke die Eingabetaste:

   ```bash
   curl -fsSL https://bun.sh/install | bash
   ```

3. Schließe das Terminal und öffne ein neues Terminal.
4. Prüfe die Version mit:

   ```bash
   bun --version
   ```

Die Anzeige muss mit **1.2** oder höher beginnen.

## Schritt 2: TEC Station installieren und starten

Der Installer lädt vor jedem Start die neueste Programmversion von GitHub (`github.com/Gewinnernoah/tecstation`, Zweig `main`) und ersetzt damit die Programmdateien im Ordner. Deine Daten im Datenordner bleiben erhalten. Mit `--skip-update` überspringst du die Aktualisierung und verwendest die lokalen Dateien. Läuft TEC Station auf dem gewählten Port schon, verändert der Installer keine Programmdateien und öffnet nur die Seite im Browser. Stoppe TEC Station zuerst, wenn du aktualisieren willst.

### Windows

1. Öffne den TEC-Station-Ordner im Datei-Explorer.
2. Doppelklicke auf **`install.cmd`**.
3. Ein schwarzes Fenster öffnet sich. Der Installer erledigt alles Weitere:
   - Er prüft Bun.
   - Er lädt die Abhängigkeiten.
   - Er baut Server und Web-App.
   - Er legt den Datenordner `data` an.
   - Er startet TEC Station auf `http://127.0.0.1:8787`.
4. Der Browser öffnet sich normalerweise automatisch. Sonst öffne diese Adresse von Hand.

Lass das schwarze Fenster offen, solange du TEC Station benutzt. Schließe das Fenster oder drücke **Strg+C**, um TEC Station zu stoppen.

Wichtig: Starte `install.cmd` **nicht** über **Als Administrator ausführen**. Der Installer legt die Daten extra unter deinem normalen Benutzerkonto ab.

### Linux oder macOS

1. Öffne ein Terminal im TEC-Station-Ordner.
2. Starte den Installer:

   ```bash
   ./install.sh
   ```

3. Falls die Datei nicht ausführbar ist, führe zuerst diesen Befehl aus:

   ```bash
   chmod +x install.sh
   ./install.sh
   ```

   Alternativ geht immer:

   ```bash
   bun run setup
   ```

4. Öffne im Browser `http://127.0.0.1:8787`, falls sich der Browser nicht von selbst öffnet.

Beende TEC Station mit **Strg+C** im Terminal.

Die erste Installation dauert einige Minuten. Der Installer braucht keine Administratorrechte und fragt nicht nach einem Passwort. Das Administrator-Passwort legst du später im Browser fest.

## Teststart auf Windows 11 (PowerShell)

Du möchtest TEC Station nur ausprobieren und deine vorhandenen Daten nicht anfassen? Dann starte den Server mit einem eigenen Test-Datenordner. Deine vorhandenen Daten bleiben dabei unberührt.

Beide Varianten laden die neueste Version von GitHub und nutzen einen eigenen Test-Datenordner.

### Variante A: Installer mit Test-Datenordner verwenden

1. Öffne den TEC-Station-Ordner im Datei-Explorer.
2. Klicke in die Adressleiste, tippe `powershell` und drücke die Eingabetaste.
3. Setze eine Backup-Passphrase mit mindestens 12 Zeichen. Sie schützt den Schlüssel in den automatischen Sicherungen. Für einen Test reicht ein eigenes Test-Passwort; notiere es, falls du eine Sicherung wiederherstellen willst:

   ```powershell
   $env:TEC_BACKUP_PASSPHRASE = "TEC-Test-Passphrase-2026"
   ```

   Ohne Passphrase erstellt der Scheduler Sicherungen ohne Schlüssel. Die Seite **Systemcheck** warnt dann, und die Sicherungen sind nicht vollständig wiederherstellbar.
4. Starte den Installer mit einem eigenen Test-Datenordner und dem Port `8899`:

   ```powershell
   .\install.cmd --data-dir "$env:TEMP\tecstation-test" --port 8899
   ```

5. Der Installer lädt die neueste Version von GitHub, installiert alles, startet den Server und öffnet `http://127.0.0.1:8899` im Browser.
6. Schließe das Fenster oder drücke **Strg+C**, um den Server zu stoppen.

### Variante B: Von Hand in PowerShell starten

1. Öffne den TEC-Station-Ordner im Datei-Explorer.
2. Klicke in die Adressleiste, tippe `powershell` und drücke die Eingabetaste. Das PowerShell-Fenster öffnet sich direkt in diesem Ordner. Alternativ öffnest du **PowerShell** über das Startmenü und wechselst selbst in den Ordner, zum Beispiel:

   ```powershell
   cd "C:\Users\DeinName\tecstation"
   ```

3. Setze eine Backup-Passphrase mit mindestens 12 Zeichen, zum Beispiel:

   ```powershell
   $env:TEC_BACKUP_PASSPHRASE = "TEC-Test-Passphrase-2026"
   ```

4. Lade die neueste Version von GitHub und installiere die Abhängigkeiten:

   ```powershell
   .\install.cmd --no-start --data-dir "$env:TEMP\tecstation-test" --port 8899
   ```

5. Setze Test-Datenordner und Port im aktuellen Fenster:

   ```powershell
   $env:TEC_DATA_DIR = "$env:TEMP\tecstation-test"
   $env:PORT = "8899"
   ```

6. Starte den Server von Hand:

   ```powershell
   bun run start
   ```

7. Öffne im Browser `http://127.0.0.1:8899`. Beim ersten Start erscheint die Einrichtung. Setze den Haken bei **Demo-Schule für Tests installieren**, um alle Funktionen mit Beispieldaten zu sehen.
8. Prüfe, ob der Server läuft: `http://127.0.0.1:8899/healthz` zeigt `{"ok":true,...}`.
9. Stoppe den Server mit **Strg+C** im PowerShell-Fenster.

Hinweise:

- Der Port `8899` ist absichtlich nicht der Standardport `8787`. Läuft TEC Station schon auf `8787`, gibt es so keinen Konflikt. Ist auch `8899` belegt, wähle einen anderen freien Port. Setze ihn dann bei `$env:PORT` und in der Browser-Adresse ein. Bei Variante A gibst du den Port hinter `--port` an.
- Die Variablen `$env:PORT`, `$env:TEC_DATA_DIR` und `$env:TEC_BACKUP_PASSPHRASE` gelten nur in diesem PowerShell-Fenster. In einem neuen Fenster startet TEC Station wieder mit Port `8787`, dem Ordner `data` und ohne Backup-Passphrase. Setze die Passphrase dort erneut, wenn die Sicherungen vollständig wiederherstellbar sein sollen.
- Für einen frischen Test: Server stoppen, den Testordner löschen und neu starten:

  ```powershell
  Remove-Item -Recurse -Force "$env:TEMP\tecstation-test"
  ```

- Ohne Internet oder bewusst mit den lokalen Dateien: hänge in Variante A oder B beim Installer `--skip-update` an, zum Beispiel `.\install.cmd --skip-update --data-dir "$env:TEMP\tecstation-test" --port 8899`.
- Für die Entwicklung mit automatischem Neustart bei Code-Änderungen: `bun run dev`.
- Wenn PowerShell `bun` nicht findet, schließe das Fenster, öffne ein neues und versuche es erneut. Notfalls starte direkt mit `& "$env:USERPROFILE\.bun\bin\bun.exe" run start`.
- In PowerShell gilt die Schreibweise `$env:PORT = "8787"`. Die Schreibweise `PORT=8787 bun run start` funktioniert nur in Bash (Linux, macOS, Git Bash).

## Schritt 3: Ersteinrichtung im Browser

1. Öffne `http://127.0.0.1:8787`, falls die Seite noch nicht offen ist.
2. Gib den Schulnamen und deinen Namen ein.
3. Wähle die Zeitzone.
4. Lege das erste Administratorkonto an. Wähle einen Administrator-Benutzernamen und ein starkes Passwort. Gib das Passwort zweimal ein.
5. Im Abschnitt **Weitere Einstellungen** kannst du fast alle Grundeinstellungen prüfen und anpassen. Alle Bereiche sind mit Standardwerten vorbelegt:
   - **Schule & Kontakt:** Kurzname, Adresse, Ort, Website, Kontakt-E-Mail und Ausleihschalter
   - **Erscheinungsbild:** Akzentfarben und Titel der Monitoring-Wand
   - **Sicherheit & Anmeldung:** Sitzungen, Passwortregeln, Sperren und 2FA-Pflicht
   - **Stundenplan:** Schultage, Schulbeginn/-ende, Abholung in Pausen und Kulanzzeit
   - **Ausleihe:** Genehmigung, Grenzen, Dauer, Unterschriften und Stornierung
   - **Monitoring & Netzwerk:** Messintervall und Warn-/Kritischschwellen
   - **3D-Druck:** Dateiendungen, Größenlimits und Voreinstellungen
   - **Inventar & Etiketten:** Etikettenvorlage und Dubletten-Erkennung
   - **Aufbewahrung:** Fristen für verwaiste Uploads, Importdateien und gelesene Hinweise
   - **Benachrichtigungen:** Erinnerungen, Webhook und SMTP-Einstellungen
   - **Tickets & SLAs:** Antwort- und Lösungszeiten je Priorität sowie Eskalation
   Klicke auf einen Bereich, um ihn zu öffnen, oder auf **Alle aufklappen**. Nicht geänderte Werte werden mit den Standardwerten gespeichert. Die gewählte Passwort-Mindestlänge (8–64 Zeichen, Standard 8) gilt auch für dein Administratorkonto. Die Passwortanmeldung bleibt während der Einrichtung aktiv; bei verpflichtender 2FA muss die Einrichtungsfrist mindestens 1 Tag betragen. Beides lässt sich später in der Verwaltung ändern.
6. Nicht im Assistenten enthalten sind Logo-Upload, Stundenplan-Perioden und -Voreinstellungen, Monitoring-Messziele und Gebäudepläne. Sie bleiben zunächst auf den Standardwerten und lassen sich später in der Verwaltung bzw. per CLI ändern. Alle Befehle stehen in [API.md](API.md) Abschnitt 14.
7. Optional: Setze den Haken bei **Demo-Schule für Tests installieren**. Damit kannst du alle Funktionen mit Beispieldaten ausprobieren.
8. Klicke auf **Installation erstellen**. Danach bist du automatisch als Administrator angemeldet.

Dein Administratorkonto ist das Konto, das du gerade angelegt hast.

Wenn du Demo-Daten installiert hast, gibt es zusätzlich diese Testkonten:

| Rolle | Benutzername | Passwort |
| --- | --- | --- |
| Ausleihe | `f.klein` | `TecStation2026!` |
| Lehrkraft | `m.schneider` | `TecStation2026!` |

Ändere diese Passwörter nach dem Ausprobieren. Die Demo-Daten kannst du später unter **Admin → Diagnose** wieder entfernen.

## Schritt 4: TEC Station erneut starten

- **Windows:** Doppelklicke erneut auf `install.cmd`.
- **Linux oder macOS:** Öffne ein Terminal im TEC-Station-Ordner und starte `./install.sh` oder `bun run setup`.
- Der Installer lädt erneut die neueste Version von GitHub und baut das Programm. Läuft TEC Station auf dem Port schon, verändert er keine Programmdateien, startet keinen zweiten Server und öffnet die Seite im Browser. Zum Aktualisieren TEC Station zuerst stoppen.
- Wenn du in Schritt 2 einen anderen Port oder Datenordner gewählt hast, gib diese Optionen bei jedem Start erneut an. Alternativ kannst du die Umgebungsvariablen `PORT` und `TEC_DATA_DIR` setzen. Beispiele stehen unten bei den Installer-Optionen.
- Deine Daten bleiben erhalten. Standardmäßig liegen sie im Ordner `data`. Mit `--data-dir` liegen sie in dem Ordner, den du gewählt hast.

Beispiel mit anderem Port:

```bash
bun run setup -- --port 8899
```

Öffne dann `http://127.0.0.1:8899`.

## Andere Geräte im Schulnetz

Standardmäßig läuft TEC Station nur auf dem einen Computer und ist nur über `http://127.0.0.1:8787` erreichbar.

Damit andere Computer im Schulnetz zugreifen können, brauchst du einen vorgeschalteten Webserver. Er stellt eine verschlüsselte Verbindung (HTTPS) her. Eine Beispielkonfiguration für Caddy und Hinweise für nginx stehen in [README.md](README.md) im Abschnitt **Produktivbetrieb**.

Öffne den Server nicht direkt mit `HOST=0.0.0.0` im Schulnetz. Nutze dafür einen verschlüsselten Zugang über einen vertrauenswürdigen Webserver.

## Optional: automatisch starten

Für den täglichen Betrieb soll TEC Station nach einem Neustart des Computers automatisch laufen. Richte TEC Station dafür als Dienst ein.

Beispiele für Linux und Windows stehen in [README.md](README.md) unter **Produktivbetrieb** und in [BETRIEB.md](BETRIEB.md) im Abschnitt **Updates und Rollback**.

## Optional: Bedienplatz mit eigenem Fenster

Auf einem Ausgabe- oder Bedienplatz kannst du TEC Station in einem eigenen App-Fenster öffnen:

```bash
bun run desktop
```

Dafür muss Chrome oder Edge installiert sein. Weitere Varianten stehen in [README.md](README.md) unter **Desktop lending station**.

## Optional: Erweiterungen hinzufügen

1. Melde dich als Administrator an.
2. Öffne **Admin → Einstellungen → Erweiterungen**.
3. Gib den GitHub-Link des Repositories oder Releases ein, zum Beispiel `https://github.com/Gewinnernoah/tecstation-plugin-3d-print`, und wähle **Installieren**.
4. Der Server liest das neueste Release (oder das angegebene Release), prüft die ZIP-Datei und aktiviert die Erweiterung sofort. Ein Neustart ist nicht nötig. Auf jeder Karte aktiver Erweiterungen findest du **Doku (GitHub)** bzw. **Doku** und den Repository-Link.

Eine neue Erweiterung ist standardmäßig nur für Administratoren sichtbar. Wenn weitere Konten sie nutzen dürfen, vergib ihre eigene Berechtigung `plugin.<id>.use` unter **Benutzer & Berechtigungen** in der Gruppe **Erweiterungen** – direkt beim Benutzer oder über eine Berechtigungsgruppe.

Im Panel kannst du Erweiterungen per GitHub-Link installieren, automatisch oder manuell aktualisieren, entfernen und die Liste abgelehnter Pakete leeren. Einen Browser-ZIP-Upload gibt es nicht mehr. Für eine lokale Installation auf dem Server (nur bei gestopptem Server) gibt es die CLI `bun run plugins -- install <GitHub-Link>`; im Serverbetrieb kann eine ZIP-Datei auch im Plugin-Ordner `plugins` des Datenordners abgelegt werden. Die Oberfläche zeigt keinen Ordnerpfad an.

Das Paketformat und die Regeln für Erweiterungen stehen in [README.md](README.md) unter **Plugins (extensions)** und in [BETRIEB.md](BETRIEB.md) im Abschnitt **Erweiterungen (Plugins)**. Die Plugin-API und alle HTTP-Endpunkte stehen in [API.md](API.md).

## Wichtig für den Dauerbetrieb

- Sichere deine Daten regelmäßig. Eine vollständige Sicherung besteht aus mehreren Teilen. Die Anleitung steht in [BETRIEB.md](BETRIEB.md) unter **Sicherung (Backup)**.
- Für Sicherungen, die auch den Passwort-Tresor enthalten, brauchst du eine Backup-Passphrase. Das ist ein langes geheimes Passwort. Lege es vor dem ersten Start fest und bewahre es sicher auf. Wie du es setzt, steht in [BETRIEB.md](BETRIEB.md) unter **Produktivstart und Go-Live-Migration**.
- Nutze immer nur einen TEC-Station-Prozess pro Datenordner.
- Bewahre die GitHub-Links (und bei Bedarf die Release-ZIP-Dateien) deiner Erweiterungen zusätzlich auf. Sicherungen enthalten die Erweiterungsdaten und den Code der installierten Erweiterungen; ein Restore stellt sie ohne erneuten Download wieder her.
- Weitere Hinweise zu Produktion, Sicherheit und Wiederherstellung stehen in [README.md](README.md), [BETRIEB.md](BETRIEB.md), [DATENBANK.md](DATENBANK.md) und [API.md](API.md). Die konkrete Checkliste für die Umstellung der Live-Datenbank von Schema 13 auf 27 steht in [GO-LIVE-CHECKLISTE.md](GO-LIVE-CHECKLISTE.md).

## Wenn etwas nicht klappt

| Problem | Lösung |
| --- | --- |
| „Bun 1.2 oder neuer wurde nicht gefunden“ | Installiere Bun aus Schritt 1 neu. Schließe danach das Fenster und öffne es erneut. |
| PowerShell findet `bun` nicht | Schließe das PowerShell-Fenster, öffne ein neues und prüfe `bun --version`. Notfalls `& "$env:USERPROFILE\.bun\bin\bun.exe" run start` verwenden. |
| GitHub ist nicht erreichbar | Internetverbindung prüfen und den Installer erneut starten. Ohne Aktualisierung `--skip-update` anhängen, zum Beispiel `bun run setup -- --skip-update`. |
| Meldung „Key-Sidecar fehlt“ oder „Sicherung konnte nicht verifiziert werden“ | `TEC_BACKUP_PASSPHRASE` (mindestens 12 Zeichen) im PowerShell-Fenster setzen und TEC Station neu starten. Eine neue Sicherung wird dann automatisch erstellt. Alternativ unter **Admin → Diagnose** eine Sicherung auslösen. |
| Port 8787 (die Nummer in der Adresse) ist belegt | Starte mit einem anderen Port, zum Beispiel `bun run setup -- --port 8899`. In PowerShell geht auch `$env:PORT = "8899"` und danach `bun run start`. Öffne dann `http://127.0.0.1:8899`. |
| Der Browser öffnet sich nicht | Öffne `http://127.0.0.1:8787` von Hand. |
| „Dieser Ordner ist keine TEC-Station-Installation“ | Starte den Installer direkt im TEC-Station-Ordner. |
| Der Installer meldet Administratorrechte | Öffne `install.cmd` mit einem normalen Doppelklick, nicht über **Als Administrator ausführen**. Starte den Installer auf Linux oder macOS nicht mit `sudo`. |
| Die Zugriffsrechte des Datenordners lassen sich nicht setzen | Lege den TEC-Station-Ordner auf einer lokalen Festplatte ab. Nutze kein FAT- oder exFAT-Laufwerk. |
| Die Seite lädt nicht | Prüfe, ob das Installer-Fenster noch offen ist. Sieh auch in `data/logs/app.log` nach. |

## Weitere Optionen für den Installer

```bash
bun run setup -- --no-start          # nur installieren und bauen
bun run setup -- --no-open           # Server starten, Browser nicht öffnen
bun run setup -- --skip-update       # lokale Dateien verwenden, nicht von GitHub laden
bun run setup -- --port 8899         # anderen Port verwenden
bun run setup -- --data-dir D:\TEC   # anderen Datenordner verwenden (Beispiel Windows)
bun run setup -- --help              # alle Optionen anzeigen
```

Wenn du `--port` oder `--data-dir` verwendest, gib die gleiche Option bei jedem weiteren Start erneut an. Sonst nutzt TEC Station wieder Port `8787` und den Ordner `data`.

Für eine vollständige Liste der Einstellungen und Befehle siehe [README.md](README.md).
