# TEC Station installieren – einfache Anleitung

Diese Anleitung beschreibt die Installation auf einem Windows-PC oder einem Linux-/Mac-Rechner. Du brauchst dafür keine Administratorrechte.

TEC Station ist eine lokale Schulsoftware. Alle Daten bleiben auf deinem Rechner. Es gibt kein Cloud-Konto und keine Anmeldung bei einem externen Dienst.

## Was du brauchst

- Einen Computer mit Windows 10/11, Linux oder macOS.
- Einmalig eine Internetverbindung für die Installation.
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

## Schritt 3: Ersteinrichtung im Browser

1. Öffne `http://127.0.0.1:8787`, falls die Seite noch nicht offen ist.
2. Gib den Schulnamen und deinen Namen ein.
3. Wähle die Zeitzone.
4. Lege das erste Administratorkonto an. Wähle einen Administrator-Benutzernamen und ein starkes Passwort. Gib das Passwort zweimal ein.
5. Optional: Setze den Haken bei **Demo-Schule für Tests installieren**. Damit kannst du alle Funktionen mit Beispieldaten ausprobieren.
6. Klicke auf **Installation erstellen**. Danach bist du automatisch als Administrator angemeldet.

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
- Der Installer prüft und baut das Programm erneut. Läuft TEC Station schon, erkennt er das. Er startet keinen zweiten Server und öffnet die Seite im Browser.
- Wenn du in Schritt 2 einen anderen Port oder Datenordner gewählt hast, gib diese Optionen bei jedem Start erneut an. Alternativ kannst du die Umgebungsvariablen `PORT` und `TEC_DATA_DIR` setzen. Beispiele stehen unten bei den Installer-Optionen.
- Deine Daten bleiben erhalten. Standardmäßig liegen sie im Ordner `data`. Mit `--data-dir` liegen sie in dem Ordner, den du gewählt hast.

Beispiel mit anderem Port:

```bash
bun run setup -- --port 8899
```

Öffne dann `http://127.0.0.1:8899`.

## Andere Geräte im Schulnetz

Standardmäßig läuft TEC Station nur auf dem einen Computer und ist nur über `http://127.0.0.1:8787` erreichbar.

Damit andere Computer im Schulnetz zugreifen können, brauchst du einen vorgeschalteten Webserver. Er stellt eine verschlüsselte Verbindung (HTTPS) her. Eine Beispielkonfiguration für Caddy und Hinweise für nginx stehen in [README.md](README.md) im Abschnitt **Production deployment**.

Öffne den Server nicht direkt mit `HOST=0.0.0.0` im Schulnetz. Nutze dafür einen verschlüsselten Zugang über einen vertrauenswürdigen Webserver.

## Optional: automatisch starten

Für den täglichen Betrieb soll TEC Station nach einem Neustart des Computers automatisch laufen. Richte TEC Station dafür als Dienst ein.

Beispiele für Linux und Windows stehen in [README.md](README.md) unter **Production deployment** und in [BETRIEB.md](BETRIEB.md) im Abschnitt **Updates und Rollback**.

## Optional: Bedienplatz mit eigenem Fenster

Auf einem Ausgabe- oder Bedienplatz kannst du TEC Station in einem eigenen App-Fenster öffnen:

```bash
bun run desktop
```

Dafür muss Chrome oder Edge installiert sein. Weitere Varianten stehen in [README.md](README.md) unter **Desktop lending station**.

## Optional: Erweiterungen hinzufügen

1. Melde dich als Administrator an.
2. Öffne **Admin → Erweiterungen**.
3. Wähle eine Plugin-ZIP-Datei aus. Der Upload startet automatisch.
4. Die Erweiterung wird automatisch geprüft und sofort aktiviert. Ein Neustart ist nicht nötig.

Du kannst eine ZIP-Datei auch direkt in den Ordner `plugins` im Datenordner legen. Standardmäßig ist das `data/plugins`. Bei einem eigenen Datenordner liegt der Plugin-Ordner in diesem Datenordner. TEC Station erkennt die Datei automatisch.

Das Paketformat und die Regeln für Erweiterungen stehen in [README.md](README.md) unter **Plugins (extensions)** und in [BETRIEB.md](BETRIEB.md) im Abschnitt **Erweiterungen (Plugins)**. Die Plugin-API und alle HTTP-Endpunkte stehen in [API.md](API.md).

## Wichtig für den Dauerbetrieb

- Sichere deine Daten regelmäßig. Eine vollständige Sicherung besteht aus mehreren Teilen. Die Anleitung steht in [BETRIEB.md](BETRIEB.md) unter **Sicherung (Backup)**.
- Für Sicherungen, die auch den Passwort-Tresor enthalten, brauchst du eine Backup-Passphrase. Das ist ein langes geheimes Passwort. Lege es vor dem ersten Start fest und bewahre es sicher auf. Wie du es setzt, steht in [BETRIEB.md](BETRIEB.md) unter **Produktivstart und Go-Live-Migration**.
- Nutze immer nur einen TEC-Station-Prozess pro Datenordner.
- Bewahre deine Plugin-ZIP-Dateien zusätzlich auf. Sicherungen enthalten die Erweiterungsdaten, aber nicht den Erweiterungscode.
- Weitere Hinweise zu Produktion, Sicherheit und Wiederherstellung stehen in [README.md](README.md), [BETRIEB.md](BETRIEB.md), [DATENBANK.md](DATENBANK.md) und [API.md](API.md). Die konkrete Checkliste für die Umstellung der Live-Datenbank von Schema 13 auf 16 steht in [GO-LIVE-CHECKLISTE.md](GO-LIVE-CHECKLISTE.md).

## Wenn etwas nicht klappt

| Problem | Lösung |
| --- | --- |
| „Bun 1.2 oder neuer wurde nicht gefunden“ | Installiere Bun aus Schritt 1 neu. Schließe danach das Fenster und öffne es erneut. |
| Port 8787 (die Nummer in der Adresse) ist belegt | Starte mit einem anderen Port, zum Beispiel `bun run setup -- --port 8899`. Öffne dann `http://127.0.0.1:8899`. |
| Der Browser öffnet sich nicht | Öffne `http://127.0.0.1:8787` von Hand. |
| „Dieser Ordner ist keine TEC-Station-Installation“ | Starte den Installer direkt im TEC-Station-Ordner. |
| Der Installer meldet Administratorrechte | Öffne `install.cmd` mit einem normalen Doppelklick, nicht über **Als Administrator ausführen**. Starte den Installer auf Linux oder macOS nicht mit `sudo`. |
| Die Zugriffsrechte des Datenordners lassen sich nicht setzen | Lege den TEC-Station-Ordner auf einer lokalen Festplatte ab. Nutze kein FAT- oder exFAT-Laufwerk. |
| Die Seite lädt nicht | Prüfe, ob das Installer-Fenster noch offen ist. Sieh auch in `data/logs/app.log` nach. |

## Weitere Optionen für den Installer

```bash
bun run setup -- --no-start          # nur installieren und bauen
bun run setup -- --no-open           # Server starten, Browser nicht öffnen
bun run setup -- --port 8899         # anderen Port verwenden
bun run setup -- --data-dir D:\TEC   # anderen Datenordner verwenden (Beispiel Windows)
bun run setup -- --help              # alle Optionen anzeigen
```

Wenn du `--port` oder `--data-dir` verwendest, gib die gleiche Option bei jedem weiteren Start erneut an. Sonst nutzt TEC Station wieder Port `8787` und den Ordner `data`.

Für eine vollständige Liste der Einstellungen und Befehle siehe [README.md](README.md).
