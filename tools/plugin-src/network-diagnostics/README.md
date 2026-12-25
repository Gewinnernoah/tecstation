# Netzwerkdiagnose (`network-diagnostics`)

Mitgelieferte Erweiterung für die Seite **Netzwerk** (`monitoring.view`). Sie zeigt aktive Ausfälle, Raumqualität, Handlungsbedarf, Messverlauf und die letzte Messung.

## Kern und Erweiterung

- Die Seite liegt unter `#/plugins/network-diagnostics`; die Navigation führt sie unter **Erweiterungen** als **Netzwerk**.
- Räume, Gebäudeplan/Heatmap, Dashboard, Auswertungen, Hinweise, Wandanzeige und der Scheduler bleiben im Kern und nutzen weiterhin `/api/rooms`, `/api/facilities/*`, `/api/network/*` und `/api/tickets`.
- Der Client liest die Überwachungsübersicht über den Plugin-Proxy `GET /api/plugins/network-diagnostics/proxy/monitor`. Der Proxy reicht nur diese eine Leseanfrage an `/api/facilities/monitor` weiter; die Manifest-Berechtigung `monitoring.view` gilt für Client und Route.
- Der alte Pfad `#/monitoring` bleibt im Kern: Bei aktiver Erweiterung leitet er inklusive Query auf `#/plugins/network-diagnostics` um, sonst zeigt er einen Hinweis auf das fehlende Paket.
- Nach dem Entfernen bleiben Messwerte, Ausfälle, Räume und Einstellungen in der Datenbank erhalten.

## Installation

Die Erweiterung wird als Release `network-diagnostics-1.0.0.zip` veröffentlicht. Im Panel unter **Admin → Einstellungen → Erweiterungen** das Repository als GitHub-Link installieren:

`https://github.com/Gewinnernoah/tecstation-plugin-network-diagnostics`

Alternativ auf dem Server (vorher stoppen):

```bash
bun run plugins -- install https://github.com/Gewinnernoah/tecstation-plugin-network-diagnostics
```

Neue Releases werden im Panel automatisch erkannt und eingespielt.
