# Hinweise zu Fremdcode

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
