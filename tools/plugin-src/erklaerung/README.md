# Erklärung

Eigenständige HTML-Seite, die alle Tools und Funktionen von TEC Station verständlich erklärt. Sie wird als mitgelieferte Erweiterung `erklaerung` eingebunden und kann unabhängig davon auf jedem Webserver oder direkt im Browser geöffnet werden.

## Funktionen

- **Erklärungsseite als normale HTML-Seite:** Eine einzelne Datei `erklaerung.html` mit eingebettetem CSS, ohne JavaScript, ohne externe Schriften, Bilder oder Skripte.
- **Als Erweiterung eingebunden:** Die Seite erscheint unter **Erweiterungen → Erklärung** (`#/plugins/erklaerung`) in einem eigenen Bereich. Zusätzlich gibt es Schaltflächen **In neuem Tab öffnen** und **Drucken**.
- **Extern hostbar:** `erklaerung.html` lässt sich unverändert auf einem beliebigen Webserver (Intranet, Schulserver, GitHub Pages usw.) ablegen, direkt per Doppelklick öffnen oder per `<iframe>` in andere Seiten einbetten. Die Seite benötigt keine Verbindung zu TEC Station.
- **Vollständiger Überblick:** Grundlagen und Anmeldung, Rollen und Rechte, Arbeitsbereich, Ausstattung, Support, Gebäude und Auswertungen, alle mitgelieferten Erweiterungen, Administration, typische Abläufe sowie Hinweise zum Einbetten und Hosten.
- **Gut lesbar und druckbar:** Inhaltsverzeichnis mit Sprungmarken, helle und dunkle Darstellung je nach Systemeinstellung und eine Druckansicht ohne Navigation.

## Berechtigung

`authenticated` im Manifest. Zusätzlich gilt die eigene Erweiterungsberechtigung `plugin.erklaerung.use`. Wie alle Erweiterungen ist sie standardmäßig nur für die Administration sichtbar und wird unter **Benutzer & Berechtigungen** in der Gruppe **Erweiterungen** für weitere Konten freigegeben.

## Extern hosten

Die Datei `erklaerung.html` aus diesem Ordner auf den Webserver kopieren. Es sind keine weiteren Dateien nötig. Zum Einbetten:

```html
<iframe src="erklaerung.html" title="Erklärung TEC Station" style="width:100%;height:80vh;border:0"></iframe>
```

Im Paket liegt die Seite unter `erklaerung.html` und wird über `/api/plugins/erklaerung/assets/erklaerung.html` ausgeliefert.

## API

Die Erweiterung registriert keine eigenen API-Routen und speichert keine Daten.

## Installation

Die Erweiterung gehört zu den mitgelieferten Quellen unter `tools/plugin-src/erklaerung` und wird mit dem Build-Werkzeug als ZIP gebaut:

```bash
bun run tools/build-plugins.ts
```

Anschließend `erklaerung-1.0.0.zip` unter **Administration → Einstellungen → Erweiterungen** installieren.
