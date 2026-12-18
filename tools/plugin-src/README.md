# Plugin-Quellen

Hier unter `tools/plugin-src/` liegen die Quellen der mitgelieferten Erweiterungen:

- `shift-handover` – Schichtübergabe (Notizbuch für das TEC-Team, `authenticated`)
- `checklists` – Checklisten (gemeinsame Listen, `authenticated`)
- `maintenance-board` – Wartung & Garantie (Übersicht aus dem Inventar, `inventory.view`)

Fertige Pakete bauen:

```bash
bun run tools/build-plugins.ts
```

Der Befehl schreibt die ZIP-Dateien standardmäßig nach `data/plugins`. Ein anderes Zielverzeichnis kann als erstes Argument angegeben werden.
