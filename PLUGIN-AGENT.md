# Auftrag: Effekt-Webapp als PHASE-Plugin nutzbar machen

Du arbeitest für den Nutzer an einer seiner Effekt-Webapps (z. B. Verb Night, da_filta, testaudio-app). Ziel: Die App bleibt eine eigenständige Webapp und erzeugt **zusätzlich** ein Effekt-Plugin für PHASE, eine Groovebox im Browser (React/TypeScript, Web Audio, AudioWorklets). PHASE lädt das Plugin zur Laufzeit aus einem Ordner, den der Nutzer wählt. Der Code der App wird nicht in PHASE übernommen.

Lies diese Anweisung vollständig, bevor du etwas änderst. Sie enthält den verbindlichen Vertrag (Plugin-API v1 mit Erweiterung 1.1), die nötigen Arbeitsschritte und die Prüfungen. Zwei Apps sind bereits umgebaut und dienen dir als Vorlage, falls du Zugriff auf die Repositories hast:

- **Locate Echo** (`C:\Projekte\locate-echo`): Effekt mit echten AudioParams, ohne eigene Oberfläche. Reines JavaScript ohne Build-Werkzeug, mit einem Node-Skript `tools/build-plugin.mjs`.
- **da_resonator** (`C:\Projekte\da_resonator`): Effekt mit eigenem Zustand und kompletter Oberfläche im Fenster. TypeScript und Vite, Build mit esbuild in `scripts/build-plugin.mjs`; Plugin-Teile liegen in `src/plugin/`.
- Der Vertrag selbst steht in PHASE unter `C:\Projekte\synthi\src\plugin-api.ts` und `C:\Projekte\synthi\PLUGINS.md`. **Diese Dateien sind maßgeblich.** Weicht etwas hier davon ab, gilt der Code.

---

## 1. Arbeitsregeln

- **Sprache:** Mit dem Nutzer ausschließlich Deutsch, auch in Zwischenständen und Rückfragen. Code, Code-Kommentare und Commit-Nachrichten folgen dem Stil des jeweiligen Projekts.
- **Ort:** Gearbeitet wird nur im Klon unter `C:\Projekte\<Repository>`. Vorher `git status` und `git fetch` ausführen; liegt der Klon zurück, nur per Fast-Forward aktualisieren.
- **Fremde Änderungen:** Nie überschreiben, verwerfen oder stashen. Stage nur Dateien, die du selbst geändert hast.
- **Branch:** Einen eigenen Feature-Branch anlegen, z. B. `feature/phasefx-plugin`. Committen ist in Ordnung, **pushen nur nach Rückfrage**. Keine zusätzlichen Worktrees.
- **Projektregeln:** `AGENTS.md`/`CLAUDE.md` im Repository gelten zusätzlich. Wenn dort steht „keine Tests“, gilt das. Vorhandene Prüfskripte einer App darfst du ausführen, wenn der Nutzer zustimmt; frag im Zweifel.
- **Abhängigkeiten:** Keine neuen. Hat die App esbuild, Vite o. ä. bereits, nutze das; sonst ein Node-Skript ohne Pakete.
- **Plan zuerst:** Lies den Audio-Code der App und lege dem Nutzer einen kurzen Plan vor, bevor du Code schreibst. Inhalt: was in den Core kommt, welche Parameter, welcher PHASE-Slot, ob Zustand und Oberfläche nötig sind.
- **Keine externen Dienste:** keine Uploads, keine CDNs. Audio startet nur nach einer Benutzerinteraktion; keine Autoplay-Umgehung.

---

## 2. Was „plugin-fähig“ bedeutet

Die App wird in zwei Teile getrennt:

| Teil | Inhalt | Im Plugin? |
|---|---|---|
| **Core** | DSP, Parameterliste, Abbildung der Werte auf die DSP, ggf. Zustandsverwaltung und eine Oberfläche, die nur über eine Engine-Schnittstelle arbeitet | ja |
| **App-Hülle** | AudioContext, Quellen (Demo, Datei, Mikrofon), Ausgabegerät, MIDI, Patch-Bank, Eingangsverstärkung, Ausgangsbegrenzer und Seiten-UI | nein |

**Harte Anforderung:** Die Webapp nutzt danach selbst den Core und muss sich für Nutzer **exakt wie vorher verhalten und klingen**. Weise das nach (siehe Abschnitt 8).

Ein Build-Schritt (Skript `build:plugin` in `package.json`) erzeugt `phasefx/<id>.phasefx.js`. Diese Datei wird mitcommittet.

---

## 3. Das Artefakt `<id>.phasefx.js`

- Eine einzige Datei: ein **ES-Modul ohne Imports**. PHASE lädt sie aus einer Blob-URL; es gibt keine relativen Pfade, kein `import.meta.url` für Ressourcen und kein Nachladen. Schriften, Bilder und CSS werden eingebettet (Text oder Data-URL).
- Default-Export:

```js
export default {
  manifest,       // Beschreibung, Abschnitt 4
  worklet,        // String: Quelltext für den AudioWorkletGlobalScope, Abschnitt 5
  create,         // (context, options) => PluginInstance, Abschnitt 6
  ui,             // optional, Abschnitt 7: { html, width, height }
  stateControls,  // optional, Abschnitt 6.3
};
```

- Ganz oben ein Kommentar: Name, Version, „generiert von …, nicht von Hand bearbeiten“, „ausführbarer Code“.

---

## 4. Manifest

```js
const manifest = {
  id: 'verb-night',              // /^[a-z][a-z0-9-]{1,40}$/, stabil über alle Versionen
  name: 'Verb Night',
  version: '1.0.0',              // /^\d+\.\d+\.\d+([-+][\w.-]+)?$/, aus package.json übernehmen
  apiVersion: 1,                 // genau 1
  description: 'Ein Satz auf Deutsch.',
  channels: { inputs: 2, outputs: 2 },  // inputs 1 oder 2, outputs immer 2
  latency: 0,                    // Samples, >= 0 (informativ, wird nicht ausgeglichen)
  tail: 8,                       // Sekunden Ausklang nach Eingangsende, 0..120; bei Selbstoszillation großzügig
  uses: ['reverbMode'],          // Vorschlag: 'saturationMode' | 'modulationMode' | 'delayMode' | 'reverbMode' | 'send' | 'master'
  parameters: [ /* 0..64, Abschnitt 4.1 */ ],
};
```

**Wahl von `uses`:**
- Track-FX-Typen: Verzerrung `saturationMode`, Chorus/Phaser/Tremolo usw. `modulationMode`, Echo `delayMode`, Hall `reverbMode`. Der Nutzer kann die Zuordnung in PHASE ändern.
- `send` bietet das Plugin in Send 1/2 der Master-Summe an. Nimm es als ersten Eintrag, wenn der Effekt dorthin gehört (z. B. da_console, da_orbit), und unterstütze dafür die Option `wet`. PHASE bietet ein Plugin anfangs an allen Stellen aus `uses` an (außer `master`); der Nutzer kann es beliebig vielen Stellen zuordnen. Nenne in `uses` deshalb nur die Stellen, für die der Effekt wirklich taugt.
- `master` gilt nur für da_resonator: Der feste Master-Slot erwartet genau die ID `da-resonator`.

### 4.1 Parameter (Schema der PHASE-Regler)

```js
{ key: 'decay', label: 'Decay', min: 0.2, max: 20, default: 2.5, unit: 'time', log: true }
```

| Feld | Bedeutung |
|---|---|
| `key` | `/^[A-Za-z][A-Za-z0-9_]{0,40}$/`, eindeutig, **nicht** mit `__` beginnen (reserviert, z. B. für `__tempo`) |
| `label` | kurze Anzeige auf Englisch wie die PHASE-Regler, z. B. „Feedback“ |
| `min` < `max`, `default` im Bereich | echte Einheiten, keine 0..1-Normierung, wo eine Einheit passt |
| `unit` | `hz`, `time` (Sekunden), `percent` (0..1 als %), `cents`, `bits`, `db` oder weglassen |
| `log` | logarithmischer Regler und logarithmische Modulation; braucht `min > 0` |
| `step` | Rasterung |
| `options` | Auswahl: `[{ value: 0, label: 'Tape' }, …]`, Werte numerisch |
| `event` | springt statt zu gleiten (Schalter, Auswahl) |
| `button` | An/Aus als Taste (mit `options` 0/1) |
| `role: 'mix'` | der Dry/Wet-Regler; eine Send-Instanz ignoriert ihn |

**Konventionen:**
- **Tempo-Sync:** Die Schlüssel `sync` (0/1), `time` (s), `rate` (Hz) und `division` heißen genau so. `division` ist in Vierteln angegeben (0,5 = Achtel). Ist `sync` an, zeigt PHASE `division` statt `time`/`rate`, wie bei den eingebauten Effekten.
- **Was nicht ins Plugin gehört:** Eingangsverstärkung, Ausgangsbegrenzer, Mute, Bypass und Patch-Auswahl. Den Bypass macht PHASE.
- **Sichtbare Regler:** Höchstens etwa 12 bis 16 Regler sind im Panel sinnvoll. Weitere Einstellungen gehören in den Zustand und die eigene Oberfläche (Abschnitt 6.3 und 7).

**Was PHASE damit macht:** Jeder Parameter heißt in PHASE `plugin.<id>.<key>`. Er ist P-Lock-fähig, über die Track-Matrix modulierbar, steht im Parametermenü und ist per MIDI-Learn steuerbar. Gespeichert werden Plugin-ID, Version und Werte. Unbekannte Werte älterer oder neuerer Versionen ignoriert PHASE, neue Parameter bekommen ihren `default`. **Ändere `key`s daher nie stillschweigend:** Ein umbenannter Key verliert gespeicherte Werte.

---

## 5. Worklet-Code (`worklet`)

- Ein String mit dem kompletten Prozessor-Code **ohne Imports**: Core-DSP, Parameter und Prozessor zusammengefügt (gebündelt mit esbuild als `iife`, oder Dateien verketten und `import`/`export` entfernen).
- PHASE stellt dem Code `const PHASEFX_PROCESSOR = "<eindeutiger Name>";` voran und lädt ihn je AudioContext mit `audioWorklet.addModule(blobUrl)`, **auch im `OfflineAudioContext` des WAV-Exports**. Dein Code registriert genau einen Prozessor:

```js
registerProcessor(PHASEFX_PROCESSOR, MyProcessor);
```

- **Teilt die App den Prozessor mit dem Plugin**, mach den Namen umschaltbar. Die App behält damit ihren alten Namen:

```ts
declare const PHASEFX_PROCESSOR: string | undefined;
export const WORKLET_NAME = typeof PHASEFX_PROCESSOR === 'string' ? PHASEFX_PROCESSOR : 'mein-alter-name';
```

- Der String muss die Zeichenfolge `PHASEFX_PROCESSOR` enthalten, sonst lehnt PHASE das Plugin ab.

**Anforderungen an den Prozessor:**
- **Parameter als echte AudioParams:** `static get parameterDescriptors()` liefert je Manifest-Parameter `{ name: key, defaultValue, minValue, maxValue, automationRate: 'a-rate' }`. Interne Parameter beginnen mit `__`, z. B. `__tempo`.
- **Sample-genaue Locks:** PHASE setzt P-Locks mit `setValueAtTime` zur Step-Zeit. Teile einen 128er-Block an sprunghaften Parameteränderungen in Teilblöcke auf, höchstens etwa 8. Als „Sprung“ gilt bei Schaltern jede Änderung, sonst etwa 1 % des Wertebereichs zwischen Nachbarsamples. Glatte Modulation bleibt blockweise. Vorbild: `dist/phasefx-processor.mjs` in Locate Echo.
- **Erste Werte sofort:** Den DSP-Zustand beim ersten `process()` mit den aktuellen Werten anlegen; nicht von den Defaults hinübergleiten.
- **Freigabe:** Eine Port-Nachricht `'dispose'` (oder `{ type: 'dispose' }`) setzt ein Flag; danach liefert `process()` `false`.
- **Transportstart:** Eine Nachricht `{ type: 'align', at }` startet tempo-gebundene LFOs und Clocks zum Zeitpunkt `at` neu. Setze Phasen nur zurück, wenn das nicht knackt, etwa wenn der Effekt gerade still ist.
- **Startzustand ohne Port:** Steuert die App ihren Prozessor über Port-Nachrichten, müssen alle Startwerte zusätzlich über `processorOptions` hineinkommen, z. B. `processorOptions: { init: [ …Nachrichten… ] }`, die der Konstruktor anwendet. Im `OfflineAudioContext` kommen Port-Nachrichten sonst womöglich erst nach den ersten Blöcken an. Die App sendet `init` nicht, ihr Verhalten bleibt gleich.
- **Kein Ausgangsbegrenzer im Plugin:** Am Ende der PHASE-Kette sitzt ein True-Peak-Limiter. NaN und Inf trotzdem vermeiden.

---

## 6. `create(context, options)` und die Instanz

```js
function create(context, { wet = false, processor, state, tempo }) {
  const node = new AudioWorkletNode(context, processor, {
    numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2],
    channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers',
    processorOptions: { wet: !!wet /* , init: … */ },
  });
  return {
    input: node, output: node,
    parameters: new Map(manifest.parameters.map(p => [p.key, node.parameters.get(p.key)])),
    setTempo(bpm, at) { node.parameters.get('__tempo').setValueAtTime(bpm, at); },
    setKey(key, at) {},      // optional: { root: 0..11, intervals: [...] } | null
    align(at) { node.port.postMessage({ type: 'align', at }); },
    dispose() { node.port.postMessage('dispose'); node.disconnect(); },
    // Erweiterung 1.1, optional: setState, command, monitor (Abschnitt 6.3)
  };
}
```

- **Synchron:** `create` muss synchron bleiben. PHASE hat den Worklet-Code vorher registriert.
- **`wet: true`** ist eine Send-Instanz: nur Effekt, Dry/Wet fest auf 100 %, kein Trockensignal.
- **`setTempo`** kommt bei Tempowechseln und mit Sequencer-Steps. Für Sync gilt: `Sekunden = 60 / bpm × division`.
- **`setKey`** liefert Grundton und Skala des laufenden Patterns. Nur nötig, wenn der Effekt tonal arbeitet, sonst leer lassen.
- **Ressourcen:** Alle Knoten, Timer und Listener werden in `dispose()` freigegeben.

### 6.1 Wie PHASE die Parameter bedient (zum Verständnis)

- **Sequencer-Steps:** `param.setValueAtTime(wert, stepZeit)`.
- **Live-Bewegungen:** erst `cancelScheduledValues(t)`, dann `setValueAtTime`.
- **Track-Matrix-Modulation:** ein AudioNode wird auf den AudioParam **addiert**. Klemme den Wert im Prozessor auf `min..max`.

### 6.2 Fehlendes Plugin

Fehlt das Plugin beim Laden eines Projekts, spielt der Slot trocken; Werte, Locks und Routen bleiben gespeichert. Du musst dafür nichts tun. Halte aber IDs und Keys stabil.

### 6.3 Erweiterung 1.1: eigener Zustand

Nur nötig, wenn der Effekt mehr hat als bis zu 64 einfache Regler, etwa Routen, Module, Sequenzen oder Presets im eigenen Format.

> **Stand von PHASE:** Zustand, `stateControls`, `monitor`, `command` und `ui` nutzt PHASE im festen Master-Slot (da_resonator) und in Send 1/2 (dort mit `wet: true`). In Track FX übergibt PHASE nur `{ wet, processor }`, setzt das Tempo danach mit `setTempo` und speichert ausschließlich die Werte der Manifest-Parameter; ein Fenster gibt es dort nicht und ist auch nicht geplant. Für Track-FX-Plugins gehört deshalb alles, was den Klang bestimmt, in AudioParams, ohne `ui`. Send-Plugins mit eigener Oberfläche (da_console, da_orbit) halten ihre Einstellungen im Zustand; ihre Manifest-Parameter erscheinen zusätzlich als Regler im Send-Panel.

- **Zustand:** Beliebige JSON-Daten, am besten das Preset-/Snapshot-Format der App mit `format`, `version` und eigener Migration. PHASE speichert ihn mit dem Projekt und übergibt ihn:
  - beim Anlegen als `create(context, { state, tempo, … })`. Diese Werte müssen ab dem ersten Sample gelten; im Worklet also über `processorOptions`.
  - bei jeder Änderung über `instance.setState(state)`. **Diffen:** Geänderte Einzelwerte gehen direkt an den Prozessor. Routing und Module baust du nur neu auf, wenn sie sich wirklich geändert haben; sonst setzt eine Fader-Bewegung 60-mal pro Sekunde die Modulation zurück.
- **`stateControls`** sind Regler im PHASE-Panel, deren Werte im Zustand liegen, für Effekte ohne AudioParams. Diese Regler sind nicht P-Lock-fähig.

  ```js
  stateControls: {
    parameters: [ /* bis 16, Schema wie 4.1 */ ],
    read(state) { return { mix: …, output: … }; },            // fehlender Zustand -> Defaults
    write(state, key, value) { return { …neuer Zustand… }; }, // rein, ohne Seiteneffekte
  }
  ```
- **`instance.command(name, data)`** ist für flüchtige Aktionen wie `'panic'` gedacht, also Dinge, die nicht in den Zustand gehören.
- **`instance.monitor()`** liefert nur lesende Daten für die Oberfläche und nur in einem `AudioContext`, nicht offline:

  ```js
  { subscribe(listener) { /* Port-Nachrichten weiterreichen */ return unsubscribe; },
    analysers() { return { in, out, inL, inR, outL, outR }; } } // AnalyserNodes erst bei Bedarf anlegen
  ```
- **Manifest:** `parameters: []` ist erlaubt, wenn `stateControls` oder `ui` vorhanden sind.

---

## 7. Eigene Oberfläche (`ui`, Erweiterung 1.1)

```js
ui: { html: '<!doctype html>…', width: 1200, height: 700 }
```

- **Laden:** PHASE zeigt `html` als vollständiges Dokument in einem **iframe** in einem nicht modalen, verschiebbaren Fenster und skaliert es passend. Bewusst kein Shadow DOM: Bestehende App-Oberflächen nutzen `document`, `window`, `:root`, Popover am `body` und eigene Tastenkürzel. Im iframe laufen sie unverändert, und PHASEs Tastenkürzel stören nicht.
- **Inline-Inhalte:** Alle Skripte und Stile stehen inline im Dokument. Ersetze in eingebettetem Code `</script` durch `<\/script` und in CSS `</style` durch `<\/style`.
- **Host holen:** Das Skript holt sich das Host-Objekt so:

  ```js
  const host = await window.phasefxHost;
  ```
- **Nie direkt an den Audio-Knoten.** Alles läuft über den Host; nur so bleiben Projekt, Undo und Panel konsistent:

  | Host-Methode | Zweck |
  |---|---|
  | `get(key)`, `set(key, value)`, `subscribe(fn)` | Standard-Regler (`stateControls`) |
  | `getState()`, `setState(state)` | Zustand lesen/schreiben (PHASE kopiert ihn) |
  | `subscribeState(fn)` | **nur Änderungen von außen**: Undo, Panel-Regler, geladenes Projekt. Die eigenen `setState`-Aufrufe kommen nicht zurück. |
  | `beginEdit()`, `endEdit()` | eine Geste (Fader ziehen) = ein Undo-Schritt; bei Gestenbeginn aufrufen, nicht bei jeder Änderung |
  | `tempo()`, `subscribeTempo(fn)` | Projekttempo |
  | `monitor()`, `subscribeMonitor(fn)` | Pegel/Readouts/Analyser; `undefined`, solange Audio aus ist; wechselt bei Audio-Start und Neustart |
  | `command(name, data)` | flüchtige Aktion an die Instanz |
  | `close()` | Fenster schließen |
- **Engine-Adapter:** Hat die App ihre Oberfläche schon gegen eine Engine-Schnittstelle geschrieben (wie da_resonator mit `EngineAPI`), baue einen Adapter, der diese Schnittstelle auf dem Host umsetzt; Vorbild `src/plugin/hostEngine.ts`. Er führt eine eigene Kopie des Zustands und sendet Änderungen gebündelt (einmal je Task) per `host.setState`. Was per `subscribeState` kommt, wendet er an, **ohne es zurückzuschicken**.
- **Eingebettet-Modus:** Quellen, Audio-Eingang, Ausgabegerät, Start-Knopf und MIDI gehören PHASE. Blende sie im eingebetteten Modus aus oder zeige „läuft in PHASE“; die App merkt das z. B. an `engine.embedded`. In der eigenständigen App bleibt alles wie vorher.
- **Speicher:** Die Oberfläche läuft im Origin von PHASE. Vergib eigene, eindeutige Namen für `localStorage`-Keys und IndexedDB-Datenbanken; nie `phase-studio` verwenden. Presets aus dem Fenster liegen dort getrennt von der eigenständigen App; sag das dem Nutzer.
- **Wo es Fenster gibt:** im Master-Resonator-Slot und in Send 1/2, nicht in Track FX. Liefere `ui` nur für Effekte, die in die Sends oder den Master gehören.

---

## 8. Prüfen und Nachweise

**Webapp unverändert**
1. Vorhandene Typprüfung, Lint- und Prüfskripte der App laufen grün (Prüfskripte nur mit Zustimmung, siehe Abschnitt 1).
2. Sample-genauer Vergleich: Ein Skript **außerhalb des Repos** rendert die alte DSP (aus `git show HEAD:<pfad>`) und den neuen Core samt Hülle mit gleichen Eingaben, darunter Mono-Eingang, Parameterwechsel mitten im Lauf, Glide und Extremwerte. Vergleiche mit `Object.is` je Sample und auch die Pegelmesswerte.
   - Achtung Rechengenauigkeit: Rechnet die Hülle vor oder nach dem Core, etwa Eingangsverstärkung und Begrenzer, nutze `Float64Array`-Zwischenpuffer. Sonst runden Float32-Puffer die Werte anders als vorher.
3. Die App einmal im Browser starten (Audio an, Quelle spielt) und die Konsole ohne Fehler sehen.

**Plugin für sich**
1. Das Build-Skript läuft und meldet die Größe.
2. In Node mit nachgebautem Worklet-Scope (`registerProcessor`, `AudioWorkletProcessor`, `sampleRate`, `currentTime` als Stubs) prüfen:
   - Prozessor-Name kommt aus `PHASEFX_PROCESSOR`.
   - Anzahl der parameterDescriptors stimmt.
   - Echo-Zeit, Sync-Tempo, `wet` und `dispose` → `false`.
3. Im Browser, falls möglich, einen `OfflineAudioContext` rendern: einmal mit Defaults, einmal mit einem deutlich anderen Zustand, z. B. Output −24 dB. Der Unterschied muss **ab dem ersten Block** stimmen.

**In PHASE (mit dem Nutzer oder selbst, falls du PHASE starten kannst)**
1. In `C:\Projekte\synthi` `npm run dev` ausführen und http://localhost:5173 in Chrome oder Edge öffnen.
2. Studio-Einstellungen → Effekt-Plugins → Ordner `C:\Projekte` wählen (falls noch nicht geschehen; PHASE findet `<Projekt>/phasefx/` von selbst) oder **Neu laden**. Das Plugin muss mit seinem Projekt als „geladen“ erscheinen. Das Artefakt gehört deshalb nach `phasefx/` im Projektwurzelverzeichnis.
3. Track-FX-Plugins: In den Effects des Tracks im Modusmenü des Typs „Plugin: <Name>“ wählen und BASE ON einschalten. Prüfen:
   - Sequencer spielen.
   - Ein P-Lock auf einen Plugin-Regler setzen und eine Matrix-Route anlegen.
   - Projekt speichern und neu laden; bis zur Ordnerfreigabe erscheint der Hinweis „fehlt“, danach greifen die Werte.
   - WAV-Export.
4. Plugins mit Oberfläche: Fenster öffnen und prüfen:
   - Fader-Bewegungen landen im Projekt.
   - Undo in PHASE setzt sie im Fenster zurück.
   - Anzeigen laufen bei Wiedergabe.
   - Öffnen vor „Audio starten“ funktioniert ohne Fehler.
   - Mehrfaches Öffnen und Schließen hinterlässt keine aktiven Abos.

---

## 9. Dokumentation und Abschluss

- **README der App:** Abschnitt „Als Plugin in PHASE“: Build-Befehl, was im Plugin steckt und was der App vorbehalten bleibt, Eigenheiten im eingebetteten Betrieb, Aufteilung Core/Hülle.
- **PHASE nicht ändern**, außer der Nutzer verlangt es. Wenn der Vertrag nicht reicht, beschreibe die nötige Erweiterung und frag.
- **Commits:** Commit-Nachrichten auf Englisch, im Stil des Repos. Ein Commit für Core/Hülle und Plugin-Build, gern getrennt von Doku-Änderungen.
- **Bericht an den Nutzer auf Deutsch:**
  - Was umgesetzt ist, mit Commit-Hashes.
  - Wie du geprüft hast, mit Zahlen.
  - Was **nicht** geprüft ist.
  - Was offen bleibt.
  - Wie er es von Hand ausprobiert.
  - Die Frage, ob gepusht werden soll.

## 10. Checkliste

- [ ] Plan vorgelegt und bestätigt; Feature-Branch angelegt
- [ ] Core von der Hülle getrennt; die App nutzt den Core; Klang Sample für Sample identisch nachgewiesen
- [ ] Manifest gültig: ID, Version aus `package.json`, `apiVersion: 1`, `channels`, `latency`, `tail`, `uses`
- [ ] Parameter in echten Einheiten; Sync-Konvention; keine Eingangsverstärkung, kein Begrenzer, kein Bypass im Plugin
- [ ] Worklet als String ohne Imports, `registerProcessor(PHASEFX_PROCESSOR, …)`, AudioParams a-rate, Blockteilung an Sprüngen, `dispose`, `align`, `__tempo`
- [ ] Startwerte und Zustand über `processorOptions`; Offline-Render ab dem ersten Block korrekt
- [ ] `create` synchron; `wet` für Send-Instanzen; `dispose` gibt alles frei
- [ ] Optional: `setState` mit Diff, `stateControls`, `command`, `monitor`
- [ ] Optional: `ui` als vollständiges Dokument, nur über den Host, Echo-Unterdrückung, Undo je Geste, Eingebettet-Modus, eigene Speichernamen
- [ ] `npm run build:plugin` erzeugt `phasefx/<id>.phasefx.js`; Artefakt committet
- [ ] README ergänzt; Bericht auf Deutsch; nicht gepusht ohne Rückfrage
