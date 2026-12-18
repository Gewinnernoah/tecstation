# Checklisten

Gemeinsame Checklisten für wiederkehrende Abläufe im TEC-Bereich, zum Beispiel Aufbau und Abbau bei Veranstaltungen.

## Funktionen

- Neue Checkliste mit Titel und optionalen ersten Punkten anlegen.
- Punkte hinzufügen, abhaken und entfernen.
- Fortschritt und offene Punkte auf einen Blick sehen.
- Alle Haken zurücksetzen, um eine Liste erneut zu verwenden.
- Listen dürfen alle angemeldeten Konten bearbeiten; löschen dürfen sie die erstellende Person sowie `staff` und `admin`.

## Berechtigung

`authenticated` – alle angemeldeten Konten.

## Speicher

Die Listen liegen im Plugin-Speicher unter dem Schlüssel `lists`. Es passen höchstens 40 Listen mit je 80 Punkten hinein. Zusätzlich prüft das Plugin die Größe des Speicherwerts (maximal etwa 240.000 Zeichen), damit die Grenze des Plugin-Speichers nicht überschritten wird.
