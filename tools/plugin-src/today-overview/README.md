# Tagesübersicht

Tagesübersicht über alle Erweiterungen. Die Seite bündelt die wichtigsten Informationen für den Start in den Tag und verlinkt direkt zu den jeweiligen Erweiterungen.

## Funktionen

- **Heute im Dienst:** alle Dienste des heutigen Tages aus dem TEC-Dienstplan, mit Vertretungen, Notizen und „Jetzt im Dienst“. Link zum Dienstplan.
- **Offene Übergaben:** offene Notizen aus der Schichtübergabe, wichtige zuerst. Link zum Übergabebuch.
- **Nachweise mit Frist:** abgelaufene und in den nächsten 30 Tagen ablaufende Geräteführerscheine und Einweisungen (nur mit `inventory.view`). Link zu den Geräteführerscheinen.
- **Offene Bestellungen:** offene Nachbestellungen mit Status „Bestellt“ oder „Wird gebucht“ (nur mit `inventory.view`). Link zu den Nachbestellungen.
- **Offene Checklisten:** Checklisten mit noch offenen Punkten und Fortschritt. Link zu den Checklisten.
- Die Seite nutzt das Schuldatum und die Uhrzeit aus `/api/refs` und aktualisiert sich bei einem Tageswechsel oder wenn ein Dienst beginnt oder endet.

Die Daten werden nur gelesen. Die Übersicht legt im Plugin-Speicher keine eigenen Daten ab; sie liest die Speicherwerte der Erweiterungen `duty-roster`, `shift-handover`, `equipment-licenses`, `consumable-orders` und `checklists` über die schreibgeschützte Plugin-API.

## Berechtigung

`authenticated` – alle angemeldeten Konten sehen die Seite. Die Bereiche Nachweise und Bestellungen erscheinen nur für Konten mit `inventory.view`.

## API

- `GET /overview` – Tagesdaten aus allen Erweiterungen, gefiltert nach den Rechten des Kontos. Ohne `inventory.view` sind Nachweise und Bestellungen leer und als nicht verfügbar markiert.
