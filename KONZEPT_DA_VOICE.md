# Konzept: Engine DA_VOICE

Stand: 7. Dezember 2026. Machbarkeitsprüfung und Konzept, noch keine Implementierung.

> **Entschieden (7. Dezember 2026):**
> 1. PHASE darf unter **GPL-3.0** stehen; eSpeak NG wird eingebunden.
> 2. Neuronale Stimmen kommen als **Datei-Import**. Die Engine zeigt einen Link zur Download-Seite der Stimmen; du lädst sie im Browser herunter und aktivierst sie in der Engine (Abschnitt 2.3). Kein automatischer Download durch PHASE.
> 3. **Jede Stimme bleibt veränderbar**, auch die importierten: Tempo, Tonhöhe, Melodie, Formant/Stimmfarbe, Rauheit, Behauchung (Abschnitt 2.4). Dafür rückt die PSOLA-Verarbeitung aus Phase 3 nach vorn.
> 4. PHASE wird nur privat genutzt; die GPL-Pflichten (LICENSE, Quelltext, Hinweise) werden trotzdem erfüllt, weil das Repo und die GitHub-Pages-Seite öffentlich sind.

DA_VOICE macht aus einem getippten Satz ein spielbares Instrument: als Ansage, als Wort-Percussion oder als Vokal-Drone, alles auf einem Track. Grundprinzip: **Sprache wird vor der Wiedergabe gerendert.** Sequencer, Export und Effekte spielen danach nur fertiges Audio, so wie heute der Sampler.

---

## 0. Ergebnis in Kürze

| Bereich | Urteil | Begründung |
|---|---|---|
| Sprachsynthese im Browser, offline | **machbar, mit Lizenzentscheidung** | Die Web Speech API liefert kein Audio an Web Audio und fällt aus. Brauchbar sind eSpeak NG als WASM (GPL-3.0) und später neuronale Piper-Stimmen (ONNX), die für den Text ebenfalls eSpeak NG brauchen. |
| Text, Stimmen pro Phrase, Pausen, Takes | **machbar** | Jede Phrase wird einzeln mit eigener Stimme gerendert. Pausen werden erst beim Abspielen eingesetzt. |
| Stimmfarben über Parameter (männlich/weiblich, Roboter) | **machbar**, Details offen | eSpeak-Varianten haben Formant-Faktoren, Behauchung und Rauheit; ob eigene Varianten im WASM ladbar sind, klärt Spike 1. Für alle Stimmen kommen eigene Pitch- und Formant-Regler dazu. |
| Aussprache-Lexikon | **machbar** | Ersetzungstext oder eSpeak-Phonemschreibweise pro Wort. Beide Stimmtypen nutzen denselben Phonemisierer. |
| Slicing nach Phrase und Wort | **machbar** mit eSpeak | eSpeak meldet Wort-Ereignisse mit Audioposition. Piper liefert keine Wortzeiten: dort Phrasen einzeln rendern und Grenzen per Stille-/Onset-Analyse vorschlagen. |
| Slicing nach Silbe | **teilweise** | Aus eSpeak-Phonem-Ereignissen ableitbar, Qualität offen. Automatische Grenzen bleiben immer editierbar. |
| Slice-Editor, Slice- und Chromatik-Modus, Slice-Lock mit fester ID | **machbar** | Locks an Steps und Piano-Roll-Noten sind Zahlen; eine nie wiederverwendete Slice-ID passt hinein. |
| Cycle, Random-Gruppen, Take-Wahl | **machbar** | Neu im Audio-Engine-Zustand pro Track. Export verhält sich wie heute Chance (zufällig, nicht reproduzierbar). |
| Time Stretch, Fit to Step, Reverse, Loop, Unison | **vorhanden**, wird wiederverwendet | Sampler (WSOLA-Stretch, Reverse, Loop mit Crossfade/Ping-pong), Unison 1–8. |
| Stutter / Beat Repeat | **machbar**, klein | Vorhandenes RETRIG plus ein neuer Regler „Stutter window“ (ms). |
| Pitch und Formant getrennt | **machbar, aufwendig** | PSOLA mit vorab berechneten Pitch-Marken. Gute Qualität bis etwa ±12 Halbtöne, darüber hörbare Artefakte. Größter DSP-Posten. |
| Vocoder | **machbar, mittel** | Kanal-Vocoder (16–24 Bänder) im Worklet, Träger folgt der gespielten Note bzw. dem Akkord. |
| Granular und Freeze | **machbar** | Vorhandene Granular-Engine mit dem Slice als Quelle. |
| Eigene Stimme importieren | **machbar** | Vorhandener Import (15 MB / 60 s); Slices per Stille/Onset, Namen von Hand. |

**Zwei Entscheidungen vor jeder Umsetzung** (inzwischen getroffen, siehe oben):

1. **Lizenz.** Jede realistische Text-zu-Sprache-Kette für Deutsch läuft über eSpeak NG (GPL-3.0); das gilt auch für Piper im Browser. Das Repository hat heute keine Lizenzdatei.
   - **Option A:** PHASE wird unter GPL-3.0 veröffentlicht. Der Plaits-/Braids-/Rings-Code (MIT) ist damit verträglich. Folge: Wer PHASE weitergibt, muss den Quelltext unter GPL-3.0 mitgeben bzw. zugänglich machen; das Repo ist ohnehin öffentlich.
   - **Option B:** ohne GPL. Dann bleibt nur eine eigene Formant-/Klatt-Synthese mit selbst geschriebenen Ausspracheregeln für Deutsch und Englisch: sehr groß, klingt nur roboterhaft, keine natürlichen Stimmen.
   - Das ist eine Beschreibung der Pflichten, keine Rechtsberatung.
2. **Wie neuronale Stimmen (Piper) auf den Rechner kommen.** Eine Stimme ist etwa 20–75 MB groß, dazu kommt die ONNX-Laufzeit. Das passt nicht in die portable HTML-Datei (heute 1,9 MB).
   - **Option A:** Stimmenpaket als Datei, die du einmal importierst (bleibt in IndexedDB, kein Netz).
   - **Option B:** Download per Knopf von Hugging Face. Das wäre ein externer Dienst; laut AGENTS.md nur mit deiner ausdrücklichen Freigabe.
   - Die Lizenz jeder Stimme steht in ihrer MODEL_CARD und muss vor der Aufnahme einzeln geprüft werden; aktuell ist **keine** Stimme freigegeben.

---

## Umsetzungsstand (7. Dezember 2026)

**Phase 0 – erledigt:** `LICENSE` (GPL-3.0-or-later), `license` in package.json, README-Abschnitt, Abschnitt „Lizenz“ in der App-Hilfe, eSpeak NG in `THIRD_PARTY_NOTICES.md`.

**Phase 1 – umgesetzt:**
- Engine DA_VOICE (Gruppe Custom im neuen Engine-Menü), eSpeak NG eingebettet (de/en, 1,8 MB, wird erst beim ersten Rendern geladen).
- Text mit `|`, Stimme und Pause (ms + Steps) je Phrase, unveränderte Phrasen behalten Takes und Slices beim Umsortieren.
- Stimmen mit Sprache, Modell (Formant, Klatt 1–6), Stimmlage, Tonhöhe, Melodie, Formant, Tempo, Hauch, Flüstern, Rauheit, Konsonanten, Take-Variation; acht Vorlagen, Hörprobe. **Für eSpeak-Stimmen ist die Stimmformung damit vollständig nativ** (bessere Qualität als nachträgliches PSOLA).
- Takes (bis 8, ★), Take mode (gewählt/zyklisch/zufällig aus ★), Take-Lock.
- Automatische Slices für Phrasen, Wörter, Silben mit stabilen IDs; Start/Ende ± ms und Fades je Slice, gültig auf jedem Take.
- Slice pro Taste (C3 = Slice 1, Akkord-Modi dort aus), Chromatisch, Ganze Ansage; Playback/Loop/Reverse/Stretch über den Sampler-Pfad.
- Slice-Lock als Namensliste; gelöschter Slice = stiller Step.
- Aussprache-Lexikon (Text oder `[[…]]`), Import eigener Aufnahmen (Teile an Pausen).
- Export: One-shot-Wörter klingen im WAV in voller Länge.

**Phasen 2–4 – umgesetzt (7. Dezember 2026):**
- Slice-Werkzeuge: Name, Teilen, Verbinden, Duplizieren, Löschen; Gruppen A–H mit Cycle/Random; eigener Loop je Slice.
- Rhythmus: Stutter window und Stutter start, Fit to steps; Rückwärts-Riser = Reverse + Fit (Trig N Steps vorher).
- Klang: Vocoder (20 Bänder, Sägezahn/Rauschen/beides, Tonhöhe der Taste oder Vocoder note), Grain (Drone) als Source, Klangvorlagen Trocken/Funk/Megafon/Alarm/Roboter/Drone.
- PSOLA (`src/voice-dsp.ts`): Tonhöhe in Halbtönen, Melodie, Formant, Rauheit, Hauch; gemessen z. B. ±7 Halbtöne auf 84/172 Hz bei 114 Hz Ausgang, Melodie 0 flach.
- Piper: Stimmen (.onnx + .onnx.json) und Laufzeit (`ort-wasm-simd-threaded.wasm` 1.31.1, Prüfsumme) als Datei-Import in IndexedDB, Links im Editor; Laute von eSpeak NG, Inferenz einkernig, Wortgrenzen per DTW gegen eine eSpeak-Fassung (Stille an den Rändern ausgenommen). Getestet mit `de_DE-thorsten-medium` (CC0).
- Nebenbei behoben: eSpeak meldet die Marke direkt nach einem Satzende nicht; fehlende Marken kommen jetzt aus den Wort-Ereignissen.

**Noch offen:** VOX-01 im Backlog (Stimmformung für eigene Aufnahmen, optional). Kokoro (nur Englisch) nicht vorgesehen.

## Ergebnis Spike 1 (7. Dezember 2026)

Getestet mit `@echogarden/espeak-ng-emscripten` 0.3.5 in Node (gleiche JavaScript-Engine wie Chrome). Der Test im Browser-Worker selbst steht noch aus.

| Frage | Ergebnis |
|---|---|
| Form | Kein WASM, sondern reines JavaScript (asm.js, 842 KB) plus Datendatei. Lässt sich ohne Base64-WASM einbetten. |
| Größe | Daten für alle Sprachen 24 MB; **auf de+en gekürzt 0,95 MB** (119 von 459 Dateien, alle Stimmvarianten inklusive). Zusammen also rund 1,8 MB mehr in der HTML-Datei. |
| Laden ohne Netz | Ja: Die Daten werden über den Hook `getPreloadedPackage` übergeben, `locateFile` wird nie aufgerufen. Die gekürzte Dateiliste wird beim Build in den Programmteil geschrieben (dokumentierte Änderung, GPL). |
| Geschwindigkeit | Start 70 ms, ein Satz von 1,5 s rendert in 10–70 ms. |
| Samplerate | 22 050 Hz, 16 Bit mono. |
| Wortzeiten | **Ja**, `audio_position` in Millisekunden, plus Textposition und Wortlänge. Das Wort-Ereignis liegt kurz vor dem hörbaren Einsatz (Verschluss von b/k/t, 15–40 ms): passt als Slice-Start. |
| Phonemzeiten | **Ja**, mit IPA-Zeichen und ms. |
| Silben | **Machbar.** Pro Wort aus den Phonemen getrennt: Der · Bass · ü-ber-nimmt · die · Kon-trol-le, ver-wei-gert, con-trol, sys-tem, ac-cess, de-nied. Fehler: „Zug-riff“ statt „Zu-griff“; die Regel braucht eine Liste erlaubter Konsonantenfolgen am Silbenanfang (gr, tr, st, schw …). |
| Varianten | Funktionieren mit `set_voice("de+f3")` (nur ein Argument; mit zweitem Argument wird die Variante still ignoriert). Unbekannte Varianten fallen **ohne Fehler** auf die Grundstimme zurück: PHASE muss die Namen selbst prüfen. Wahl über Geschlecht geht ebenfalls (`set_voice("", "de", 2, 0, 0)` → Frauenstimme um 193 Hz). |
| Eigene Varianten | **Ja.** In das virtuelle Dateisystem geschrieben und sofort nutzbar, beim Überschreiben neu gelesen. Gemessen: „tief“ 62 Hz, „klein“ 276 Hz, „monoton“ 100–102 Hz, „rau“ unregelmäßig. Damit lassen sich die Stimmfarbe-Regler direkt in eSpeak-Varianten übersetzen. |
| Tempo, Tonhöhe, Umfang | `set_rate`, `set_pitch`, `set_range` wirken (Range 0 = monoton). |
| SSML | Ja, `<break time="600ms"/>` wirkt. |
| Lautschrift | Ja, `[[k'Ekst@6l]]` wird als Phoneme gesprochen: Grundlage des Lexikons. |
| Takes | Gleicher Text klingt bei jedem Render leicht anders (Zufall in Rauschen/Flattern): natürliche Variation zwischen Takes, aber Renders sind nicht bit-gleich. |

**Offen für den Start der Umsetzung:** Laden im Blob-Worker der portablen HTML-Datei (aus dem Node-Test zu erwarten, aber noch nicht im Browser gesehen) und die Liste der Konsonantenfolgen für die Silbentrennung.

## 1. Sprachsynthese: Optionen

| Option | Klang | Deutsch | Wortzeiten | Größe | Lizenz | Rolle |
|---|---|---|---|---|---|---|
| **Web Speech API** | Systemstimmen | ja | nur als Ereignis | 0 | – | **ungeeignet:** Ausgabe lässt sich nicht als Audio abgreifen; Stimmen je nach System verschieden, also nicht reproduzierbar. |
| **eSpeak NG (WASM)** | Formant-Synthese, klar, künstlich bis halbnatürlich (Klatt-Varianten) | ja | **ja** (Wort-, Satz- und Phonem-Ereignisse mit Audioposition) | fertige npm-Pakete 19–25 MB entpackt (alle Sprachen); mit nur de+en geschätzt 1–3 MB, zu messen | GPL-3.0 | **Basis, Phase 1.** Ideal für Industrial und Roboter; parametrisch über Varianten, Tempo, Tonhöhe, Tonumfang, SSML. |
| **Piper (VITS, ONNX)** | neuronal, natürlich | ja (u. a. thorsten, thorsten_emotional, kerstin, eva_k) | **nein** im Standard-Export | 20–75 MB pro Stimme + ONNX-Laufzeit | Laufzeit: piper1-gpl GPL-3.0, Browser-Wrapper MIT, Phonemisierer eSpeak NG (GPL); Stimmen einzeln | **Phase 4**, als optionales Stimmenpaket. Jeder Render klingt leicht anders: natürliche Takes. |
| **Kokoro-82M** | neuronal, sehr natürlich | **nein** (offiziell kein Deutsch) | mit separatem „timestamped“-Export | ca. 86–330 MB | Apache-2.0 | später, nur Englisch. |
| **Plaits Speech (vorhanden)** | Formant/SAM/LPC-Wortbanken | nein | – | 0 | MIT | kein Text-zu-Sprache, aber als Roboterfarbe weiter nutzbar. |
| **Eigene Formant-Synthese** | roboterhaft | nur mit eigener Regel-Aussprache | ja | klein | eigen | nur bei Lizenzentscheidung „ohne GPL“. |
| **Cloud-TTS** | sehr natürlich | ja | teils | – | Dienstvertrag | widerspricht der Projektregel „alles im Browser“; nicht vorgesehen. |

**Technische Rahmenbedingungen der portablen HTML-Datei und von GitHub Pages:**

- Synthese läuft in einem **Web Worker**, damit die Oberfläche nicht hängt. Worker und WASM werden wie heute die AudioWorklets (`filter-worklet.ts` baut sie als Blob-URL) eingebettet; WASM als Base64 ist etwa 33 % größer.
- **Kein Multithreading für ONNX:** Dafür bräuchte es SharedArrayBuffer und damit Cross-Origin-Isolation. Die gibt es weder auf GitHub Pages noch bei `file://`. Piper läuft also einkernig; die Render-Geschwindigkeit wird im Spike gemessen. Da vor der Wiedergabe gerendert wird, ist das unkritisch.
- **Nichts wird hochgeladen.** Text, Lexikon, Takes und importierte Stimmen bleiben im Browser bzw. in der Projektdatei.

---

## 2. Text und Stimmen

### 2.1 Eingabe

```
Der Bass | übernimmt | die Kontrolle
```

- `|` trennt **Phrasen**. Jede Phrase hat eine eigene Zeile in der Phrasen-Tabelle: Text, Stimme, Tempo, Tonhöhe, Stil, Pause danach.
- **Pausen** in ms oder Steps. Sie werden nicht ins Audio gerendert, sondern beim Abspielen der ganzen Ansage zwischen die Phrasen gesetzt. „2 Steps“ passt sich so jedem Tempo an, ohne neu zu rendern.
- **Betonung und Stil** pro Phrase, soweit die Stimme sie kann:
  - eSpeak: Hervorhebung per SSML, Tempo und Tonhöhe per `prosody`, Flüster-Variante.
  - Piper: Sprecher-Stile, z. B. bei thorsten_emotional (genaue Liste im Spike prüfen).
  - Nicht verfügbare Stile sind ausgegraut statt still ignoriert.

### 2.2 Stimmen

Eine **Stimme** in DA_VOICE ist ein gespeichertes Preset aus Synthesizer, Grundstimme und Parametern:

| Parameter | eSpeak | Piper | Eigene Nachbearbeitung |
|---|---|---|---|
| Sprache | de, en | je Stimmenpaket | – |
| Grundstimme | Varianten m1–m7, f1–f5, Klatt-Varianten, Flüstern … | Sprecher des Pakets | – |
| Sprechtempo | Wörter pro Minute | length_scale | – |
| Tonhöhe / Tonumfang | Pitch, Range (Range 0 = monoton, Roboter) | – | Pitch |
| Stimmfarbe | Formant-Faktoren, Breath, Flutter, Roughness, Tone (in Varianten-Dateien) | – | **Formant** (Phase 3) |
| Variation zwischen Takes | kleine Zufallsabweichung von Tempo und Tonhöhe | Rauschparameter des Modells | – |

Männlich/weiblich mit vielen Ausprägungen entsteht aus Grundstimme × Formant × Pitch × Behauchung. Die Roboterstimme ergibt sich aus Range 0, starker Rauheit oder Vocoder (Abschnitt 5).

**Offen (Spike 1):** ob eigene Varianten-Dateien zur Laufzeit ins virtuelle Dateisystem des eSpeak-WASM geschrieben werden können. Falls nicht, gibt es nur die mitgelieferten Varianten plus unsere Nachbearbeitung.

### 2.3 Stimmenpakete (Datei-Import)

- In der Engine steht **„Stimmen holen“**: ein Link, der die Download-Seite der Piper-Stimmen im Browser öffnet ([rhasspy/piper-voices](https://huggingface.co/rhasspy/piper-voices/tree/main/de/de_DE)). PHASE selbst lädt nichts herunter.
- Eine Stimme besteht dort aus zwei Dateien, z. B. `de_DE-thorsten-medium.onnx` (Modell) und `de_DE-thorsten-medium.onnx.json` (Einstellungen, Phonem-Tabelle, Sprecher). **„Stimme importieren“** nimmt beide zusammen an (Mehrfachauswahl oder Ziehen auf das Fenster). Ein eigenes Paketformat ist nicht nötig.
- PHASE prüft beim Import: passende JSON-Datei, Sprache, Samplerate, Anzahl Sprecher. Danach liegt die Stimme in IndexedDB (wie die Custom-Samples) und erscheint in der Stimmenliste. Aktivieren, umbenennen, löschen dort.
- Die **Laufzeit** für die Modelle (onnxruntime-web, MIT) braucht eine WASM-Datei von rund 10 MB. Damit die HTML-Datei klein bleibt, wird sie wie eine Stimme einmalig importiert; PHASE zeigt den Link auf genau die passende Version und prüft die Prüfsumme. Die JavaScript-Hülle (klein) ist eingebaut.
- Zum Abspielen eines Projekts braucht es keine Stimme: Takes liegen als Audio im Projekt (Abschnitt 3.1). Fehlt eine Stimme beim Neu-Rendern, sagt die Engine das und bietet den Import an.
- Lizenz: Die Lizenz jeder Stimme steht in ihrer `MODEL_CARD`. PHASE zeigt beim Import einen Hinweis darauf, prüfen kannst du sie selbst auf der Download-Seite.

### 2.4 Stimmen verändern (für alle Stimmen gleich)

Die Stimmformung arbeitet auf dem gerenderten Audio, deshalb wirkt sie bei eSpeak, Piper und eigenen Aufnahmen gleich. Sie ist **nicht destruktiv**: Der Roh-Take bleibt gespeichert, die geformte Fassung wird bei jeder Änderung neu berechnet (Sekundenbruchteile pro Phrase).

| Regler | Wirkung | Technik |
|---|---|---|
| Tempo | schneller/langsamer, ohne Tonhöhe | Piper: `length_scale` beim Render; eSpeak: Wörter/min; danach PSOLA-Stretch |
| Tonhöhe | ganze Stimme höher/tiefer | PSOLA (Pitch-Marken per YIN) |
| Melodie | 0 % = monoton (Roboter), 100 % = Original, 200 % = übertrieben | Tonhöhenkurve um ihren Mittelwert skalieren |
| Formant / Größe | tiefe, große ↔ kleine, grelle Stimme; männlich ↔ weiblich | PSOLA-Grains mit eigener Abspielrate |
| Rauheit | Jitter/Shimmer, heiser bis kratzig | Zufallsversatz der Pitch-Marken und Pegel |
| Behauchung | Hauch-Anteil | gefiltertes Rauschen nach Hüllkurve der Stimme |
| Variation | Unterschied zwischen Takes | Piper: Rauschparameter; eSpeak: kleine Abweichung von Tempo/Tonhöhe |
| Sprecher | bei Mehrsprecher-Modellen | Sprecher-ID im Modell |

Diese Einstellungen sind Teil einer **Stimme** in PHASE: „thorsten, tief, monoton, rau“ wird als eigene Stimme gespeichert und kann Phrasen zugewiesen werden. Die Klang-Regler beim Spielen (Abschnitt 5) kommen zusätzlich obendrauf.

### 2.5 Aussprache-Lexikon

Ein Lexikon pro Projekt, Einträge pro Sprache:

| Geschrieben | Gesprochen als | Art |
|---|---|---|
| PHASE | Fejs | Ersetzungstext |
| 808 | eight-oh-eight | Ersetzungstext |
| Kxtrl | `[[k'Ekst@6l]]` | eSpeak-Phonemschreibweise |

- Der lesbare Text bleibt Phrasen- und Slice-Name; nur der Synthesizer bekommt die Ersetzung.
- Phoneme gelten für eSpeak und Piper, weil Piper denselben Phonemisierer nutzt.
- Ein Knopf „Vorhören“ pro Eintrag.

### 2.6 Takes

- **Render** erzeugt einen Take pro Phrase. **+ Take** rendert erneut: Bei Piper klingt jeder Render natürlich etwas anders, bei eSpeak gibt es die Zufallsabweichung aus 2.2.
- Takes lassen sich benennen, mit einem Stern als „gut“ markieren und löschen.
- Im Sequencer: fester Take per Lock, oder Take-Modus **Fest / Zyklisch / Zufällig** (Zufall nur aus markierten Takes).

### 2.7 Eigene Aufnahme

- WAV/Audio-Import über den vorhandenen Weg (max. 15 MB / 60 s), oder eine Aufnahme aus dem Sampling-Editor.
- Automatische Slices per Stille-Erkennung (Phrasen) bzw. Onset-Erkennung (Silben, Mund-Percussion). Namen vergibt man von Hand.
- **Keine automatische Spracherkennung:** Die SpeechRecognition des Browsers schickt in Chrome das Audio an Google, also an einen externen Dienst.

---

## 3. Slicing und Wellenform

### 3.1 Datenmodell

Der heutige Sampler kennt nur gleich große Slices per Index (`sampleSlices`/`sampleSlice`, höchstens 32). DA_VOICE bekommt ein eigenes Modell im Patch:

```ts
type VoiceTake  = { id: number; audio: string /* WAV, Base64 */; sampleRate: number; starred: boolean; pitchMarks?: string };
type VoicePhrase = { id: number; text: string; voice: number; pauseMs?: number; pauseSteps?: number; style?: string; takes: VoiceTake[] };
type VoiceSlice = {
  id: number;            // nie wiederverwendet: Locks zeigen hierauf
  name: string;          // lesbarer Text, z. B. "Bass", "Kon", "tro"
  phrase: number; take?: number;
  start: number; end: number;          // Sekunden im Take
  fadeIn: number; fadeOut: number;
  loop?: { start: number; end: number; crossfade: number };
  group?: string;                       // für Random/Cycle
};
type VoiceBank = { text: string; phrases: VoicePhrase[]; slices: VoiceSlice[]; nextId: number; lexicon: LexiconEntry[] };
```

- **Speicherbedarf:** Piper rendert mit 22,05 kHz. 16 Bit mono sind etwa 44 KB/s, mit Base64 rund 59 KB/s. Zehn Takes à 4 s sind also rund 2,4 MB; das ist im Projekt (IndexedDB, Export-Datei) vertretbar.
- Die Slice-Reihenfolge in der Liste ist reine Anzeige. Umsortieren oder Einfügen ändert keine IDs.

### 3.2 Automatische Schnitte

| Quelle | Phrase | Wort | Silbe |
|---|---|---|---|
| eSpeak | exakt (je Phrase eigener Render) | exakt aus Wort-Ereignissen | aus Phonem-Ereignissen (Vokalkern + Silbenregeln), **Qualität offen** |
| Piper | exakt (je Phrase eigener Render) | **Vorschlag** aus Stille/Energie, alternativ Wörter einzeln markieren und rendern | Vorschlag per Onset |
| Eigene Aufnahme | Stille | Onset | Onset |

**Offen (Spike 1):** ob eSpeaks Audioposition in Millisekunden oder Samples kommt und wie genau sie ist.

Ausbaustufe für Piper: Wortgrenzen per Zeitabgleich (DTW) zwischen einem eSpeak-Render und dem Piper-Render desselben Textes. Das ist bekannte Technik, aber Aufwand; frühestens Phase 4.

### 3.3 Slice-Editor

Eigener großer Editor-Dialog nach dem Vorbild des Sampling-Editors. Die Synthese-Spalte ist zu schmal für Text, Tabelle und Wellenform; dort steht nur eine kompakte Wellenform mit der Slice-Auswahl und ‹ ›.

| Funktion | Umsetzung |
|---|---|
| Slice anklicken = hören | Klick auf den Bereich spielt ihn sofort (Vorhör-Stimme wie beim Sampling-Editor). |
| Start/Ende feinjustieren | Marken ziehen, mit Shift fein; Zoom; Nulldurchgang-Rasterung zuschaltbar. |
| Stille trimmen | Pro Slice oder für alle, mit Schwelle in dB. |
| Fades | Fade in/out 0–50 ms pro Slice. |
| Teilen / Verbinden / Duplizieren | Teilen an der Abspielmarke; ein Duplikat bekommt eine neue ID und bleibt unabhängig. |
| Loop im Slice | Loop-Bereich + Crossfade, wie Sampler. |
| Gruppen | Farbe/Name, für Random und Cycle. |

---

## 4. Sequencer und Tastatur

### 4.1 Tastatur-Modi

- **Slice-Modus:** C3 = Slice 1, C♯3 = Slice 2 … in Listenreihenfolge, bis zu 64 Slices über die Klaviatur verteilt. Gespeichert wird beim Einzeichnen trotzdem die **Note**; der Lock (4.2) hält das Wort fest, wenn man nachträglich umsortiert.
- **Chromatik-Modus:** Ein gewählter Slice wird über die Tonhöhe gespielt (Root note wie beim Sampler).
- **Zusammenspiel mit den Akkord-Modi des Keyboards:** Im Slice-Modus würde ein Akkord mehrere Wörter gleichzeitig auslösen; die Akkord-Modi werden dort deshalb **abgeschaltet** und angezeigt. Im Chromatik-Modus gelten sie normal (Sprach-Akkorde).

### 4.2 Slice-Lock

- Neuer lockbarer Parameter `voiceSlice` mit `parameterId` in `PARAMETER_REGISTRY`. Er wird als Liste angezeigt („03 · die Kontrolle“), nicht als Regler.
- Gespeichert wird die **Slice-ID**. Locks an Steps und Piano-Roll-Noten sind heute schon Zahlen-Locks (`Partial<Numbers>`), das passt ohne Formatänderung.
- **Gelöschter Slice:** Der Lock bleibt erhalten und zeigt „gelöscht“. Der Step spielt stumm und das Raster markiert ihn, statt still auf ein anderes Wort auszuweichen. Undo stellt den Slice samt Verweisen wieder her.
- Dasselbe gilt für `voiceTake` (Take-Lock).
- Kombination: Lock bestimmt das Wort, die Notenhöhe die Tonhöhe (Chromatik-Modus).

### 4.3 Wiedergabe pro Trig

| Modus | Verhalten |
|---|---|
| One-shot / Gate / Loop | wie Sampler; Loop nutzt den Loop-Bereich des Slices. |
| **Ansage** | spielt alle Phrasen mit ihren Pausen; Pausen in Steps folgen dem Tempo. |
| **Cycle** | jeder Trigger den nächsten Slice der Gruppe; Zähler pro Track, Neustart bei Pattern-Start. |
| **Random** | Zufall aus der Gruppe bzw. aus markierten Takes. Im WAV-Export wie heute die Chance-Bedingung: zufällig, also nicht identisch mit dem Live-Lauf. |

---

## 5. Klangdesign

| Funktion | Umsetzung | Aufwand |
|---|---|---|
| **Pitch und Formant getrennt** | TD-PSOLA im Worklet: Beim Rendern werden Pitch-Marken (Grundfrequenz per YIN) berechnet und mit dem Take gespeichert. Pitch verschiebt den Abstand der Grains, Formant ihre Abspielrate. Gut bis etwa ±12 Halbtöne, darüber hörbare Artefakte; stimmlose Laute laufen unverändert durch. | groß |
| **Time Stretch / Fit to Step** | vorhandener WSOLA-Stretch, bzw. PSOLA (kann Dauer gleich mit). „Fit“: Dauer = N Steps bei aktuellem Tempo, Faktor 0,25–4. | klein |
| **Reverse / Rückwärts-Riser** | Reverse vorhanden. Riser **nicht** über Vorauslaufen vor den Trig (stört die Planung des Sequencers), sondern: Trig früher setzen + „Fit to N Steps, am Ende ausgerichtet“. Das Wort endet exakt auf dem Ziel-Step. | klein |
| **Stutter / Beat Repeat** | vorhandenes RETRIG (Rate pro Step, Velocity-Kurve) + neuer Regler **Stutter window** (5–500 ms): jeder Retrig spielt nur das Fenster ab Slice-Start (+ Offset). Alles lockbar, also pro Step verschieden. | klein |
| **Granular / Freeze** | Engine-Modus „Grain“: die vorhandene Granular-Stimme liest aus dem Slice; Position, Grain Size, Dichte, Freeze wie dort. | mittel |
| **Doppelung / Chor** | vorhandenes Unison (Detune, Width) + neuer **Double delay** (0–60 ms Versatz pro Stimme) und Formant-Streuung. | klein |
| **Vocoder** | Kanal-Vocoder pro Stimme im Worklet: 16–24 Bänder, Hüllkurven aus der Sprache, Träger Sägezahn / Rauschen / Mischung auf der gespielten Tonhöhe. Mit den Akkord-Steps entstehen Sprach-Akkorde. | mittel |
| **Lo-Fi / Funk / Alarm** | vorhandene Track FX (Filter-Bandpass, Saturation inkl. Crush, Reverb, Delay); dazu Presets „Funk“, „Megafon“, „Alarm“. | klein |

Alle neuen Regler bekommen eine `parameterId`, sind modulierbar und lockbar (Projektregel).

---

## 6. Einbau in PHASE

- **Engine `voice`** in `ENGINES`, Label „DA_VOICE“.
- **Synthesis-Spalte:** kompakte Wellenform mit Slice-Marken, Slice-Auswahl mit ‹ ›, Knöpfe **Text & Stimmen** und **Render**, Tastatur-Modus, Wiedergabe-Modus, Root note.
- **Editor-Dialog** (groß): Text mit `|`, Phrasen-Tabelle, Stimmen, Lexikon, Takes, Wellenform mit Slice-Editor.
- **Character:** Pitch, Formant, Stretch/Fit, Reverse, Stutter window, Double, Vocoder, Grain.
- **Filter, Amplifier, Modulation, Track FX:** unverändert die vorhandene Struktur.
- **Rendern** im Worker, mit Fortschritt und Abbruch. Gespielt wird nur fertiges Audio; Projekt und Export brauchen das Stimmenmodell danach nicht mehr.
- **Freigabe:** Worker, AudioBuffer und Worklet-Knoten werden bei Stop/Engine-Wechsel freigegeben (Projektregel).

---

## 7. Umsetzungsplan

**Spike 1 (vor allem anderen, ca. 1–2 Tage):** Kandidat ist `@echogarden/espeak-ng-emscripten` 0.3.5 (GPL-3.0, 24,9 MB entpackt, aktualisiert August 2025, wird von Echogarden für Zeit-Alignment genutzt); Alternative `espeak-ng` 1.0.2 (18,7 MB, Stand 2023). Beide enthalten alle Sprachen. Ist der Sprachdatenteil eine eigene Datei, wird er auf de+en gekürzt; steckt er fest im WASM, bauen wir eSpeak NG selbst mit nur de+en (braucht die Emscripten-Werkzeuge). Ablauf: eSpeak NG als WASM in einem Worker innerhalb der portablen HTML-Datei. Rendert einen deutschen Satz und liefert Wort-Ereignisse, umgerechnet in Samples. Er beantwortet:
- tatsächliche Größe mit de+en-Daten;
- Einheit und Genauigkeit der Audioposition;
- ob eigene Varianten ladbar sind;
- Silbengrenzen aus Phonem-Ereignissen;
- ob es sich wie die Worklets einbetten lässt.

| Phase | Inhalt |
|---|---|
| **0 – Lizenz** | `LICENSE` (GPL-3.0), Hinweis im README, „Über / Lizenz“ in der App, eSpeak NG in `THIRD_PARTY_NOTICES.md` mit Version und Quelltext-Link. |
| **1 – Sprechen und Schneiden** | Engine, eSpeak-Stimmen de/en mit Parametern, Stimmformung Tempo/Tonhöhe/Melodie/Formant (PSOLA, Abschnitt 2.4), Phrasen mit Stimme und Pause, Lexikon, Takes, Wort-/Phrasen-Slices, Slice-Liste mit festen IDs, Slice- und Chromatik-Modus, Slice-/Take-Lock, One-shot/Gate/Loop/Ansage, Reverse, Stretch, Import eigener Aufnahmen. |
| **2 – Editor und Sequencer** | Slice-Editor (teilen, verbinden, duplizieren, Fades, Trim, Loop), Gruppen, Cycle/Random, Fit to Step, Stutter window, Double. |
| **3 – Klang-DSP** | Pitch/Formant beim Spielen (PSOLA im Worklet), Rauheit/Behauchung, Vocoder, Grain-Modus, Presets (Funk, Megafon, Alarm, Roboter). |
| **4 – Natürliche Stimmen** | Piper per Datei-Import mit Link zur Download-Seite (2.3), Laufzeit-Import, Stimmformung wie bei eSpeak, Wortgrenzen per Stille und optional DTW. Später Kokoro für Englisch. |

---

## 8. Risiken und offene Punkte

| Punkt | Status |
|---|---|
| GPL-3.0 durch eSpeak NG | **entschieden:** GPL-3.0 |
| Stimmenpakete: Import oder Download | **entschieden:** Datei-Import, Link in der Engine |
| Größe von eSpeak NG in der HTML-Datei | **geklärt:** auf de+en gekürzt 0,95 MB Daten + 842 KB Programm |
| Lizenz jeder einzelnen Piper-Stimme | offen; thorsten wird als CC0 berichtet, eva_k unklar; MODEL_CARD jeder Stimme prüfen |
| eSpeak-Audioposition: Einheit, Genauigkeit | **geklärt:** Millisekunden, Wortbeginn 15–40 ms vor dem hörbaren Einsatz |
| Eigene eSpeak-Varianten | **geklärt:** funktionieren über das virtuelle Dateisystem |
| Silbengrenzen | **weitgehend geklärt:** pro Wort aus Phonemen; Konsonantenfolgen-Regel noch verfeinern |
| Wortzeiten bei Piper | im Standard-Export nicht vorhanden; Fallback Stille/Onset, Ausbau DTW |
| Stile von thorsten_emotional, Sprachen von Kokoro | offen |
| ONNX ohne Threads auf GitHub Pages / `file://` | Geschwindigkeit messen; durch Rendern vor der Wiedergabe unkritisch |
| PSOLA-Qualität bei großen Verschiebungen | begrenzt, über ±12 Halbtöne Artefakte |
| Random/Cycle im Export | wie Chance heute: Export entspricht nicht exakt dem Live-Lauf |
| Projektgröße | Takes als 22,05-kHz-WAV; sehr viele Takes machen Projekte mehrere MB groß |

## Quellen

- Web Speech API ohne Audiozugriff: [W3C public-speech-api, 2017](https://lists.w3.org/Archives/Public/public-speech-api/2017Jun/0001.html), [Web Speech to Web Audio?](https://soledadpenades.com/posts/2023/web-speech-to-web-audio/)
- eSpeak NG als WebAssembly, Ereignisse, GPL-3.0: [Chromium: eSpeak-NG on ChromeOS](https://chromium.googlesource.com/chromium/src/+/798e59c5275d4131797e8ea2e96e6c6000256b58/docs/accessibility/os/espeak.md), [espeak-ng emscripten](https://chromium.googlesource.com/chromiumos/third_party/espeak-ng/+/refs/heads/master/emscripten/), [npm espeak-ng](https://npmjs.com/package/espeak-ng)
- Piper im Browser: [vits-web](https://github.com/diffusionstudio/vits-web), [piper-tts-web](https://github.com/Mintplex-Labs/piper-tts-web), [piper-demo espeakng.worker.js](https://huggingface.co/spaces/rhasspy/piper-demo/blob/main/js/espeakng.worker.js)
- Piper-Lizenz und Weiterentwicklung: [OHF-Voice/piper1-gpl](https://github.com/OHF-Voice/piper1-gpl/releases), [Debian WNPP piper1-gpl](https://www.mail-archive.com/debian-wnpp@lists.debian.org/msg274337.html)
- Deutsche Piper-Stimmen: [rhasspy/piper-voices de_DE](https://huggingface.co/rhasspy/piper-voices/tree/v1.0.0/de/de_DE/thorsten), [thorsten medium MODEL_CARD](https://huggingface.co/rhasspy/piper-voices/blob/main/de/de_DE/thorsten/medium/MODEL_CARD), [Lizenzübersicht (Drittquelle)](https://huggingface.co/cstr/piper-voices-GGUF)
- Kokoro: [kokoro-js](https://npmjs.com/package/kokoro-js), [HeadTTS (timestamped ONNX)](https://unpkg.com/@met4citizen/headtts@1.0.0/README.md)
