# Geräteführerscheine & Einweisungen

Nachweise für Geräte im Inventar: Wer hat einen Geräteführerschein, wer wurde eingewiesen, und welche Nachweise laufen bald ab?

## Funktionen

- **Nachweise verwalten:** Geräteführerscheine und Einweisungen für Personen aus der Benutzerliste und Geräte aus dem Inventar anlegen, bearbeiten und löschen. Je Person, Gerät und Art gibt es einen aktuellen Nachweis.
- **Gültigkeit im Blick:** Jeder Nachweis hat ein Ausstellungsdatum und optional ein Ablaufdatum. Ohne Ablaufdatum gilt er unbefristet. Die Seite markiert gültige, bald ablaufende (innerhalb von 30 Tagen), abgelaufene und widerrufene Nachweise.
- **Widerruf:** Nachweise können widerrufen und der Widerruf kann wieder aufgehoben werden. Widerrufene Nachweise bleiben sichtbar, gelten aber nicht mehr als gültig.
- **Schnellprüfung:** Person und Gerät auswählen und sofort sehen, ob ein gültiger Geräteführerschein oder eine gültige Einweisung vorliegt.
- **Personenansicht:** Zwischen der Listenansicht und einer Ansicht pro Person wechseln. Die Personenansicht zeigt alle Nachweise einer Person mit Statuszusammenfassung.
- **Statusfilter:** Die Nachweise nach Status filtern (alle, gültig, läuft bald ab, abgelaufen, widerrufen). Der Filter gilt für die Liste und die Personenansicht.
- **Drucken:** Ein Druckblatt für eine Person (Nachweisübersicht mit Platz für Unterschriften) oder eine Übersichtsliste der angezeigten Nachweise drucken. Der Druck ist auch im Lesemodus möglich.
- **Inventarbezug:** Gerätename, Inventarnummer und Kategorie werden aus dem Inventar übernommen und im Nachweis gespeichert. Wird ein Gerät später archiviert oder gelöscht, bleibt der Nachweis mit den gespeicherten Angaben lesbar.
- **Tagesaktuelle Fristen:** Die Seite nutzt das aktuelle Schuldatum aus `/api/refs` und aktualisiert die Anzeige bei einem Tageswechsel.

## Berechtigung

`inventory.view` – alle Konten, die das Inventar ansehen dürfen, können Nachweise und die Schnellprüfung sehen.

Zum Anlegen, Bearbeiten, Widerrufen, Aufheben des Widerrufs und Löschen wird `inventory.manage` benötigt. Andere Konten sehen die Seite nur zur Ansicht.

## API

- `GET /records` – alle Nachweise, Ansichtsrechte und Grenzen.
- `POST /records` – Nachweis anlegen.
- `PATCH /records/:id` – Nachweis bearbeiten. Beim Wechsel von Gerät oder Person müssen die zugehörigen gespeicherten Angaben (`item_name`, `item_inv_no`, `item_category` bzw. `user_name`) mitgegeben werden.
- `POST /records/:id/revoke` – Nachweis widerrufen.
- `DELETE /records/:id/revoke` – Widerruf aufheben.
- `DELETE /records/:id` – Nachweis löschen.

## Speicher

Die Nachweise liegen im Plugin-Speicher unter dem Schlüssel `records`. Es passen höchstens 500 Nachweise hinein; bei Erreichen der Grenze wird ein neuer Nachweis abgelehnt, damit keine Sicherheitsnachweise automatisch verschwinden. Gerätenamen sind auf 160 Zeichen, Inventarnummern auf 60, Kategorien auf 80, Personennamen und ausstellende Stellen auf 120 und Notizen auf 240 Zeichen begrenzt. Zusätzlich prüft das Plugin die Größe des Speicherwerts (maximal etwa 230.000 Zeichen).
