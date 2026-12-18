# Schichtübergabe

Gemeinsames Notizbuch für die Übergabe im TEC-Team.

## Funktionen

- Neue Übergabe-Notiz mit optionaler Markierung **Wichtig** anlegen.
- Notizen als erledigt abhaken oder wieder öffnen.
- Erledigte Einträge bleiben sichtbar und können von der Administration oder vom TEC-Team gesammelt gelöscht werden.
- Eigene Notizen dürfen alle angemeldeten Konten löschen; fremde Notizen nur das TEC-Team (`staff`) und die Administration.

## Berechtigung

`authenticated` – alle angemeldeten Konten.

## Speicher

Die Notizen liegen im Plugin-Speicher unter dem Schlüssel `notes`. Es passen höchstens 180 Notizen mit je 1000 Zeichen hinein. Ist der Speicher voll, werden zuerst alte erledigte Einträge entfernt.
