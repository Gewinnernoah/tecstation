# Plugin-Quellen

Hier unter `tools/plugin-src/` liegen die Quellen der mitgelieferten Erweiterungen. Jede Erweiterung hat ein eigenes GitHub-Repository `https://github.com/Gewinnernoah/tecstation-plugin-<id>` mit Erklärung (`README.md`), Manifest und GitHub-Releases (`<id>-<version>.zip`):

- `shift-handover` – Schichtübergabe (Notizbuch für das TEC-Team, `authenticated`)
- `checklists` – Checklisten (gemeinsame Listen, `authenticated`)
- `maintenance-board` – Wartung & Garantie (Übersicht aus dem Inventar, `inventory.view`)
- `consumable-orders` – Nachbestellungen (Verbrauchsmaterial bestellen und Lieferungen buchen, Ansicht mit `inventory.view`, Bearbeiten mit `inventory.manage`)
- `duty-roster` – TEC-Dienstplan (Wochenplan, Vertretungen und „Heute im Dienst“, eigene Dienste im Kalenderabo und Benachrichtigung bei Vertretung, Ansicht für alle angemeldeten Konten, Bearbeiten für `staff` und `admin`)
- `equipment-licenses` – Geräteführerscheine & Einweisungen (Nachweise für Inventargeräte mit Fristen, Widerruf, Schnellprüfung, Personenansicht, Statusfilter und Druckblätter, Ansicht mit `inventory.view`, Bearbeiten mit `inventory.manage`)
- `today-overview` – Heute im TEC (Tagesübersicht über Dienstplan, Schichtübergabe, Geräteführerscheine, Nachbestellungen und Checklisten mit direkten Links, `authenticated`; Nachweise und Bestellungen nur mit `inventory.view`)
- `erklaerung` – Erklärung (eigenständige HTML-Seite `erklaerung.html`, die alle Tools und Funktionen verständlich erklärt; als Erweiterung unter **Erweiterungen → Erklärung** eingebunden, `authenticated`, ohne Serverdatei und ohne eigene API-Routen; dieselbe Datei kann unverändert extern gehostet werden)
- `events` – Veranstaltungen (Veranstaltungsseite mit Planung, Aufgaben, Technik, Zeitplan, Personal, Material, Budget, Dokumenten und Nachbereitung, `events.view`; Daten und Kern-APIs bleiben im Kern, alte Pfade `#/events...` leiten auf die Erweiterung um)
- `network-diagnostics` – Netzwerkdiagnose (Seite Netzwerk mit Raumqualität, Handlungsbedarf, Messverlauf und Ausfällen, `monitoring.view`; Daten und Kern-APIs bleiben im Kern, alter Pfad `#/monitoring` leitet auf die Erweiterung um)
- `password-manager` – Passwortmanager (Seite Passwörter mit verschlüsselten Zugangsdaten, Kategorien, Suche, Notiz-Entsperrung und protokollierter Anzeige, `passwords.view`; Daten, Verschlüsselung und Kern-APIs bleiben im Kern, alter Pfad `#/vault` leitet auf die Erweiterung um)
- `3d-print` – 3D-Druck (Seite 3D-Druck mit Druckwarteschlange, Modellvorschau, Filamentbestand, Druckerwartung und Auswertung, `prints.request`; Daten, Dateien und Kern-APIs bleiben im Kern, alte Pfade `#/prints...` leiten auf die Erweiterung um)
- `baukasten` – Baukasten (Anpassung im Baukasten-Stil: Farben, Schrift, Dichte, Seitenleiste, Hinweisleiste, eigene Navigationslinks, Ausblenden von Navigationspunkten und eigenes CSS; Konfiguration im Plugin-Speicher, Bedienseite unter **Anpassung → Baukasten** nur mit `settings.manage`, Anwendung für alle angemeldeten Konten, `authenticated`)
- `stashcat` – schul.cloud (Stashcat) (Benachrichtigungsform: sendet Nachrichten ab Mindeststufe in einen schul.cloud-Kanal, optional verschlüsselt; Zugangsdaten nur aus `TEC_STASHCAT_PASSWORD` und `TEC_STASHCAT_ENCRYPTION_PASSWORD`, Bedienseite unter **Benachrichtigungen → schul.cloud (Stashcat)**, `settings.manage`)
- `email-notify` – E-Mail-Benachrichtigungen (Benachrichtigungsform: versendet Nachrichten ab Mindeststufe per SMTP an bis zu 10 Empfänger, optional TLS/STARTTLS; SMTP-Passwort nur aus `TEC_SMTP_PASSWORD` oder `TEC_SMTP_PASS`, Bedienseite unter **Benachrichtigungen → E-Mail**, `settings.manage`)

Die Erklärungsseite liegt als einzelne, vollständig eigenständige Datei unter `tools/plugin-src/erklaerung/erklaerung.html` (CSS eingebettet, kein JavaScript, keine externen Dateien). Zum externen Hosten die Datei auf einen beliebigen Webserver kopieren oder direkt im Browser öffnen; zum Einbetten eignet sich ein `<iframe>`. Die Erweiterung liefert die Datei über `/api/plugins/erklaerung/assets/erklaerung.html` aus und zeigt sie auf der Seite `/plugins/erklaerung` an.

Jede Erweiterung erhält automatisch eine eigene Berechtigung `plugin.<id>.use` und ist standardmäßig nur für die Administration sichtbar. Weitere Konten erhalten Zugriff unter **Benutzer & Berechtigungen** in der Gruppe **Erweiterungen**; die Manifest-Berechtigung (z. B. `events.view`) gilt zusätzlich, sofern sie nicht `authenticated` ist.

Jede `plugin.json` enthält im Feld `docs` die Adresse ihrer `README.md` und im Feld `repository` die Adresse des eigenen GitHub-Repositories. Die Oberfläche zeigt unter **Einstellungen → Erweiterungen** den Button **Doku (GitHub)** und installiert Erweiterungen per GitHub-Link; neue Releases werden automatisch eingespielt. Auf dem Server (bei gestopptem Server) gehen Installation und Updates auch per CLI:

```bash
bun run plugins -- --help
bun run plugins -- install https://github.com/Gewinnernoah/tecstation-plugin-events
bun run plugins -- update
bun run plugins -- list
```

Fertige Pakete bauen:

```bash
bun run tools/build-plugins.ts
```

Der Befehl schreibt die ZIP-Dateien standardmäßig nach `data/plugins`. Ein anderes Zielverzeichnis kann als erstes Argument angegeben werden. Die Release-ZIPs werden in den jeweiligen GitHub-Repositories unter **Releases** veröffentlicht.

Der Client der Erweiterung `events` wird aus den Quellen unter `tools/plugin-src/events-src/` mit `bun run tools/build-events-client.ts` gebaut und als `tools/plugin-src/events/client.js` abgelegt.
