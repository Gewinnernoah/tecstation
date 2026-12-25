# E-Mail-Benachrichtigungen

Erweiterung für TEC Station, die Benachrichtigungen per E-Mail über einen SMTP-Server versendet.

## Funktionen

- **Eigener Benachrichtigungskanal:** TEC Station legt Benachrichtigungen ab der eingestellten Mindeststufe in der Versandwarteschlange ab. Der Kern stellt sie über die Erweiterung zu, unabhängig vom Kern-Webhook und vom Kern-E-Mail-Versand.
- **Empfänger:** Eine oder mehrere Adressen, getrennt durch Komma oder Semikolon, maximal 10 Empfänger.
- **SMTP:** Host, Port, implizites TLS (Port 465) und StartTLS (automatisch, wenn der Server es anbietet), Anmeldung per `AUTH LOGIN` und Absenderadresse.
- **Mindeststufe:** Info, Erfolg, Warnung (Standard) oder kritisch.
- **Testnachricht:** Die Administration kann den Versand direkt auf der Einstellungsseite prüfen.
- **Keine Passwörter im Speicher:** Das SMTP-Passwort wird nur aus einer Umgebungsvariable gelesen.

## Einrichtung

1. Umgebungsvariable des TEC-Station-Servers setzen und den Dienst neu starten:

   ```bash
   TEC_SMTP_PASSWORD=...   # SMTP-Passwort (TEC_SMTP_PASS wird ebenfalls akzeptiert)
   ```

   Die Variable ist nur nötig, wenn ein SMTP-Benutzer konfiguriert ist. Ohne Benutzer wird keine Anmeldung versendet.

2. Erweiterung installieren und unter **Benachrichtigungen → E-Mail** öffnen.
3. SMTP-Server, Port, Empfänger und Absenderadresse eintragen. Für Port 465 „TLS direkt beim Verbinden“ aktivieren.
4. **Speichern** und anschließend **Testnachricht senden** wählen. Erst danach den Versand aktivieren.

## Rechte und Speicherung

Die Erweiterung benötigt `settings.manage`; nur die Administration sieht die Einstellungsseite und kann speichern oder testen. Die Erweiterung erhält zusätzlich automatisch `plugin.email-notify.use`. Die Konfiguration liegt im Plugin-Speicher (`config`) und enthält keine Passwörter. `GET /api/plugins/email-notify/config` liefert nur, ob die Umgebungsvariable gesetzt ist.

## API

| Methode | Pfad | Beschreibung |
| --- | --- | --- |
| `GET` | `/api/plugins/email-notify/config` | Gespeicherte Konfiguration, Standardwerte und Status der Umgebungsvariable |
| `POST` | `/api/plugins/email-notify/config` | Konfiguration speichern und validieren |
| `POST` | `/api/plugins/email-notify/test` | Testnachricht mit der gespeicherten Konfiguration senden |

## Hinweise

Die Erweiterung versendet an alle eingetragenen Empfänger. Fehlgeschlagene Zustellungen wiederholt der Kern wie beim übrigen externen Versand bis zu dreimal; die letzten Versuche stehen in der Versandwarteschlange der Administration unter **Admin → Diagnose**, wo sich fehlgeschlagene Nachrichten erneut senden lassen. Bei einer Änderung der Empfänger gilt die neue Liste für neu eingereihte Benachrichtigungen.

## Installation

Die Erweiterung gehört zu den mitgelieferten Quellen unter `tools/plugin-src/email-notify` und wird mit dem Build-Werkzeug als ZIP gebaut:

```bash
bun run tools/build-plugins.ts
```

Anschließend `email-notify-1.0.0.zip` unter **Administration → Einstellungen → Erweiterungen** installieren.
