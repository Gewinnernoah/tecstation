# Plugin-Quellen

Hier unter `tools/plugin-src/` liegen die Quellen der mitgelieferten Erweiterungen:

- `shift-handover` – Schichtübergabe (Notizbuch für das TEC-Team, `authenticated`)
- `checklists` – Checklisten (gemeinsame Listen, `authenticated`)
- `maintenance-board` – Wartung & Garantie (Übersicht aus dem Inventar, `inventory.view`)
- `consumable-orders` – Nachbestellungen (Verbrauchsmaterial bestellen und Lieferungen buchen, Ansicht mit `inventory.view`, Bearbeiten mit `inventory.manage`)
- `duty-roster` – TEC-Dienstplan (Wochenplan, Vertretungen und „Heute im Dienst“, eigene Dienste im Kalenderabo und Benachrichtigung bei Vertretung, Ansicht für alle angemeldeten Konten, Bearbeiten für `staff` und `admin`)
- `equipment-licenses` – Geräteführerscheine & Einweisungen (Nachweise für Inventargeräte mit Fristen, Widerruf, Schnellprüfung, Personenansicht, Statusfilter und Druckblätter, Ansicht mit `inventory.view`, Bearbeiten mit `inventory.manage`)
- `today-overview` – Heute im TEC (Tagesübersicht über Dienstplan, Schichtübergabe, Geräteführerscheine, Nachbestellungen und Checklisten mit direkten Links, `authenticated`; Nachweise und Bestellungen nur mit `inventory.view`)

Fertige Pakete bauen:

```bash
bun run tools/build-plugins.ts
```

Der Befehl schreibt die ZIP-Dateien standardmäßig nach `data/plugins`. Ein anderes Zielverzeichnis kann als erstes Argument angegeben werden.
