# schul.cloud (Stashcat)

Erweiterung für TEC Station, die Benachrichtigungen als Nachrichten über schul.cloud (Stashcat) in einen Kanal sendet.

## Funktionen

- **Eigener Benachrichtigungskanal:** TEC Station legt Benachrichtigungen ab der eingestellten Mindeststufe in der Versandwarteschlange ab. Der Kern stellt sie über die Erweiterung zu, unabhängig vom Kern-Webhook und E-Mail-Versand.
- **Zielkanal:** Nachrichten werden im angegebenen Kanal von dem angegebenen schul.cloud-Konto veröffentlicht.
- **Verschlüsselung:** Standardmäßig verschlüsselt die Erweiterung den Nachrichtentext mit dem Kanalschlüssel (RSA-OAEP für den Schlüsselaustausch, AES-CBC für den Text). Ohne Verschlüsselung wird der Text im Klartext gesendet, sofern der Kanal das erlaubt.
- **Mindeststufe:** Info, Erfolg, Warnung (Standard) oder kritisch.
- **Testnachricht:** Die Administration kann den Versand direkt auf der Einstellungsseite prüfen.
- **Keine Passwörter im Speicher:** Das Kontopasswort und das Verschlüsselungspasswort werden nur aus Umgebungsvariablen gelesen.

## Einrichtung

1. Umgebungsvariablen des TEC-Station-Servers setzen und den Dienst neu starten:

   ```bash
   TEC_STASHCAT_PASSWORD=...            # Passwort des schul.cloud-Kontos
   TEC_STASHCAT_ENCRYPTION_PASSWORD=... # Passwort für den privaten Stashcat-Schlüssel
   ```

   `TEC_STASHCAT_ENCRYPTION_PASSWORD` ist nur bei aktivierter Verschlüsselung nötig.

2. Erweiterung installieren und unter **Benachrichtigungen → schul.cloud (Stashcat)** öffnen.
3. E-Mail-Adresse, Kanal-ID, Geräte-ID (Standard `tecstation`) und Mindeststufe eintragen. Die Stashcat-Adresse ist standardmäßig `https://api.stashcat.com`.
4. **Speichern** und anschließend **Testnachricht senden** wählen. Erst danach den Versand aktivieren.

## Rechte und Speicherung

Die Erweiterung benötigt `settings.manage`; nur die Administration sieht die Einstellungsseite und kann speichern oder testen. Die Erweiterung erhält zusätzlich automatisch `plugin.stashcat.use`. Die Konfiguration liegt im Plugin-Speicher (`config`) und enthält keine Passwörter. `GET /api/plugins/stashcat/config` liefert nur, ob die Umgebungsvariablen gesetzt sind.

## API

| Methode | Pfad | Beschreibung |
| --- | --- | --- |
| `GET` | `/api/plugins/stashcat/config` | Gespeicherte Konfiguration, Standardwerte und Status der Umgebungsvariablen |
| `POST` | `/api/plugins/stashcat/config` | Konfiguration speichern und validieren |
| `POST` | `/api/plugins/stashcat/test` | Testnachricht mit der gespeicherten Konfiguration senden |

## Hinweise

Die Anbindung nutzt die Stashcat-HTTP-API, die nicht offiziell dokumentiert ist. Änderungen an schul.cloud oder Stashcat können Zustellung und Verschlüsselungsverfahren beeinflussen. Bei Fehlern stehen die letzten Versuche in der Versandwarteschlange der Administration unter **Admin → Diagnose**; fehlgeschlagene Zustellungen lassen sich dort erneut senden. Die Erweiterung wiederholt fehlgeschlagene Zustellungen wie der Kern-Versand bis zu dreimal.

## Installation

Die Erweiterung gehört zu den mitgelieferten Quellen unter `tools/plugin-src/stashcat` und wird mit dem Build-Werkzeug als ZIP gebaut:

```bash
bun run tools/build-plugins.ts
```

Anschließend `stashcat-1.0.0.zip` unter **Administration → Einstellungen → Erweiterungen** installieren.
