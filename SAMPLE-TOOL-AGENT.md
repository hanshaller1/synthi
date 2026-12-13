# Auftrag: Samples mit einem Plugin bearbeiten, zuerst da_fiasco (SMP-01)

> **Umgesetzt, Stand 13. Dezember 2026.** Nach dem Review weicht die Umsetzung in diesen Punkten vom Auftrag ab; maßgeblich sind `PLUGINS.md` und `BACKLOG.md`:
>
> - **A3, Übernehmen:** Der Vorlauf ist ein ganzer Durchlauf des Ergebnisses. Danach startet `align()` Quelle und Uhren neu. Die Vorlage bleibt auch nach mehrmaligem Übernehmen erhalten, und das offene Werkzeug bearbeitet weiter die Vorlage.
> - **A4/A5, Fenster:** Takte, Tempo-Quelle, ÜBERNEHMEN und ZURÜCK ZUR VORLAGE stehen im Werkzeug-Fenster. Es öffnet groß und lässt sich neben den Editor stellen.
> - **B1/B3, Oberfläche:** PERFORM entfällt. Makros und PAD X/Y stehen neben MAIN, ihre Ziele auf ANIMATE. STOP und SCRATCH rasten ein.

Dieser Auftrag setzt **SMP-01** aus `C:\Projekte\synthi\BACKLOG.md` um. Ein Effekt-Plugin kann künftig als **Sample-Werkzeug** dienen: Im Dialog „Sample bearbeiten“ öffnet es das aufgenommene Sample, man hört es durch das Werkzeug vor, und PHASE rendert das Ergebnis offline als neue Aufnahme.

Das erste Werkzeug ist die komplette da_fiasco-App (App-Name DEBACLE) als eigenes großes Artefakt.

Der Auftrag hat **zwei Teile in zwei Repositories**. Sie können von verschiedenen Agenten bearbeitet werden, Teil B schon parallel zu anderer Arbeit in PHASE (siehe „Reihenfolge und Startbedingungen“):

- **Teil A – PHASE** (`C:\Projekte\synthi`): Vertragserweiterung 1.3 und Einbau in den Sampling-Dialog.
- **Teil B – da_fiasco** (`C:\Projekte\da_fiasco`): das Artefakt `fiasco-lab` mit kompletter Engine und Oberfläche.

**Maßgeblich bleiben:**

- `C:\Projekte\synthi\AGENTS.md` (gilt für Teil A)
- `C:\Projekte\synthi\PLUGIN-AGENT.md` („PA §n“; gilt für Teil B und beschreibt den Vertrag)
- `src/plugin-api.ts` und `PLUGINS.md` in PHASE

Zeilenangaben beziehen sich auf den Stand vom 10. Dezember 2026 und dienen nur der Orientierung.

---

## Reihenfolge und Startbedingungen

Stand 10. Dezember 2026, angepasst auf Wunsch des Nutzers: Teil B darf parallel laufen.

1. **Teil B darf sofort beginnen, auch parallel zum Channel Strip.**
   - Die Fiasco-Effekt-Plugins aus `FIASCO-PLUGIN-AGENT.md` sind fertig und gepusht (da_fiasco `acfff6d`, `5deb7b0`, `462e869`). In da_fiasco arbeitet kein anderer Agent mehr. Es arbeiten nie zwei Agenten gleichzeitig darin.
   - Teil B baut `fiasco-lab` gegen den Vertrag, wie A1 ihn festlegt. Der Build darf in dasselbe `tools/build-plugin.mjs`.
   - Bis Teil A in `main` ist, lehnt PHASE das Artefakt ab („Unbekannte Verwendung in uses.“, `plugin-api.ts`, etwa Zeile 208). Bis dahin prüft Teil B nur außerhalb von PHASE (B4: App unverändert, Offline-Render). Die Prüfung in PHASE folgt, sobald Teil A gemergt ist.
   - Muss Teil A beim Vertrag von A1 abweichen, sagt sein Agent das dem Nutzer, und Teil B zieht nach.
2. **Teil A erst nach dem Channel Strip.** In `C:\Projekte\synthi` entsteht gerade MIX-01 auf dem Branch `feature/channel-strip`.
   - Es gibt nur diese eine Arbeitskopie: keine weiteren Klone, keine Worktrees.
   - Beide Aufträge ändern dieselben Dateien, unter anderem `App.tsx`, `help-content.ts` und das CSS.
   - Beide erzeugen `index.html`, `docs/index.html` und `release/PHASE.html` neu.

   Teil A beginnt deshalb erst, wenn `feature/channel-strip` in `main` gemergt ist, auf einem eigenen Branch von `main`. Die REC-01-Arbeit ist inzwischen committet und keine Startbedingung mehr.
3. **PHASE nur zum Testen benutzen, solange dort ein anderer Agent arbeitet.**
   - Startet der Agent von Teil B PHASE (`npm run dev`), ändert er in `C:\Projekte\synthi` keine Datei und wechselt keinen Branch.
   - Es läuft höchstens ein Entwicklungsserver gleichzeitig.
   - Am besten testet er, wenn der andere Agent gerade eine Etappe abgeschlossen hat.
4. **`apiVersion` bleibt 1.** Version 1.3 ist eine Ergänzung wie 1.1 und 1.2.
5. Fremde Änderungen nie überschreiben, verwerfen oder stashen. Nach jeder Etappe committen und berichten. Gepusht wird nur nach Rückfrage.

---

# Teil A – PHASE

## A0. Vor dem ersten Code

1. `git status` und `git fetch`; Startbedingungen oben prüfen.
2. Dem Nutzer einen kurzen Plan vorlegen, mit den Vorbildern für die Oberfläche (`AGENTS.md`).
3. Fragen, nicht raten:
   - **Tempo-Quelle als Voreinstellung:** das Projekttempo, oder abgeleitet aus der Sample-Länge („das Sample sind N Takte“)? Empfehlung: Projekttempo, die Ableitung als Wahl daneben.
   - **Schließt „Übernehmen“ das Werkzeug-Fenster?** Empfehlung: nein. Man kann weiter drehen und erneut übernehmen.

## A1. Vertragserweiterung 1.3 (entschieden)

In `src/plugin-api.ts`:

- **Neuer Einsatzort und neue Platzierung:**
  - `PLUGIN_USES` und `PluginPlacement` bekommen `"sample"`.
  - Ein Plugin mit `uses: ['sample']` muss `ui` mitliefern; sonst lehnt PHASE es mit einer klaren Meldung ab.
- **`PluginCreateOptions`:** neu `source?: { channels: Float32Array[]; sampleRate: number }` und `playing?: boolean`.
  - Bei `playing: true` spielt das Werkzeug seine Quelle **ab dem ersten Sample**.
  - Alles, was der erste Block braucht (Zustand, Quelle, Tempo, Abspielen), kommt über `create` und landet im Prozessor in `processorOptions`. Port-Nachrichten kommen offline womöglich erst nach den ersten Blöcken an (PA §5).
- **Abspielen, Stoppen, neue Quelle:** über das vorhandene `command(name, data)` mit `"play"`, `"stop"` und `"source"`. Es gibt keine neuen Pflichtmethoden.
- **Dokumentation:** Abschnitt „Erweiterung 1.3: Sample-Werkzeug“ in `PLUGINS.md` und `PLUGIN-AGENT.md`.
  - Platzierung `sample`: kein Projekt, kein Undo, Zustand im Browser.
  - Quelle per `create`.
  - `playing`.
  - Abspielen und Stoppen per `command`.

## A2. Plugin-Host und Einstellungen

- **`plugin-host.ts`:** `OFFERED_USES` enthält `sample` von selbst, weil nur `master` ausgenommen ist. `pluginsFor('sample')` liefert die Werkzeuge.
- **Studio-Einstellungen → Effekt-Plugins → „Angeboten in“:** braucht eine Beschriftung für den neuen Ort, z. B. „Sample“.

## A3. Einbau in „Sample bearbeiten“ (`src/Sampling.tsx`)

- **Knopf** „MIT FIASCO BEARBEITEN“ neben VORHÖREN. Bei mehreren Werkzeugen zeigt ein `Select` die Wahl, und der Knopf heißt „MIT WERKZEUG BEARBEITEN“. Ohne Werkzeug gibt es keinen Knopf.
- **Quelle:** der getrimmte Bereich Start–Ende der aktuellen Aufnahme, ohne die Loop-Punkte des Editors, über `previewAudio` bzw. die Trim-Werte.
  - **Immer Kopien übergeben:** `setSource` in da_fiasco blendet die Kanten der Kanäle direkt im Array aus (1,5-ms-Fade an der Nahtstelle), und die App überträgt die Puffer per Transfer. Ohne Kopie würde die Aufnahme im Editor verändert oder unbrauchbar.
- **Vorhören (live):**
  - eine Instanz über `PluginRunner` (`master-plugin.ts`), angelegt mit `source` und Zustand
  - Ausgang wie bei `playPreview` an `engine.analyser`, also hörbar und messbar, aber nie gesampelt
  - prüfen, dass dieser Weg auch nicht in der neuen Audio-Aufnahme von REC-01 landet; dazu den Abgriff von REC-01 lesen
  - Abspielen startet erst nach einer Benutzerinteraktion (`AGENTS.md`)
- **Übernehmen:** Länge in Takten (`Select`: 1, 2, 4, 8, 16) und Tempo-Quelle (Segment-Knöpfe). Ablauf:
  1. `new OfflineAudioContext(2, frames, take.sampleRate)`
  2. `preparePluginWorklets(ctx, [id])` vor `create`, wie beim WAV-Export
  3. `create` mit Zustand, Kopie der Quelle, Tempo und `playing: true`
  4. Render mit **Vorlauf** (ein Durchlauf der Quelle oder ein Takt, das längere von beiden), danach den Vorlauf abschneiden. So sind die Ausklänge der Effekte am Loop-Punkt schon „warm“, und das Ergebnis loopt sauber.
  5. Das Ergebnis wird eine **neue Aufnahme** (`setTake`, `defaultEdit`, Eintrag ungespeichert, Name z. B. „<Name> · Fiasco“). Die bisherige Aufnahme bleibt als „ZURÜCK ZUR VORLAGE“ eine Stufe erhalten.
- **48 s:** Die Grenze `MAX_SAMPLE_SECONDS` gilt für das Ergebnis ohne Vorlauf. Längere Wahl abweisen bzw. kürzen und darauf hinweisen.
- **Zustand:** Der letzte Zustand je Werkzeug liegt im Browser (`storage.ts`, `writeStored`, eigener Schlüssel wie bei den Plugin-Zuordnungen), nicht im Projekt.
  - `checkpoint`, `beginEdit` und `endEdit` haben in dieser Platzierung kein Projekt-Undo.
  - Dass Undo hier nicht wirkt, steht in der Hilfe.
- **Aufräumen:** Schließen des Editors oder Ausschalten des Audios gibt die Live-Instanz frei und schließt das Fenster. Knoten, Ports und Timer werden zuverlässig freigegeben (`AGENTS.md`).

## A4. Fenster über dem Dialog: bekannte Falle

„Sample bearbeiten“ ist ein `Modal`:
- Sein Overlay liegt bei `z-index: 80` (`styles.css`, etwa Zeile 2557).
- Plugin-Fenster liegen bei `z-index: 70` (`styles.css`, etwa Zeile 4284).
- Das Modal schließt bei Escape (`components.tsx`, `Modal`).

Ein Werkzeug-Fenster läge heute **unter** dem Overlay. Lösung im Plan festlegen; folgende Bedingungen müssen gelten:

- Das Werkzeug-Fenster liegt über dem Overlay und bekommt Maus, Touch und Fokus.
- Escape im Werkzeug-Fenster schließt nicht den Editor.
- Die übrigen Plugin-Fenster (Track FX, Sends, Resonator) verhalten sich unverändert.
- Fenster und Editor-Modal bleiben gleichzeitig bedienbar: Trim im Editor, Regler im Fenster.

Eingebunden wird es über `HostedPluginWindow` (`PluginWindow.tsx`), wie die Fenster in `App.tsx` (etwa Zeilen 3005 und 3027):

- `placement: "sample"`
- `location` z. B. „Sample · <Name>“
- `state`/`store` gegen den Browser-Speicher
- keine `values`
- `monitor` und `command` über den `PluginRunner`

## A5. Oberfläche (Vorbilder nach `AGENTS.md`)

| Element | Vorbild |
|---|---|
| „MIT FIASCO BEARBEITEN“, „ÜBERNEHMEN“, „ZURÜCK ZUR VORLAGE“ | Knopf VORHÖREN (`small-button`) in `Sampling.tsx` |
| Werkzeug-Wahl, Takte | `Select` aus `components.tsx` |
| Tempo-Quelle | Segment-Knöpfe wie „Latenz“ (`latency-options`, `role="radiogroup"`, `App.tsx`, etwa Zeile 2921) |
| Hinweise (48 s, kein Undo) | vorhandene Hinweis-Zeilen im Editor (`sample-editor-info`) |

Nach der Umsetzung per Screenshot mit den Vorbildern vergleichen.

## A6. Etappen und Prüfung (Teil A)

**Etappen:**

1. Vertrag 1.3, Host und Einstellungen.
2. Einbau in den Editor mit Fenster, Vorhören und Übernehmen.

**Nach jeder Etappe:** `npm run build` und `npm run build:pages` ausführen und Code und HTML-Dateien zusammen committen (`AGENTS.md`). **Keine Tests.**

**Solange `fiasco-lab` noch fehlt:** Ein kleines Wegwerf-Werkzeug **außerhalb** der Repositories genügt zum Prüfen, etwa ein Plugin mit Quelle und einfachem Filter. Es wird nicht committet.

**Prüfen:**

- Bestehende Plugins (Track FX, Sends, Resonator) laden und verhalten sich unverändert.
- Ein Manifest mit `uses: ['sample']` ohne `ui` wird mit Meldung abgelehnt.
- Das Werkzeug-Fenster ist über dem Editor bedienbar, Escape schließt den Editor nicht.
- **Vorhören:** hörbar, nicht im Sampling und nicht in der Audio-Aufnahme.
- **Übernehmen:**
  - Die Länge stimmt auf das Sample genau.
  - Das Ergebnis loopt ohne Knacks.
  - Die Vorlage ist unverändert, es wurden also Kopien übergeben.
- **Aufräumen:** Nach dem Schließen sind keine Instanz und kein Fenster mehr übrig.

---

# Teil B – da_fiasco: Artefakt `fiasco-lab`

## B0. Vor dem ersten Code

1. Startbedingungen oben prüfen. Arbeite in da_fiasco auf `main`, wie bei den Effekt-Plugins.
2. Plan vorlegen (PA §1) und fragen:
   - **ID und Name** des Artefakts. Vorschlag: `fiasco-lab` / „Fiasco LAB“. Beides ist danach für immer fest.

## B1. Inhalt und Manifest

- **Eine Datei** `phasefx/fiasco-lab.phasefx.js`, getrennt von den 59 Effekt-Plugins.
- **Manifest:**
  - `uses: ['sample']`
  - `parameters: []`; alles liegt im Zustand (PA §6.3)
  - `latency` informativ
  - `tail` passend
- **Worklet:** die ganze DSP: `lib.js`, `params.js`, `units.js`, alle Bänke, `time-engines.js` und `core.js`.
  - `core.js` registriert heute `'debacle'`. Den Namen umschaltbar machen nach PA §5: `PHASEFX_PROCESSOR`, wenn vorhanden, sonst `'debacle'`.
  - Damit ändert sich `src/`. Es gilt der Nachweis aus PA §8.2, die App bleibt Sample für Sample gleich.
- **`ui`:** die komplette App-Oberfläche mit allen Seiten (TIME, FX, ANIMATE, PERFORM) als ein Dokument (PA §7).
  - Systemschriften statt Google Fonts; es liegen keine Schriftdateien vor, und beim Build wird nichts heruntergeladen.
  - Der `body` muss scrollen können.
- **Der Build** meldet die Größe, erwartet sind etwa 650 KB.

## B2. Zustand und Start

- **Zustand:** das vorhandene Preset-Format der App, `snapshot()` und `applyState()` in `src/ui/05-app.js`: `{ v, p, chain, slots, graphs, seq, dice }`. Die Parameter darin sind normiert.
- **Umwandlung in Engine-Nachrichten als reine Funktion:** Heute stecken `applyState`, `cleanSlots`, `cleanGraphs` und `cleanSeq` in der Oberfläche und schicken direkt an die Engine. `create()` läuft aber ohne Oberfläche und braucht dieselbe Umwandlung.
  - Herauslösen, sodass App und Plugin sie gemeinsam nutzen.
  - Für die App gilt der Nachweis aus PA §8.2.
- **`create(context, { state, source, tempo, playing })`:**
  - Alles für den ersten Block geht in `processorOptions`: die Nachrichten aus dem Zustand, die Quelle, BPM und das Abspielen ab Sample 0.
  - Der Prozessor-Konstruktor wendet sie an, bevor der erste Block läuft. Danach gilt `setState` mit Diff (PA §6.3).
  - Live und offline nutzen **denselben** Startweg, damit Vorhören und Ergebnis übereinstimmen.
- **`command`:** `"play"`, `"stop"`, `"source"` (Quelle wie in `create`). Neue Quellen werden kopiert, nie übernommen.
- **Tempo:** über `setTempo` und `__tempo`, wie in PA §6. Im eingebetteten Betrieb ist BPM eine reine Anzeige.

## B3. Oberfläche im eingebetteten Betrieb

- **Host-Adapter statt `enginePort`** (`src/ui/01-core.js`, etwa Zeile 61, `post()`):
  - Zustandsänderungen gehen als gebündeltes `host.setState` (einmal je Task, mit Diff).
  - `play` und `stop` gehen per `host.command`.
  - Telemetrie (`tick`) kommt über `host.monitor()` und `subscribe` zurück zu `onEngineMsg`.
  - `subscribeState` wendet Änderungen von außen an, ohne sie zurückzuschicken.
  - Vorbild ist `src/plugin/hostEngine.ts` in da_resonator.
- **Ausgeblendet:** Demo-Loops, Datei laden, Drag-and-drop, LIVE IN mit Gerätemenü, INPUT und PRINT. Die Quelle kommt von PHASE, und das Übernehmen macht PHASE.
- **Bleibt:** PLAY/STOP (über `host.command`), alle Seiten, Würfel, Werks-Presets.
  - Eigene User-Presets dürfen bleiben, weil in dieser Platzierung kein Projekt sie hält. Ihr Speicherschlüssel muss eindeutig sein (PA §7), nicht `debacle.presets` der App.
  - Dem Nutzer sagen, dass sie getrennt von der eigenständigen App liegen.
- **Ohne Host:** Öffnet jemand das Dokument direkt, zeigt es nur einen Hinweis (PA §7.1).

## B4. Prüfung (Teil B)

- **App unverändert:** Sample-genauer Vergleich nach PA §8.2, weil sich `core.js` und die Zustandsfunktion ändern. Die vorhandenen Prüfwerkzeuge laufen nur mit Zustimmung des Nutzers. Neue Prüfskripte liegen außerhalb des Repos.
- **Offline-Render:** Mit einem deutlich anderen Zustand als dem Standard stimmt das Ergebnis ab dem ersten Block.
- **In PHASE (sobald Teil A in `main` ist):**
  - Werkzeug öffnen, vorhören, übernehmen.
  - Das Ergebnis klingt wie das Vorhören.
  - Fenster und Editor sind gleichzeitig bedienbar.
  - Werks-Presets laden.
  - Schließen räumt auf.

## B5. Bericht

Wie PA §9, dazu:

- Größe des Artefakts
- welche Teile der App-Oberfläche ausgeblendet sind
- wo die User-Presets liegen
- was nicht geprüft ist

---

## Später (nicht Teil dieses Auftrags)

- **„Bearbeiten“ in der Custom-Bibliothek.**
- **„Sample bearbeiten …“ im Sampler-Panel eines Tracks,** auch für die Werks-Samples.
  - Achtung: Die Engine spielt die Quelle ohne Umrechnung der Abtastrate. Samples aus anderen Quellen müssen vorher auf die Rate des Kontexts gebracht werden.
- **Die verwendeten Einstellungen** mit dem Ergebnis speichern, damit „Erneut bearbeiten“ möglich ist.
- **Weitere Werkzeuge** wie da_orbit nutzen denselben Einsatzort `sample`.
