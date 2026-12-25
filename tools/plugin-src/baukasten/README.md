# Baukasten

Erweiterung für TEC Station zum Anpassen und Personalisieren der Oberfläche im Baukasten-Stil.

## Funktionen

- **Farben & Form:** Akzentfarben, Hintergrund, Oberfläche, Textfarbe, Eckenradius, Schriftart, Schriftgröße, Dichte und Breite der Seitenleiste. Vorlagen setzen sinnvolle Kombinationen.
- **Marke:** Titel in der Seitenleiste und eine kurze Notiz im Seitenleisten-Fuß.
- **Hinweisleiste:** Ankündigung oberhalb des Inhalts mit Ton (Info, Warnung, Erfolg, Kritisch), optionalem Link und Ausblenden je Sitzung.
- **Navigation:** Navigationspunkte ausblenden und bis zu 8 eigene Links ergänzen (interner Pfad wie `/tickets` oder `https://…`).
- **Eigenes CSS:** Zusätzliche Stilregeln (maximal 20.000 Zeichen), die als eigener `<style>`-Block eingebunden werden.
- **Import/Export/Reset:** Konfiguration als JSON exportieren, importieren und auf die Standardwerte zurücksetzen.

## Rechte und Speicherung

Die Erweiterung wird für alle angemeldeten Konten geladen, damit die Anpassungen überall wirken. Die Einstellungen liegen im Plugin-Speicher (`config`) und werden über `GET /api/plugins/baukasten/config` gelesen. Schreiben, Zurücksetzen sowie die Bedienseite unter **Anpassung → Baukasten** sind Konten mit dem Recht `settings.manage` vorbehalten; der Server prüft dies bei jedem Schreibzugriff erneut. Einstellungen werden über alle offenen Sitzungen verteilt.

Das eigene CSS wird nur von der Administration gepflegt und per `textContent` eingebunden. Es kann die Oberfläche vollständig verändern; bei Problemen hilft Zurücksetzen oder das Entfernen der Erweiterung.

## API

| Methode | Pfad | Beschreibung |
| --- | --- | --- |
| `GET` | `/api/plugins/baukasten/config` | Aktuelle Konfiguration, Standardwerte und `can_manage` |
| `POST` | `/api/plugins/baukasten/config` | Konfiguration speichern (`settings.manage`) |
| `POST` | `/api/plugins/baukasten/reset` | Auf Standardwerte zurücksetzen (`settings.manage`) |

## Installation

Die Erweiterung gehört zu den mitgelieferten Quellen unter `tools/plugin-src/baukasten` und wird mit dem Build-Werkzeug als ZIP gebaut:

```bash
bun run tools/build-plugins.ts
```

Anschließend `baukasten-1.0.0.zip` unter **Administration → Einstellungen → Erweiterungen** installieren.
