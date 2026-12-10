# Auftrag: Channel Strip pro Spur (MIX-01)

Du setzt in PHASE (`C:\Projekte\synthi`) den Backlog-Punkt **MIX-01** um: einen fest eingebauten Kanalzug je Track im neuen Register „Mix“. PHASE ist eine Groovebox im Browser (React/TypeScript, Web Audio, AudioWorklets).

**Maßgeblich sind:**

- **`AGENTS.md`** im Repository: keine Tests, Bauregeln, Pflicht zu `parameterId`, Vorbilder für die Oberfläche.
- **MIX-01 in `BACKLOG.md`:** der Funktionsumfang, also was der Strip können soll.
- **Dieser Auftrag:** wie es gebaut wird, also die Architektur-Entscheidungen, die betroffenen Stellen, die Fallen, die Etappen und die Prüfung.

Zeilenangaben beziehen sich auf den Stand vom 10. Dezember 2026 und dienen nur der Orientierung.

---

## 0. Vor dem ersten Code

1. **Fremde Arbeit abwarten.** Prüfe vorher `git status` und `git fetch`. Am 10. Dezember 2026 lag in diesem Checkout nicht committete Arbeit einer anderen Sitzung an **REC-01** (Audio-Aufnahme), unter anderem in `src/audio.ts`, `src/model.ts` und `src/filter-worklet.ts`. Fang erst an, wenn sie committet ist. Fremde Änderungen nie überschreiben, verwerfen oder stashen.
2. **Plan vorlegen** (Deutsch, kurz): Etappen, betroffene Dateien, Parameterliste und die Vorbilder für die Oberfläche, wie `AGENTS.md` es verlangt. Erst nach Freigabe Code schreiben.
3. **Den Nutzer fragen**, nicht raten:
   - **Gehört der Strip zum Patch oder zum Track?**
     - **Patch** (Empfehlung): Er verhält sich wie die Track FX, und Locks, Matrix und `getParameter` funktionieren wie dort. Beim Blättern durch Presets wechselt der Strip aber mit.
     - **Track:** Er bleibt beim Preset-Wechsel erhalten, braucht aber eigene Wege für Locks und Matrix.
   - **De-Esser jetzt oder später?** Empfehlung: später, als eigene Etappe.

---

## 1. Architektur (entschieden)

### 1.1 Kein fünfter FX-Slot

Der Strip ist **kein** weiterer `FxSlot`. Die vier Slots stecken an vielen Stellen fest:

- `fxOrder.length === 4` in `sanitizePatch`
- die Verdrahtung mit `i === 3` in beiden Racks (`effects.ts`, `worklet-rack.ts`)
- `NO_EFFECTS` und die Slot-Typen

Er bekommt ein eigenes Patch-Feld **`patch.strip`** und einen eigenen Namensraum für Parameter-IDs, **`strip.*`**. Den Namen `mix` nicht verwenden, denn `mix` ist bereits ein Parameter (`model.ts`, `PARAMS`).

### 1.2 Lage im Signalweg: im Bus, außerhalb beider FX-Racks

Der Bus einer Spur wird in `createBus` (`src/audio.ts`, etwa Zeile 573) gebaut:

`Stimmen → input → EffectRack (Legacy- oder Worklet-Rack) → level (Fader, Ducking) → pan → Summe`

Die Sends greifen nach `pan` ab.

- **Vor den Effekten** (Standard): `input → Strip → EffectRack`
- **Nach den Effekten:** `EffectRack → Strip → level`

**Warum außerhalb der Racks:** Läge der Strip im `WorkletRack`, müsste ein eingeschalteter Strip alte Patches mit `fxVersion: 1` auf das Worklet-Rack umstellen (`usesAdvancedEffects` in `effects.ts` verlangt `fxVersion === 2`). Dabei würden auch deren Legacy-Effekte durch die Worklet-Versionen ersetzt und anders klingen. Außerhalb der Racks funktioniert der Strip mit beiden Racks.

- **Modulation:** Die Matrix-Routen laufen über den Modulator des Worklet-Racks. Die AudioParams des Strips erreicht er über den vorhandenen `targets`-Callback (`sendTargets` in `createBus`), den `WorkletRack.destinations` schon auswertet.
  - Eine Route auf `strip.*` muss das Worklet-Rack auslösen. Dafür bekommen die Registry-Einträge `scope: "fx"` (§2), und `normalizeModulationPatch` (`parameter-spec.ts`, etwa Zeile 121) setzt bei Zielen mit `strip.` wie bei `fx.` und `plugin.` die `fxVersion` auf 2.
  - Das passiert heute schon bei jeder FX-Route; es gibt also kein neues Verhalten.
- **Locks und Live-Änderungen:** Überall, wo `audio.ts` das Rack bedient (`updateEffects`, `scheduleEffects`, `prepareEffects`, etwa Zeilen 848, 863, 897, 961, 1293), wird auch der Strip aktualisiert bzw. zeitgenau geplant.
- **Position wechseln:** mit kurzer Überblendung, wie `EffectRack.select` die Racks umschaltet (`setTargetAtTime`, etwa 8 ms).
- **Prüfen:** ob diese Lösung in allen Fällen trägt, etwa beim Wechsel zwischen den Racks, beim Export und bei Panic. Ist sie nicht haltbar, die Abweichung im Plan begründen.

### 1.3 Nach den Effekten: keine geteilten Hall- und Delay-Instanzen

Hall und Delay einer Spur laufen unter Bedingungen als **gemeinsame Instanz** für mehrere Spuren. Ihr Send greift vor der Stufe ab, und der Rückweg geht direkt in die Summe. Ein Strip **nach** den Effekten würde den Hall also nicht erreichen.

- In `sharingPolicy()` (`audio.ts`, etwa Zeile 832, neben dem Fall für Sidechain und Ducking) gilt deshalb: Strip an und nach den Effekten → `NO_SHARING`.
- Vor den Effekten bleibt das Teilen erlaubt.

### 1.4 Was lockbar ist und was nicht

- **Position** (vor/nach) und **Reihenfolge** (EQ → Comp oder Comp → EQ) sind feste Patch-Felder und **keine** Registry-Parameter. Sie sind nicht lockbar und nicht modulierbar, weil sie den Signalweg und das Teilen von Hall und Delay umbauen.
  - Bedient werden sie mit Segment-Knöpfen (§3), nicht mit `Knob`/`Slider`. Die `parameterId`-Pflicht berührt sie deshalb nicht.
- **Die An/Aus-Schalter** der Teile sind Registry-Parameter mit `trigger: true`, also lockbar wie `fx.<slot>.bypass`.
- **Alle Regler** sind lockbar und modulierbar, ohne Opt-outs.

### 1.5 Was der Strip hört und wer ihn hört

- **Master-Sidechain:** greift den Bus nach `pan` ab (`audio.ts`, etwa Zeile 773). Er hört den Strip also in beiden Positionen.
- **Ducking über Relations:** wirkt im Fader (`level`), also nach dem Strip.
- **Send 1 / 2:** gehen nach `pan` ab und enthalten den Strip immer.

Halte das in der Hilfe fest.

### 1.6 DSP

- **Filter und EQ:** native `BiquadFilterNode`s. 24 dB/Oktave sind zwei Filter hintereinander. Als AudioParams sind Locks und Modulation damit einfach.
- **Kompressor, Gate und Transient-Shaper:** **ein** neuer AudioWorkletProcessor.
  - Er wird an das gemeinsame Modul in `prepareFilterWorklet` angehängt (`filter-worklet.ts`, etwa Zeile 105). So steht er auch im `OfflineAudioContext` des WAV-Exports bereit.
  - Ohne Lookahead, also ohne Latenz. Den nativen `DynamicsCompressorNode` nicht nehmen: Er hat eine eingebaute Vorausschau, also Latenz, und keinen Mix-Regler.
  - Sample-genau: a-rate-Parameter oder Teilblöcke an Sprüngen, damit P-Locks den Step treffen.
  - Als Vorlage für den Pegeldetektor dient `sidechain-worklet.ts` (Master-Kompressor).
- **Ein ausgeschalteter Teil kostet nichts:** Ist ein Teil aus, gibt es seine Knoten nicht. Sie werden erst beim Einschalten gebaut, wie bei `FxStage` in `effects.ts`. Mit allen Teilen aus ist der Bus Sample für Sample wie bisher.
- **Freigabe:** Bei Stop und Dispose werden Knoten, Worklet-Ports und Timer zuverlässig freigegeben (`AGENTS.md`).

### 1.7 Spektrum der Spur

Der `AnalyserNode` für die EQ-Kurve hängt nur am Signal, solange das Register „Mix“ sichtbar ist, und nie im `OfflineAudioContext`. Vorbild ist das Muster `"startRendering" in c` und `meterUsers` in `createBus`.

---

## 2. Parameter und Datenmodell

### 2.1 IDs und Bereiche (Vorschlag)

Bereiche und Standardwerte darfst du im Plan begründet anpassen. **Ab der ersten Veröffentlichung sind die IDs fest**, denn Projekte speichern Locks und Routen unter ihnen.

| Teil | IDs `strip.…` | Bereich, Standard |
|---|---|---|
| Hochpass | `hp.on`, `hp.freq`, `hp.slope` | aus; 20–2000 Hz log, 20 Hz; 12/24 dB |
| Tiefpass | `lp.on`, `lp.freq`, `lp.slope` | aus; 500–20000 Hz log, 20000 Hz; 12/24 dB |
| EQ | `eq.on` | aus |
| Band 1 | `eq.b1.type`, `.freq`, `.gain`, `.q` | Shelf/Glocke, Shelf; 20–20000 Hz log, 100 Hz; −18…+18 dB, 0; Güte 0,3–10 log, 0,7 |
| Band 2 / 3 | `eq.b2.freq`, `.gain`, `.q` (b3 gleich) | Glocke; 400 Hz bzw. 2,5 kHz; 0 dB; Güte 1 |
| Band 4 | `eq.b4.type`, `.freq`, `.gain`, `.q` | Shelf/Glocke, Shelf; 8 kHz; 0 dB; 0,7 |
| Kompressor | `comp.on`, `.threshold`, `.ratio`, `.attack`, `.release`, `.knee`, `.makeup`, `.mix`, `.detectorHp` | aus; −60…0 dB, −18; 1–20 log, 3; 0,1–100 ms log, 10 ms; 10–2000 ms log, 150 ms; 0–24 dB, 6; 0–24 dB, 0; 0–1, 1; 20–500 Hz log, 20 Hz |
| Transient-Shaper | `trans.on`, `.attack`, `.sustain` | aus; −1…+1, 0; −1…+1, 0 |
| Gate | `gate.on`, `.threshold`, `.range`, `.attack`, `.hold`, `.release` | aus; −80…0 dB, −50; 0–80 dB, 80; 0,1–50 ms, 1 ms; 0–500 ms, 20 ms; 10–2000 ms, 150 ms |

- Zeiten werden in Sekunden gespeichert, wie bei den übrigen PHASE-Reglern.
- **Feste Felder** in `patch.strip`, ohne ID: `position` („pre“ oder „post“, Standard „pre“) und `order` („eqFirst“ oder „compFirst“, Standard „eqFirst“).
- **Signalfolge im Strip** (Vorschlag, im Plan bestätigen): Hoch- und Tiefpass → Gate → Transient-Shaper → EQ ↔ Kompressor.

### 2.2 Wo die Werte hinmüssen

- **`model.ts`:**
  - Typ `Patch` um `strip` erweitern.
  - Standardwerte in `makePatch` (etwa Zeile 1491): alle Teile aus.
  - `sanitizePatch` (etwa Zeile 1930): Werte auf ihre Bereiche klemmen; fehlt `strip`, gelten die Standardwerte. Alte Projekte klingen dadurch unverändert.
- **`parameter-spec.ts`:**
  - Einträge in `DYNAMIC_META` mit `scope: "fx"`, Gruppen wie „Mix · EQ“ und Labels wie „Mix · EQ 2 Gain“.
  - Schalter mit `trigger: true` und `options`, wie bei `fx.<slot>.bypass`.
  - `getParameter` und `setParameters` bekommen einen eigenen Zweig für `strip.`, so wie es schon einen für `lfo.` gibt. Er muss **vor** dem FX-Zweig stehen: Der behandelt bisher jede übrige dynamische ID als Track-FX-Slot (`meta.slot`) und setzt in `setParameters` `fxVersion = 2` (etwa Zeilen 55–58 und 78–83).
  - Ein Strip-Wert darf `fxVersion` **nicht** umstellen, sonst würde schon das Drehen am EQ alte Patches auf das Worklet-Rack umschalten (§1.2). Nur eine Matrix-Route auf `strip.*` tut das, über `normalizeModulationPatch`.
  - Über `DYNAMIC_PARAMS` landen die IDs in `PARAMS` und damit in `LOCK_PARAMS` (`model.ts`, etwa Zeile 325). Prüfe das: Locks mit unbekannten Schlüsseln wirft `sanitizeProject` beim Laden weg.
- **`normalizeModulationPatch`:** den Präfix `strip.` ergänzen (§1.2).
- **Matrix-Zielauswahl:** In `machine-modulation-targets.ts` (Liste `fxCategories`, etwa Zeile 224) eine Kategorie „Mix“ ergänzen, damit die Ziele in der Matrix wählbar sind.
- **Würfel („Sound zufällig variieren“):** `panel-random.ts` nimmt nur Gruppen aus, die mit „Track FX“ beginnen. Die Gruppen „Mix · …“ ausdrücklich ebenfalls ausnehmen.
- **Werks-Presets und DA_VOICE-Presets** bleiben unverändert, weil der Strip standardmäßig aus ist.

---

## 3. Oberfläche (Vorbilder nach `AGENTS.md`)

Nach jeder Etappe per Screenshot mit diesen Vorbildern vergleichen.

| Element | Vorbild |
|---|---|
| Register „Mix“ zwischen „Effects“ und „Relations“, Zahl der eingeschalteten Teile | `Instrument.tsx`, etwa Zeilen 224–245 (Zähler wie bei „Effects“) |
| Teile als Module mit Titel und An/Aus | `FxRack.tsx`: `.module`, `module-title`, `fx-power` |
| Regler | `Knob` mit `parameterId`; im P-Lock-Modus wie in den Track FX |
| Position und Reihenfolge | Segment-Knöpfe wie „Latenz“: `latency-options`, `role="radiogroup"` (`App.tsx`, etwa Zeile 2921) |
| Bandtyp (Shelf/Glocke), Steilheit | `Select` aus `components.tsx` |
| EQ-Kurve über dem Spektrum | `MasterFX.tsx`, etwa Zeile 402 (EQ-Verlauf), und `Spectrum` in `MasterScopes.tsx`, etwa Zeile 244 |
| Kompressor-Kennlinie und Gain Reduction | `MasterFX.tsx`, etwa Zeile 512, und `LevelMeters` mit `reduction` in `MasterScopes.tsx`, etwa Zeile 150 |
| Hilfe | Eintrag in `help-content.ts` |

- **Aufteilung:** Das Register nutzt die volle Breite. Links Filter und EQ mit Kurve, rechts die Dynamik (Gate, Transient-Shaper, Kompressor), oben Position und Reihenfolge.
- **Stil:** keine nativen Formularelemente, keine neuen Schriftgrößen oder Farben, kein neues CSS, wo vorhandene Klassen reichen.
- **Schmale Fenster:** Unter 1300 px verkleinert PHASE die Register bereits. Prüfe, dass ein fünftes Register in die Leiste passt und die Seite keine Scrollleiste bekommt.

---

## 4. Etappen

Nach jeder Etappe gilt:

- `npm run build` und `npm run build:pages` ausführen.
- Code und erzeugte HTML-Dateien zusammen committen (`AGENTS.md`), auf Englisch im Stil des Repos.
- Dem Nutzer berichten und auf ihn warten. **Nicht pushen** ohne Rückfrage.

**Die Etappen:**

1. **Grundlage:** Datenmodell, Registry, Signalweg mit vor/nach und `NO_SHARING`, Hoch- und Tiefpass sowie EQ mit Biquads. Das Register mit Reglern, aber noch ohne Kurve.
2. **Kompressor:** Worklet, Kennlinie und Gain-Reduction-Anzeige.
3. **Gate und Transient-Shaper.**
4. **Feinschliff:** EQ-Kurve über dem Spektrum, Hilfe; der De-Esser nur, wenn der Nutzer ihn in §0 gewählt hat.

---

## 5. Prüfen (von Hand, keine Tests)

`AGENTS.md` verbietet Tests. Geprüft wird im Browser (Chrome oder Edge am Desktop), und das Ergebnis kommt in den Bericht.

- **Alte Projekte unverändert:** Ein vorher gespeichertes Projekt vor und nach der Änderung als WAV exportieren und vergleichen. Mit ausgeschaltetem Strip soll das Ergebnis gleich sein.
- **P-Locks:** Locks auf EQ-Gain und auf einen Teil-Schalter greifen genau auf dem Step.
- **Matrix und MIDI:** Eine Route LFO → EQ-Frequenz funktioniert, auch bei einem alten Patch mit `fxVersion: 1`. MIDI Learn auf einem Strip-Regler funktioniert.
- **Position nach den Effekten:** Mit eingeschaltetem Hall läuft dessen Ausklang durch den Strip, das Teilen ist aus. Vor den Effekten bleibt das Teilen erlaubt.
- **Sidechain, Ducking und Sends:** Master-Sidechain von einer Spur mit Strip, Ducking über Relations, Send 1 / 2 hören den Strip.
- **WAV-Export mit Strip:** Der Worklet läuft im Offline-Kontext, die Werte stimmen ab dem ersten Block.
- **Last:** CPU-Last mit acht Spuren und vollem Strip; nach Stop und Dispose bleiben keine Knoten übrig.
- **Oberfläche:** Screenshots gegen die Vorbilder in §3, auch bei schmalem Fenster.

---

## 6. Bericht an den Nutzer (Deutsch)

- Was umgesetzt ist, mit Commit-Hashes.
- Wie geprüft wurde, mit Zahlen.
- Was nicht geprüft ist und was offen bleibt.
- Wie man es von Hand ausprobiert.
- Die Frage, ob gepusht werden soll.

Nach der letzten Etappe wird MIX-01 in `BACKLOG.md` abgehakt, mit einem kurzen Vermerk zur Umsetzung.
