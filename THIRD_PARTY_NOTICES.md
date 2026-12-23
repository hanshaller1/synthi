# Hinweise zu Fremdcode

PHASE selbst steht unter der GNU General Public License, Version 3 oder später (GPL-3.0-or-later, siehe `LICENSE`).

## ONNX Runtime Web (DA_VOICE, Piper-Stimmen)

`src/vendor/onnxruntime-web/ort.wasm.bundle.min.mjs` ist unverändert aus dem npm-Paket `onnxruntime-web` 1.31.1 übernommen (<https://github.com/microsoft/onnxruntime>). Die zugehörige WebAssembly-Datei ist nicht enthalten; sie wird vom Nutzer importiert. Piper-Stimmen sind nicht enthalten; jede hat ihre eigene Lizenz (MODEL_CARD).

```
MIT License

Copyright (c) Microsoft Corporation

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## eSpeak NG (DA_VOICE)

Die Sprachsynthese von DA_VOICE ist eSpeak NG, nach JavaScript übersetzt mit Emscripten (`src/vendor/espeak-ng/`).

- Quelle des eingebetteten Builds: npm-Paket `@echogarden/espeak-ng-emscripten` 0.3.5 (<https://github.com/echogarden-project/espeak-ng-emscripten>), gebaut aus dem Branch `fork` von <https://github.com/echogarden-project/espeak-ng>; Original: <https://github.com/espeak-ng/espeak-ng>
- Lizenz: GPL-3.0-or-later (Text in `LICENSE`)
- Änderungen durch `scripts/espeak-vendor.mjs` (Dezember 2026): Die Sprachdaten sind auf Deutsch und Englisch gekürzt (Phonemtabellen, Intonation, Wörterbücher und Sprachdateien de/en, alle Stimmvarianten; 119 von 459 Dateien), die Dateiliste im Programmteil entsprechend neu geschrieben; der Node.js-Zweig ist abgeschaltet; die Daten liegen als Base64-Modul vor. Der Quelltext von eSpeak NG ist unter den genannten Adressen erhältlich; das Skript stellt die eingebettete Fassung aus dem npm-Paket her.


## Plaits, Braids, Rings und stmlib

Die Synthesetypen **Plaits**, **Braids** und **Rings** sind Portierungen des quelloffenen DSP-Codes der gleichnamigen Eurorack-Module nach TypeScript (`src/mi-core.ts`, `src/mi-plaits.ts`, `src/mi-braids.ts`, `src/mi-rings.ts`, `src/mi-host.ts`). Die Tabellen, Wellenformen und LPC-Wortbanken in `src/mi-resources.ts` sind mit `scripts/mutable-resources.mjs` unverändert aus den Originalquellen übernommen.

- Quellen: <https://github.com/pichenettes/eurorack> (Verzeichnisse `plaits`, `braids`, `rings`) und <https://github.com/pichenettes/stmlib>
- Autorin: Emilie Gillet
- Lizenz des STM32-Codes (Plaits, Braids, Rings, stmlib): MIT

Die LPC-Wortbanken von Plaits (`plaits/dsp/speech/lpc_speech_synth_words.cc`) sind laut Quellcode aus verschiedenen TI-Sprach-ROMs extrahiert und werden im Rahmen des MIT-lizenzierten Plaits-Quellcodes weitergegeben.

Gemäß den Richtlinien der Originalquellen für abgeleitete Werke trägt diese Anwendung den Markennamen des Herstellers nicht; die Module werden nur zur Kennzeichnung der portierten Algorithmen genannt. PHASE ist kein Produkt der Autorin und wird von ihr weder unterstützt noch geprüft.

```
Copyright 2012–2022 Emilie Gillet.

Author: Emilie Gillet (emilie.o.gillet@gmail.com)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

## Salamander Grand Piano (Keys, Modell „Salamander grand“)

`public/instruments/salamander-grand.phasepiano` (gleich `instruments/salamander-grand.phasepiano`) enthält Aufnahmen aus „Salamander Grand Piano V3“ von Alexander Holm.

- Quelle: <https://github.com/sfzinstruments/SalamanderGrandPiano>
- Lizenz: Creative Commons Attribution 3.0 Unported (CC BY 3.0), <https://creativecommons.org/licenses/by/3.0/>
- Änderungen (Dezember 2026): sechs der sechzehn Anschlagstärken ausgewählt, Einsätze beschnitten, auf gleiche Spitzenpegel gebracht, lange Töne nach dem ersten Ausklang gekürzt und mit einer Schleife versehen, als Ogg Opus in eine Datei gepackt. Der Raum und die mitschwingenden Saiten in derselben Datei sind berechnet und stammen nicht aus den Aufnahmen.

## Meta Piano und VCSL Upright Piano, Knight (Keys, Modell „Upright piano“)

`public/instruments/meta-upright.phasepiano` (gleich `instruments/meta-upright.phasepiano`) enthält Aufnahmen aus zwei gemeinfreien Sammlungen. Eine Namensnennung ist nicht verlangt; die Herkunft steht hier trotzdem.

- Töne: „Meta Piano“ 1.0.1 aus Meta Open Sound, <https://github.com/facebookincubator/Meta-open-sound>
- Geräusche der Dämpfer und des Pedals: „Upright Piano, Knight“ aus der Versilian Community Sample Library, <https://github.com/sgossner/VCSL>
- Lizenz beider: Creative Commons Zero 1.0 Universal (CC0 1.0), <https://creativecommons.org/publicdomain/zero/1.0/>
- Änderungen (Dezember 2026): 30 der 88 Tasten ausgewählt, Einsätze beschnitten, auf gleiche Spitzenpegel gebracht, lange Töne gekürzt und mit einer Schleife versehen, als Ogg Opus in eine Datei gepackt. Das Echo der Saiten beim Loslassen ist aus den ausklingenden Tönen gewonnen; der Raum und die mitschwingenden Saiten sind berechnet.
