# TEC-Dienstplan

Wochenplan und Vertretungen für den TEC-Dienst. Alle angemeldeten Konten sehen, wer heute und in der aktuellen Woche Dienst hat. Das TEC-Team und die Administration tragen Dienste ein und organisieren Vertretungen.

## Funktionen

- **Wochenplan:** Montag bis Sonntag mit Wochenwechsel (vorherige Woche, nächste Woche, diese Woche) und Hervorhebung des heutigen Tages.
- **Heute im Dienst:** alle Dienste des heutigen Tages, sortiert nach Beginn, mit Zeitraum, Person, Vertretung und Notiz. Ein laufender Dienst wird mit „Jetzt im Dienst“ markiert.
- **Dienst eintragen:** Datum, Beginn, Ende, optionale Bezeichnung (Standard: „Dienst“), Person aus der vorhandenen Benutzerliste und optionale Notiz.
- **Vertretungen:** Für einen Dienst kann eine andere Person als Vertretung eingetragen, geändert oder entfernt werden. Die ursprünglich eingeteilte Person bleibt sichtbar; die Vertretung wird mit Grund angezeigt. Wird eine Vertretung neu eingetragen oder gewechselt, erhält die Vertretung eine Benachrichtigung in TEC Station mit Link zum Dienstplan. Wird eine Vertretung gewechselt oder entfernt, erhält die bisherige Vertretung eine Nachricht, dass sie nicht mehr eingetragen ist.
- **Kalenderabo:** Eigene Dienste und übernommene Vertretungen erscheinen im persönlichen Kalenderabo (`/api/calendar/token` bzw. `/api/calendar/export.ics`). Ein Dienst, für den eine andere Person als Vertretung eingetragen ist, erscheint nicht mehr im Kalender der ursprünglich eingeteilten Person.
- **Dienste löschen:** Dienste können samt Vertretung entfernt werden.
- Die Personenauswahl und die Anzeigenamen kommen aus der vorhandenen Referenz-API `/api/refs`. Gespeichert wird zusätzlich eine Momentaufnahme des Namens, damit alte Einträge lesbar bleiben.

## Berechtigung

`authenticated` – alle angemeldeten Konten können den Dienstplan und „Heute im Dienst“ sehen.

Zum Eintragen, Vertreten, Entfernen und Löschen sind `staff` und `admin` berechtigt. Andere Konten sehen die Seite nur zur Ansicht.

## API

- `GET /entries` – alle Dienste, Ansichtsrechte und Grenzen.
- `POST /entries` – Dienst eintragen.
- `POST /entries/:id/substitute` – Vertretung eintragen oder ändern.
- `DELETE /entries/:id/substitute` – Vertretung entfernen.
- `DELETE /entries/:id` – Dienst löschen.

## Speicher

Die Dienste liegen im Plugin-Speicher unter dem Schlüssel `entries`. Es passen höchstens 500 Dienste hinein; bei Bedarf wird der älteste Eintrag nach Datum und Beginn entfernt. Bezeichnungen sind auf 80 Zeichen, Notizen und Vertretungsgründe auf 240 Zeichen begrenzt. Zusätzlich prüft das Plugin die Größe des Speicherwerts (maximal etwa 230.000 Zeichen).
