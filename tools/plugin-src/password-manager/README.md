# Passwortmanager (`password-manager`)

Mitgelieferte Erweiterung für die Seite **Passwörter** (`passwords.view`). Sie zeigt verschlüsselte Zugangsdaten für Unterprogramme, externe Programme, Dienste und Netzwerkgeräte mit Kategorien, Suche, Notiz-Entsperrung und protokollierter Anzeige.

## Kern und Erweiterung

- Die Seite liegt unter `#/plugins/password-manager`; die Navigation führt sie unter **Erweiterungen** als **Passwörter**. Die Oberfläche, Styles und die Seitennavigation des Passwortmanagers liegen im Paket.
- Datenbanktabellen, Verschlüsselung (`vault.key`, Schlüsselrotation), Berechtigungen, Audit, Backup-Prüfung, Systemcheck und die Kern-APIs `/api/vault...` bleiben im Kern. So funktionieren bestehende Einträge, Sicherungen, Wiederherstellungen und die Kern-Tests unverändert weiter.
- Der Client liest und schreibt ausschließlich über den Plugin-Proxy `/api/plugins/password-manager/proxy/vault...`. Der Proxy erlaubt nur `GET`, `POST`, `PATCH` und `DELETE` unter `/api/vault...`; die Manifest-Berechtigung `passwords.view` gilt für Client, Assets und Proxy. Die Kern-API prüft zusätzlich `passwords.manage`, Kategorie-Rechte und die Zugriffsart je Eintrag.
- Der alte Pfad `#/vault` bleibt im Kern: Bei aktiver Erweiterung leitet er inklusive Query auf `#/plugins/password-manager` um, sonst zeigt er einen Hinweis auf das fehlende Paket.
- Nach dem Entfernen bleiben Einträge, verschlüsselte Passwörter und Notizen sowie Kategoriezuordnungen in der Datenbank erhalten. Ein erneutes Installieren stellt den Zugriff wieder her; die Anzeige benötigt weiterhin das Kontopasswort und bei aktivem 2FA einen zweiten Faktor.

## Installation

Die Erweiterung wird als Release `password-manager-1.0.0.zip` veröffentlicht. Im Panel unter **Admin → Einstellungen → Erweiterungen** das Repository als GitHub-Link installieren:

`https://github.com/Gewinnernoah/tecstation-plugin-password-manager`

Alternativ auf dem Server (vorher stoppen):

```bash
bun run plugins -- install https://github.com/Gewinnernoah/tecstation-plugin-password-manager
```

Neue Releases werden im Panel automatisch erkannt und eingespielt.
