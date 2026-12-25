# TEC Station

Inventar, Ausleihe, 3D-Druck, technischer Support und Gebäudenetzwerk-Überwachung für Schulen in einer lokal betriebenen Anwendung.

TEC Station läuft auf einem einzelnen Computer im Schulnetz. Die Daten bleiben in einer lokalen SQLite-Datenbank; es gibt kein Cloud-Konto, keinen externen KI-Dienst und keine Telemetrie. Der Browser-Client ist eine abhängigkeitsfreie ES-Modul-Anwendung, die vom selben Bun-Prozess ausgeliefert wird.

## Voraussetzungen

- [Bun](https://bun.sh) 1.2 oder neuer
- Google Chrome oder Microsoft Edge für das Desktop-Fenster der Ausleihstation (für das Webportal genügt ein moderner Browser)
- Optional: USB-Barcodescanner (Tastatur-Wedge), NFC-Desktop-Lesegerät (Tastatur-Wedge), Windows Hello / Touch ID für die Fingerabdruck-Anmeldung

## Installer (empfohlen)

Eine einfache deutsche Schritt-für-Schritt-Anleitung steht in [INSTALLATION.md](INSTALLATION.md). Die konkrete deutsche Go-live-Checkliste für die Migration der Live-Datenbank von Schema 13 auf 27 (Sicherung, Prüfung nach dem Start und Rückfallweg) steht in [GO-LIVE-CHECKLISTE.md](GO-LIVE-CHECKLISTE.md). Die vollständige deutsche API-Referenz (alle HTTP-Endpunkte, Berechtigungen, WebSocket, Drucker-Heartbeat und Plugin-API) steht in [API.md](API.md).

Windows: `install.cmd` doppelklicken. Linux/macOS: `./install.sh` ausführen.

Jeder Lauf des Installers (auch Testinstallationen mit einem eigenen Datenverzeichnis) lädt zuerst die neuesten Programmdateien von GitHub `main` (`https://github.com/Gewinnernoah/tecstation/archive/refs/heads/main.tar.gz`) herunter und ersetzt die verwalteten App-Dateien, bevor Abhängigkeiten installiert und gebaut werden. Lokale Daten, `.git`, `node_modules`, `.build` und das gewählte Datenverzeichnis bleiben unberührt. Mit `--skip-update` werden die lokalen Dateien ohne Download von GitHub installiert; ist GitHub nicht erreichbar, bricht der Installer mit einer klaren Meldung ab, statt still eine ältere lokale Kopie zu verwenden. Antwortet TEC Station bereits auf dem gewählten Port, lässt der Installer die App-Dateien unverändert und öffnet nur die Seite; vor einem Update den Server stoppen. Für Testaufbauten oder Spiegel kann `TEC_INSTALL_SOURCE_URL` auf ein anderes HTTPS-Archiv mit gleichem Aufbau zeigen. Schlägt `bun install`, der Build oder der Serverstart nach dem Austausch fehl, werden die bisherigen verwalteten App-Dateien aus dem temporären Schnappschuss wiederhergestellt. Dieser Installer-Download nutzt HTTPS vom festen GitHub-Repository und ist nicht signiert wie `bun run update`; automatische Updates für laufende Dienste benötigen weiterhin die signierten Releases.

Der Installer läuft ohne Administratorrechte und fragt nicht nach Zugangsdaten. Er prüft Bun 1.2+, installiert die Abhängigkeiten aus `bun.lock` mit `--frozen-lockfile --ignore-scripts`, baut Server und Web-Client, legt das Datenverzeichnis mit Zugriff nur für das lokale Konto an (unter Windows zusätzlich SYSTEM und Administratoren) und startet TEC Station auf `127.0.0.1`. Die Ersteinrichtung für Schulname und Administrator öffnet sich im Browser; das Administratorkennwort wird dort eingegeben, nie im Terminal oder in einem Skript.

```bash
bun run setup                       # installieren, bauen und starten
bun run setup -- --no-start         # nur installieren und bauen
bun run setup -- --skip-update      # lokale Dateien ohne Download von GitHub verwenden
bun run setup -- --port 8899        # anderen lokalen Port verwenden
bun run setup -- --data-dir D:\TEC  # Daten auf einem anderen Laufwerk speichern
```

Der Installer öffnet keinen Port über Loopback hinaus, installiert keinen Dienst und keinen Autostart-Eintrag und ändert keine Firewall-Regeln. Unter Windows gibt er `data` eine explizite ACL für das aktuelle Konto, SYSTEM und Administratoren; unter Linux/macOS wird das Verzeichnis auf Modus `700` gesetzt. Als normaler Benutzer ausführen, der TEC Station später betreibt; der Installer verweigert eine erhöhte Shell, damit das Datenverzeichnis nicht einem Administratorkonto gehört. `--allow-elevated` nur für eine bewusste Dienstinstallation verwenden.

## Manueller Schnellstart

```bash
bun install
bun run start
```

`bun run start` und `bun run dev` verwenden die lokalen Dateien und kontaktieren GitHub nicht. Der Server lauscht standardmäßig auf `http://127.0.0.1:8787`. Für einen anderen Port oder ein eigenes Test-Datenverzeichnis die Umgebungsvariablen vor dem Start setzen. Die einfache deutsche Anleitung für Windows 11 steht in [INSTALLATION.md](INSTALLATION.md) unter **Teststart auf Windows 11 (PowerShell)**.

```powershell
# Windows PowerShell
$env:PORT = "8899"
$env:TEC_DATA_DIR = "$env:TEMP\tecstation-test"
bun run start
```

```bash
# Linux und macOS
PORT=8899 TEC_DATA_DIR="$HOME/tecstation-test" bun run start
```

<http://127.0.0.1:8787> öffnen (oder den gewählten Port). Beim ersten Start fragt die Einrichtung nach Schulname, Zeitzone und dem ersten Administratorkonto. Die Einrichtung kann eine realistische Demo-Schule installieren (Geräte, Räume, Ausleihen, Tickets, Druckaufträge, Netzwerkmesswerte), damit alle Funktionen sofort ausprobiert werden können.

Standard-Demokonten, wenn der Demodatensatz installiert ist (der Administrator ist das in der Einrichtung erstellte Konto):

| Rolle | Benutzername | Passwort |
| --- | --- | --- |
| Ausleihteam | `f.klein` | `TecStation2026!` |
| Lehrkraft | `m.schneider` | `TecStation2026!` |

Diese Passwörter nach der Installation ändern. Die Demodaten können unter **Admin → Diagnose** entfernt werden, ohne das Administratorkonto zu berühren. Die 66 Räume des Schulzentrums Lintorf sind Basisdaten, werden auf einem frischen Datenverzeichnis automatisch installiert und bleiben erhalten, wenn die Demodaten entfernt werden. Jeder Basisraum hat einen stabilen Seed-Schlüssel, sodass Umbenennen oder Ändern des Gebäudes beim Neustart keinen Duplikat erzeugt; das Löschen eines Basisraums archiviert ihn, statt ihn zu entfernen.

Für die Entwicklung mit automatischem Serverneustart (Standardport 8787):

```bash
bun run dev
```

## Desktop-Ausleihstation

`bun run desktop` startet den Server bei Bedarf und öffnet ein eigenes Chromium-App-Fenster mit eigenem Profil. Persönliche Browserdaten, Erweiterungen und Synchronisierung werden nicht verwendet.

```bash
bun run desktop                 # Ausleihkiosk-Fenster; Beenden schließt das Fenster
bun run desktop -- --window     # normales App-Fenster auf dem Dashboard
bun run desktop -- --kiosk      # Vollbild-Kiosk ohne Fenstersteuerung; Beenden meldet ab, wenn das Schließen blockiert ist
bun run desktop -- --url http://127.0.0.1:8787/#/wall
```

Das Profil wird in `data/desktop-profile` gespeichert. Nützliche Umgebungsvariablen:

- `TECSTATION_BROWSER` – expliziter Pfad zu `chrome.exe` / `msedge.exe`
- `TECSTATION_PROFILE` – explizites Profilverzeichnis
- `TECSTATION_URL` – Start-URL
- `PORT` – Serverport (Standard `8787`)

Das Ausleihteam entsperrt den Kiosk mit seinem Passwort. Der Sperrbildschirm zeigt immer das angemeldete Konto (Anzeigename und Benutzername), damit das richtige Passwort eingegeben wird. Er sperrt wieder nach der eingestellten Kiosk-Leerlaufzeit (`security.kiosk_idle_minutes`) oder wenn die Schaltfläche **Sperren** gedrückt wird; Aktivität in Dialogen wird mitgezählt, offene Dialoge werden vor dem Sperren geschlossen und der Sperrbildschirm bietet nur **Entsperren** oder **Abmelden** (kein Umgehen); der Sperrzustand überlebt Neuladen und die Navigation bleibt im Kiosk. Die Fingerabdruck-Anmeldung steht auf dem normalen Anmeldebildschirm zur Verfügung. **Vollbild** schaltet das aktuelle Fenster in den Vollbildmodus, zum Beispiel wenn der Kiosk in einem Browser-Tab geöffnet wurde. **Beenden** schließt ein separat geöffnetes Kiosk-Fenster; läuft der Kiosk im Hauptfenster, kehrt er zum Dashboard zurück. Offene Anfragen öffnen sich direkt im Kiosk mit Details und, für berechtigtes Personal, **Genehmigen** und **Ablehnen**, ohne den Kiosk-Modus zu verlassen. Bei Abholung, Ausgabe und Rückgabe kann der Kiosk die Ausleihe als Beleg drucken (**Beleg drucken**); nach der Bestätigung hat die Benachrichtigung oben rechts **Details öffnen**, um alle Ausleihdetails einschließlich der Druck-Schaltfläche erneut zu öffnen. Ein Bereich **Letzter Vorgang** im Kiosk hält die letzte abgeschlossene Ausgabe oder Rückgabe pro Konto dauerhaft erreichbar mit **Details öffnen** und **Beleg drucken**, auch nachdem die Benachrichtigung verschwindet, die Seite neu geladen wird oder das Kiosk-Fenster erneut geöffnet wird. Auf Tablet und Handy lässt sich ein Gerät im Kiosk auch direkt per **Kamera** scannen; die Vorschau stoppt nach einem Treffer und gibt die Kamera frei.

## Funktionsübersicht

- **Inventar** – Inventarnummern, Barcode-/QR-Etiketten, NFC-Kennungen, Status, Lagerorte nach Gebäude/Raum/Schrank/Regal, visueller Regal-Assistent, Inventuren mit Kamera-Scan direkt in der laufenden Inventur sowie druckbarem Bericht und CSV-Export für fehlende und unerwartete Geräte, Verbrauchsmaterial mit Meldebeständen, Reparaturhistorie und Zustandsdokumentation. Lagerorte erhalten druckbare QR-Etiketten; im mobilen Scan wechselt der Standort per Gerät scannen und anschließend Regal oder Schrank scannen, mit Gerätehistorie und Audit-Eintrag.
- **Ausleihe** – Lehrkraftanfragen, Freigabe durch das Ausleihteam, Einzelstunde/Doppelstunde/eigene Dauer, pausenbewusste Übergabe mit berechtigter Ausnahme, nicht gespeicherte Unterschriftsbestätigung, Zuordnung zu Mitarbeitenden, raumbewusste Sets und historische Empfehlungen, Live-Verfügbarkeitskalender. Lehrkräfte können eigene laufende Ausleihen verlängern, wenn Geräte und Raum frei sind, und einzelne Geräte eines Sets zur Rückgabe melden; das Ausleihteam bestätigt jede Teilrückgabe. Serienbuchungen reservieren Geräte oder Sets für 2–26 Wochen zur gleichen Stunde mit automatischer Konfliktprüfung für jeden Termin; die Vorausfrist `max_advance_days` gilt nur für den ersten Termin, und offene Serientermine lassen sich gemeinsam stornieren.
- **Benutzer und Berechtigungen** – Rollen Administration, Ausleihteam und Lehrkraft mit personenbezogenen Rechtevergaben und ausdrücklichen Verboten; Sitzungs- und Geräteverwaltung; vollständiges Audit-Protokoll; interne Kommentare. Die **Rechte-Vorschau** auf der Benutzerseite zeigt für jedes Konto, welche Seiten und Aktionen sichtbar sind und warum (Rolle, Berechtigungsgruppe, Zusatzrecht, Folgeberechtigung, Verbot oder Erweiterung). Auf derselben Seite lassen sich die personenbezogenen Daten eines Kontos als JSON exportieren und nach Austritt anonymisieren oder – sofern kein Verlauf existiert – endgültig löschen; Verlaufs- und Auditdaten bleiben dabei erhalten, direkte Kennungen in Audit-Details werden pseudonymisiert. Die Oberfläche ist auf Tastaturbedienung ausgelegt: sichtbare Fokusrahmen, Sprungmarke zum Inhalt, benannte Navigationselemente und Fokusführung bei Seitenwechseln und Dialogen.
- **Prüfung und Wartung** – wiederkehrende Prüf- und Wartungsaufgaben mit Intervall, Fälligkeit, zuständiger Person und Abschlussnachweis (Notiz und optionales Foto). Fällige Aufgaben erscheinen unter **Prüfung & Wartung**, im Tagesüberblick und im Team-Dashboard; jeder Abschluss speichert einen Nachweis und rückt die nächste Fälligkeit um das Intervall weiter.
- **3D-Druck (mitgelieferte Erweiterung `3d-print`)** – geprüfte STL/OBJ/3MF-Uploads, Modellvorschau im Browser, von der Administration verwaltete Filamente und Drucker, Live-Verfolgung von Warteschlange/Schicht/ETA, Meldung fehlgeschlagener Drucke, FAQ. Die Seite liegt in der Erweiterung `3d-print`; Daten, Dateien und Kern-APIs bleiben im Kern.
- **Support-Tickets** – Kategorien, die die Administration aktivieren oder deaktivieren kann, Pflichtraum, Prioritäten und Eskalation, SLA-Zeiten, Fotos, druckbare Berichte und WLAN-Geschwindigkeits-/Ping-Tests.
- **Netzwerk- und Gebäudeüberwachung** – die Grundrisse des Schulzentrums Lintorf für EG, 1. OG, 2. OG und 3. OG mit Etagenwechsel, Raumarbeitern, WLAN-/Geschwindigkeits-/Ausfall-Heatmaps, Raumtechnik und Anschlussdaten, geplanten Messungen und einer Live-Überwachung für die Administration. Jeder Grundriss kann einzeln durch die Administration ersetzt werden; Planpositionen und Grundrissbilder sind nur für die Administration bearbeitbar, während das Personal Raumdaten pflegen kann.
- **Dashboards** – rollenabhängiges zentrales Dashboard mit kompakter Schnellstart-Zeile, vier Kernzahlen, Karten für Ausleihen und die aktuelle Schulstunde sowie eingeklappten Übersichten für Betrieb und Support; dazu eine verständliche Anleitung in der Anwendung, ein Ampel-Statussystem und eine versteckte Vollbild-Wandanzeige unter `/#/wall`.
- **Passwortmanager** – verschlüsselte Zugangsdaten für Unterprogramme, externe Programme und Dienste, mit Kategorien, Suche, protokollierter Passwortanzeige und Kopieren. Passwörter sind nie in Listenantworten enthalten.
- **Wissensbasis, Auswertungen, Veranstaltungen und Automatisierung** – durchsuchbare Hilfeartikel mit eingebettetem Video, Auswertungen nur für die Administration zu Ausleihe, Druck, Netzwerk, Tickets und Inventar, Aula-Planung mit gemeinsamen Aufgaben und regelbasierte Betriebshinweise.
- **Erweiterungen (Plugins)** – **Admin → Einstellungen → Erweiterungen** installiert und aktualisiert Erweiterungen über einen GitHub-Repository- oder Release-Link, entfernt sie und öffnet ihre Dokumentation; der Browser-ZIP-Upload wurde entfernt, lokale Installationen laufen über `bun run plugins -- install <GitHub-Link>` bei gestopptem Server. Der Server prüft gespeicherte GitHub-Quellen automatisch (`TEC_PLUGIN_UPDATE_CHECK_MINUTES`, Standard 360 Minuten; `0` schaltet den Timer ab), installiert neue Releases aber nie ohne ausdrückliche Freigabe einer Administration. Geprüfte Updates werden als ausstehend mit Repository, Release-Tag, Datei und Prüfsumme angezeigt; erst die Schaltfläche **Update freigeben** installiert genau diese geprüfte Version. Quelle, installierte Version, Release, Datei und SHA-256 bleiben auf der Karteverwaltung nachvollziehbar; schlägt ein Update fehl, bleibt die alte Version aktiv. Jede gebündelte Erweiterung hat ihr eigenes GitHub-Repository `Gewinnernoah/tecstation-plugin-<id>` mit Quelldateien, `plugin.json` und Releases (`<id>-<version>.zip`). Erweiterungen können API-Routen, Navigationseinträge und vollständige Oberflächenseiten hinzufügen. Jede Erweiterung hat ihr eigenes Recht `plugin.<id>.use` und ist standardmäßig nur für die Administration sichtbar; vergib es unter **Benutzer & Berechtigungen** in der Gruppe **Erweiterungen**. Die Seite **Veranstaltungen** (`events`), die Seite **Netzwerk** (`network-diagnostics`), die Seite **Passwörter** (`password-manager`) und die Seite **3D-Druck** (`3d-print`) sind mitgelieferte Erweiterungen: ihre Daten, Verschlüsselung und Kern-APIs bleiben im Kern, damit Kalender, Dashboard, Aufgaben, Räume, Auswertungen, Benachrichtigungen, Scheduler, Sicherungen und Schlüsselrotation weiter funktionieren; die alten Pfade `#/events...`, `#/monitoring`, `#/vault` und `#/prints...` leiten auf die Erweiterung um, wenn sie aktiv ist, und zeigen einen Hinweis, wenn sie nicht installiert ist. Die mitgelieferte Erweiterung **Baukasten** (`baukasten`, eigenes Recht `plugin.baukasten.use`; Bearbeitung nur mit `settings.manage` unter **Anpassung → Baukasten**) personalisiert Farben, Typografie, Dichte, Seitenleiste, Info-Leiste, Navigationslinks und eigenes CSS für Konten mit diesem Recht. Die mitgelieferte Erweiterung **Erklärung** (`erklaerung`, Berechtigung `authenticated`, eigenes Recht `plugin.erklaerung.use`) öffnet eine eigenständige HTML-Seite, die jedes Werkzeug und jede Funktion in verständlichem Deutsch unter **Erweiterungen → Erklärung** erklärt; die einzelne Datei `tools/plugin-src/erklaerung/erklaerung.html` hat eingebettetes CSS, kein JavaScript und keine externen Dateien und kann daher auch auf einem beliebigen Webserver gehostet oder mit einem iframe eingebettet werden.
- **Datenimport (nur CLI)** – CSV-Importe für Benutzer, Räume, Geräte und Verbrauchsmaterial laufen auf dem Server mit `bun run import`; es gibt keine Importseite in der Administration und keinen HTTP-Importendpunkt.
- **Systemeinstellungen (ausführliche Einrichtung, Oberfläche und CLI)** – der Einrichtungsassistent setzt Schul- und Kontaktdaten, Erscheinungsbild, Anmeldeseite, Sicherheit, Stundenplan-Grundlagen, Ausleihe, Überwachung, 3D-Druck, Inventar, Aufbewahrung, Benachrichtigungen und Ticket-SLAs aus vorbelegten Standardwerten. Danach bleiben unter **Admin → Einstellungen** nur `school`, `branding`, `login` und `security`; Stundenplan, Ausleihe, Überwachung, 3D-Druck, Inventar, Aufbewahrung, Benachrichtigungen, Tickets und Gebäude werden auf dem Server mit `bun run settings` bearbeitet (für den Stundenplan gibt es zusätzlich `bun run schedule`); HTTP-Schreibzugriffe auf diese reinen CLI-Gruppen werden abgelehnt (die getrennten Endpunkte zum Hochladen/Entfernen von Grundrissbildern unter `/api/facilities/plan` bleiben im Administrationsbildschirm verfügbar).

## Täglicher Betrieb

### Ausleihe

1. Eine Lehrkraft stellt eine Anfrage unter **Reservieren**, oder das Personal erstellt eine im **Ausleihbereich**. Für Unterrichtsreihen lässt sich auf der Reservierungsseite ein **Serientermin (wöchentlich)** über mehrere Wochen wählen; die Konfliktprüfung läuft für jeden Termin, und bei einem Konflikt wird keine Serie angelegt.
2. Das Personal genehmigt die Anfrage und scannt bei der Übergabe Barcode/QR/NFC des Inventars. Wenn die Ausleih-Einstellung es verlangt, wird zur Bestätigung der Übergabe eine Unterschrift der Lehrkraft erfasst. Sie muss sichtbare Striche enthalten, wird nie als Bild oder in der Datenbank gespeichert, und der Beleg behält nur leere Zeilen für eine handschriftliche Unterschrift.
3. Lehrkräfte können ihre eigenen ausgegebenen Ausleihen über **Verlängern** verlängern, solange die Geräte und der Raum im neuen Zeitraum frei sind. Einzelne Geräte eines Sets können sie als zurückgegeben melden; das Personal bestätigt die Rückgabe je Gerät mit Zustand und Notiz. Die Ausleihe bleibt offen, bis alle Geräte bestätigt sind.
4. Rückgaben werden vom Personal bearbeitet. Der Zustand wird dokumentiert und bei Bedarf sofort eine Schadensmeldung mit Fotos erstellt.
5. Übergaben sind auf die eingestellten Pausen beschränkt. Personal mit der Berechtigung `lending.override_break` kann mit Begründung davon abweichen; die Ausnahme wird protokolliert.

### Prüfung und Wartung

Unter **Prüfung & Wartung** legt das Team wiederkehrende Aufgaben mit Intervall in Tagen, Fälligkeit und optionaler zuständiger Person an. Ein Abschluss verlangt einen Nachweis (Notiz, optional Foto), speichert ihn in der Nachweishistorie und setzt die nächste Fälligkeit auf den Abschlusszeitpunkt plus Intervall. Überfällige und heute fällige Aufgaben erscheinen zusätzlich in **Mein Tag** und im Team-Dashboard. Lehrkräfte sehen diesen Bereich nicht.

### Passwortmanager

**Passwörter** öffnen (mitgelieferte Erweiterung `password-manager`, Navigationsgruppe **Erweiterungen**, Berechtigungen `plugin.password-manager.use` und `passwords.view`), um Zugangsdaten für Unterprogramme, externe Anwendungen, APIs und Netzwerkgeräte zu speichern. Die Seite, ihre Styles und ihr Navigationseintrag liegen im Paket; Einträge, Verschlüsselung, Berechtigungen und die `/api/vault...`-APIs bleiben im Kern, und der Client nutzt `/api/plugins/password-manager/proxy/vault...`, damit bestehende Daten, Sicherungen und die Schlüsselrotation weiter funktionieren. Wenn die Erweiterung nicht installiert ist, zeigt `#/vault` einen Hinweis mit dem Paketnamen. Einträge umfassen Name, Kategorie, Benutzername, URL und Notizen; das Passwort oder Token und die Notizen werden im Ruhezustand mit AES-256-GCM verschlüsselt. Die Liste markiert nur, ob ein Passwort vorhanden ist; Notizen bleiben verschlüsselt und aus Suchergebnissen heraus, bis die Sitzung entsperrt ist. **Notizen entsperren** fragt nach dem Kontopasswort und, wenn 2FA aktiv ist, nach einem TOTP- oder Recovery-Code und öffnet dann ein zwei Minuten gültiges, sitzungsgebundenes Fenster. **Anzeigen** entschlüsselt einen Wert auf Anforderung, verlangt denselben zweiten Faktor, wenn 2FA aktiv ist (sofern das Entsperrfenster nicht bereits offen ist), und schreibt einen Audit-Eintrag `vault.revealed` mit dem verwendeten Faktor; Anzeigeanfragen sind auf 30 pro Minute und Konto begrenzt. Das Bearbeiten eines Eintrags bei gesperrten Notizen lässt die gespeicherten Notizen unverändert. Das Personal kann Einträge erstellen und seine eigenen verwalten; Zugriff auf andere Einträge wird pro Passwort-Kategorie oder über die Vollzugriffsberechtigungen gewährt. Lehrkräfte und Schüler/innen haben standardmäßig keinen Zugriff. Benachrichtigungen und Aktivitätsfeeds enthalten nie Passwortwerte.

### CSV-Datenimport (CLI)

Datenimporte (Benutzer, Räume, Geräte, Verbrauchsmaterial) sind nur auf dem Server per CLI verfügbar. Die frühere Seite **Admin → Datenimport** und die Endpunkte `/api/imports/*` wurden entfernt. Vor Import- oder Rückgängig-Befehlen den Server stoppen (ein Datenverzeichnis darf nur von einem TEC-Station-Prozess geöffnet werden) und danach wieder starten. Die Befehle im App-Ordner ausführen; standardmäßig verwendet die CLI `data/` (oder `TEC_DATA_DIR`). Vor größeren Importen eine Sicherung anlegen.

```bash
bun run import -- --help
bun run import -- --template devices > vorlage.csv
bun run import -- devices geraete.csv --dry-run
bun run import -- devices geraete.csv --yes
bun run import -- --list
bun run import -- --undo <batch-id> --yes
```

`--dry-run` prüft und zeigt eine Vorschau an, ohne zu schreiben. `--map feld=spalte` überschreibt die vorgeschlagene Spaltenzuordnung, `--allow-partial` importiert gültige Zeilen trotz fehlerhafter Zeilen, `--by <benutzer>` legt das handelnde Konto für Berechtigungen und Audit fest (Standard: erste aktive Administration), und `--yes` überspringt die Bestätigungsfrage. Benutzerimporte geben die erzeugten Anfangspasswörter einmal auf der Konsole aus. Importe und Rückgängig-Verlauf bleiben in `import_batches`/`import_batch_rows`.

### Systemeinstellungen (Einrichtung, Oberfläche und CLI)

Der Einrichtungsassistent fragt nach Schulname, Administratorkonto und Zeitzone und bietet alle anderen einfachen Einstellungen in aufklappbaren Bereichen mit vorbelegten Standardwerten an: Schulkontaktdaten, Erscheinungsfarben und Wandanzeige-Titel, Anmeldeseitentexte und -layout, Sicherheit, Stundenplan-Grundlagen, Ausleihe, Überwachungsschwellen, 3D-Druck, Inventar, Aufbewahrung, Benachrichtigungen und Ticket-SLAs. Komplexe Listen — Logo-Uploads, Anmelde-Feature-Karten, Unterrichtsstunden und Voreinstellungen, Überwachungsziele und Grundrisseinträge — bleiben während der Einrichtung auf ihren Standardwerten und werden später im Administrationsbildschirm oder per CLI geändert. Während der Einrichtung bleibt die Passwortanmeldung aktiviert und eine 2FA-Pflicht braucht eine Übergangsfrist von mindestens 1 Tag; beides kann nach der Registrierung eines Passkeys oder von 2FA im Administrationsbildschirm geändert werden. Dieselben Daten können während der Einrichtung über `POST /api/setup` gesendet werden (`settings`-Objekt; dokumentiert in [API.md](API.md) Abschnitt 2.2.1).

Nach der Einrichtung bleiben unter **Admin → Einstellungen** nur **school**, **branding**, **login** und **security**. Die anderen Einstellungsgruppen — `schedule` (Stundenplan), `lending`, `monitoring`, `prints`, `inventory`, `retention`, `notifications`, `tickets` und `facilities` — werden nur auf dem Server per CLI geändert; `PATCH /api/admin/settings` und der Endpunkt zum Zurücksetzen der Einstellungen lehnen sie mit `SETTING_CLI_ONLY` ab (Grundrissbilder werden weiterhin getrennt über `/api/facilities/plan` hochgeladen oder entfernt). `GET /api/admin/settings` liefert weiterhin alle Einstellungen schreibgeschützt, aber `groups` listet nur die vier Oberflächengruppen. Vor dem Ändern der Einstellungen den Server stoppen (ein Datenverzeichnis darf nur von einem TEC-Station-Prozess geöffnet werden) und danach wieder starten. Die Befehle im App-Ordner ausführen; standardmäßig verwendet die CLI `data/` (oder `TEC_DATA_DIR`). Alle Änderungsbefehle für jede Einstellungsgruppe, einschließlich der HTTP-Befehle für die vier Oberflächengruppen, sind in [API.md](API.md) Abschnitt 14 dokumentiert.

```bash
bun run settings -- --help
bun run settings -- list
bun run settings -- show notifications
bun run settings -- export lending lending.json
# lending.json bearbeiten
bun run settings -- set lending lending.json --dry-run
bun run settings -- set lending lending.json --yes
bun run settings -- set notifications --set webhook_url=https://example.org/hook --set email_enabled=true --yes
bun run settings -- set tickets --set first_response_minutes.high=90 --yes
bun run settings -- reset retention --set orphan_uploads_days=90 --yes
bun run settings -- template monitoring
```

`set` akzeptiert eine vollständige JSON-Datei und/oder `--set feld=wert` (Punktpfade; Werte werden bei Wahrheitswerten, Zahlen und Listen als JSON gelesen, sonst als Text). Jede Gruppe wird strikt geprüft; Gruppen werden vollständig ersetzt, unbekannte oder fehlende Felder werden abgelehnt. `reset` stellt die Standardwerte wieder her und wendet `--set` darüber an. `export` liefert das vollständige normalisierte Format, `template` gibt die Standardwerte aus, `list` zeigt die Gruppenübersicht und `show` liefert die gespeicherte Gruppe als JSON. `--dry-run` zeigt nur Änderungen an; ohne `--yes` ist eine Bestätigung erforderlich; `--by <benutzer>` wählt das Konto, das auf `settings.manage` geprüft und im Audit-Protokoll erfasst wird (Standard: erste aktive Administration). Änderungen werden als `settings.updated` mit Quelle `cli` protokolliert. Die vollständige Befehlsliste für jede Gruppe — `schedule`, `lending`, `monitoring`, `prints`, `inventory`, `retention`, `notifications`, `tickets`, `facilities` — sowie die HTTP-`PATCH`-/Reset-Befehle für `school`, `branding`, `login` und `security` stehen in [API.md](API.md) Abschnitt 14.

Für den Stundenplan gibt es zusätzlich eine eigene Komfort-CLI: `bun run schedule -- --help` (`show`, `export`, `template`, `set` mit `--timezone`, `--school-days`, `--day-start`, `--day-end`, `--pickup-in-breaks-only`, `--break-grace-minutes` und `reset`).

### 3D-Druck

Lehrkräfte laden ein unterstütztes Modell hoch und wählen ein aktives Filament. Das Personal prüft und genehmigt den Auftrag, weist einen Drucker zu und meldet dann den Fortschritt. Die Vorschau im Browser nutzt das hochgeladene Mesh; kein externer Dienst wird kontaktiert. Die Seite **3D-Druck** ist die mitgelieferte Erweiterung `3d-print` (`prints.request`) unter `#/plugins/3d-print`; Druckaufträge, Dateien, Drucker, Filamentbestand und die Kern-APIs `/api/prints...`, `/api/printers...` und `/api/filaments...` bleiben im Kern. Dashboard, „Mein Tag“, Suche und Auswertungen nutzen weiterhin die Kerndaten; der Kalender zeigt nur Ausleihen, Veranstaltungen und den Stundenplan. Alte Links `#/prints` und `#/prints/:id` leiten auf die Erweiterung um, wenn sie aktiv ist, und erklären sonst, wie sie installiert wird (GitHub-Link `https://github.com/Gewinnernoah/tecstation-plugin-3d-print` oder `bun run plugins -- install …`).

### Druckfarm-Integration

Einen Drucker unter **Admin → 3D-Druck** anlegen, sein einmaliges API-Token kopieren und den Druckhost so konfigurieren, dass er Fortschritt meldet. Das Token wird nur als SHA-256-Hash gespeichert.

```bash
curl -X POST http://127.0.0.1:8787/api/printer/heartbeat \
  -H "content-type: application/json" \
  -H "x-printer-token: <printer-token>" \
  -d '{
    "status": "printing",
    "job_id": "<print-job-uuid>",
    "progress": 42.5,
    "layer": 128,
    "total_layers": 300,
    "eta_minutes": 65,
    "message": "Schicht 128 von PrusaLink gemeldet"
  }'
```

`progress` ist optional, wenn `layer` und `total_layers` angegeben werden; der Server berechnet dann den Prozentsatz. `status` akzeptiert `printing` oder `paused`. Der Heartbeat aktualisiert den Zeitpunkt der letzten Meldung des Druckers, sodass die Überwachungsansichten veraltete Drucker anzeigen. Ein durchgesickertes Token unter **Admin → 3D-Druck** rotieren.

## Konfiguration

Die Laufzeitkonfiguration liegt in der Datenbank und basiert auf sicheren Standardwerten in `src/server/defaults.ts`. Der Einrichtungsassistent belegt fast alles vor; danach werden **school**, **branding**, **login** und **security** unter **Admin → Einstellungen** bearbeitet, und alle anderen Gruppen nur über die Einstellungs-CLI (siehe oben):

- `school` (Oberfläche) – Name, Adresse, Kontakt und Ausleihstelle (`school.logo` wird weiterhin als alter Rückfallwert für das Logo gelesen)
- `branding` (Oberfläche) – Akzentfarbe, zweite Akzentfarbe für Rahmen und Flächen, Wandanzeige-Titel und das hochgeladene Logo (PNG, JPG oder WebP, ein Logofeld unter „Erscheinungsbild“, angezeigt in der Seitenleiste, auf der Anmelde- und Einrichtungsseite, im Kiosk, auf der Wandanzeige und in Druckvorlagen). Anmelde- und Einrichtungsseite laden das Logo über den schmalen öffentlichen Endpunkt `/api/branding/logo`; die allgemeinen Uploads unter `/files/…` bleiben geschützt. Farben werden nach dem Speichern sofort angewendet und auch per Echtzeit-Aktualisierung übernommen.
- `login` (Oberfläche) – schulspezifische Anmeldeseite: Kürzel (höchstens 6 Zeichen), Portaltitel, Willkommens- und Seitentexte, Anmelde-/Fußzeilennotizen, bis zu 6 Feature-Karten mit Symbolen, Layout (`split` oder `centered`) und Sichtbarkeit der Seite. `{school}` und `{short_name}` werden durch Schulname und Kurzname ersetzt. Die Standardwerte liegen in `src/shared/login-page.js`; der erste Teil ist auch im Einrichtungsassistenten bearbeitbar, alle Felder unter **Admin → Einstellungen → Anmeldeseite**.
- `security` (Oberfläche) – Passwortanmeldung, Fingerabdruck-Anforderungen, Sitzungs-/Kiosk-Leerlaufzeiten, Ausnahme von der automatischen Abmeldung für die Administration, Sperrung und Passwortrichtlinie (mindestens 8–64 Zeichen, Standard 8; Konten mit Einmalpasswort geben nach der Anmeldung nur das neue Passwort zweimal ein). Dieselben Werte `max_failed_logins`/`lockout_minutes` begrenzen auch Second-Factor-Versuche pro Konto; optionale 2FA-Pflicht für ausgewählte Rollen
- `schedule` (CLI) – Unterrichtsstunden, Pausen, Schultage, Zeitzone und Abholregeln; `bun run settings` oder `bun run schedule`
- `lending` (CLI) – Standarddauern, Übergabe nur in Pausen, Genehmigungsregeln, Erinnerungen
- `monitoring` (CLI) – Messintervalle, Schwellenwerte, Geschwindigkeitsziele, Überwachungsziele und Ausfallerkennung
- `prints` (CLI) – Uploadgrenzen, erlaubte Formate, Warteschlange- und Filamentregeln
- `inventory` (CLI) – Etikettenvorlage und Schwellenwert für Dublettenerkennung
- `retention` (CLI) – Aufbewahrungstage für verwaiste Uploads, Importdateien und gelesene Benachrichtigungen
- `notifications` (CLI) – Erinnerungs- und Eskalationsschalter, Webhook- und SMTP-Konfiguration sowie Kanalregeln (`channel_rules`) je Webhook, E-Mail und Erweiterungskanal: aktiviert/deaktiviert, wählbare Kategorien (`loans`, `inventory`, `tickets`, `prints`, `events`, `tasks`, `system`), ruhige Zeiten (`quiet_start`/`quiet_end`) und gebündelte Zusammenfassung (`digest_minutes`); **Admin → Diagnose** zeigt die Versandwarteschlange mit ausstehenden und fehlgeschlagenen Zustellungen samt Fehler und erlaubt das erneute Senden fehlgeschlagener Nachrichten
- `tickets` (CLI) – Standardprioritäten, SLA-Minuten, automatische Eskalation
- `facilities` (CLI) – Grundriss-Metadaten und Raumstandards (die Grundrissbilder selbst können weiterhin im Administrationsbildschirm ersetzt werden)

Die Startkonfiguration verwendet Umgebungsvariablen:

| Variable | Standard | Zweck |
| --- | --- | --- |
| `PORT` | `8787` | HTTP-Port |
| `HOST` | `127.0.0.1` | Bind-Adresse; `0.0.0.0` nur hinter einer vertrauenswürdigen Netzgrenze verwenden |
| `TEC_DATA_DIR` | `./data` | Datenbank, Uploads, Logs und Sicherungen (alte Signaturdateien können bis zur Bereinigung verbleiben) |
| `TEC_MAX_UPLOAD_MB` | `250` | Maximale Uploadgröße |
| `TEC_BACKUP_KEEP` | `14` | Anzahl der aufbewahrten geplanten Sicherungen |
| `TEC_BACKUP_EXTERNAL_DIR` | – | Zweites Sicherungsziel (USB-Laufwerk, Netzlaufwerk oder Synchronisationsordner); Sicherungen werden zusätzlich als verschlüsselte `.tecbackup`-Archive abgelegt |
| `TEC_BACKUP_DRILL_HOURS` | `24` | Abstand zwischen automatischen vollständigen Wiederherstellungs-Probeläufen der externen Sicherung (1–720 Stunden) |
| `TEC_PLUGIN_DIR` | `<data>/plugins` | Überwachter Plugin-Ordner; hier abgelegte ZIP-Pakete werden automatisch angewendet |
| `TEC_PLUGIN_SCAN_SECONDS` | `2` | Intervall zwischen den Scans des Plugin-Ordners (1–60 Sekunden) |
| `TEC_PLUGIN_MAX_MB` | `5` | Maximale Größe von Plugin-ZIP und GitHub-Release-Anhang (1–50 MB) |
| `TEC_PLUGIN_UPDATE_CHECK_MINUTES` | `360` | Intervall zwischen automatischen GitHub-Release-Prüfungen für installierte Erweiterungen (0–10080 Minuten; `0` schaltet den Timer ab) |
| `TEC_GITHUB_TOKEN` | – | Optionales GitHub-Token für private Erweiterungs-Repositories oder höhere GitHub-API-Ratenlimits |
| `TEC_SQLITE_SYNCHRONOUS` | `NORMAL` | `FULL` (oder `EXTRA`) setzen, um jeden Commit für Stromausfall-Dauerhaftigkeit per fsync zu sichern; WAL mit `NORMAL` bleibt bei App-Abstürzen konsistent |
| `TEC_VAULT_KEY` | erzeugte Schlüsseldatei | Optionaler Base64-/Hex-AES-Schlüssel für den Passwortmanager; sonst wird `data/vault.key` erzeugt |
| `TEC_BACKUP_PASSPHRASE` | – | Passphrase (mindestens 12 Zeichen), die Vault-Key-Sidecars verschlüsselt; erforderlich für wiederherstellbare Vault-Sicherungen |
| `TEC_BACKUP_PASSPHRASE_FILE` | – | Datei mit der Backup-Passphrase; hat Vorrang vor `TEC_BACKUP_PASSPHRASE`. Auf Modus `600` beschränken; im Produktivbetrieb wird gewarnt, wenn andere Benutzer sie lesen können |
| `TEC_METRICS_TOKEN` | – | Langes Zufalls-Bearer-Token, das `GET /metrics` für die Überwachung freischaltet; nicht gesetzt deaktiviert den Endpunkt (404) |
| `NODE_ENV` | – | Für Produktivinstallationen auf `production` setzen; aktiviert Startwarnungen und schnelles Abbrechen |
| `TEC_TRUST_PROXY` | `false` | `X-Forwarded-For`, `X-Forwarded-Proto` und `X-Forwarded-Host` von einem Reverse-Proxy vertrauen. Nur aktivieren, wenn der Proxy diese Header überschreibt |
| `TEC_UPDATE_URL` | – | HTTPS-URL des signierten Update-Manifests (`…/tecstation-update.json`); aktiviert Update-Prüfungen |
| `TEC_UPDATE_PUBLIC_KEY` | – | Ed25519-Public-Key (Base64, 32 Bytes), der die Signatur des Update-Manifests prüft |
| `TEC_UPDATE_AUTO` | `false` | Auf `1`/`true` setzen, damit `bun run service` signierte Updates im Wartungsfenster installiert |
| `TEC_UPDATE_WINDOW` | `02:00-05:00` | Lokales Wartungsfenster (`HH:MM-HH:MM`, kann über Mitternacht gehen) oder `always` für Testsysteme |
| `TEC_UPDATE_CHECK_MINUTES` | `60` | Intervall zwischen Manifest-Prüfungen im Dienst-Supervisor |
| `TEC_UPDATE_INITIAL_DELAY_SECONDS` | `60` | Verzögerung nach dem Dienststart bis zur ersten Update-Prüfung |
| `TEC_UPDATE_HEALTH_TIMEOUT_SECONDS` | `90` | Wartezeit auf `/healthz` mit der erwarteten Version nach einem Serverstart |
| `TEC_UPDATE_PRIVATE_KEY_FILE` | – | Privater Signierschlüssel nur für `bun run release`; nie auf dem Produktivserver setzen |

## Daten, Sicherung und Wartung

Für die vollständige deutsche Datenbankreferenz mit Tabellengruppen, Beziehungen, Auswertungssichten, Verschlüsselung, Integritätsprüfungen und Wiederherstellungsverhalten siehe [DATENBANK.md](DATENBANK.md).

```
data/
  tecstation.sqlite        Hauptdatenbank
  vault.key                aktiver AES-Schlüssel für Vault-Werte und TOTP-Seeds (geheim halten)
  vault.keys/              Schlüsselring mit aktivem und früheren Schlüsseln
  uploads/                 Raum-, Ticket-, Reparatur-, Druck- und Plandateien
  imports/                 reproduzierbare CSV-/JSON-Importe; enthält die Raumausstattungsliste und Planpositionen des Schulzentrums Lintorf
  signatures/              alte Signaturdateien früherer Versionen (werden nicht geschrieben; vom Housekeeping entfernt)
  backups/                 geplante und manuelle Sicherungen plus .key, .manifest.json und .files/
  backups/pre-migration/   geprüfte Datenbank-Schnappschüsse vor Schemaänderungen
  logs/app.log             Anwendungsprotokoll
  plugins/                 Plugin-Eingang, installierte Erweiterungen direkt unter <id>/, abgelehnte Pakete, temporäre Pakete, Laufzeitkopien (.runs/) und Wiederherstellungssicherungen
  desktop-profile/         Browserprofil der Desktop-Station
```

Eine aktuelle Sicherung besteht aus vier Teilen: `backup-….sqlite` (Datenbank), `backup-….key` (passphrasengeschützter Vault-Schlüssel), `backup-….manifest.json` (SHA-256-Prüfsummen und Metadaten) und `backup-….files/` (`uploads/` und installierte Erweiterungen unter `plugins/<id>/`; Verwaltungsordner und ZIP-Eingang gehören nicht dazu, Sicherungen älterer Versionen können zusätzlich `signatures/` enthalten). Alle vier zusammen aufbewahren; das Aufräumen entfernt sie als ein Paket.

Mit `TEC_BACKUP_EXTERNAL_DIR` legt TEC Station jede lokale Sicherung zusätzlich als vollständiges, verschlüsseltes `.tecbackup`-Archiv im zweiten Ziel ab (AES-256-GCM, Schlüsselableitung mit scrypt aus `TEC_BACKUP_PASSPHRASE`). Ohne Backup-Passphrase wird nie eine unverschlüsselte Kopie geschrieben. Der Scheduler prüft standardmäßig alle 24 Stunden (`TEC_BACKUP_DRILL_HOURS`) einen vollständigen Wiederherstellungs-Probelauf: Das neueste externe Archiv wird in ein isoliertes temporäres Verzeichnis entschlüsselt, entpackt, dort vollständig wiederhergestellt (einschließlich Migrationen und Erweiterungen) und mit Manifest-, Datei-Prüfsummen-, Erweiterungs-, SQLite-, Fremdschlüssel- sowie Vault-/TOTP-Prüfung verifiziert. Die Admin-Seite **Diagnose** zeigt Ziel, Spiegelungs- und Probelaufstatus, bietet einen manuellen Probelauf und einen Download des verschlüsselten Archivs. Eine externe Sicherung wird mit `TEC_BACKUP_PASSPHRASE="…" bun run restore -- <datei>.tecbackup --yes` wiederhergestellt; das Werkzeug entschlüsselt das Archiv und verwendet denselben geprüften Restore-Ablauf wie bei lokalen Bundles.

**Admin → Diagnose** bietet Datenbank-Integritätsprüfungen, WAL-Checkpoint, Vacuum, Optimierung, Upload-Bereinigung, Sicherungserstellung, Scheduler-Status und die Versandwarteschlange externer Benachrichtigungen. Dort stehen ausstehende und fehlgeschlagene Zustellungen mit letztem Fehler; fehlgeschlagene Nachrichten lassen sich mit dem aktuell konfigurierten Ziel erneut senden. Der Scheduler erstellt automatisch rotierende Sicherungen und führt Netzwerkmessungen aus. Neue Sicherungen sind vollständige Pakete; nur die `.sqlite`-Datei zu kopieren reicht nicht aus, um Uploads oder Vault-Daten wiederherzustellen. Die Datenbank nur bei gestopptem Server oder nach der Sicherungsaktion kopieren, damit WAL-Inhalte enthalten sind.

Passwortmanager-Einträge und TOTP-Seeds werden mit dem Schlüssel in `data/vault.key` verschlüsselt. Neue Ciphertexte enthalten eine aus dem Schlüssel-Fingerabdruck abgeleitete Schlüssel-ID. TOTP-Seeds verwenden `v3.<key-id>.<iv>.<tag>.<ciphertext>` mit AAD `totp\0<user-id>`, sodass ein Seed nicht auf ein anderes Konto verschoben werden kann. Migration 7 verschlüsselt alte Klartext-Seeds, Migration 8 bindet jeden Seed an seinen Benutzer und bricht ab, wenn ein Seed nicht zurückgelesen werden kann, und die Schlüsselrotation verschlüsselt sie neu. Klartext-Seeds werden bei der Anmeldung abgelehnt; nur die alten verschlüsselten Formate `v1`/`v2` bleiben lesbar. Vault-Werte sind zusätzlich an ihre Eintrags-ID und ihr Feld (`secret_enc`/`notes_enc`) als AES-GCM-Zusatzdaten gebunden, sodass ein Ciphertext nicht unbemerkt auf einen anderen Eintrag oder ein anderes Feld verschoben werden kann. Das gebundene Format ist `v3.<key-id>.<iv>.<tag>.<ciphertext>` mit AAD `vault\0<entry-id>\0<field>`; `v2` ist das ältere Format nur mit Schlüssel-ID. Alte `v1`/`v2`-Werte bleiben lesbar und werden beim Lesen oder Aktualisieren eines Eintrags hochgestuft. Weitere Schlüssel in `data/vault.keys/` bleiben nach einer Rotation zum Lesen älterer Ciphertexte verfügbar. Neue Sicherungen schreiben einen passenden `.key`-Sidecar, verschlüsselt mit `TEC_BACKUP_PASSPHRASE` (oder der Passphrase-Datei). Ohne konfigurierte Passphrase wird kein Key-Sidecar geschrieben und die Sicherung als ungeprüft gemeldet; der Scheduler protokolliert eine Warnung und der Systemcheck warnt. Sobald eine Passphrase konfiguriert ist, legt der Scheduler beim nächsten Start eine neue geprüfte Sicherung an, auch wenn bereits eine aktuelle ungeprüfte Sicherung vorliegt. Die Passphrase in einem Passwortmanager und einem Offline-Notfallpaket aufbewahren; ihr Verlust macht die Vault-Daten in den Sicherungen unwiederbringlich.

### Zwei-Faktor-Authentifizierung und Wiederherstellung

TOTP-Seeds werden nie im Klartext gespeichert. Sie werden mit dem aktiven Vault-Schlüssel verschlüsselt und als AES-GCM-Zusatzdaten an den besitzenden Benutzer gebunden, sodass sie in der SQLite-Datenbank und in Datenbanksicherungen geschützt sind, solange der passende Key-Sidecar geschützt ist. Migration 7 (`encrypt-totp-seeds`) verschlüsselt beim Start vorhandene Klartext-Seeds, und Migration 8 (`bind-totp-seeds-to-user`) bindet jeden Seed an seine Benutzer-ID. Beide lesen jeden neuen Ciphertext vor dem Schreiben zurück, sodass Migrationen abbrechen, statt einen Seed zu speichern, der nicht entschlüsselt werden kann. Migration 8 konvertiert auch alte `v1`/`v2`-Ciphertexte: zur Laufzeit werden nur an den besitzenden Benutzer gebundene `v3`-Seeds akzeptiert. Ein auf eine andere Benutzerzeile kopierter Seed scheitert an der Authentifizierung und die Anmeldung fällt auf Recovery-Codes zurück; ein Klartext- oder ungebundener alter Seed schlägt genauso geschlossen fehl. Der Seed wird nur entschlüsselt, wenn 2FA aktiviert, ein Anmeldecode geprüft, ein zweiter Faktor für Vault-Entsperrung oder -Anzeige geprüft, 2FA deaktiviert, Recovery-Codes neu erzeugt oder der Schlüssel rotiert wird; keine API gibt ihn zurück. Die Sicherungsprüfung entschlüsselt jeden verschlüsselten Seed mit dem Sidecar-Schlüssel und lehnt Klartext- oder nicht an AAD gebundene Seeds in Sicherungen ab Schema-Version 8 oder neuer ab; ältere Sicherungen bleiben prüfbar, weil Migration 8 sie bei der Wiederherstellung neu bindet.

- **Recovery-Codes:** Die Einrichtung liefert einmalige Recovery-Codes. Nur ihre Hashes werden gespeichert. Sie können statt eines TOTP-Codes bei der Anmeldung, beim Deaktivieren von 2FA, beim Neu-Erzeugen von Recovery-Codes und beim Entsperren oder Anzeigen von Vault-Einträgen verwendet werden. Ist der Vault-Schlüssel nicht verfügbar, funktioniert die Anmeldung mit Recovery-Code trotzdem, sodass der Benutzer sich anmelden und 2FA zurücksetzen kann.
- **Sperrung:** Falsche TOTP- und Recovery-Codes werden pro Konto über alle Challenges hinweg gezählt. Nach `security.max_failed_logins` Fehlschlägen (Standard 6) wird der zweite Faktor für `security.lockout_minutes` (Standard 10) gesperrt, ausstehende Challenges werden gelöscht und ein korrektes Passwort allein kann keine neue starten. Eine erfolgreiche Anmeldung oder **Benutzer → Entsperren** löscht Zähler und Sperre.
- **Erzwingung:** `security.require_2fa_roles` (zum Beispiel `["admin", "staff"]`) verlangt die TOTP-Registrierung für diese Rollen. Bestehende Konten erhalten beim ersten Anwenden der Richtlinie eine kontobezogene Frist von `security.require_2fa_grace_days` (Standard 14) und die Kontoseite zeigt die verbleibende Zeit. Nach Ablauf der Frist wird die Passwortanmeldung abgelehnt, bis 2FA aktiviert oder das Konto von der Administration zurückgesetzt wird. Die Anmeldung per Passkey/Windows Hello bleibt verfügbar, weil sie bereits Besitz und Benutzerprüfung kombiniert.
- **Benutzer-Reset:** Das Deaktivieren von 2FA verlangt das Passwort plus einen TOTP- oder Recovery-Code. Es löscht Seed, Recovery-Codes und ausstehende Challenges.
- **Admin-Reset:** Benutzer → 2FA zurücksetzen entfernt Seed, Recovery-Codes und ausstehende Challenges, ohne den Seed zu entschlüsseln. Der Benutzer muss sich erneut registrieren und erhält neue Recovery-Codes.
- **Unlesbarer Seed:** Kann der Seed nicht entschlüsselt werden, fällt die Anmeldung auf Recovery-Codes zurück und schreibt eine Warnung in `data/logs/app.log`. Das Aktivieren von 2FA scheitert dann mit `TOTP_SEED_UNREADABLE` statt eines Serverfehlers; den Admin-Reset verwenden und erneut registrieren.
- **Verlorener Schlüssel:** Den passenden Key-Sidecar aus einer Sicherung wiederherstellen oder den Admin-Reset oben verwenden. Ohne Schlüssel und ohne Recovery-Codes kann der Seed nicht wiederhergestellt werden; eine erneute Registrierung ist der einzige Weg. Recovery-Codes hängen nicht von der Entschlüsselung des TOTP-Seeds ab.

Sicherungen und Pre-Migration-Schnappschüsse, die vor Migration 7 erstellt wurden, können noch Klartext-TOTP-Seeds enthalten. Sie wie Vault-Daten schützen und löschen, sobald die migrierte Datenbank geprüft wurde.

Zum Wiederherstellen einer vollständigen Sicherung den Server stoppen und die geführte Wiederherstellung mit der Backup-Passphrase ausführen:

```
TEC_BACKUP_PASSPHRASE="…" bun run restore -- data/backups/backup-….sqlite
```

Ohne Pfad wird die neueste Sicherung verwendet. Der Befehl prüft zuerst Manifest, Datenbank, Schlüssel und jede Dateiprüfsumme und legt dann eine Sicherheitskopie unter `data/restore-safety-…` an. Er bereitet Datenbank, Schlüssel, Uploads und alte Signaturen aus dem Paket in einem Staging-Verzeichnis vor, führt alle Migrationen aus und entschlüsselt jeden Vault-Wert mit dem wiederhergestellten Schlüssel. Erst wenn das gelingt, werden die Live-Dateien gemeinsam ausgetauscht. Schlägt der Austausch fehl, wird die Sicherheitskopie automatisch wiederhergestellt. Die alte Sicherheitskopie bleibt nach einer erfolgreichen Wiederherstellung für die manuelle Rettung erhalten; löschen, sobald die Anwendung geprüft wurde. `--yes` für einen nicht interaktiven Lauf verwenden. `TEC_VAULT_KEY` muss während der Wiederherstellung leer sein, sonst würde der Schlüssel aus dem Paket ignoriert.

Für eine ältere Sicherung ohne Manifest oder `.files/`-Verzeichnis die Datenbank und `uploads/` (und alte `signatures/`, falls vorhanden) manuell wiederherstellen und `restore-key` für den Key-Sidecar verwenden. Der Helfer überschreibt einen vorhandenen Schlüssel nur, wenn `--force` übergeben wird. Ältere Klartext-Sidecars bleiben lesbar, sind aber nicht durch die Passphrase geschützt.

### Schlüsselrotation

Den Server stoppen und die Rotation mit der Backup-Passphrase ausführen:

```
TEC_BACKUP_PASSPHRASE="…" bun run rotate-key --yes
```

Die Rotation erstellt und prüft zuerst eine vollständige Sicherung. Dann schreibt sie den alten und den neuen Schlüssel nach `data/vault.keys/`, schaltet den aktiven Schlüssel um und verschlüsselt alle Vault-Passwörter und -Notizen mit Eintrags-/Feld-AAD sowie TOTP-Seeds in einer Datenbanktransaktion neu. Jeder verschlüsselte Wert wird vor dem Commit mit dem neuen Schlüssel geprüft. Der alte Schlüssel bleibt im Schlüsselring, damit ältere Ciphertexte lesbar bleiben; nach einer erfolgreichen Rotation nutzen alle aktuellen Daten den neuen Schlüssel. `TEC_VAULT_KEY` muss während der Rotation leer sein. Erfordert `TEC_BACKUP_PASSPHRASE`, damit die Sicherung vor der Rotation geprüft und in sich vollständig ist.

### Schema-Migrationen

Schemaänderungen sind versioniert. `PRAGMA user_version` speichert die aktuelle Version und die Tabelle `schema_migrations` hält die angewendete Historie mit Name, Zeit und Dauer. Jede Migration läuft in ihrer eigenen Transaktion; eine fehlgeschlagene Migration wird zurückgerollt und der Serverstart bricht ab, statt mit einem gemischten Schema weiterzulaufen. Schema-Version 15 ergänzt schreibgeschützte `report_*`-Sichten für häufige Fragen und Version 16 ergänzt Indizes für häufige Filter und Aufbewahrungsabfragen, Version 17 ergänzt die Gruppenzuordnung `users.permission_preset_id`, Version 18 ergänzt `users.avatar_file` für hochgeladene Profilbilder, Version 19 ergänzt den gelesenen Zustand von Benachrichtigungen pro Benutzer (`notification_reads`), Version 24 ergänzt mehrere Berechtigungsgruppen pro Benutzer in `user_permission_presets` und migriert bestehende Einzelgruppen-Zuordnungen, Version 25 entfernt gespeicherte Unterschriftsverweise, Version 26 ergänzt Teilrückgaben und Wartungsaufgaben (`loans.series_id`, `loan_series`, `maintenance_tasks`, `maintenance_evidence`) und Version 27 ergänzt `users.anonymized_at` für anonymisierte Konten; das Basisschema liegt in `src/server/schema.ts`.

Bevor ausstehende Migrationen laufen, schreibt TEC Station einen geprüften Schnappschuss nach `data/backups/pre-migration/`. Ist `TEC_BACKUP_PASSPHRASE` konfiguriert, enthält der Schnappschuss einen verschlüsselten Key-Sidecar und wird mit dem normalen Sicherungsprüfer geprüft, der einen Vault-Wert und einen verschlüsselten TOTP-Seed gegen den Sidecar-Schlüssel prüft. Ohne Passphrase wird die Datenbank weiterhin auf Integrität und gegen den aktiven `vault.key` geprüft; der Schlüssel selbst wird nicht in den Schnappschuss kopiert. Die fünf neuesten Pre-Migration-Schnappschüsse werden aufbewahrt. Aktuelle Version, Anzahl angewendeter Migrationen und der neueste Pre-Migration-Schnappschuss werden unter **Admin → Diagnose** angezeigt.

Logs sind JSON-Zeilen in `data/logs/app.log`; aktuelle Fehler und Pfadinformationen sind auch in der Diagnose sichtbar.

## Produktivbetrieb

TEC Station ist eine Einzelprozess-Anwendung mit lokaler SQLite-Datenbank. Genau eine Instanz pro Datenverzeichnis betreiben; `TEC_DATA_DIR` nicht zwischen Prozessen teilen und nicht auf einer Netzwerkfreigabe mit gleichzeitigen Schreibern ablegen.

1. **Eigenes Konto und Datenverzeichnis.** Den Server als unprivilegiertes Betriebssystemkonto ausführen. `TEC_DATA_DIR` auf ein privates Verzeichnis außerhalb des Quellbaums setzen. Der Installer beschränkt es bereits auf das aktuelle Konto; manuelle Installationen sollten ein Verzeichnis verwenden, das nur dieses Konto lesen kann.
2. **TLS am Reverse-Proxy.** `HOST=127.0.0.1` beibehalten, Caddy, nginx oder IIS davor setzen und dort HTTPS beenden. `TEC_TRUST_PROXY=1` nur setzen, wenn der Proxy `X-Forwarded-For`, `X-Forwarded-Proto` und `X-Forwarded-Host` überschreibt; sonst könnten Clients ihre Adresse fälschen oder nicht sichere Cookies erzwingen. Der Proxy muss WebSocket-Upgrades für `/ws` weiterleiten.
3. **Backup-Passphrase und Geheimnisse.** `TEC_BACKUP_PASSPHRASE_FILE` (Modus `600`) vor dem ersten Produktivstart setzen und die Passphrase offline aufbewahren. `TEC_VAULT_KEY` im Normalbetrieb leer lassen; Wiederherstellungs- und Rotationswerkzeuge verweigern ebenfalls den Lauf, solange er gesetzt ist. Ohne Passphrase werden geplante Sicherungen als ungeprüft gemeldet und können den Vault-Schlüssel nicht wiederherstellen. Eine Wiederherstellung auf einem getrennten Rechner testen.
4. **Konten und 2FA.** `security.require_2fa_roles` für `admin` und `staff` erzwingen, mindestens zwei geschulte Administratoren behalten, Recovery-Codes offline aufbewahren und den Admin-Reset für 2FA sowie die Anmeldung mit Recovery-Code testen.
5. **Überwachung und Logs.** Einen Monitor auf `/healthz` und optional auf `/metrics` mit `TEC_METRICS_TOKEN` zeigen lassen. `logs/app.log` rotieren oder Logs zentral sammeln, damit Fehler über mehrere Tage sichtbar bleiben.
6. **Dienstüberwachung.** Den Server über `bun run service` unter systemd, Windows Task Scheduler/NSSM oder einem anderen Supervisor mit automatischem Neustart betreiben. Der Dienst-Wrapper startet `src/server/index.ts` als Kindprozess, startet ihn nach Abstürzen neu und ist für automatische Updates erforderlich. Ein direkt mit `bun run start` gestarteter Server installiert nie automatisch Updates, auch wenn `TEC_UPDATE_AUTO=true` gesetzt ist; der Systemcheck meldet dies als Warnung. `SIGTERM`/`SIGINT` stoppen den Scheduler, schließen den HTTP-Listener und machen einen WAL-Checkpoint vor dem Beenden. Nicht darauf verlassen, dass ein Terminalfenster offen bleibt.
7. **Health-Checks.** Load-Balancer oder Monitoring-Agent auf `GET /healthz` zeigen lassen (Lebendigkeit und Datenbankprüfung; `503`, wenn die Datenbank nicht verfügbar ist). `GET /api/health` enthält Client- und Versionsdetails für die Diagnose. Beide sind unauthentifiziert und dürfen nicht über das Schulnetz hinaus exponiert werden. `GET /metrics` verlangt `Authorization: Bearer <TEC_METRICS_TOKEN>` und liefert nur aggregierte Betriebskennzahlen.
8. **Updates.** Releases mit `bun run release` signieren und veröffentlichen (siehe **Automatische Updates** unten). Für ein manuelles Update den Dienst stoppen, `bun run update -- check` ausführen, eine vollständige Sicherung erstellen, zuerst auf einer Kopie oder einem Testsystem anwenden, dann `bun run update -- apply --yes` bei gestopptem Dienst ausführen, starten und `/healthz` sowie den Systemcheck prüfen. Migrationen laufen beim Start und brechen bei Fehlern ab; den Pre-Migration-Schnappschuss behalten, bis die neue Version geprüft wurde. Schlägt die neue Version fehl, stellt `bun run update -- rollback --yes` die vorherigen App-Dateien und die Sicherung vor dem Update wieder her.

Die Produktions-Checkliste steht auch in [DATENBANK.md](DATENBANK.md), die Schritt-für-Schritt-Go-live-Checkliste für Schema 13 → 27 in [GO-LIVE-CHECKLISTE.md](GO-LIVE-CHECKLISTE.md) und das vollständige deutsche Betriebshandbuch mit Update/Rollback, Überwachung, Zuständigkeiten und Notfallplan in [BETRIEB.md](BETRIEB.md). CI führt `bun run check` und `bun run test:e2e` in `.github/workflows/check.yml` aus.

### Automatische Updates

Automatische Updates sind optional und laufen nur unter dem Dienst-Wrapper `bun run service`. Ein einfacher Start mit `bun run start` ändert nie App-Dateien. Die Update-Kette funktioniert so:

1. `bun run service` überwacht den Server und prüft das signierte Manifest unter `TEC_UPDATE_URL` alle `TEC_UPDATE_CHECK_MINUTES` innerhalb von `TEC_UPDATE_WINDOW` (Standard `02:00-05:00` Ortszeit).
2. Nur eine neuere Version `x.y.z` wird akzeptiert. Die Ed25519-Signatur über die kanonische Manifest-Nutzlast muss zu `TEC_UPDATE_PUBLIC_KEY` passen; das heruntergeladene Archiv muss zu signierter Größe und SHA-256-Prüfsumme passen und darf nur freigegebene App-Pfade enthalten (kein `data/`, keine `.env`, Schlüssel oder `node_modules`).
3. Das Release wird in ein temporäres Staging-Verzeichnis entpackt und dort mit `bun install --frozen-lockfile --ignore-scripts`, `bun run build` und `bun test` in einer sauberen Testumgebung geprüft. Live-Dateien und Daten bleiben in diesem Schritt unberührt.
4. Vor jedem Austausch stoppt TEC Station den Server, erstellt und prüft ein vollständiges Sicherungspaket (Datenbank, verschlüsselter Key-Sidecar, Manifest, Dateien) und legt einen Schnappschuss der vorherigen App-Dateien unter `data/updates/rollback/` an.
5. Verwaltete App-Pfade (`src/`, `tools/`, `tests/`, `.github/`, `package.json`, `bun.lock`, Dokumentation und Installationsskripte) werden ersetzt und Laufzeitabhängigkeiten installiert. Die Transaktion wird in `data/updates/status.json` als ausstehend festgehalten.
6. Der Supervisor startet den neuen Server und wartet auf `/healthz` mit der neuen Version. Bei Erfolg schließt er das Update ab; bei Fehler stellt er den App-Schnappschuss wieder her, spielt die Sicherung vor dem Update mit dem wiederhergestellten alten Restore-Werkzeug zurück, installiert die vorherigen Abhängigkeiten erneut und startet die alte Version. Ein unterbrochener Austausch (`phase: "swapping"`) wird beim nächsten Dienststart zurückgerollt; ein abgeschlossener Austausch (`phase: "swapped"`) wird gestartet und bei erfolgreichem Health-Check abgeschlossen. Rollbacks bleiben im Systemcheck und in `data/logs/update.log` sichtbar.
7. Eine fehlgeschlagene Version wird nicht automatisch erneut versucht, damit ein defektes Release keine wiederholten Ausfälle verursacht. Automatische Wiederholungen laufen wieder für eine neuere Version oder nach `bun run update -- retry`. Die neuesten Rollback-Schnappschüsse werden aufbewahrt (Standard 3, `TEC_UPDATE_ROLLBACK_KEEP`); ältere werden nach Abschluss oder Rollback entfernt, während der Schnappschuss der ausstehenden Transaktion immer geschützt bleibt. Der laufende Supervisor behält seinen geladenen Wrapper-Code, bis der Dienst einmal neu gestartet wird; der neue Server und der Update-Code selbst sind sofort aktiv. Nach einem erfolgreichen Update den Dienst neu starten, wenn sich `tools/service.ts` oder die Update-Helfer geändert haben.

Den Signierschlüssel einmal auf dem Release-Rechner außerhalb des App-Ordners und des Datenverzeichnisses vorbereiten:

```bash
bun run release -- keygen --key-file ~/.config/tecstation-update/signing-key.pem
```

Der Befehl gibt `TEC_UPDATE_PUBLIC_KEY=<base64>` und einen Fingerabdruck aus. Den privaten Schlüssel offline oder als CI-Geheimnis (`TEC_UPDATE_PRIVATE_KEY_BASE64`) aufbewahren; ihn nie auf den Produktivserver kopieren.

Ein Release erstellen, nachdem `version` in `package.json` erhöht wurde:

```bash
bun run release -- --key-file ~/.config/tecstation-update/signing-key.pem --out releases --notes-file RELEASE_NOTES.txt
```

Beide erzeugten Dateien zusammen an einen HTTPS-Ort hochladen:

- `tecstation-<version>.tar.gz`
- `tecstation-update.json` (signiertes Manifest; `TEC_UPDATE_URL` auf diese URL zeigen lassen)

Der Workflow `.github/workflows/release.yml` erledigt dies bei Versions-Tags `vX.Y.Z` (zum Beispiel `v1.2.0`), nachdem die Version in `package.json` erhöht wurde. Das Repository-Geheimnis `TEC_UPDATE_PRIVATE_KEY_BASE64` enthält den Base64-kodierten privaten Signierschlüssel. Der Signierschlüssel wird nur als verschlüsseltes GitHub-Actions-Geheimnis gespeichert; der öffentliche Schlüssel steht in der Serverkonfiguration unten. Das Repository ist öffentlich, damit der Server Release-Anhänge ohne Token von GitHub herunterladen kann.

Release-Ablauf:

```bash
# 1. Version in package.json erhöhen (x.y.z) und Änderungen committen.
git add -A && git commit -m "Release vX.Y.Z"
# 2. Commit und passenden Tag pushen.
git push origin main
git tag vX.Y.Z
git push origin vX.Y.Z
```

Der Release-Workflow baut und testet den getaggten Commit, erstellt ein signiertes Release und veröffentlicht `tecstation-<version>.tar.gz` sowie `tecstation-update.json` als GitHub-Release-Anhänge. `releases/latest/download/tecstation-update.json` zeigt dann auf dieses signierte Manifest.

Beispiel für die Server-Umgebung für automatische Updates direkt von GitHub Releases:

```ini
TEC_UPDATE_URL=https://github.com/Gewinnernoah/tecstation/releases/latest/download/tecstation-update.json
TEC_UPDATE_PUBLIC_KEY=+XQPvzD5iDbN/H3+qjI3ENO40h3DIpGHD7eU/8yHdeE=
TEC_UPDATE_AUTO=true
TEC_UPDATE_WINDOW=02:00-05:00
TEC_UPDATE_CHECK_MINUTES=60
# optional: Anzahl der aufbewahrten Rollback-Schnappschüsse (Standard 3)
TEC_UPDATE_ROLLBACK_KEEP=3
```

Der Fingerabdruck des öffentlichen Schlüssels ist `d19159b4cee37f9f`.

Manuelle Befehle stehen auf dem Server zur Verfügung. `apply` und `rollback` verlangen einen gestoppten Server und die Backup-Passphrase (`TEC_BACKUP_PASSPHRASE` oder `TEC_BACKUP_PASSPHRASE_FILE`):

```bash
bun run update -- check          # Manifest prüfen und Versionen vergleichen
bun run update -- status         # ausstehendes/letztes Update und Konfigurationsprobleme anzeigen
bun run update -- apply --yes    # vorbereiten, testen, sichern, austauschen (Server gestoppt)
bun run update -- finalize       # nach manuellem Start: /healthz prüfen und ausstehendes Update abschließen
bun run update -- rollback --yes # App-Schnappschuss und Sicherung vor dem Update wiederherstellen
bun run update -- retry          # automatischen Wiederholungsversuch einer zuvor fehlgeschlagenen Version wieder erlauben
```

Ohne Supervisor nach `apply --yes` den Dienst starten und `/healthz` sowie **Systemcheck** prüfen; ist die neue Version gesund, mit `bun run update -- finalize` das ausstehende Update abschließen; schlägt sie fehl, stoppen und `rollback --yes` ausführen. Der Systemcheck enthält einen Punkt **Automatische Updates** für Konfigurationsprobleme, ausstehende Transaktionen, fehlgeschlagene Prüfungen und zurückgerollte Updates. Der private Schlüssel wird auf dem Server nie benötigt; dort werden nur der öffentliche Schlüssel und die HTTPS-URL konfiguriert.

Unter Windows im Task Scheduler oder NSSM `bun.exe run tools/service.ts` im App-Ordner als Dienstkonto mit denselben Umgebungsvariablen wie oben konfigurieren. Keinen zweiten Serverprozess auf demselben Datenverzeichnis starten, während der Dienst-Wrapper läuft.

Eine minimale systemd-Unit unter Linux (Benutzer, Pfade und Umgebungsdatei anpassen):

```ini
[Service]
Type=simple
User=tecstation
WorkingDirectory=/opt/tecstation
EnvironmentFile=/etc/tecstation.env
ExecStart=/usr/local/bin/bun run tools/service.ts
Restart=on-failure
RestartSec=5
TimeoutStopSec=20
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths=/var/lib/tecstation

[Install]
WantedBy=multi-user.target
```

Beispiel für `/etc/tecstation.env` (Modus `600`, nicht unter Versionskontrolle):

```ini
NODE_ENV=production
HOST=127.0.0.1
PORT=8787
TEC_DATA_DIR=/var/lib/tecstation
TEC_TRUST_PROXY=1
TEC_BACKUP_PASSPHRASE_FILE=/etc/tecstation-backup.passphrase
# Optional: langes Zufallstoken für GET /metrics eintragen
# TEC_METRICS_TOKEN=...
# Optional: signierte automatische Updates im Wartungsfenster
# TEC_UPDATE_URL=https://github.com/Gewinnernoah/tecstation/releases/latest/download/tecstation-update.json
# TEC_UPDATE_PUBLIC_KEY=+XQPvzD5iDbN/H3+qjI3ENO40h3DIpGHD7eU/8yHdeE=
# TEC_UPDATE_AUTO=true
# TEC_UPDATE_WINDOW=02:00-05:00
```

Caddy-Reverse-Proxy-Beispiel:

```caddyfile
tec.example.school {
  reverse_proxy 127.0.0.1:8787
}
```

Caddy setzt die Weiterleitungsheader und führt WebSocket-Upgrades automatisch durch. Bei nginx `proxy_set_header Host $host`, `X-Forwarded-Proto $scheme`, `X-Forwarded-For $proxy_add_x_forwarded_for` und die üblichen `Upgrade`/`Connection`-Header für `/ws` ergänzen.

## Erweiterungen (Plugins)

Jede gebündelte Erweiterung hat ihr eigenes GitHub-Repository `https://github.com/Gewinnernoah/tecstation-plugin-<id>` mit Erklärung (`README.md`), Quelldateien, `plugin.json` und GitHub-Releases mit dem installierbaren ZIP (`<id>-<version>.zip`). Releases aller gebündelten Erweiterungen werden unter dem Konto `Gewinnernoah` veröffentlicht.

Erweiterungen unter **Admin → Einstellungen → Erweiterungen** mit einem GitHub-Link installieren und aktualisieren. Der Link kann auf das Repository (`https://github.com/OWNER/REPO`), ein Release (`/releases/latest`, `/releases/tag/<tag>`) oder ein Release-ZIP (`/releases/download/<tag>/<file>.zip`) zeigen. Der Server liest das neueste oder ausgewählte Release über die GitHub-API, wählt den ZIP-Anhang, prüft ihn mit den normalen Paketprüfungen und aktiviert ihn sofort ohne Neustart. Ein Paket mit derselben `id` ersetzt Code, Routen und Client-Modul, behält aber die gespeicherten Daten der Erweiterung. Der Browser-ZIP-Upload und `/api/plugins/upload` wurden entfernt; die lokale Installation ist ein serverseitiger Vorgang per CLI (`bun run plugins -- install <GitHub-Link>`, Server gestoppt). Direkt in den Plugin-Ordner abgelegte ZIPs (und `POST /api/plugins/rescan`) bleiben für Server-/CLI-Bereitstellungen verfügbar.

Die GitHub-Quelle (Repository, Tag, Anhang, Release-Adresse und SHA-256) wird pro Erweiterung gespeichert; entfernte Erweiterungen verlieren sie zusammen mit ihren gespeicherten Daten. Der Server prüft alle Erweiterungen mit GitHub-Quelle beim Start und alle `TEC_PLUGIN_UPDATE_CHECK_MINUTES` (Standard 360 Minuten; `0` schaltet den Timer ab), lädt aber ohne ausdrückliche Freigabe nichts herunter und installiert nichts automatisch. Ein geprüftes Update wird mit Repository, Release-Tag, Datei, Prüfsumme und Version als ausstehend gespeichert; **Update freigeben** im Panel (oder `bun run plugins -- update <id>`) bindet die Installation an genau diese geprüfte Veröffentlichung. Ändert sich das Release zwischen Prüfung und Freigabe oder weicht die GitHub-Prüfsumme ab, wird nicht installiert. Die Admin-Seite zeigt Quelle, installierte Version, Release, Datei, SHA-256, letzte Prüfung, verfügbares Update und Fehler; **Jetzt auf Updates prüfen** installiert nichts. Ein fehlgeschlagenes Update hält die alte Version aktiv und protokolliert den Fehler. `TEC_GITHUB_TOKEN` authentifiziert optional API- und Anhangsanfragen für private Repositories oder höhere Ratenlimits. Die CLI bietet `bun run plugins -- install <link>`, `update [id]` (ohne ID nur Prüfung) und `list`.

Nur die Administration mit `settings.manage` kann **Admin → Einstellungen → Erweiterungen** öffnen, aus GitHub installieren oder aktualisieren oder Erweiterungen entfernen. Jede Karte einer aktiven Erweiterung hat eine Schaltfläche **Doku (GitHub)** oder **Doku**: Sie öffnet die `docs`-URL aus dem Manifest, eine mitgelieferte `README.md` oder zeigt einen Infodialog mit der Erweiterungsbeschreibung. Erweiterungen sind vertrauenswürdiger serverseitiger JavaScript-Code, der von der Administration installiert wird. Jede aktive Erweiterung erhält außerdem ihr eigenes Recht `plugin.<id>.use` (Bezeichnung „Erweiterung „Name“ nutzen“). Es wird standardmäßig nur der Administration gewährt; anderen Benutzern oder Berechtigungsgruppen in der Berechtigungsgruppe **Erweiterungen** zuweisen. Das Entfernen einer Erweiterung entfernt auch ihre Zuordnungen von Benutzern und Gruppen. Die Manifest-Berechtigung wird zusätzlich für jede Plugin-Route, jede Client-Datei und jedes Asset durchgesetzt; eine Erweiterung kann ihren eigenen Zugriff nicht erweitern. Nur Releases aus eigener Quelle oder von vertrauenswürdigen Autoren installieren.

Der Server überwacht außerdem einen Plugin-Ordner, standardmäßig `<TEC_DATA_DIR>/plugins/` (`data/plugins/`), alle `TEC_PLUGIN_SCAN_SECONDS` (Standard 2 Sekunden) für Server-/CLI-Bereitstellungen. Direkt abgelegte ZIPs werden verarbeitet, wenn Größe und Änderungszeit zwischen zwei Scans unverändert geblieben sind, und ungültige Pakete werden kurz erneut versucht, bevor sie abgelehnt werden, damit eine laufende Kopie nicht vorschnell isoliert wird. Abgelehnte Pakete werden nach `plugins/failed/` verschoben, auf der Admin-Seite angezeigt und nicht endlos erneut versucht. Offene Browser-Tabs laden automatisch neu, wenn sich die Erweiterungsmenge ändert. Installierte Pakete liegen direkt in `plugins/<id>/`; eine alte Ablage unter `plugins/installed/<id>/` wird beim Start automatisch nach `plugins/<id>/` verschoben. Bleibt der alte Ordner stehen, weil der Zielordner bereits existiert, der Name reserviert ist oder das Verschieben fehlschlägt, wird er mit einer Warnung im Log unangetastet gelassen und muss von Hand geprüft werden. Eine vorherige Version wird unter `plugins/recovery/` nur aufbewahrt, während ein Update läuft oder wenn ein Rollback sie nicht wiederherstellen konnte.

### Paketformat

Ein Paket ist eine ZIP-Datei (gespeichert oder deflatiert) mit `plugin.json` im Wurzelverzeichnis oder in einem einzelnen übergeordneten Ordner:

```json
{
  "id": "demo-helper",
  "name": "Demo-Helfer",
  "version": "1.0.0",
  "description": "Kurzbeschreibung für die Admin-Seite",
  "author": "Ihr Name",
  "docs": "https://github.com/your-org/demo-helper#readme",
  "repository": "https://github.com/your-org/demo-helper",
  "permission": "inventory.view",
  "server": "server.js",
  "client": "client.js"
}
```

- `id` – 2–40 Kleinbuchstaben, Ziffern und `-`; zugleich Installationsordner und URL-Teil.
- `name`, `version` (`x.y.z`), `description`, `author` – Anzeigemetadaten.
- Eigenes Recht – jede installierte Erweiterung erhält automatisch `plugin.<id>.use`. Es ist standardmäßig nur für die Administration bestimmt; andere Konten brauchen eine ausdrückliche Gewährung (Benutzerrecht oder Berechtigungsgruppe) in der Gruppe **Erweiterungen**.
- `permission` – ein zusätzlicher Kern-Berechtigungsschlüssel (zum Beispiel `inventory.view`, `tickets.manage`, `settings.manage`) oder `authenticated` ohne zusätzliche Kernanforderung. Standard: `settings.manage`. Das Erweiterungsrecht gilt immer zusätzlich.
- `server` / `client` – optionale relative Pfade zu `.js`/`.mjs`-Dateien im Paket.
- `docs` – optionale `https://`-URL zur Dokumentation (zum Beispiel GitHub), höchstens 500 Zeichen; wird als Dokumentations-Schaltfläche auf der Erweiterungskarte angezeigt. Ohne `docs` wird eine `README.md` im Paket angeboten; die gebündelten Erweiterungen zeigen auf ihre eigene GitHub-README.
- `repository` – optionale `https://`-URL des GitHub-Repositories der Erweiterung, höchstens 500 Zeichen; wird auf der Erweiterungskarte angezeigt.

Erlaubte Paketdateien sind `plugin.json`, `.js`, `.mjs`, `.css`, `.html`, `.json`, `.txt`, `.md`, Bilder (`.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.ico`) und `.woff2`. Grenzen: 100 Dateien, 2 MB pro Datei, 8 MB entpackt, `TEC_PLUGIN_MAX_MB` für das ZIP. Der Importer lehnt absolute Pfade, `..`, Backslashes, versteckte Pfade, symbolische Verknüpfungen, verschlüsselte ZIP-Einträge, nicht unterstützte Komprimierung, zu große Einträge und CRC-Abweichungen ab.

### Server-API (`server.js`)

```js
export default function activate(api) {
  api.get("/items", (ctx) => ctx.json({ items: api.store.get("items", []), user: ctx.user.username }));
  api.post("/items", async (ctx) => {
    const body = await ctx.body();
    const items = [...api.store.get("items", []), body.name];
    api.store.set("items", items);
    api.changed(); // benachrichtigt Seiten mit refreshOn: ["plugin:demo-helper"]
    return ctx.json({ ok: true, items });
  });
}

export function deactivate(api) {
  api.log("info", "demo-helper beendet");
}
```

Mit `api.get`, `api.post`, `api.patch`, `api.put`, `api.del` oder `api.route(method, path, handler)` registrierte Routen werden unter `/api/plugins/<id>/…` eingehängt. Der Pfad braucht einen eigenen Unterpfad (zum Beispiel `/items`; `/client.js` und `/assets/...` sind reserviert). Handler erhalten den normalen Anfragekontext (`ctx.json`, `ctx.body`, `ctx.params`, `ctx.query`, `ctx.user`, `ctx.ip`, `ctx.req`). Authentifizierung, das Erweiterungsrecht `plugin.<id>.use` und die Manifest-Berechtigung werden zentral von TEC Station durchgesetzt; Plugin-Routen können nicht abwählen. Das Zurückgeben einer Aufräumfunktion aus `activate` oder das Exportieren von `deactivate(api)` ist optional.

`api.store.get(key, fallback)`, `api.store.set(key, value)` und `api.store.delete(key)` speichern JSON-Werte pro Erweiterung in der SQLite-Tabelle `meta` (höchstens 256 KB pro Wert). Diese Werte sind Teil der Datenbanksicherungen und werden entfernt, wenn die Erweiterung entfernt wird. `api.store.getFrom(pluginId, key, fallback)` liest einen Wert schreibgeschützt aus dem Speicher einer anderen Erweiterung. `api.notify({ userId?, role?, kind, title, body?, level?, link?, dedupeKey?, dedupeHours? })` erstellt eine TEC-Station-Benachrichtigung, und `api.can(user, permission)` prüft ein Kernrecht. `api.log(level, message, fields)` schreibt in das Anwendungsprotokoll; `api.changed(resource)` sendet ein Echtzeit-Aktualisierungsereignis (`plugin:<id>` standardmäßig).

### Client-API (`client.js`)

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
    },
    mount(root) {
      /* optionale Ereignis-Listener; bei Bedarf eine Aufräumfunktion zurückgeben */
    }
  });
}
```

- `host.registerPage(view)` fügt eine Router-Seite hinzu. Pfade müssen mit `/plugins/<id>` beginnen (Standard `/plugins/<id>`); `title`, `load`, `render`, `mount`, `unmount`, `refreshOn` und `fullscreen` folgen der normalen View-API.
- `host.registerNav({ label, icon, path })` fügt einen Eintrag zur Navigationsgruppe **Erweiterungen** hinzu; `path` ist standardmäßig `/plugins/<id>`. Eingebaute Symbolnamen wie `star`, `box`, `list`, `chart`, `book`, `wrench`, `shield`, `layers` oder `tag` (Rückfall `star`) stehen zur Verfügung.
- `host.api.get/post/patch/put/del/upload(path, …)` rufen die eigenen Routen der Erweiterung auf und ergänzen automatisch das Präfix `/api/plugins/<id>`.
- `host.assetUrl("logo.png")` adressiert Paketassets, die Benutzern mit der Manifest-Berechtigung ausgeliefert werden; erlaubte Assettypen sind CSS, HTML, Schriften (`.woff2`), JSON/Text/Markdown und Rasterbilder (kein JavaScript oder SVG). HTML-Assets werden als `text/html` ausgeliefert und sind für Seiten wie die mitgelieferte Erklärungsseite gedacht.
- `host.esc`, `host.toast`, `host.navigate` und `host.plugin` stellen die App-Helfer zum Escapen von HTML, für Benachrichtigungen, Hash-Navigation und Plugin-Metadaten bereit (`permission` ist die Manifest-Anforderung, `access_permission` das eigene Recht der Erweiterung). Seiten und Navigationseinträge werden über `access_permission` geschützt.
- `host.printDocument(title, bodyHtml, { landscape?, schoolName?, logoUrl? }?)` öffnet die Druckvorlage der Anwendung mit Logo, Kopf, Tabellen, Unterschriftszeilen und Fußzeile. Ohne eigene Angabe nutzt sie das aktuelle Schullogo und den Schulnamen.

Der Plugin-Zustand liegt im Datenverzeichnis und bleibt über Anwendungsupdates und Wiederherstellungen erhalten. Sicherungspakete enthalten den SQLite-Plugin-Speicher, die gespeicherten GitHub-Quellen und den Code der installierten Erweiterungen unter `plugins/<id>/` (ohne Verwaltungsordner `failed/`, `tmp/`, `recovery/`, `.runs/` und ohne ZIP-Eingang). Ein Restore ersetzt die installierten Erweiterungsordner im Plugin-Ordner (`TEC_PLUGIN_DIR` bzw. `data/plugins`) durch den Stand der Sicherung (inklusive Bereinigung alter `installed/`-Altordner) und prüft sie im Staging; danach sind die Erweiterungen ohne erneuten GitHub-Download wieder aktiv. Bekannte Windows-Metadatendateien (`Thumbs.db`, `desktop.ini`) werden ignoriert; enthält eine ladbare Erweiterung andere nicht erlaubte Dateien, bricht die Sicherung mit einer klaren Fehlermeldung ab, statt unvollständig zu sichern. Der Systemcheck enthält einen Punkt **Erweiterungen** für Ladefehler und abgelehnte Pakete; fehlgeschlagene Ladeeinträge können auf der Admin-Seite entfernt werden. Update-Fehler halten die vorherige Version aktiv und stellen ihre Dateien und Routen wieder her; scheitert das Wiederherstellen der alten Version, bleibt ihre Sicherung in `plugins/recovery/` und das Problem wird auf der Admin-Seite angezeigt.

## Sicherheit

- Passwörter werden mit argon2id über `Bun.password` gehasht; Passwortrichtlinie und Sperrung sind konfigurierbar.
- Sitzungen verwenden ein HTTP-only-Same-Site-Cookie, serverseitige Sitzungseinträge, Leerlaufzeitüberschreitung und erzwungene Abmeldung. Cookies erhalten `Secure`, wenn die Anfrage über HTTPS eingeht (auch über einen vertrauenswürdigen Proxy), und HSTS wird nur über HTTPS gesendet. Die Administration kann Sitzungen prüfen und widerrufen.
- Die Fingerabdruck-Anmeldung per WebAuthn/Windows Hello ist serverseitig implementiert (Challenge, CBOR/COSE-Parsing, ECDSA-Prüfung), nicht simuliert.
- Jede zustandsändernde Aktion schreibt einen Audit-Eintrag mit Benutzer, Aktion, Entität, Details und IP-Adresse. Passwortanzeigen werden protokolliert, ohne das Geheimnis zu schreiben.
- Geheimnisse des Passwortmanagers verwenden AES-256-GCM mit einem zufälligen 32-Byte-Schlüssel außerhalb der Datenbank; Listen- und Detailantworten geben nur ein Flag `has_password` aus.
- API-Anfragen verlangen eine gültige Sitzung und werden gegen feinkörnige Berechtigungen geprüft; Änderungen und WebSocket-Upgrades sind gegen Same-Origin geschützt und Antworten tragen einschränkende Sicherheitsheader.
- Anfrage-IP-Adressen werden vom Socket genommen, sofern `TEC_TRUST_PROXY` nicht aktiviert ist; vom Client gelieferte Weiterleitungsheader werden standardmäßig ignoriert.
- Unerwartete API- und Serverfehler werden mit einer Anfrage-ID protokolliert und als allgemeine Meldung ohne Stacktraces oder interne Pfade zurückgegeben.
- Uploads werden auf Typ und Größe geprüft und mit `nosniff` ausgeliefert; hochgeladene Dateien werden nicht ausgeführt.
- `HOST=0.0.0.0` öffnet den Dienst für das Netzwerk. TLS am Reverse-Proxy beenden, wenn Stationen über ein nicht vertrauenswürdiges Netz verbinden.

## Projektaufbau

```
src/server/        Bun-HTTP-Server, SQLite-Schema, Authentifizierung, WebAuthn, Scheduler, Routen
src/web/           HTML, CSS und ES-Modul-Client (Views, Router, API-Helfer, STL-Vorschau)
tools/install.ts   lokaler Installer (Abhängigkeiten, Build, Datenrechte, Start)
tools/desktop.ts   Chromium-App-Fenster-Starter für Ausleihstationen
tools/e2e.ts       Browser-Smoke-Test ohne Fenster (bun run test:e2e)
tools/service.ts   Dienst-Supervisor mit automatischen Updates und Health-Checks
tools/import.ts    CSV-Import-CLI (Benutzer, Räume, Geräte, Verbrauchsmaterial; Liste und Rückgängigmachen)
tools/settings.ts  Einstellungs-CLI für reine CLI-Gruppen (list, show, export, template, set, reset)
tools/schedule.ts  Komfort-CLI für den Stundenplan (show, export, template, set, reset)
tools/plugin.ts    Erweiterungs-CLI (aus GitHub installieren, aktualisieren, auflisten; Server gestoppt)
tools/cli-common.ts gemeinsame Datenbank-, Akteur-, Abfrage- und JSON-Helfer für Server-CLIs
tools/update.ts     Update-CLI (check, apply, rollback, status)
tools/release.ts   Ersteller signierter Releases und Ed25519-Schlüsselgenerator
tools/plugin-src/  Quellen der mitgelieferten Beispiel-Erweiterungen
src/server/update-format.ts  Manifest-Signierung, Archiv-Freigabeliste, Status- und Rollback-Helfer
src/server/plugin-format.ts  Plugin-Manifestprüfung und sichere ZIP-Extraktion
src/server/plugins.ts        Plugin-Ordnerüberwachung, Installation, Laufzeit-API und Speicher
src/shared/        Domänenwerte und deutsche Bezeichnungen für Server und Client
data/              Laufzeitdaten (beim ersten Start erzeugt, kein Quellcode)
```

Der Server ist bewusst modular: jede Routendatei besitzt eine Domäne und importiert gemeinsame Modell-, Berechtigungs- und Audit-Helfer. Der Client registriert Views mit dem Hash-Router, sodass eine neue Seite normalerweise ein Modul in `src/web/js/views` und einen Import in `app.js` benötigt.

## Prüfung

```bash
bun run check
```

Dies bündelt Server und Browser-Einstiegspunkt, prüft die Typen mit TypeScript (`bun run typecheck`, `tsconfig.json`), lintet den Code mit Oxlint (`bun run lint`, `.oxlintrc.json`) und führt die vollständige Testsuite aus. Für eine Bereitstellungsprüfung den Server auf einem nicht standardmäßigen Port starten und bestätigen, dass `GET /healthz` `200` mit `{"ok":true,"database":"ok"}` und `GET /api/health` `{"status":"ok","database":"ok"}` liefert, bevor Stationen darauf zeigen.

Außerdem prüfen, dass `GET /` den CSP-Header enthält, dass ein Cross-Origin-`POST` mit `403` abgelehnt wird und dass ein Stopp per `SIGTERM` den Prozess sauber beendet.

## Fehlerbehebung

- **Port bereits belegt** – den vorherigen Prozess stoppen oder mit einem anderen `PORT` starten.
- **Desktop-Fenster öffnet sich nicht** – Chrome/Edge installieren oder `TECSTATION_BROWSER` setzen; `data/logs/desktop-server.log` prüfen.
- **Server startet nicht** – `data/logs/app.log` prüfen; sicherstellen, dass das Datenverzeichnis beschreibbar ist und die Bun-Version unterstützt wird.
- **Änderungen an Client-Dateien sind nicht sichtbar** – statische Assets werden mit `Cache-Control: no-cache` ausgeliefert; ein normales Neuladen lädt die aktuellen Module. Wurde ein Browser-Tab vor einem Update geöffnet, einmal neu laden.
- **Scanner funktioniert nicht** – das Lesegerät als Tastatur-Wedge-Gerät konfigurieren, das nach dem Code Enter sendet. Die Scanfelder akzeptieren Inventarnummern, Barcodewerte, QR-Inhalte und NFC-Kennungen.
- **Drucker zeigt offline** – der Druckhost muss Heartbeats mit dem aktuellen Token senden; Token und Netzwerkerreichbarkeit prüfen.

## Betriebshandbuch

Siehe [BETRIEB.md](BETRIEB.md) für Sicherung, Wiederherstellung, Schlüsselrotation, neue Arbeitsplätze, Systemchecks, optionale externe Benachrichtigungen, Aufbewahrungsregeln und den Browser-Smoke-Test. Die HTTP-API, WebSocket-Ereignisse und Plugin-APIs sind in [API.md](API.md) dokumentiert.

```bash
bun run test:e2e
```

Der Browser-Smoke-Test startet einen isolierten Server und steuert ein lokales Chrome/Edge ohne Fenster. Fehlt ein Browser, überspringt er den Test mit einer klaren Meldung. Er deckt zusätzlich Ausleihe und Rückgabe mit Unterschrift, Inventurstart, Scan und Abschluss, 2FA-Einrichtung mit Abmeldung und Anmeldung sowie Sicherung und Wiederherstellung über `tools/restore-backup.ts` ab. Selten genutzte Views (Administration, Pläne, 3D-Druck, Auswertungen, Wissensbasis und Wandanzeige) werden beim ersten Besuch geladen; der Build nutzt Code-Splitting für diese Chunks. Der Passwortmanager ist eine mitgelieferte Erweiterung (`password-manager`) mit eigenem Client-Modul, Stylesheet und Proxy; ohne ihn zeigt `#/vault` den Installationshinweis.
