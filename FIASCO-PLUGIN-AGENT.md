# Auftrag: da_fiasco-Effekte einzeln als PHASE-Plugins

Du arbeitest für den Nutzer an seiner Webapp **da_fiasco** (`C:\Projekte\da_fiasco`, App-Name DEBACLE). Ziel: Jeder ihrer 58 Effekte wird ein eigenes Effekt-Plugin für PHASE, dazu ein gemeinsames Plugin für die drei Time-Engines. PHASE (`C:\Projekte\synthi`) ist eine Groovebox im Browser, die Plugins zur Laufzeit aus `<Projekt>/phasefx/` lädt.

**Maßgeblich bleiben**, vollständig und vor diesem Auftrag:

- `C:\Projekte\synthi\PLUGIN-AGENT.md` (Arbeitsregeln, Vertrag, Prüfungen; im Folgenden „PA §n“)
- `C:\Projekte\synthi\src\plugin-api.ts` und `C:\Projekte\synthi\PLUGINS.md` (der Code gilt vor jeder Beschreibung)

Dieser Auftrag nennt nur, **was hier anders ist** und **was der Nutzer schon entschieden hat**. Lies PA vollständig, bevor du etwas änderst.

---

## 0. Vor dem ersten Code

Lege dem Nutzer zuerst einen kurzen Plan vor (PA §1) und kläre dabei diese Fragen. **Nicht raten.**

1. **Branch:** Lokal gibt es nur `claude/vibrant-cannon-7xvfvn`; er ist identisch mit `origin/main`. Auf GitHub ist er der Standard-Branch, und GitHub Pages baut möglicherweise von ihm. PA §1 sagt „auf `main` arbeiten“. Auf welchem Branch soll gearbeitet werden?
2. **Prüfwerkzeuge:** Darf `tools/test-fx.mjs` (bzw. `test-core.mjs`, `test-clicks.mjs`) von da_fiasco laufen? Es misst unter anderem Ausklang und CPU-Last je Effekt. Damit ließen sich die `tail`-Werte messen statt schätzen.
3. **Version:** da_fiasco hat keine `package.json`. Soll eine ohne Abhängigkeiten angelegt werden, mit `version` und dem Skript `build:plugin`? Welche Version tragen die Plugins?
4. **Schriften für das TIME-Fenster:** Die App lädt Google Fonts aus dem Netz. Im Plugin ist das nicht erlaubt. Liegen die Schriften lokal vor, werden sie eingebettet (beide stehen unter der OFL). Sonst gilt ein System-Font-Ersatz. Beim Build wird nichts heruntergeladen, ohne zu fragen.

---

## 1. Umfang und was hier anders ist als in PA

- **59 Artefakte** in `C:\Projekte\da_fiasco\phasefx\`: 58 Einzeleffekte und `fiasco-time`. Der Nutzer will **alle** gebaut haben. Aussortieren kann er sie selbst in PHASE (Studio-Einstellungen → Effekt-Plugins → „Angeboten in“).
- **Ein Generator, keine Handarbeit:** Ein Node-Skript ohne Pakete (z. B. `tools/build-plugin.mjs`) erzeugt alle Artefakte aus der Effekt-Registry (`FX_REGISTRY`, `static params`, `static cat`, `static latency`, `static desc`). Für die Einzeleffekte gibt es **eine** gemeinsame Hülle. Es werden keine 58 Dateien von Hand geschrieben.
- **Keine Trennung in Core und Hülle (anders als PA §2):** Die Effektklassen sind schon der Core. **Die App soll unverändert bleiben.** Ändert sich doch eine Datei unter `src/` (siehe §4.4 und §5), gilt der Sample-genaue Nachweis aus PA §8.2.
- **Dafür muss die Hülle nachbauen, was der App-Host für jeden Effekt erledigt** (§4.3). Sonst klingen die Effekte in PHASE anders als in der App.
- **Eigene Oberfläche nur für `fiasco-time`.** Die Einzeleffekte haben höchstens 12 Regler plus Mix und Output; das PHASE-Panel zeigt sie selbst. Sie bekommen weder `ui` noch `panel`.
- **PHASE nicht ändern** (PA §9). Reicht der Vertrag nicht, beschreibe die nötige Erweiterung und frag.

---

## 2. Festlegungen des Nutzers

### 2.1 IDs, Namen, Texte

- **ID:** `fiasco-<id>` aus `static id`, `_` wird zu `-` (z. B. `fiasco-ringmod`, `fiasco-fwarp`). TIME: `fiasco-time`.
- **Name:** `Fiasco <LABEL>` aus `static label` (z. B. „Fiasco RINGMOD“, „Fiasco FREQWARP“). TIME: „Fiasco TIME“.
- **IDs und Parameter-Keys sind ab dem ersten Build für immer stabil.** PHASE speichert sie in Projekten (PA §4.2).
- **`description`:** ein deutscher Satz, übersetzt aus `static desc`.

### 2.2 Standard-Zuordnung (`uses`)

PHASE übernimmt `uses` beim ersten Laden als Zuordnung; der Nutzer kann sie danach ändern.

| `uses` | Effekte (Fiasco-IDs) |
|---|---|
| `saturationMode` | crush, clip, arc, folder, sheen, oxide, mirror, radio · squeeze, gate, mauler, shaper |
| `modulationMode` | chorus, ensemble, flanger, phaser, ringmod, autopan, tremolo, doppler · eq, multifilter, combs, vowel, swirl, disperse · freqshift, subdiv |
| `delayMode`, `send` | echotape, multihead, graindelay · chipglitch, slicer, memory, fragment · cloud, scanfreeze |
| `reverbMode`, `send` | plate, spring, halo, grainverb |
| `reverbMode` | howl, resonate, strike, harp · pitch, harmony |
| nur `send` | alle 11 aus `fx-spectral.js`: smear, sieve, spectra, contrast, separate, specdelay, magnet, fwarp, snapshot, formshift, codec |
| nur `delayMode` | `fiasco-time` |

Das sind 12 + 16 + 9 + 4 + 6 + 11 = 58 Einzeleffekte plus TIME. Der Generator prüft, dass jede ID der Registry genau einmal zugeordnet ist.

**Warum die Spektral-Effekte nur in den Sends:** Sie haben 2048 Samples Latenz, rund 43 ms. PHASE gleicht keine Latenz aus. Als Insert läge die Spur hörbar neben dem Raster. Im Send bleibt das trockene Signal pünktlich, die Verzögerung wirkt wie ein Pre-Delay.

---

## 3. Parameter-Abbildung (PA §4.1)

Fiasco-Effekte bekommen ihre Werte **in Fiasco-Einheiten** (`p.<id>`, einmal je Block). PHASE-Parameter sind AudioParams **in PHASE-Einheiten**. Die Hülle rechnet um.

| Fiasco | PHASE-Parameter | Umrechnung für `p` |
|---|---|---|
| `unit:'%'` (0..100) | `unit:'percent'` (0..1) | × 100 |
| `unit:'ms'` | `unit:'time'` (Sekunden) | × 1000 |
| `unit:'s'` | `unit:'time'` | – |
| `unit:'Hz'` | `unit:'hz'` | – |
| `unit:'dB'` | `unit:'db'` | – |
| `unit:'st'`, `'°'`, `'×'` | ohne `unit` (Halbtöne bleiben Halbtöne) | – |
| `curve:'exp'` | `log:true` (braucht `min > 0`) | – |
| `curve:'int'` | `step:1` | – |
| `curve:'sq'` | linear (keine Entsprechung) | – |
| `toggle` | `options` Off/On (0/1), `event:true` | – |
| `options` (Enum) | `options` mit Index als Wert, `event:true` | – |
| `div` (Notenwert) | `options` mit Wert in Vierteln (`DIV_BEATS`), Label aus `DIV_TABLE`, `event:true` | – |

- **Labels:** kurz und englisch wie die PHASE-Regler, aus dem Fiasco-Label in normaler Schreibweise („FREQ“ → „Freq“).
- **Mix und Output ergänzt die Hülle** wie der App-Host: `mix` (0..1, `role:'mix'`, Standard 1) und `output` („Output“, −12..+12 dB, Standard 0).
- **Reservierte PHASE-Keys:** `sync`, `time`, `rate` und `division` haben in PHASE eine feste Bedeutung (PA §4.1, §4.2): `time` in Sekunden, `rate` in Hz, `division` in Vierteln. In Fiasco heißen auch Notenwerte `rate` oder `time` (z. B. `stutter.rate`, `bend.time`).
  - Ein Notenwert wird nur dann zu `division`, wenn er der einzige des Effekts ist; sonst bekommt er einen eigenen Key.
  - `rate` und `time` bleiben nur, wenn sie wirklich Hz bzw. Zeit sind.
- **Der Generator bricht ab,** wenn ein Key doppelt vorkommt (auch gegen `mix` und `output`) oder das Muster aus PA §4.1 verletzt.

---

## 4. Die Hülle der Einzeleffekte

### 4.1 Worklet-Inhalt (PA §5)

- **Je Artefakt:** `lib.js` + `params.js` + **die eine Bank-Datei**, in der der Effekt steht + die Hülle.
- **`core.js` darf nicht hinein.** Es endet mit `registerProcessor('debacle', …)`. Alle Plugins teilen sich je Audio-Kontext einen AudioWorkletGlobalScope: Schon das zweite Fiasco-Plugin mit diesem Aufruf scheitert mit doppeltem Prozessornamen und bleibt auf Bypass.
- **Genau ein** `registerProcessor(PHASEFX_PROCESSOR, …)` je Artefakt.
- **Größe:** Der Build meldet die Größe jedes Artefakts.

### 4.2 Prozessor (PA §5, §6)

- **AudioParams:** a-rate je Manifest-Parameter, dazu `__tempo`.
- **Blockteilung:** Fiasco liest `p` einmal je Block. Die Hülle teilt einen 128er-Block an Sprüngen in höchstens etwa 8 Teilblöcke (PA §5) und ruft `process(L, R, n, p, ctx)` mit `n < 128` auf. Nur so treffen P-Locks den Step genau.
- **`ctx`:** von der Hülle gefüllt:
  - `sr`, `blockSize`
  - `bpm` aus `__tempo`, `spb = sr · 60 / bpm`
  - `ppq`: startet bei `align(at)` mit 0, sample-genau auch mitten im Block; davor und danach läuft es frei weiter
  - `playing` immer `true`, `time` als Sample-Zähler
  - `sidechain = null`
- **Tonart:** `KeyHelper.set()` erwartet einen **Skalennamen**, `setKey` von PHASE liefert `{ root, intervals }` oder `null`.
  - Die Hülle setzt Grundton und Intervalle direkt und berechnet die Notentabelle neu.
  - Akkordstufe und Voicing bleiben auf dem Standard; das betrifft HARMONY, im Bericht erwähnen.
  - Bei `null` bleibt die bisherige Tonart.
- **Erste Werte sofort (PA §5):** `Smoother` startet bei `v = 0` (`lib.js:61`). Prüfe offline, dass ein Render mit deutlich anderen Werten als den Standardwerten **ab dem ersten Block** stimmt, und sorge notfalls in der Hülle dafür, ohne den App-Klang zu ändern.
- **Freigabe:** `dispose`, `align` und `processorOptions` wie in PA §5 und §6.

### 4.3 Was die Hülle vom App-Host übernimmt

Vorlage ist `runFx` in `src/dsp/core.js` (ab Zeile 572), **ohne** die An/Aus-Überblendung, denn den Bypass macht PHASE:

- vor dem ersten Block `reset()`
- Mix und Gain je Sample mit einem 10-ms-One-Pole geglättet; der Effekt liefert 100 % nass
- trockenes Signal um die Latenz des Effekts verzögert, bevor es gemischt wird
- Ausnahme oder NaN/Inf oder ein Betrag über 1e4 im Ausgang: `reset()`, und der Block geht trocken durch
- Send-Instanz (`wet: true`): nur nass, Mix wirkungslos

### 4.4 Manifest

- `channels: { inputs: 2, outputs: 2 }`
- `latency`: `static latency` des Effekts
- `tail`: gemessen (falls §0.2 erlaubt) oder großzügig nach Kategorie geschätzt; Hall, Delay und Resonator eher zu lang als zu kurz
- **Die drei Spektral-Effekte mit SIZE** (512 / 1K / 2K / 4K) füllen ihre Latenz in der App auf 2048 auf (`fx-spectral.js`, Kommentar am Anfang). Im Plugin dürfen sie die echte Latenz der gewählten Größe haben, dann wäre SIZE 512 rund 11 ms.
  - Das geht nur über einen Schalter, den die App nicht setzt.
  - Weil dafür `src/` geändert wird, gilt der Nachweis aus PA §8.2.

---

## 5. Das TIME-Plugin `fiasco-time`

- **Inhalt:** STRETCH, VARISPEED und STUTTER mit BENDIT aus `src/dsp/time-engines.js`, mit der Reihenfolge ORDER (drei Ketten oder PARALLEL).
- **Worklet:** `lib.js` + `params.js` + `units.js` + `time-engines.js` + Hülle, ohne `core.js` (§4.1).
- **Routing:** ORDER, PARALLEL und die Declicks wie in `core.js` (etwa Zeilen 424–493).
  - Bevorzugt in der Hülle nachbauen, ohne `core.js` zu ändern.
  - Wird es aus `core.js` herausgelöst, gilt PA §8.2.
- **Parameter:** rund 55, alle als AudioParams, denn in Track FX speichert PHASE keinen Zustand (PA §6.3).
  - Keys mit Präfix in camelCase: `stretchSpeed`, `variStop`, `stutterRate`, `bendWarp`, `order` …
  - Abbildung wie §3.
- **Der eigene Step-Sequencer fällt weg:** `seq` gibt es nicht, die Engines bekommen `seq = null` bzw. SEQ aus. Seine Rolle übernehmen die P-Locks von PHASE, z. B. STUTTER ON auf den Steps 13–16 oder STOP am Taktende.
- **Schalter:** ON der drei Engines, `variStop` (`button:true`) sowie FREEZE von STRETCH und BENDIT müssen genau auf dem Step greifen; dafür sorgt die Blockteilung (§4.2).
  - Prüfe, dass die Engines `n < 128` verarbeiten.
- **`panel` (PA §4.2):** Die drei ON-Schalter (Standard 0, sonst ist im Panel nichts zu hören), `variStop` und `stretchFreeze`, dazu wenige Hauptregler, z. B. `stretchSpeed`, `variSpeed`, `stutterRate`.
- **Manifest:**
  - `uses: ['delayMode']`
  - `latency: 0` (die Engines lesen nur aus der Vergangenheit; bitte bestätigen)
  - `tail` mit Begründung; ein am Ende gehaltenes Freeze schneidet der Export ab
- **Speicher:** Die Ringpuffer fassen zusammen rund 44 s Stereo je Instanz (VARI 10 s, STRETCH 12 s, STUTTER 22 s), bei 48 kHz etwa 17 MB. Der Build-Bericht nennt die Zahl.

### 5.1 Fenster (`ui`, PA §7 und §7.1)

- **Inhalt:** die TIME-Seite der App (`src/ui/03-pages.js`, ab Zeile 74), also drei Panels mit Hauptregler und Visualisierung:
  - das Ein- und Ausblenden je nach SYNC, frei oder LINK
  - der Halte-Knopf „HOLD TO STOP“
  - die Umschaltung STUTTER ↔ BENDIT
  - die Würfel, jeweils als **ein** Undo-Schritt
  - **ohne** SEQ, Quellen, Transport, MIDI und Preset-Bank
- **Werte:** Die App-Oberfläche arbeitet mit **normierten** Werten (`P['stretch.speed']`, Nachrichten `{type:'param', k, n}`). Der Adapter rechnet über die Abbildung aus `params.js` in Plugin-Einheiten um und spricht nur mit dem Host (`get`, `set`, `subscribe`, `beginEdit`, `endEdit`).
- **Visualisierungen:** Daten über `monitor()`. Der Prozessor schickt den Engine-Zustand wie der App-Tick per Port, etwa 30-mal pro Sekunde, und nur in einem `AudioContext`.
- **Schriften:** nach §0.4.
- **`body`** muss scrollen können.

---

## 6. Etappen

Nach jeder Etappe committen, berichten und auf den Nutzer warten. Gepusht wird nur nach Rückfrage.

1. **Generator, Hülle und drei Pilot-Effekte:**
   - RINGMOD (prüft SNAP und Tonart)
   - OXIDE (Sättigung)
   - ECHOTAPE (Delay, auch als Send mit `wet`)

   Vollständig nach PA §8 prüfen, auch in PHASE.
   Mit einem Skript **außerhalb** des Repos zeigen, dass Hülle und App-Host (`runFx`) bei gleicher Eingabe und gleichen Werten dasselbe liefern (Vorgehen wie PA §8.2).
2. **Alle 58 Einzeleffekte.**
3. **`fiasco-time` mit Fenster.**

Der Grund für die Reihenfolge: Ein Fehler in Generator oder Hülle soll nicht gleich in 58 Artefakten landen.

---

## 7. Prüfen (zusätzlich zu PA §8)

- **Offline-Render:** Mit deutlich anderen Werten als den Standardwerten stimmt der Ausgang ab dem ersten Block.
- **Tonart:** RINGMOD mit SNAP folgt Grundton und Skala des PHASE-Patterns.
- **Send:** ECHOTAPE spielt in Send 1 / 2 nur nass.
- **P-Lock:** Ein Lock auf einen Schalter greift genau auf dem Step, ebenso TIME: STUTTER ON und STOP.
- **Mehrere Fiasco-Plugins zugleich** auf mehreren Tracks: kein Fehler wegen doppelter Prozessornamen, WAV-Export korrekt.
- **PHASE selbst:** Im PHASE-Repository werden **keine** Tests angelegt oder ausgeführt (Projektregel). Die Prüfwerkzeuge von da_fiasco laufen nur nach Zustimmung (§0.2).

---

## 8. Bericht

Wie PA §9, dazu eine Tabelle aller 59 Plugins mit:

- ID, `uses`, Zahl der Parameter
- `latency`, `tail` (gemessen oder geschätzt)
- Größe des Artefakts

Nenne außerdem, was nicht geprüft ist und was offen bleibt, zum Beispiel HARMONY ohne Akkordstufe.
