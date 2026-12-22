# Auftrag: Effekt-Webapp als PHASE-Plugin nutzbar machen

Du arbeitest für den Nutzer an einer seiner Effekt-Webapps. Ziel: Die App bleibt eine eigenständige Webapp und erzeugt **zusätzlich** ein Effekt-Plugin für PHASE, eine Groovebox im Browser (React/TypeScript, Web Audio, AudioWorklets). PHASE lädt das Plugin zur Laufzeit aus einem Ordner, den der Nutzer wählt. Der Code der App wird nicht in PHASE übernommen.

Lies diese Anweisung vollständig, bevor du etwas änderst. Sie enthält den verbindlichen Vertrag (Plugin-API v1 mit den Erweiterungen 1.1 bis 1.3), die nötigen Arbeitsschritte und die Prüfungen. Zwei Apps sind bereits umgebaut und dienen dir als Vorlage, falls du Zugriff auf die Repositories hast:

- **Locate Echo** (`C:\Projekte\locate-echo`): **die Vorlage für Effekte mit echten AudioParams und eigener App-Oberfläche.** PHASEs Panels zeigen eine kleine Auswahl Grundregler (`manifest.panel`), **Öffnen** zeigt das Rack der App mit allen Parametern im Fenster, in Track FX wie in Send 1/2 (Erweiterung 1.2, Abschnitt 7.1). Reines JavaScript ohne Build-Werkzeug, mit einem Node-Skript `tools/build-plugin.mjs`; die Fenster-Oberfläche steht in `dist/phasefx-ui.html` und `dist/phasefx-ui.mjs`.
- **da_resonator** (`C:\Projekte\da_resonator`): Effekt mit eigenem Zustand und kompletter Oberfläche im Fenster. TypeScript und Vite, Build mit esbuild in `scripts/build-plugin.mjs`; Plugin-Teile liegen in `src/plugin/`.
- Der Vertrag selbst steht in PHASE unter `C:\Projekte\synthi\src\plugin-api.ts` und `C:\Projekte\synthi\PLUGINS.md`. **Diese Dateien sind maßgeblich.** Weicht etwas hier davon ab, gilt der Code.

---

## 1. Arbeitsregeln

- **Sprache:** Mit dem Nutzer ausschließlich Deutsch, auch in Zwischenständen und Rückfragen. Code, Code-Kommentare und Commit-Nachrichten folgen dem Stil des jeweiligen Projekts.
- **Ort:** Gearbeitet wird nur im Klon unter `C:\Projekte\<Repository>`. Vorher `git status` und `git fetch` ausführen; liegt der Klon zurück, nur per Fast-Forward aktualisieren.
- **Fremde Änderungen:** Nie überschreiben, verwerfen oder stashen. Stage nur Dateien, die du selbst geändert hast.
- **Branch:** Direkt auf `main` arbeiten, sofern der Auftrag nichts anderes sagt (Vorgabe des Nutzers vom 9. Dezember 2026). Committen ist in Ordnung, **pushen nur nach Rückfrage**. Keine zusätzlichen Worktrees.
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
  uses: ['reverbMode'],          // Vorschlag: 'saturationMode' | 'modulationMode' | 'delayMode' | 'reverbMode' | 'send' | 'master' | 'sample'
  parameters: [ /* 0..64, Abschnitt 4.1 */ ],
  panel: ['decay', 'size', 'mix', 'freeze'],  // optional (1.2): Grundregler der PHASE-Panels, Abschnitt 4.2
};
```

**Wahl von `uses`:**
- Track-FX-Typen: Verzerrung `saturationMode`, Chorus/Phaser/Tremolo usw. `modulationMode`, Echo `delayMode`, Hall `reverbMode`. Der Nutzer kann die Zuordnung in PHASE ändern.
- `send` bietet das Plugin in Send 1/2 der Master-Summe an. Nimm es als ersten Eintrag, wenn der Effekt dorthin gehört (z. B. da_console, da_orbit), und unterstütze dafür die Option `wet`. PHASE bietet ein Plugin anfangs an allen Stellen aus `uses` an (außer `master`); der Nutzer kann es beliebig vielen Stellen zuordnen. Nenne in `uses` deshalb nur die Stellen, für die der Effekt wirklich taugt.
- `sample` ist für Werkzeuge mit eigener Oberfläche und Quellensteuerung reserviert (Abschnitt 7.2).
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
- **Sichtbare Regler:** Ohne `panel` zeigt PHASE alle Parameter im Panel; mehr als etwa 12 bis 16 sind dort unübersichtlich. Hat der Effekt mehr, oder hat die App eine eigene Oberfläche, wähle mit `panel` die Grundregler aus (Abschnitt 4.2) und liefere `ui` (Abschnitt 7).

### 4.2 Grundregler (`panel`, Erweiterung 1.2)

- **Was:** Eine Liste von Parameter-Schlüsseln. PHASEs Panels (Track FX und Send 1/2) zeigen nur diese, in dieser Reihenfolge; das Fenster (`ui`) zeigt alle. Ohne `panel` zeigen die Panels alle Parameter.
- **Auswahl:** die allgemeinen Regler, die man beim Spielen am häufigsten braucht: etwa 4 bis 6 Regler plus 1 bis 3 Schalter oder Menüs. Vorbild Locate Echo: `['time', 'feedback', 'mix', 'reverb', 'filter', 'freeze']`.
- **Tempo-Sync:** `sync`, `time` und `division` zählen als eine Einheit. Nenne einen davon; PHASE zeigt dann die vorhandenen in der Reihenfolge Sync, Time, Division und mit Sync an Division statt Time und Rate.
- **Send:** Den Parameter mit `role: 'mix'` blendet PHASE in Send 1/2 von selbst aus (Send-Instanzen spielen nur nass).
- **Prüfung:** Jeder Schlüssel muss in `parameters` existieren und darf nur einmal vorkommen, sonst lehnt PHASE das Plugin mit Fehlermeldung ab.
- **Nur Anzeige:** Auch nicht gelistete Parameter bleiben vollwertig: gespeichert, lockbar, modulierbar, per MIDI Learn steuerbar.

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
- **`clock(status, at, beats)`** (Erweiterung 1.4, optional): Wer eine eigene Clock hat, die Stop, Start und Weiterspielen ab einer Position kennen soll, nimmt die Sequencer-Clock von PHASE. `0xf8` ist ein Puls (24 pro Viertel), `0xfa` Start, `0xfb` Weiter, `0xfc` Stop, jeweils zur Kontextzeit `at` und bis etwa 0,3 s im Voraus. Bei Start und Weiter ist `beats` die Position des nächsten Pulses in Vierteln. Nur live; beim Export folgt die Uhr `setTempo` und `align(at)` (`at` liegt kurz nach 0, der Aufruf kommt vor dem Rendern und noch einmal zur Zeit `at`). Die Ereignisse mit Zeitstempel an den Prozessor geben und dort blockgenau einordnen, nicht per Timer. Vorbild: da_resonator (`src/plugin/instance.ts`, `src/dsp/extClock.ts`).
- **Ressourcen:** Alle Knoten, Timer und Listener werden in `dispose()` freigegeben.

### 6.1 Wie PHASE die Parameter bedient (zum Verständnis)

- **Sequencer-Steps:** `param.setValueAtTime(wert, stepZeit)`.
- **Live-Bewegungen:** erst `cancelScheduledValues(t)`, dann `setValueAtTime`.
- **Track-Matrix-Modulation:** ein AudioNode wird auf den AudioParam **addiert**. Klemme den Wert im Prozessor auf `min..max`.

### 6.2 Fehlendes Plugin

Fehlt das Plugin beim Laden eines Projekts, spielt der Slot trocken; Werte, Locks und Routen bleiben gespeichert. Du musst dafür nichts tun. Halte aber IDs und Keys stabil.

### 6.3 Erweiterung 1.1: eigener Zustand

Nur nötig, wenn der Effekt mehr hat als bis zu 64 einfache Regler, etwa Routen, Module, Sequenzen oder Presets im eigenen Format.

> **Stand von PHASE:** `ui`, `monitor` und `command` stehen in Track FX, in Send 1/2 (dort mit `wet: true`), im festen Master-Slot (da_resonator) und für Sample-Werkzeuge (Abschnitt 7.2) zur Verfügung. PHASE speichert den **Zustand** nur für Send 1/2 und den Master-Slot im Projekt. In Track FX übergibt PHASE nur `{ wet, processor }`, setzt das Tempo danach mit `setTempo` und speichert ausschließlich die Werte der Manifest-Parameter. Für Effekte, die (auch) in Track FX gehören, gehört deshalb alles, was den Klang bestimmt, in AudioParams; ihre Oberfläche arbeitet mit `get`/`set` (Vorbild Locate Echo, Abschnitt 7.1). Send-Plugins mit eigener Oberfläche und komplexem Zustand (da_console, da_orbit) halten ihre Einstellungen im Zustand; ihre Manifest-Parameter erscheinen zusätzlich als Regler im Send-Panel.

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
- **`instance.monitor()`** (auch ohne Zustand nutzbar) liefert nur lesende Daten für die Oberfläche und nur in einem `AudioContext`, nicht offline. Für Eingangspegel braucht `create` einen Knoten vor dem Prozessor, z. B. ein `GainNode` als `input` (Vorbild Locate Echo, `dist/phasefx-plugin.mjs`):

  ```js
  { subscribe(listener) { /* Port-Nachrichten weiterreichen */ return unsubscribe; },
    analysers() { return { in, out, inL, inR, outL, outR }; } } // AnalyserNodes erst bei Bedarf anlegen
  ```
- **Manifest:** `parameters: []` ist erlaubt, wenn `stateControls` oder `ui` vorhanden sind.

---

## 7. Eigene Oberfläche (`ui`, Erweiterungen 1.1 und 1.2)

```js
ui: { html: '<!doctype html>…', width: 1200, height: 700 }
```

- **Laden:** PHASE zeigt `html` als vollständiges Dokument in einem **iframe** in einem nicht modalen, verschiebbaren Fenster. Bewusst kein Shadow DOM: Bestehende App-Oberflächen nutzen `document`, `window`, `:root`, Popover am `body` und eigene Tastenkürzel. Im iframe laufen sie unverändert, und PHASEs Tastenkürzel stören nicht.
- **Inline-Inhalte:** Alle Skripte und Stile stehen inline im Dokument. Ersetze in eingebettetem Code `</script` durch `<\/script` und in CSS `</style` durch `<\/style`.
- **Host holen:** Das Skript holt sich das Host-Objekt so:

  ```js
  const host = await window.phasefxHost;
  ```
- **Nie direkt an den Audio-Knoten.** Alles läuft über den Host; nur so bleiben Projekt, Undo und Panel konsistent:

  | Host-Methode | Zweck |
  |---|---|
  | `placement`, `location` | (1.2) wo die Instanz spielt: `'insert'` (Track FX), `'send'` (Send 1/2, nur nass), `'master'` oder `'sample'` (1.3); dazu eine Ortsangabe wie „T3 · Delay“ für eine Statuszeile |
  | `get(key)`, `set(key, value)`, `subscribe(fn)` | Standard-Regler: die Manifest-Parameter (Track FX, Send) und `stateControls`. In Track FX liefert `get` den Wert, den das Panel zeigt (im P-Lock-Modus den Lock des gewählten Steps), und `set` schreibt wie ein Panel-Regler (im P-Lock-Modus einen Lock). `subscribe` meldet nur Änderungen von außen und Korrekturen (eingerastete oder abgelehnte Werte). |
  | `getState()`, `setState(state)` | Zustand lesen/schreiben (PHASE kopiert ihn) |
  | `subscribeState(fn)` | **nur Änderungen von außen**: Undo, Panel-Regler, geladenes Projekt. Die eigenen `setState`-Aufrufe kommen nicht zurück. |
  | `beginEdit()`, `endEdit()` | eine Geste (Fader ziehen) = ein Undo-Schritt; bei Gestenbeginn aufrufen, nicht bei jeder Änderung |
  | `tempo()`, `subscribeTempo(fn)` | Projekttempo oder das im Sample-Editor gewählte Tempo |
  | `monitor()`, `subscribeMonitor(fn)` | Pegel/Readouts/Analyser; `undefined`, solange Audio aus ist; wechselt bei Audio-Start und Neustart |
  | `command(name, data)` | flüchtige Aktion an die Instanz |
  | `close()` | Fenster schließen |
- **Engine-Adapter:** Hat die App ihre Oberfläche schon gegen eine Engine-Schnittstelle geschrieben (wie da_resonator mit `EngineAPI`), baue einen Adapter, der diese Schnittstelle auf dem Host umsetzt; Vorbild `src/plugin/hostEngine.ts`. Er führt eine eigene Kopie des Zustands und sendet Änderungen gebündelt (einmal je Task) per `host.setState`. Was per `subscribeState` kommt, wendet er an, **ohne es zurückzuschicken**.
- **Eingebettet-Modus:** Quellen, Audio-Eingang, Ausgabegerät, Start-Knopf und MIDI gehören PHASE. Blende sie im eingebetteten Modus aus oder zeige „läuft in PHASE“; die App merkt das z. B. an `engine.embedded`. In der eigenständigen App bleibt alles wie vorher.
- **Speicher:** Die Oberfläche läuft im Origin von PHASE. Vergib eigene, eindeutige Namen für `localStorage`-Keys und IndexedDB-Datenbanken; nie `phase-studio` verwenden. Presets aus dem Fenster liegen dort getrennt von der eigenständigen App; sag das dem Nutzer.
- **Wo es Fenster gibt:** überall, wo das Plugin spielt: Track FX (Knopf **Öffnen** im Slot), Send 1/2 und Master-Slot. Ein Track-FX-Fenster gehört zu Track und Slot und schließt, wenn ein anderer Track gewählt wird oder der Slot ein anderes Plugin spielt.
- **Größe:** `width`/`height` sind die volle Größe des Dokuments. Auf kleinen Bildschirmen verkleinert PHASE das Fenster, ohne den Inhalt zu skalieren: Der `body` muss dann scrollen können (kein `overflow: hidden`).

### 7.1 Vorgehen nach Vorlage Locate Echo (App-Oberfläche auf AudioParams)

So wird aus einer Webapp mit eigenem Rack ein Plugin mit Grundreglern im Panel und vollständiger Oberfläche im Fenster:

1. **Eigenes Fenster-Dokument statt Umbau der App-Seite:** Lege neben der Seite der App ein Dokument für das Fenster an (`phasefx-ui.html`) mit dem Markup des Racks ohne App-Hülle: ohne Audio-Start, Quellen, Geräte, Transport, MIDI, Tap, Fußschalter, Patch-Bank-Verwaltung und Hilfe-Links. Es nutzt das Stylesheet der App unverändert und ergänzt nur wenige Regeln für den eingebetteten Betrieb (kleinere Ränder, scrollbarer `body`). Die eigenständige App bleibt dadurch unberührt.
2. **Eigenes Skript gegen den Host:** `phasefx-ui.mjs` baut die Regler wie das Skript der App (gleiche Klassen, gleiches Zieh-, Tasten- und Doppelklick-Verhalten), arbeitet aber mit den Plugin-Parametern in ihren Einheiten. Eine Tabelle je Regler bildet Wert ↔ Reglerweg (0…1) ab, wie es die App tut (log. Frequenz, dB, bipolare Werte, Notenwerte bei Sync). Gemeinsame Helfer (Notenwerte, Formatierung, Werkspatches) importiert es aus den Modulen der App; Seiteneffekte dürfen diese Module nicht haben.
3. **Lesen und Schreiben trennen:** Beim Start und beim Zeichnen nur lesen (`get`, `subscribe`, `tempo`). Schreiben nur nach einer Bedienung, jede Geste geklammert mit `beginEdit()`/`endEdit()`: Ziehen von `pointerdown` bis `lostpointercapture`, ein Tastendruck, eine Menüwahl, ein Schieberegler von der ersten `input`- bis zur `change`-Meldung, ein Werkspatch oder Zufallspatch als **ein** Schritt. Werte vor `set` auf Bereich und Optionen begrenzen und nur Änderungen senden. Änderungen von außen (`subscribe`, `subscribeTempo`) sammeln und einmal pro Frame zeichnen.
4. **Placement beachten:** In `'send'` wirken Dry/Wet (`role: 'mix'`) und ein Dub-/Send-Modus nicht; graue sie aus und sag es in der Statuszeile. Tempo-Sync folgt dem PHASE-Tempo (`host.tempo()`), eine eigene Tap- oder MIDI-Clock gibt es im Fenster nicht.
5. **Presets:** Werkspatches der App dürfen ins Fenster (als „laden“-Menü, das danach wieder leer steht). Eigene Patch-Bänke in `localStorage` nicht: Das Fenster läuft im Origin von PHASE, und alles, was den Klang bestimmt, gehört ins PHASE-Projekt.
6. **Anzeigen:** Scope und Pegel lesen `host.monitor()?.analysers?.()` je Frame; ohne Monitor bleiben sie leer. `subscribeMonitor` meldet, wenn die Instanz entsteht oder wechselt.
7. **Ohne Host:** Öffnet jemand das Dokument direkt, zeigt es nur einen Hinweis.
8. **Build:** Das Build-Skript fügt Stylesheet, Skript und dessen Imports in das Dokument ein (Imports und Re-Exporte entfernen; doppelte Namen auf oberster Ebene vermeiden oder das Fenster-Skript in eine Funktion fassen), ersetzt `</script` und `</style`, und hängt `ui: { html, width, height }` an den Default-Export. Prüfe das eingefügte Skript mit `node --check`.

---

### 7.2 Erweiterung 1.3: Sample-Werkzeug

- **Manifest.** Behalte `apiVersion: 1`. Nenne `sample` in `uses` und liefere ein vollständiges `ui`. Ohne Oberfläche lehnt PHASE das Werkzeug ab. Für ein reines Werkzeug wie `fiasco-lab` genügen `uses: ['sample']` und `parameters: []`, wenn der gesamte Klang im Zustand steckt. Nenne weitere Einsatzorte nur, wenn der Effekt auch mit einem normalen Audioeingang arbeitet.
- **Start.** Übernimm in `create(context, { wet, processor, state, source, tempo, playing })` die getrimmte Quelle ohne Editor-Loop-Punkte. Die optionalen Felder sind `source?: { channels: Float32Array[]; sampleRate: number }` und `playing?: boolean`. Kopiere die Kanäle vor Änderungen oder einem Transfer. Übergebe Quelle, Zustand, Tempo und Startflag live und offline über `processorOptions`. Bei `playing: true` muss der Prozessor ab Sample 0 spielen, sonst wartet er auf den Startbefehl. Verlasse dich für den ersten Block nie auf Port-Nachrichten.
- **Steuerung.** Nutze die bestehende Methode `command` der Instanz. `"play"` startet, `"stop"` stoppt und `"source"` ersetzt die Quelle mit Daten im Format von `create`. PLAY und STOP im Fenster rufen `host.command("play")` bzw. `host.command("stop")` auf. PHASE bestimmt Quelle und Tempo (20 bis 1000 BPM) und übernimmt das Offline-Rendern. Zeige das Tempo nur an und übernimm Änderungen mit `setTempo`.
- **Neustart und Latenz.** `align(at)` startet bei laufender Wiedergabe Quelle und Uhren neu, ohne Ausklänge zu löschen; eine kurze Überblendung von der alten Position ist erwünscht. PHASE ruft es beim Rendern nach dem Vorlauf auf einer Blockgrenze auf, dort beginnt das Ergebnis. Verzögert die Kette das Signal (FFT, Lookahead), liefere `latency()` mit den Samples für den aktuellen Zustand. PHASE schneidet sie ab. Ohne Verzögerung kann die Methode fehlen.
- **Keine Gesten, kein Limiter.** PHASE rendert den Zustand beim Klick auf ÜBERNEHMEN. Lass Taster, zurückfedernde Räder und Spielflächen weg oder lass sie einrasten. Den Ausgang begrenzt PHASE selbst auf 0 dBFS.
- **Fenster und Speicher.** Bei `host.placement === "sample"` nutzt das Fenster `getState`, `setState` und `subscribeState`. PHASE speichert den Zustand je Werkzeug im Browser außerhalb des Projekts. Gesten haben hier kein Projekt-Undo. Speichere keine Audiodaten im Zustand. Eigene User-Presets dürfen hier unter einem separaten, eindeutigen Browser-Schlüssel liegen.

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
4. Plugins mit Oberfläche: Fenster öffnen (in Track FX und in einem Send) und prüfen:
   - Öffnen und Schließen ohne Bedienung lässt das gespeicherte Projekt unverändert (Projekt vorher und nachher vergleichen).
   - Das Panel zeigt nur die Grundregler (`panel`); im Send ohne Dry/Wet.
   - Fader-Bewegungen landen im Projekt und im Panel, Panel-Bewegungen im Fenster.
   - Undo in PHASE setzt sie im Fenster zurück; jede Geste ist genau ein Undo-Schritt, ein Werkspatch auch.
   - Im P-Lock-Modus (Sequencer, Schloss) schreibt das Fenster einen Lock auf den gewählten Step, der Grundwert bleibt.
   - Wechsel auf einen anderen Track schließt ein Track-FX-Fenster.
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

- [ ] Plan vorgelegt und bestätigt; auf `main` gearbeitet (oder wie im Auftrag angegeben)
- [ ] Core von der Hülle getrennt; die App nutzt den Core; Klang Sample für Sample identisch nachgewiesen
- [ ] Manifest gültig: ID, Version aus `package.json`, `apiVersion: 1`, `channels`, `latency`, `tail`, `uses`
- [ ] Parameter in echten Einheiten; Sync-Konvention; keine Eingangsverstärkung, kein Begrenzer, kein Bypass im Plugin
- [ ] Worklet als String ohne Imports, `registerProcessor(PHASEFX_PROCESSOR, …)`, AudioParams a-rate, Blockteilung an Sprüngen, `dispose`, `align`, `__tempo`
- [ ] Startwerte und Zustand über `processorOptions`; Offline-Render ab dem ersten Block korrekt
- [ ] `create` synchron; `wet` für Send-Instanzen; `dispose` gibt alles frei
- [ ] Optional: `setState` mit Diff, `stateControls`, `command`, `monitor`
- [ ] `panel` mit wenigen Grundreglern, wenn der Effekt viele Parameter oder eine eigene Oberfläche hat
- [ ] Optional: `ui` als vollständiges Dokument, nur über den Host, nur Gesten schreiben, Undo je Geste, `placement` beachtet, scrollbar, Eingebettet-Modus, keine eigene Patch-Bank im Fenster
- [ ] `npm run build:plugin` erzeugt `phasefx/<id>.phasefx.js`; Artefakt committet
- [ ] README ergänzt; Bericht auf Deutsch; nicht gepusht ohne Rückfrage
