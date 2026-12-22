# Effekt-Plugins für PHASE (API v1, Erweiterungen 1.1 bis 1.3)

PHASE lädt eigene Effekte als **Plugins** nach, ohne deren Code in PHASE aufzunehmen. Ein Plugin ist eine einzelne Datei `<id>.phasefx.js` in einem Ordner, den der Nutzer in den Studio-Einstellungen wählt. Die zugehörige Effekt-App bleibt eine eigenständige Webapp; ihr Build erzeugt das Plugin zusätzlich (Beispiel: Locate Echo, `npm run build:plugin`).

Der Vertrag steht als TypeScript-Typen in [`src/plugin-api.ts`](src/plugin-api.ts) (`PHASE_PLUGIN_API_VERSION = 1`). Diese Seite beschreibt ihn für Plugin-Autoren.

## Artefakt

Ein ES-Modul **ohne Imports**: Es wird aus einer Blob-URL geladen, relative Pfade gibt es dort nicht. Der Default-Export enthält:

```js
export default {
  manifest,   // Beschreibung, siehe unten
  worklet,    // Quelltext für den AudioWorkletGlobalScope, als String
  create,     // (context, { wet, processor }) => PluginInstance
};
```

- **`worklet`** registriert genau einen Prozessor unter dem Namen in der Konstanten `PHASEFX_PROCESSOR`. PHASE stellt dem Code `const PHASEFX_PROCESSOR = "<eindeutiger Name>";` voran und lädt ihn je Audio-Kontext mit `audioWorklet.addModule` aus einer Blob-URL, auch im `OfflineAudioContext` des WAV-Exports. Der Code darf nichts importieren und nichts nachladen.
- **`create(context, { wet, processor })`** baut die Instanz synchron: in der Regel ein `AudioWorkletNode(context, processor, …)`. `wet: true` bedeutet eine Send-Instanz in Send 1 oder Send 2 der Summe, die nur den Effekt spielt (Mix 100 %, kein Trockensignal); den Rückpegel regelt PHASE mit **Return**.
- **`ui`** und **`stateControls`** (optional) gehören zur Erweiterung 1.1, **`manifest.panel`** zur Erweiterung 1.2, siehe unten.

### Manifest

| Feld | Bedeutung |
|---|---|
| `id` | `^[a-z][a-z0-9-]{1,40}$`, über Versionen stabil, z. B. `locate-echo` |
| `name`, `description` | Anzeige in PHASE |
| `version` | `1.2.3`; wird mit Projekten und Patches gespeichert |
| `apiVersion` | `1`; andere Werte listet PHASE als „inkompatible API-Version“ |
| `channels` | `{ inputs: 1 \| 2, outputs: 2 }` |
| `latency` | Latenz in Samples (in v1 nur informativ, ohne Ausgleich) |
| `tail` | Sekunden, die der Ausgang nach dem Eingang noch klingen kann (WAV-Export, Freigabe der Instanz) |
| `uses` | vorgeschlagene Verwendung: `saturationMode`, `modulationMode`, `delayMode`, `reverbMode`, `send`, `master`, `sample`. Für `sample` sind der Eintrag in `uses` und eine eigene Oberfläche Pflicht. |
| `parameters` | Regler als AudioParams, siehe unten (0–64; 0 nur mit `ui` oder `stateControls`) |
| `panel` | optional (Erweiterung 1.2): Schlüssel der Grundregler, die PHASEs Panels zeigen, in dieser Reihenfolge; ohne `panel` alle Parameter. Siehe unten. |

### Parameter

Im Schema der eingebauten Track-FX-Regler (`FxControl`): `key`, `label`, `min`, `max`, `default`, optional `unit` (`hz`, `time`, `percent`, `cents`, `bits`, `db`), `log` (logarithmisch, braucht `min > 0`), `step`, `options` (Auswahl aus Zahlenwerten), `event` (springt statt zu gleiten), `button` (An/Aus als Taste) und `role: "mix"`.

Die Schlüssel `sync`, `time`, `rate` und `division` folgen der Konvention der eingebauten Effekte: Ist `sync` an, zeigt das Panel `division` statt `time` und `rate`. `division` zählt in Vierteln (0,5 = Achtel). Den Tempowert liefert `setTempo`.

In PHASE heißt jeder Parameter `plugin.<id>.<key>`. Er wird zur Laufzeit in den Parameterkatalog eingetragen, mit denselben Prüfungen wie eingebaute Regler. Damit funktionieren P-Locks, Track-Matrix-Modulation, Parametermenü, MIDI Learn und Slides wie bei eingebauten Reglern.

### Instanz

```ts
type PluginInstance = {
  input: AudioNode; output: AudioNode;
  parameters: ReadonlyMap<string, AudioParam>;  // je Parameter-key ein echter AudioParam
  setTempo(bpm: number, at: number): void;
  setKey?(key: { root: number; intervals: number[] } | null, at: number): void;
  align(at: number): void;                      // Transport-Start
  clock?(status: number, at: number, beats?: number): void;  // Erweiterung 1.4: Sequencer-Clock
  dispose(): void;
};
```

- **AudioParams:** PHASE setzt Sequencer-Werte und P-Locks mit `setValueAtTime` zur Step-Zeit, also sample-genau. Live-Bewegungen verwerfen vorher geplante Werte (`cancelScheduledValues`). Track-Matrix-Routen werden auf den AudioParam addiert. Wie fein das Plugin die Werte auswertet, entscheidet das Plugin. Locate Echo teilt jeden 128er-Block an Sprüngen (Locks, Schalter) und rechnet sonst blockweise mit seiner eigenen 45-ms-Glättung.
- **`setTempo`** kommt bei jeder Tempoänderung und mit jedem Sequencer-Step. **`setKey`** liefert Grundton und Skala des laufenden Patterns, oder `null` ohne Skala.
- **`align(at)`** markiert den Transport-Start: Tempo-gebundene Uhren beginnen auf der Eins.
- **`clock?(status, at, beats)`** (Erweiterung 1.4, optional) liefert live die Sequencer-Clock von PHASE als MIDI-Clock: `0xf8` ein Puls (24 pro Viertel), `0xfa` Start, `0xfb` Weiter, `0xfc` Stop, jeweils vorausgeplant zur Kontextzeit `at`. Bei Start und Weiter nennt `beats` die Position des nächsten Pulses in Vierteln. Eine Instanz, die bei laufendem Transport entsteht, bekommt vor ihrem ersten Puls ein Weiter mit Position. Beim Export ruft PHASE `clock` nicht auf, dort treiben `setTempo` und `align(at)` die eigene Uhr des Plugins. Der erste Schlag liegt dabei kurz nach 0 auf einer Blockgrenze: `align(at)` kommt vor dem Rendern mit dieser Zeit und noch einmal, sobald das Rendern sie erreicht. da_resonator nutzt das für seine Modulations-Clock.
- **`dispose()`** beendet die Verarbeitung (der Prozessor gibt danach `false` zurück) und trennt die Knoten.

## Erweiterung 1.1: Zustand und eigene Oberfläche

Abwärtskompatibel, weiter `apiVersion: 1`. Erstes Plugin damit ist da_resonator im festen Resonator-Slot des Masters; in Send 1 / 2 gilt dasselbe.

- **Zustand:** Ein Plugin kann einen eigenen Zustand haben, beliebige JSON-Daten, etwa ein Preset-Snapshot mit Routen. PHASE speichert ihn mit dem Projekt und übergibt ihn mit `create(context, { state, tempo, … })` sowie bei jeder Änderung über `instance.setState(state)`. Die Instanz wendet nur an, was sich geändert hat. Damit ein Export ab dem ersten Sample stimmt, sollte sie Startwerte schon beim Bau des Worklet-Knotens übergeben (`processorOptions`), nicht nur über den Port.
- **`stateControls`:** Regler im PHASE-Panel, deren Werte im Zustand liegen, für Plugins ohne AudioParams: `parameters` (bis 16, Schema wie oben) sowie reine Funktionen `read(state)` und `write(state, key, value)`.
- **`ui`:** `{ html, width, height }`, ein vollständiges HTML-Dokument. PHASE zeigt es in einem nicht modalen, verschiebbaren Fenster in einem eigenen iframe. Sein Skript holt sich das Host-Objekt mit `const host = await window.phasefxHost;`. Im Track-FX-Fenster ordnet `data-phase-parameter="<Manifest-Key>"` am Bedienelement oder seinem Wrapper den Parameter zu. Bei einem P-Lock auf dem gewählten Step färbt PHASE die sichtbare Beschriftung türkis. Fehlt eine zuordenbare Beschriftung, erhält das Bedienelement die Textfarbe.
- **Host-Objekt (`PhasePluginHost`):**
  - `get`/`set`/`subscribe` für die Standard-Regler: die Manifest-Parameter (in Track FX und in einem Send) und die Regler aus `stateControls`
  - `getState`/`setState`/`subscribeState` für den Zustand (`subscribeState` meldet nur Änderungen von außen: Undo, Panel, geladenes Projekt)
  - `beginEdit`/`endEdit` (eine Geste ist ein Undo-Schritt)
  - `tempo`/`subscribeTempo`
  - `monitor`/`subscribeMonitor`: nur lesende Daten der Instanz wie Pegel, Readouts und Analyser, solange Audio läuft
  - `command(name, data)` für flüchtige Aktionen wie Panic
  - `close()`
  
  Die Oberfläche spricht nie direkt mit dem Audio-Knoten; Werte, die über Fenstergrenzen gehen, kopiert PHASE.
- **Instanz:** optional `setState`, `command` und `monitor()` (siehe `src/plugin-api.ts`).
- **Abweichung vom Backlog:** PLG-02 sah eine Web Component im Shadow DOM vor. Umgesetzt ist ein iframe, weil vorhandene App-Oberflächen wie die von da_resonator auf `document` und `window` bauen: Popover am `body`, Tastenkürzel, Skalierung am Fenster, Stile an `:root`. Im iframe laufen sie unverändert und getrennt von PHASE, auch die Tastatur: Solange das Fenster den Fokus hat, greifen PHASEs Kürzel nicht. Die Regel „nur über das Host-Objekt“ gilt unverändert.
- **Resonator-Slot (PLG-08):** PHASE erwartet dort das Plugin mit der ID `da-resonator`. Es erscheint in der Plugin-Liste als „Master · Resonator-Slot (fest)“ und nicht in den Track-FX-Menüs.

## Erweiterung 1.2: Grundregler im Panel, alles im Fenster

Abwärtskompatibel, weiter `apiVersion: 1`. Vorlage ist Locate Echo (`C:\Projekte\locate-echo`, `dist/phasefx-ui.*`). Gedacht für Effekte, die als Webapp eine eigene, vollständige Oberfläche haben: PHASEs Panels zeigen nur eine kleine Auswahl allgemeiner Regler, **Öffnen** zeigt die echte Oberfläche mit allen Parametern.

- **`manifest.panel`:** Liste von Parameter-Schlüsseln, höchstens so viele, wie in ein Track-FX-Panel passen (etwa 4–6 Regler plus 1–3 Schalter oder Menüs). PHASE prüft, dass jeder Schlüssel existiert und nur einmal vorkommt. `sync`, `time` und `division` zählen als eine Einheit: Ist einer davon genannt, zeigt das Panel die vorhandenen in der Reihenfolge Sync, Time, Division, und zwar wie bei den eingebauten Effekten mit Sync an Division statt Time und Rate. In einem Send fällt der Parameter mit `role: "mix"` weg, weil eine Send-Instanz (`wet: true`) ihn nicht auswertet.
- **Alle Parameter bleiben vollwertig:** Auch Parameter, die nicht in `panel` stehen, heißen `plugin.<id>.<key>`, werden gespeichert und lassen sich locken, über die Track-Matrix modulieren und per MIDI Learn steuern (Parametermenü, Matrix-Ziele). `panel` blendet nur aus.
- **Fenster überall:** Ein Plugin mit `ui` bekommt den Knopf **Öffnen** in Track FX, in Send 1 / 2 und im Resonator-Slot. Das Host-Objekt sagt, wo es läuft:
  - `host.placement`: `"insert"` (Track-FX-Slot), `"send"` (Send 1 / 2, Instanz mit `wet: true`) oder `"master"` (Resonator-Slot).
  - `host.location`: Ortsangabe für eine Statuszeile, z. B. „T3 · Delay“ oder „Master · Send 1“.
- **Track FX:** `get` liefert, was das Panel zeigt, im P-Lock-Modus also den Lock des gewählten Steps, sonst den Grundwert. `set` schreibt wie ein Panel-Regler: im P-Lock-Modus einen Lock auf den gewählten Step, sonst den Grundwert; Auswahlwerte rastet PHASE auf die nächste Option ein. Kann PHASE nicht schreiben (z. B. ein Euklid-Step, der sich nicht locken lässt), meldet `subscribe` den unveränderten Wert zurück. Das Fenster gehört zu Track und Slot und schließt, wenn ein anderer Track gewählt wird oder der Slot ein anderes Plugin spielt. Einen eigenen Zustand (`getState`/`setState`) speichert PHASE in Track FX nicht. Ein Plugin mit komplexem Zustand nutzt die Sends, den Master oder den Sample-Editor (1.3).
- **Nur Gesten schreiben:** Die Oberfläche liest beim Start und beim Zeichnen nur (`get`, `subscribe`). Sie schreibt ausschließlich nach einer Bedienung und klammert jede Geste mit `beginEdit()`/`endEdit()` (ein Undo-Schritt, auch wenn ein Preset viele Werte setzt). Öffnen und Schließen des Fensters ändern das Projekt nicht.
- **Anzeigen:** `instance.monitor()` liefert, solange Audio läuft, `analysers()` (Locate Echo: `inL`, `inR`, `outL`, `outR`) und optional Nachrichten über `subscribe`. Das Fenster bekommt Wechsel über `host.subscribeMonitor`, auch wenn die Instanz erst nach dem Öffnen entsteht (Slot eingeschaltet, Audio gestartet). Ohne Monitor (Audio aus, WAV-Export) bleiben die Anzeigen leer.
- **Größe:** `ui.width`/`ui.height` ist die volle Größe des Dokuments. Passt sie nicht auf den Bildschirm, verkleinert PHASE das Fenster, ohne den Inhalt zu skalieren: Das Dokument muss dann scrollen können (kein `overflow: hidden` am `body`).

## Erweiterung 1.3: Sample-Werkzeug

Ein Werkzeug für „Sample bearbeiten“ deklariert `uses: ["sample"]` und liefert `ui` mit. Es bleibt bei `apiVersion: 1`. Das Fenster erkennt den Editor an `host.placement === "sample"`. Liegen alle Regler im Zustand, genügt `parameters: []`.

- **Quelle und Start.** PHASE ruft synchron `create(context, { wet: false, processor, state, source, tempo, playing })` auf. `source` enthält `{ channels: Float32Array[], sampleRate: number }`. Jeder Kanal ist eine Kopie des getrimmten Bereichs ohne Loop-Punkte. Das Werkzeug kopiert die Daten vor einer Bearbeitung oder Übertragung. Die Quelle gehört nicht in den Zustand.
- **Vorhören und Rendern.** Fehlt `playing` oder ist es `false`, wartet das Werkzeug auf `command("play")`. Bei `playing: true` beginnt es mit dem ersten Sample des ersten Blocks. Quelle, Zustand, Tempo und Wiedergabestatus müssen beim Bau des Worklets in `processorOptions` stehen. Port-Nachrichten können offline zu spät eintreffen.
- **Steuerung.** `command("play")` startet die Wiedergabe, `command("stop")` hält sie an und `command("source", source)` ersetzt die Quelle im selben Format wie bei `create`. Das Tempo kommt von PHASE, standardmäßig aus dem Projekt, wahlweise aus Sample-Länge und Taktzahl. Es liegt immer zwischen 20 und 1000 BPM.
- **Anfang des Ergebnisses.** Beim Rendern spielt das Werkzeug zuerst einen ganzen Durchlauf als Vorlauf. Danach ruft PHASE `align(at)` auf einer Blockgrenze (128 Samples) auf: Ein spielendes Werkzeug startet dort Quelle und Uhren neu, ohne die Ausklänge zu löschen. Hält die Effektkette das Signal zurück, meldet die optionale Methode `latency()` die Samples im aktuellen Zustand, und PHASE schneidet sie ab.
- **Pegel.** PHASE begrenzt das Werkzeug beim Vorhören und im Ergebnis mit demselben Limiter auf 0 dBFS. Ein eigener Limiter am Ausgang ist nicht nötig.
- **Nur Zustände, keine Gesten.** Gerendert wird der Zustand beim Klick auf ÜBERNEHMEN. Bedienelemente, die nur beim Halten oder Bewegen wirken (Taster, zurückfedernde Räder, X/Y-Pads zum Spielen), gehören deshalb nicht in die Oberfläche eines Sample-Werkzeugs.
- **Fenster.** Takte, Tempo-Quelle und ÜBERNEHMEN zeigt PHASE in einer eigenen Leiste über dem Dokument. Das Fenster öffnet so groß wie `ui.width`/`ui.height`, höchstens so groß wie der Bildschirm, und lässt sich neben den Editor stellen. Breite und Höhe passen sich dabei unabhängig voneinander an.
- **Speicher.** PHASE merkt sich den letzten Zustand pro Werkzeug im Browser. Er gehört weder zum Projekt noch zum Projekt-Undo. `beginEdit()` und `endEdit()` erzeugen hier keinen Undo-Schritt.

## In PHASE

1. **Studio-Einstellungen → Effekt-Plugins → Ordner wählen**, z. B. den Projektordner `C:\Projekte`. PHASE liest die `*.phasefx.js` direkt im gewählten Ordner, in seinem Unterordner `phasefx` und im Ordner `phasefx` an der Wurzel jedes Unterordners (jedes Projekts); tiefer sucht es nicht, versteckte Ordner und `node_modules` übergeht es. Ein Plugin-Repository legt sein Artefakt also nach `<Projekt>/phasefx/`. (File System Access API; nur Chrome oder Edge am Desktop, über HTTPS, localhost oder als lokale Datei). PHASE merkt sich den Ordner in IndexedDB. Hat der Browser die Freigabe beim nächsten Start vergessen, fragt der Knopf **Freigabe erteilen** erneut. PHASE fragt das nie ohne Klick.
2. Die Liste zeigt jede `*.phasefx.js` mit Name, Version und Status (geladen, Fehler, inkompatible API-Version, doppelt). Für jedes geladene Plugin wählt der Nutzer, wo es angeboten wird. Zur Wahl stehen Track-FX-Typen, **Master · Send 1 / 2** und bei deklarierten Werkzeugen **Sample**. Reine Sample-Werkzeuge haben nur den Schalter **Sample**. Voreingestellt sind alle Einträge aus `uses` außer `master`. In Track FX spielt ein Plugin weiterhin in höchstens einem Slot eines Patches; die Wahl in einem anderen Slot verschiebt es.
3. **Track FX:** Im Modus-Menü des Typs steht das Plugin unter „Effekt-Plugins“. Der Wechsel zwischen eingebautem Modus und Plugin wird überblendet: Die Eingänge wechseln, die Fahne des vorigen Effekts klingt aus. Das Panel zeigt die Grundregler (`panel`, sonst alle), **Öffnen** das Fenster (`ui`). Bypass des Slots, Reihenfolge und Undo wirken wie bei den eingebauten Effekten. Beim Ausschalten spielt der Slot trocken. Nach zehn Sekunden Audiozeit gibt PHASE die Instanz frei, sofern kein Lock des Tracks sie einschaltet. Dabei gehen gehaltene Inhalte wie Freeze verloren. Das Fenster bleibt bedienbar.
4. **Send 1 / 2:** Je ein Register in Master FX → Sends. Im Effektmenü jedes Sends steht das Plugin unter „Plugins“. Es läuft mit `wet: true`; das Send-Panel zeigt die Grundregler ohne Dry/Wet, die Regler aus `stateControls` und **Return**, **Öffnen** das Fenster (`ui`). Zustand und Werte speichert das Projekt (`masterFx.sends[i].plugin`). Die Send-Regler sind nicht über die Track-Matrix modulierbar und nicht lockbar; der Rückweg kommt nach dem EQ zur Summe, vor Kompressor und Stereobreite.

## Speichern und fehlende Plugins

- Ein Patch speichert je Slot die gewählte Plugin-ID mit Version (`fxPlugins`) und je Plugin seine Werte mit Version (`pluginValues`). Beim Wählen eines Plugins werden alle Startwerte gespeichert, damit eine spätere Plugin-Version mit anderen Defaults den Patch nicht verändert. Patches ohne Plugins speichern diese Felder nicht; bestehende Projekte laden und klingen unverändert.
- **Fehlt ein Plugin** beim Laden (Ordner nicht freigegeben, Datei entfernt), spielt der Slot trocken (Bypass) und zeigt, was fehlt. Werte, P-Locks, Routen und MIDI-Zuordnungen bleiben erhalten und greifen wieder, sobald das Plugin geladen ist.
- **Andere Plugin-Version:** Gespeicherte Werte zu Parametern, die das geladene Plugin nicht kennt, werden ignoriert, aber weiter gespeichert. Fehlende Parameter erhalten den Default aus dem Manifest. Werte werden auf die Bereiche des Manifests begrenzt.

## Grenzen von v1

- Die Plugin-Wahl selbst ist weder lockbar noch modulierbar. Locks und Routen auf `fx.<slot>.mode` betreffen nur den eingebauten Modus, der bei aktivem Plugin stumm bleibt.
- Ein Plugin spielt in höchstens einem Slot eines Patches.
- Keine Latenzkompensation. Ein Slot mit Plugin läuft immer als Insert, nicht als gemeinsame Send-Instanz.
- Der Import ohne Ordnerzugriff (Fallback für andere Browser und das Smartphone) folgt später.
- In Track FX speichert PHASE keinen Plugin-Zustand (Erweiterung 1.1), nur die Parameter.
- Ändert sich der Plugin-Code ohne neue Version, **Neu laden** in den Einstellungen; laufende Instanzen wechseln beim nächsten Wählen.

## Sicherheit

Plugins sind ausführbarer Code und laufen mit den Rechten von PHASE im Browser. PHASE lädt sie nur aus dem vom Nutzer gewählten Ordner, lädt nichts hoch und nutzt keine externen Dienste. Nur Plugins aus vertrauenswürdiger Quelle verwenden.
