# Effekt-Plugins für PHASE (API v1)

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
- **`ui`** und **`stateControls`** (optional) gehören zur Erweiterung 1.1, siehe unten.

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
| `uses` | vorgeschlagene Verwendung: `saturationMode`, `modulationMode`, `delayMode`, `reverbMode`, `send`, `master`. Die Zuordnung legt der Nutzer fest. |
| `parameters` | Regler als AudioParams, siehe unten (0–64; 0 nur mit `ui` oder `stateControls`) |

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
  dispose(): void;
};
```

- **AudioParams:** PHASE setzt Sequencer-Werte und P-Locks mit `setValueAtTime` zur Step-Zeit, also sample-genau. Live-Bewegungen verwerfen vorher geplante Werte (`cancelScheduledValues`). Track-Matrix-Routen werden auf den AudioParam addiert. Wie fein das Plugin die Werte auswertet, entscheidet das Plugin. Locate Echo teilt jeden 128er-Block an Sprüngen (Locks, Schalter) und rechnet sonst blockweise mit seiner eigenen 45-ms-Glättung.
- **`setTempo`** kommt bei jeder Tempoänderung und mit jedem Sequencer-Step. **`setKey`** liefert Grundton und Skala des laufenden Patterns, oder `null` ohne Skala.
- **`align(at)`** markiert den Transport-Start: Tempo-gebundene Uhren beginnen auf der Eins.
- **`dispose()`** beendet die Verarbeitung (der Prozessor gibt danach `false` zurück) und trennt die Knoten.

## Erweiterung 1.1: Zustand und eigene Oberfläche

Abwärtskompatibel, weiter `apiVersion: 1`. Erstes Plugin damit ist da_resonator im festen Resonator-Slot des Masters; in Send 1 / 2 gilt dasselbe.

- **Zustand:** Ein Plugin kann einen eigenen Zustand haben, beliebige JSON-Daten, etwa ein Preset-Snapshot mit Routen. PHASE speichert ihn mit dem Projekt und übergibt ihn mit `create(context, { state, tempo, … })` sowie bei jeder Änderung über `instance.setState(state)`. Die Instanz wendet nur an, was sich geändert hat. Damit ein Export ab dem ersten Sample stimmt, sollte sie Startwerte schon beim Bau des Worklet-Knotens übergeben (`processorOptions`), nicht nur über den Port.
- **`stateControls`:** Regler im PHASE-Panel, deren Werte im Zustand liegen, für Plugins ohne AudioParams: `parameters` (bis 16, Schema wie oben) sowie reine Funktionen `read(state)` und `write(state, key, value)`.
- **`ui`:** `{ html, width, height }`, ein vollständiges HTML-Dokument. PHASE zeigt es in einem nicht modalen, verschiebbaren Fenster in einem eigenen iframe. Sein Skript holt sich das Host-Objekt mit `const host = await window.phasefxHost;`.
- **Host-Objekt (`PhasePluginHost`):**
  - `get`/`set`/`subscribe` für die Standard-Regler: die Manifest-Parameter (in einem Send) und die Regler aus `stateControls`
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

## In PHASE

1. **Studio-Einstellungen → Effekt-Plugins → Ordner wählen**, z. B. den Projektordner `C:\Projekte`. PHASE liest die `*.phasefx.js` direkt im gewählten Ordner, in seinem Unterordner `phasefx` und im Ordner `phasefx` an der Wurzel jedes Unterordners (jedes Projekts); tiefer sucht es nicht, versteckte Ordner und `node_modules` übergeht es. Ein Plugin-Repository legt sein Artefakt also nach `<Projekt>/phasefx/`. (File System Access API; nur Chrome oder Edge am Desktop, über HTTPS, localhost oder als lokale Datei). PHASE merkt sich den Ordner in IndexedDB. Hat der Browser die Freigabe beim nächsten Start vergessen, fragt der Knopf **Freigabe erteilen** erneut. PHASE fragt das nie ohne Klick.
2. Die Liste zeigt jede `*.phasefx.js` mit Name, Version und Status (geladen, Fehler, inkompatible API-Version, doppelt). Für jedes geladene Plugin wählt der Nutzer, wo es angeboten wird, beliebig viele Stellen: Track-FX-Typen (deren Modus-Menü) und **Master · Send 1 / 2**. Voreingestellt sind alle Einträge aus `uses` außer `master`. In Track FX spielt ein Plugin weiterhin in höchstens einem Slot eines Patches; die Wahl in einem anderen Slot verschiebt es.
3. **Track FX:** Im Modus-Menü des Typs steht das Plugin unter „Effekt-Plugins“. Der Wechsel zwischen eingebautem Modus und Plugin wird überblendet: Die Eingänge wechseln, die Fahne des vorigen Effekts klingt aus. Das Panel zeigt die Regler aus dem Manifest. Bypass des Slots, Reihenfolge und Undo wirken wie bei den eingebauten Effekten.
4. **Send 1 / 2:** Im Effektmenü jedes Sends steht das Plugin unter „Plugins“. Es läuft mit `wet: true`; das Send-Panel zeigt die Manifest-Regler, die Regler aus `stateControls` und **Return**, der Fenster-Knopf öffnet `ui`. Zustand und Werte speichert das Projekt (`masterFx.sends[i].plugin`). Die Send-Regler sind nicht über die Track-Matrix modulierbar und nicht lockbar; der Rückweg kommt nach dem EQ zur Summe, vor Kompressor und Stereobreite.

## Speichern und fehlende Plugins

- Ein Patch speichert je Slot die gewählte Plugin-ID mit Version (`fxPlugins`) und je Plugin seine Werte mit Version (`pluginValues`). Beim Wählen eines Plugins werden alle Startwerte gespeichert, damit eine spätere Plugin-Version mit anderen Defaults den Patch nicht verändert. Patches ohne Plugins speichern diese Felder nicht; bestehende Projekte laden und klingen unverändert.
- **Fehlt ein Plugin** beim Laden (Ordner nicht freigegeben, Datei entfernt), spielt der Slot trocken (Bypass) und zeigt, was fehlt. Werte, P-Locks, Routen und MIDI-Zuordnungen bleiben erhalten und greifen wieder, sobald das Plugin geladen ist.
- **Andere Plugin-Version:** Gespeicherte Werte zu Parametern, die das geladene Plugin nicht kennt, werden ignoriert, aber weiter gespeichert. Fehlende Parameter erhalten den Default aus dem Manifest. Werte werden auf die Bereiche des Manifests begrenzt.

## Grenzen von v1

- Die Plugin-Wahl selbst ist weder lockbar noch modulierbar. Locks und Routen auf `fx.<slot>.mode` betreffen nur den eingebauten Modus, der bei aktivem Plugin stumm bleibt.
- Ein Plugin spielt in höchstens einem Slot eines Patches.
- Keine Latenzkompensation. Ein Slot mit Plugin läuft immer als Insert, nicht als gemeinsame Send-Instanz.
- Der Import ohne Ordnerzugriff (Fallback für andere Browser und das Smartphone) folgt später. Ein eigenes Fenster (`ui`) gibt es für den Resonator-Slot und Send 1 / 2, nicht in Track FX: Dort zeigt PHASE nur die Manifest-Regler.
- Ändert sich der Plugin-Code ohne neue Version, **Neu laden** in den Einstellungen; laufende Instanzen wechseln beim nächsten Wählen.

## Sicherheit

Plugins sind ausführbarer Code und laufen mit den Rechten von PHASE im Browser. PHASE lädt sie nur aus dem vom Nutzer gewählten Ordner, lädt nichts hoch und nutzt keine externen Dienste. Nur Plugins aus vertrauenswürdiger Quelle verwenden.
