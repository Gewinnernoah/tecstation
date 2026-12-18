# Wartung & Garantie

Kompakte Übersicht für das TEC-Team über alle laufenden Pflegeaufgaben im Inventar.

## Funktionen

- Fällige Wartungen der nächsten 14 Tage mit direkter Verlinkung zum Gerät.
- Garantien, die in den nächsten 60 Tagen auslaufen.
- Aufladbare Geräte, die geladen werden müssen.
- Offene Reparaturen mit Schweregrad und Status.
- Aktualisiert sich automatisch bei Inventaränderungen; zusätzlich gibt es einen Aktualisieren-Knopf.

## Berechtigung

`inventory.view` – alle Konten, die das Inventar ansehen dürfen.

## Datenquelle

Die Seite liest die vorhandenen Endpunkte `/api/inventory/maintenance-due` und `/api/inventory/summary`. Es werden keine eigenen Daten gespeichert.
