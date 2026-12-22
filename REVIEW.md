# Eigene Wavetables in Plaits Wavetable und Braids WLIN vom 22.12.2026

Anlass: Der Nutzer wollte Tabellen aus dem Generator auch in den beiden Modul-Machines spielen, deren Aufbau dazu passt. Gemessen gegen `9a19dd2`.

## Umgesetzt

- **Ein gemeinsames Menü** für die Engine Wavetable, Plaits Wavetable und Braids WLIN, dazu Import table, ERZEUGEN, WAV und Papierkorb. ZUWEISEN im Generator lässt einen Track auf seiner Machine, wenn sie Tabellen spielt.
- **Braids WLIN** spielt die Tabelle statt seiner Reihe aus 64 Wellen, **Plaits Wavetable** auf dem Platz der vierten Bank.
- Tabellen mit 2 oder 4 Perioden je Welle behalten in beiden Machines 128 Werte je Periode, die richtige Tonhöhe und ihre Töne unter der gespielten Note.

## Entscheidungen

- **Vierte Bank statt aller vier:** Das Modul sieht sie für eigene Daten vor, und HARMONICS behält seine Wirkung. Damit die Auswahl immer hörbar ist, springt HARMONICS auf 43 %, wenn der Regler außerhalb von 43 bis 57 % steht.
- Die ganze Tabelle bekommt einen gemeinsamen Pegel, damit leisere Wellen leiser bleiben.
- Eine eigene Tabelle gilt für den ganzen Track, auch wenn sie bei aktivem P-LOCK gewählt wird. Hat der Step HARMONICS auf eine andere Bank gesperrt, entfällt diese Sperre, damit die Tabelle dort zu hören ist. Spielt nur der Step die Machine, bekommt er HARMONICS 43 % als Sperre und der Grundklang bleibt, wie er ist.
- Der Würfel hält HARMONICS bei gewählter eigener Tabelle zwischen 43 und 57 %. Reset und Würfel behalten die Tabelle, wie in der Engine Wavetable; Presets bringen ihre eigenen Wellen mit.
- WTBL, WMAP, WTx4 und Wavetone behalten ihre eingebauten Wellen.
- Eine Sperre auf die eingebaute Wavetable wirkt nur noch in der Engine Wavetable. Vorher hätte eine übrig gebliebene Sperre die eigene Tabelle auf ihrem Step abgeschaltet.

## Messung

| Fall | Ergebnis |
|---|---|
| Plaits und Braids ohne eigene Tabelle, alle Machines, 150 zufällige Einstellungen | Sample für Sample gleich |
| Erste Bank von Plaits, als eigene Tabelle umgerechnet und gespielt | Sample für Sample gleich |
| Wellenreihe von WLIN, als eigene Tabelle umgerechnet | höchstens ein halber 8-Bit-Schritt Abstand |
| Tonhöhe bei 1, 2 und 4 Perioden je Welle, 27 bis 2093 Hz | höchstens 0,3 Cent daneben |
| Obertöne 1 bis 8 derselben Welle in den drei Klangquellen, über −50 dB | auf 1 dB gleich, Plaits und WLIN 1,4 bis 2,1 dB lauter |
| Umrechnen einer Tabelle | 1,5 bis 3 ms |
| Last je Stimme | unverändert |

## Dabei gefunden und behoben

- **Plaits Modal Resonator** blieb bei HARMONICS auf genau 100 % stumm, **Rings Modal Resonator** bei DAMPING auf genau 100 %. Die Tabellenlesung griff hinter den letzten Eintrag.
- **Plaits Wave Terrain** setzte bei DEPTH über 100 % und hohem TIMBRE aus.
- Danach 73.000 Stimmen mit zufälligen Einstellungen, oft an den Enden der Regler: keine ungültigen Werte mehr.

# Wavetable-Generator vom 22.12.2026

Anlass: Der Nutzer wollte den Generator aus der Analyse vollständig, also alle drei Stufen: Tabellen aus dem Klang eines Tracks, Austausch als WAV mit mitgelieferten Rezepten, Warp für eigene Tabellen. Gemessen gegen `9a19dd2` in Chrome bei 44,1 kHz.

## Umgesetzt

- **Generator:** 64 Wellen entlang eines Reglers oder der Zeit einer gehaltenen Note, mit Vorhören, Eignung in Prozent und Abbrechen. Filter und Modulation des Tracks lassen sich mit aufnehmen. Der Quelltrack bleibt unverändert.
- **Eigene Tabellen** stehen im vorhandenen Wavetable-Menü unter „Eigene“, gelten für alle Tracks und liegen wie Samples im Audiospeicher. Projekt- und Presetdateien enthalten sie.
- **WAV:** Laden und Sichern mit 2048 Samples je Welle, geschrieben mit 16 Bit.
- **17 Rezepte** aus Subtractive, FM, SY Tone, Wavetone, Plaits, Keys, Acoustic und Physical. Sie werden beim Auswählen berechnet und vergrößern die HTML-Datei nicht um Tabellendaten.
- **Oszillator** für eigene Tabellen mit Warp in allen vier Modi, Morph Skew, Table Spread und Phase.

## Entscheidungen

- **Die 32 eingebauten Tabellen bleiben bei ihren Formeln.** Aus 64 gespeicherten Wellen gespielt weichen Digital, Metal und Texture zwischen den Wellen um bis zu 0 bis +3 dB ab, auch mit 256 Wellen noch um −1 bis −23 dB. Sie klängen also anders.
- Brightness, Formant und Spectral Blur rechnen mit diesen Formeln und sind bei eigenen Tabellen ausgeblendet.
- Ein P-Lock wählt weiterhin nur eingebaute Tabellen und gewinnt auf seinem Step gegen eine eigene.
- Fehlt das Audio einer Tabelle, bleibt sie stumm, wie ein fehlendes Sample. Nach einem Import wird sie ohne Neuladen wieder gelesen, ein Rezept beim erneuten Auswählen neu berechnet und auf allen Tracks ersetzt.

## Messung

| Fall | Ergebnis |
|---|---|
| Berechnen einer Tabelle | 0,5 bis 2,5 s |
| Rezepte | Eignung 99,1 bis 100 % |
| Welle gegen Originalklang: FM, Additive, Säge zu Rechteck | −53 bis −131 dB |
| Pulsbreite und Cutoff, Stelle zwischen zwei Wellen | −35 bis −53 dB |
| Hard Sync über vier Oktaven, zwischen zwei Wellen | −11 bis −17 dB |
| Fremde Töne unter 16 kHz, Warp 0 | höchstens −72 dB |
| Fremde Töne unter 16 kHz, Warp voll, 110 Hz | −57 bis −90 dB |
| Last je Stimme, eigene gegen eingebaute Tabelle | still 0,16 gegen 0,38 %, bewegt 0,24 bis 0,33 gegen 1,3 %, Warp 1,7 bis 1,9 gegen 3,8 % |
| Zehn Tabellen berechnet, während das Demo-Projekt spielt | kein Aussetzer |
| Export von drei Projekten ohne eigene Tabelle, alt gegen neu | −110 bis −142 dB (alte Fassung gegen sich selbst −109 bis −142 dB) |
| Eigene Tabelle live gegen Export, vier Steps, zwei mit SHAPE-Lock und einer mit eingebauter Tabelle | Obertöne 1 bis 8 auf 1 dB gleich, soweit sie über −60 dB liegen |
| Lock auf eine eingebaute Tabelle bei Poly, Mono, Legato mit und ohne Glide, Para | wechselt auf jedem Step die Tabelle |

- Hard Sync springt beim Durchfahren von Position in 64 Stufen durch weit auseinanderliegende Klänge. Ein kleinerer Bereich zwischen Start und Ende macht das glatter.
- Dabei gefunden und behoben: Der offene Filter hob beim Aufnehmen die höchsten Obertöne um bis zu 1,5 dB an, weil die kleinste Resonanz des Reglers noch leicht anhebt. Beim Weg über die Zeit enthielten die ersten beiden Wellen noch den Anschlag und wichen um −22 bis −29 dB von einem gleichbleibenden Klang ab; jetzt sind es höchstens −64 dB.
- Bedienung in Chrome: alle zwölf Demo-Tracks als Quelle, beide Wege, beide Schalter, Abbrechen, Vorhören mit Knopf und Tastatur, stummer Track, P-Lock, Undo, T.Save und Reload, Neuladen, Projektdatei in einem leeren Browser, Preset in Bibliothek und Datei, gelöschtes Audio, Fenster von 420 bis 1920 Pixel Breite. Keine Konsolenfehler außer der gewollten Meldung zum gelöschten Audio.

## Grenzen

- Rauschen, Schwebungen und unharmonische Töne gehen verloren, zum Beispiel bei Ring/AM (Eignung 47 % im Demo-Projekt) und Granular (75 %). Der Dialog weist darauf hin.
- „Organ drawbar“ und „Plucked string“ fallen bei jeder Berechnung minimal anders aus. Ein Projekt berechnet ein Rezept deshalb nur einmal und behält das Ergebnis.
- WAV-Dateien aus anderen Synthesizern lagen nicht vor. Geprüft sind selbst erzeugte Dateien in dieser Form.

# Audio-Aussetzer vom 22.12.2026

Anlass: Die Aussetzer waren stärker geworden, am deutlichsten im Projekt „Industrial Techno“. Gemessen mit einer Kopie dieses Projekts in Chrome bei 44,1 kHz und Latenz „Groß“, Stand vorher `44c479e`. Der Audio-Thread hat 2902 µs je Block von 128 Samples.

## Ursachen

- **Noten hielten Noten fest:** Jede Note merkte sich alle Stimmen, die bei ihrem Anschlag klangen, und diese wieder ihre Vorgänger. Solange sich Noten überlappten, wurde keine freigegeben, und Chrome rechnete die beendeten Worklets weiter. In 107 s stieg ihre Zahl von 135 auf 965 und die Last von 2215 auf 2711 µs, ab Sekunde 73 fehlte Ton.
- **REPEAT:** Bis zu acht Wiederholungen jedes Tons klangen übereinander aus, auf allen Tracks zugleich. Dabei fehlten je nach Stelle 19 bis 41 % des Tons.
- Die Performance-Ansicht selbst ist nicht die Ursache. Offen kostet sie nur wenige Prozent, vorher wie nachher.

## Geändert

- **Freigabe:** Noten halten keine anderen mehr fest, und beendete Worklets werden sofort vom Audio-Thread genommen.
- **REPEAT:** Höchstens drei Wiederholungen eines Tons klingen zugleich. Bei Klängen mit langem Ausklang ist REPEAT dadurch etwas trockener.
- **Mono-Stimmen** bleiben bis zum Panorama der Stimme mono.
- **Tech Kick, Plaits-Stimme und Sampler** rechnen dieselben Samples mit einem Viertel bis einem Drittel weniger Aufwand.
- **Tracks ohne Effekte der Version 1** durchlaufen deren umgangene Stufen nicht mehr.

## Messung

| Fall | vorher | nachher |
|---|---:|---:|
| Projekt, je 3 Läufe zu 8 s, ruhiger PC | 2239 bis 2254 µs | 1913 bis 1931 µs |
| Projekt, dasselbe später, PC nicht im Leerlauf | 2376 bis 2540 µs | 2061 bis 2218 µs |
| Projekt 107 s, letzter Wert | 2711 µs, Ton fehlt ab 73 s | höchstens 2104 µs, kein Ton fehlt |
| Dazu zwei schwere Tracks, fehlender Ton in 10 s | 0,42 bis 0,53 s | 0,17 bis 0,21 s |
| REPEAT 1/16, fehlender Ton | 19 bis 41 % | in 8 von 10 Läufen 0, sonst 5 und 13 % |
| REPEAT 1/32 auf allen Tracks, fehlender Ton | 55 % (ein Lauf) | 7 bis 42 % |

- REPEAT schwankt stark mit der Stelle im Projekt. Läufe mit ausführlicher Aufzeichnung kosten selbst Zeit und stehen nicht in der Tabelle, dort fehlten nachher bis zu 26 % (1/16) und 50 % (1/32).
- Klang gegen vorher: 260 Werksklänge, 144 Einstellungen mit Mono-Stimmen, 58 Effektfälle, 12 Sampler-Fälle, 249 Fälle der Elektron-, MI- und Spektral-Engines und jeder klingende Track des Projekts. Sampler und diese Engines sind samplegleich, die übrigen Abweichungen liegen in der Größenordnung, in der Chrome auch zwei Läufe der alten Fassung verschieden rechnet. Der Klang von REPEAT selbst ist nicht verglichen, er ist absichtlich anders. Zwei Tracks des Projekts weichen durch die Mono-Stimmen fest um −74 und −78 dB ab, weil Chrome den Master-Drive anders rundet; ohne ihn sind es −112,5 dB.
- Zwei gewollte Unterschiede: Wechselt ein Track beim Spielen von Effekten der Version 2 auf einen Klang mit Effekten der Version 1, setzen diese bis zu 45 ms später ein. Umsortieren von Effekten, die alle aus sind, erzeugt keinen Einbruch von 15 ms mehr.
- Bedienung in Chrome bei laufendem Projekt: Regler auf acht Tracks, Auswahlfelder und Schalter in allen Reitern außer Preset auf fünf Tracks, FILL, REPEAT, DUB, CUT, Pause und Fortsetzen. Keine Konsolenfehler.

## Offen

- **REPEAT 1/32** auf vielen Tracks überlastet den Audio-Thread an dichten Stellen weiter. Nur zwei statt drei Wiederholungen brachten in der Messung nichts.
- Das Projekt braucht auf diesem PC weiterhin rund zwei Drittel der verfügbaren Zeit. Schwere Tracks dazu oder andere Last auf dem PC können also immer noch Aussetzer auslösen.

# Review der letzten vier Arbeiten vom 22.12.2026

Durchgesehen: Skala für Keyboard und Step-Dialog (`ba5cc6c`, dazu `a9690a1`), MIDI-Import der Piano Roll (`9a4f1cd`, `42e36ff`), da_resonator 1.2.0 und die Performance-Ansicht (`500dcec` bis `e340773`). Nicht gelesen: Hilfetexte und Hilfe-Dialog.

## Behoben in PHASE

- **REPEAT:** Ein Track, der bei laufendem REPEAT dazukam (etwa mit LATCH), wurde stumm, weil der wiederholte Ausschnitt nur die Noten der anfangs gewählten Tracks enthielt. Jetzt enthält er die aller Tracks. Ohne Trig in diesem Ausschnitt bleibt ein Track weiter still, wie ein von Anfang an gewählter.
- **RESET und Projektwechsel:** Wer ein Track-Pad mit Mute-Timing „Takt“ drückte und binnen 250 ms RESET auslöste, behielt einen stummen Track, der im Projekt nicht als stumm stand. Gehaltene Pads werden jetzt losgelassen.
- **Vorhören bei aufgedrehtem Makro:** Vorgehörte Steps und Noten der Piano Roll klangen ohne Makros und DUB. Ein vorgehörter Step mit Locks setzte zudem den Track-Klang auf den Stand ohne Makro.
- **MIDI-Import, Taktart:** Eine beschädigte Taktart (etwa 4/2⁴⁰) beendete die ganze App mit einem Fehler. Nenner über 64 gelten jetzt als beschädigt, es bleibt bei 4/4.
- **MIDI-Import, Takte der Datei:** Nach einem Wechsel von „Ab Takt“ konnte die Auswahl einen anderen Abschnitt zeigen, als spielte und importiert wurde.
- **MIDI-Import, Speicherfehler:** Ein Pack, das nicht gespeichert werden konnte, stand neben dem alten gleichen Namens. Es ersetzt jetzt das alte in der Liste.
- **MIDI-Import, ZIP in ZIP:** Innere ZIP-Dateien (je bis 200 MB) lagen alle zugleich im Speicher, jetzt eine nach der anderen.

Skala: im Code und in der Ansicht keine Fehler gefunden.

## Behoben in da_resonator (1.2.1)

- **FB ALL mit DRIVE:** Der TONE-Tiefpass wirkte auch bei 20 kHz in der Schleife. Das war der systematische Teil des offenen Abstands von knapp 5 dB zu da_filta bei BAND mit FB ALL. Ab 16 kHz blendet TONE ihn jetzt aus, bei 20 kHz ist die Schleife ungefiltert. Ab Werk steht TONE auf 6 kHz, dort bleibt ein Abstand.

## Messung

Abstand der Klänge in dB (Terzen über die Zeit), Fall „3+6 und MAIN Drums“, TONE 20 kHz, je acht Eingangspegel innerhalb von ±3 %, Mitte aller Paare:

| DRIVE | da_filta unter sich | da_filta gegen 1.2.0 | da_filta gegen 1.2.1 |
|---:|---:|---:|---:|
| 4 | 0,7 | 1,4 | 0,7 |
| 8 | 3,5 | 3,5 | 3,3 |
| 16 | 0,7 | 2,1 | 0,7 |

- Bei DRIVE 8 kippt da_filta selbst je nach Pegel zwischen mehreren Zuständen. Der kleinste Abstand sank dort von 2,5 auf 0,1 dB.
- Ohne DRIVE 240 Zufallseinstellungen bitgleich zu 1.1.1, mit TONE unter 16 kHz 80 bitgleich zu 1.2.0. 288 Extremeinstellungen bei 44,1 und 48 kHz ohne ungültige Werte.
- Rechenzeit in Chrome (eine Instanz, zehn Bänder, zwei Läufe, je der kleinste Wert, PC nicht im Leerlauf): BAND mit FB ALL ohne DRIVE 3,7 und 5,4 %, mit DRIVE 8 17,9 und 26,5 %, also rund das Fünffache. COMMON mit FB ALL bei DRIVE 16 4,3 und 5,5 %.
- PHASE: Die ersten sechs Fehler in Chrome nachgestellt und danach erneut geprüft, der Projektwechsel mit gehaltenem Pad nur am Code. Zu ZIP in ZIP nur geprüft, dass die Packs weiterhin richtig gelesen werden, auch eins mit 14.000 Dateien.
- MIDI-Dateien mit selbst erzeugten Beispielen: Format 0, 1 und 2, laufender Status, 96 bis 960 Ticks, 3/4 und 6/8, leere Takte am Anfang, fehlendes Track-Ende. 60.000 zufällig beschädigte Dateien ohne Absturz.
- Echtes MIDI-Pack: free-midi-progressions-20260914 von ldrolez (GitHub, MIT), 11.700 Dateien in einem ZIP. Alle Dateien gelesen, keine ungültige Note. Bei den 1.320 Dateien mit Akkordfolge ohne Stil in Dur und Moll passen die Grundtöne der erkannten Akkorde zum Dateinamen, bis auf die unbekannten (unten) und Umkehrungen mit anderem Namen (G6 als Em7/G). In Chrome war das Pack nach 0,3 s da, der Import einer Folge mit 32 Noten klappte, nach dem Neuladen war es noch gespeichert.
- Ansichten bei 1920 und 1366 px Breite angesehen: SCALE, Step-Dialog, MIDI-Dialog, Performance samt Makro- und Szenen-Dialog. Performance, Step- und MIDI-Dialog auch bei 1024 px. Nichts ragt heraus, keine Konsolenfehler. Unter 1280 px rollt die Seite seitlich, wie überall in PHASE.

## Nicht geändert

- **Rechenzeit von DRIVE** bei BAND mit FB ALL (siehe Messung), der Löser steht in `src/dsp/driveLoop.ts` von da_resonator.
- **Schmale Fenster:** Bei 1366 bis 1600 px Breite liegt P-LOCK in der Step-Zeile des Sequencers auf ACCENT, bei 1920 px nicht. Das war schon vor diesen vier Arbeiten so.
- **„Ab Takt“** im MIDI-Import zählt Takte zu 4/4, auch bei Dateien in 3/4 oder 6/8.
- **Beschädigte MIDI-Dateien** mit unsinnig langen Pausen ergeben eine sehr lange Auswahl „Takte der Datei“ (1.145 der 60.000, bis 18.498 Einträge). Echte Dateien betrifft das nicht.
- **Suche im MIDI-Import:** Die gewählte Datei bleibt gewählt, auch wenn die Suche sie ausblendet, wie im Sample-Dialog. „Importieren“ nimmt dann die Datei, die in der Vorschau steht.
- **T und R** wirken auch in Dialogen, so ist es gewollt (`484920f`).
- **Akkordnamen in der Vorschau:** Akkorde, die PHASE nicht kennt, zum Beispiel 6/9, Dur mit ♭5 oder manche Akkorde über fremdem Basston, stehen als „?“ da. Im geprüften Pack betrifft das 180 der 11.700 Dateien. Auf die importierten Noten hat das keinen Einfluss.

# Komplettes Review vom 21.12.2026

Durchgesehen: Transport, Step-Sequencer, Piano Roll, Klang-Engines samt Worklets, Modulation, Effekte, Master, MIDI, Speicherung und alle neun Effekt-Plugins. Nicht gelesen: Sample-Dialog, Sample-Einstellungen, Hilfetexte, Channel-Strip-Ansicht sowie Instrument-, Klangquellen-, Modulations- und Voice-Editor (Oberfläche).

## Behoben in PHASE

- **Notenplanung:** Für jede Note wurde der ganze Sound kopiert, und die Track-Modulation baute ihre Konfiguration je Trig neu auf. Trigs mit gleichen Locks teilen sich jetzt eine Kopie, der Filter kopiert den Sound nicht mehr.
- **Hänger des Browsers über 150 ms:** Das Pattern begann danach wieder bei Step 1 und neben dem Raster. Jetzt läuft es bis 10 s Lücke im Takt weiter, die verpassten Noten fehlen.
- **Legato live:** Nach jeder Reglerbewegung löste die nächste gebundene Taste neu aus. Jetzt gleitet sie wie im Sequencer weiter, außer der Regler gilt nur beim Anschlag.
- **Mono-Rückfall:** Beim Loslassen der oberen Taste kam die gehaltene mit den Reglerwerten von ihrem Anschlag zurück, jetzt mit den aktuellen.
- **Werk-Samples:** Bis zu 0,13 s Rechenzeit je Sample auf dem Hauptthread. Der Speicher fasste nur 12 (mit T.Save 24), Twinshot-Samples und ihre P-Locks wurden erst beim Trig erzeugt. Jetzt 40, das am längsten unbenutzte geht zuerst, Twinshot samt Locks wird vorbereitet.
- **Piano Roll:** Ein Klick mit 1 px Zittern kürzte die neue Note auf ein Rasterfeld und verstellte „Länge“. Erst ab 3 px seitlichem Ziehen zählt es als Ziehen.
- **Audio-Thread:** Der Master-Limiter durchsucht sein Fenster nur noch, wenn das Minimum herausfällt. Rings legt nur die gespielten Saiten an, der Resampler rechnet seine Tabelle je Ratenpaar einmal. Tech Kick gibt Puffer auch beim Abbruch zurück. Das Ende einer Sample-Aufnahme kopiert den Take nicht mehr im Audio-Thread.
- **Braids Blown:** Oberhalb von Note 127 (Tune, Bend) las der Rohrfilter hinter seiner Tabelle.
- **MIDI:** Stop konnte eine bis zu 20 ms vorausgeschickte Note hängen lassen. Der externe Clock rechnete nach einer Pause rund 24 Pulse lang ein falsches Tempo.
- **Speicher:** Nach einem Verbindungsfehler der Browser-Datenbank half nur Neuladen, jetzt wird sie neu geöffnet.
- **Beschriftungen:** Oktave Q/W, Trigsprung A/Ä, Tastatur ab Y mit allen zehn weißen Tasten, „TRACK 010“, Tooltip „Entfernen“ (Note, Länge und Locks gehen dabei verloren).

## Behoben in den Plugins (je 1.1.2)

- **da_hall:** Lo-Fi knackte rechts etwa alle 1,8 s (Phasensprung im Wow). Nach einem ungültigen Sample blieb die Hüllkurve gestört.
- **da_hall 1.1.3 (Nachtrag):** Im Modus Dream brach die Hallfahne bei jeder neuen Note ein (gemessen um 56 dB). Die Korrektur vom 9.12. lag nur auf dem alten Standard-Branch und ist jetzt übernommen. Dream klingt dadurch anders, die übrigen vier Modi sind bitgleich.
- **da_orbit:** Nach Tempo-, Effekt- oder Teilungswechsel im Lauf liefen die Schritte bis zum nächsten Start neben dem Takt. Ungültige Samples werden abgefangen.
- **da_mercury, locate-echo:** Ein einziges ungültiges Sample machte das Plugin dauerhaft stumm oder ungültig.

da_fiasco, verb-night, da_sky, da_console und da_resonator: keine Fehler gefunden.

## Messung

Chrome headless, 12 Tracks mit je 8 Trigs pro Takt, 130 BPM, je 8 s, vier Paare im Wechsel (zwei ohne, zwei mit P-Locks):

| Hauptthread für die Notenplanung | vorher | nachher |
|---|---:|---:|
| ms je Sekunde | 189–208 | 115–122 |
| ms je Note | 3,5–3,9 | 2,2–2,3 |
| 95 % der Durchläufe unter | 25–27 ms | 14–15 ms |

- Limiter (Node): 5,3–6,4 → 3,4–4,1 ms je Sekunde, Ausgabe bitgleich.
- 250 Presets offline alt gegen neu: 246 höchstens −120 dB, „Digital mallet“ −115 dB. Die übrigen drei Wavetable-Presets weichen schon alt gegen alt ähnlich ab.
- Drei ganze Projekte (Demo, Presets, mit Locks und Slides): −139 bis −140 dB, so wie alt gegen alt.
- Hänger von 400 ms nachgestellt: vorher Neustart bei Step 1 und 0,6 Steps versetzt, jetzt Step 14 folgt in Reihe.
- Plugins: ohne Tempowechsel bitgleich (Hall, Mercury, Echo je ein Rendering, Orbit 22). Orbit nach zwei Tempowechseln: bis 0,18 Beats neben dem Raster → 0 (Mosaic unter 0,01).
- Oberfläche in Chrome geprüft: Piano-Roll-Klick, Beschriftungen, Wiedergabe, Sample-Aufnahme, keine Konsolenfehler. Nicht nachgestellt: MIDI-Änderungen und Datenbankfehler (nur am Code geprüft).

## Reglerziehen (Nachtrag, auf Wunsch des Nutzers)

- **Notenplanung:** Jede Projektänderung stößt sie zusätzlich zum 20-ms-Timer an (`Transport.plan()`, ebenso die Vorschau der Piano Roll). Vorher hielt das Zeichnen den Timer auf langsamen Rechnern länger auf als der Vorlauf von rund 120 ms.
- **Master:** Bleiben Master-FX, Tempo, Sidechain-Quelle und bereite Plugins gleich, schreibt eine Track-Änderung dort nichts mehr. Nur live, der Export ist unverändert. Einzelne gleiche Werte werden weiterhin nicht ausgelassen (Risiko für P-Locks und Slides, siehe 16.12.).
- **Track-Update:** Die geänderten Parameter werden einmal je Track statt je Stimme gesucht.
- **Modulationsanzeige:** Listener und Beobachter bleiben beim Ziehen bestehen, gezeichnet wird einmal statt zweimal, der Tooltip misst höchstens einmal je Bild.
- **Filterkurve:** Gleiche Punkte, ohne Kopien des Sounds; gleiche Kurven werden nur einmal gerechnet.

Demo-Projekt läuft, Cutoff wird je 6 s gezogen, vier Läufe je Fassung (rund 50 Noten je Lauf), CPU in Chrome gedrosselt:

| CPU | größter Abstand der Notenplanung vorher | nachher | verspätete Noten vorher | nachher |
|---|---:|---:|---:|---:|
| voll | 38–57 ms | 28–31 ms | 0 | 0 |
| 1/2 | 103–124 ms | 43–55 ms | 0 | 0 |
| 1/3 | 146–184 ms | 78–114 ms | 0–6 | 0 |
| 1/4 | 208–511 ms | 92–121 ms | 0–10 | 0 |

- Hauptthread beim Ziehen bei voller CPU: 69–75 % → 52–58 %.
- Alt gegen neu gleich: Filterkurve (1.300 Bilder), Modulationsbereiche (650 Sounds), Master-Einstellungen nach 40 Live-Änderungen, drei Projekt-Exporte (−128 bis −140 dB, so wie alt gegen alt).
- 250 Presets offline: 245 höchstens −120 dB, keine Fehler. Die übrigen fünf weichen schon alt gegen alt ab oder liegen unter −110 dB („Fractal undertow“ −111 dB, „Acid afterhours“ −119,9 dB).

## Nicht geändert

- **Werk-Samples und DA_VOICE-Vocoder im Worker rechnen** (mittel): Beim Wechsel im Lauf blockiert ein Sample weiterhin bis 0,13 s, der Vocoder rechnet je neuer Tonhöhe beim Trig.
- **App in unabhängige Teile zerlegen** (groß): Jede Reglerbewegung zeichnet die ganze App neu. Nach den Schritten unter „Reglerziehen“ vorerst nicht nötig.
- **Pitch-Bend während eines Glides** (mittel): Der Bend bricht den Glide ab, der Ton springt in 15 ms ans Ziel.
- **Live Rec auf Step-Tracks** (klein, Entscheidung): Noten landen immer auf dem laufenden Step, nie auf dem näheren nächsten.
- **Undo/Redo hält die Wiedergabe an** (klein bis mittel, Entscheidung).
- **da_mercury:** Schnelles Umschalten A → B → A schneidet die Fahne von A ab. **da_console:** Level und Mix ändern sich blockweise, bei schnellen Fahrten leicht hörbar.
- Weiter offen aus früheren Reviews: Metadaten nach fehlgeschlagenem Schreiben von `phase-samples.json`; Lock-Umschaltung eingebauter Effekte bei externem Clock nur 25 ms im Voraus.

---

# Aussetzer beim Reglerziehen im da_resonator vom 16.12.2026

Ein Nutzerprojekt (12 Tracks, 7 mit Steps, da_resonator auf dem Master, 7,4 MB Projektdaten) setzte beim Ziehen an Resonator-Reglern aus, auch mit „Groß“. Gemessen in Chrome headless mit dem Projekt, je Phase 10 s, drei Läufe im Wechsel.

## Ursachen

- Die Audio-Thread-Last lag schon ohne Bedienung bei 70–88 %. Der Resonator hat daran rund 9 %. Auch mit allen Tracks stumm laufen rund 615 GainNodes pro Quantum mit (Busketten aller 12 Tracks), die meisten davon mit stillem Eingang und entsprechend billig (siehe „Nicht umgesetzt“).
- Beim Ziehen klonte jeder Reglergriff das ganze Projekt für den Undo-Schritt (`structuredClone`, 7,4 MB), jede Bewegung schickte das Projekt durch `engine.update()` und baute die Master-FX-Ansicht samt Kurven neu auf. Heap-Umsatz 58 MB/s, Long Tasks bis 74 ms.
- Ein naives Auslassen gleicher AudioParam-Werte spart 83 % der Aufrufe, aber nur rund 2 Punkte Audio-Last. Nicht umgesetzt.

## Umsetzung

- Undo-Einträge teilen die unveränderlichen Projektdaten statt sie zu kopieren. Plugin-Instanzen bekommen eine Kopie ihres Zustands.
- Ändert sich nur der Zustand eines Master-Plugins (Resonator, Send-Plugins), geht er direkt an die laufende Instanz.
- Master-FX: Defaults einmal erzeugt, Kurven nur bei geänderten Eingaben, `memo`.
- Der Freigabetimer eines ausgeschalteten Master-Plugins startet einmal und wird bei Reaktivierung abgebrochen.
- Vier echte Pufferstufen: `interactive`, 0.04, 0.1, 0.2 (hier 10 / 40 / 100 / 180 ms). Vorher lieferten „Niedrig“ und „Ausgewogen“ beide 10 ms, „Stabil“ 20 ms.

Gebaut von Codex (gpt-6.2-sol), geprüft und gemessen von Claude.

## Messung (Ziehen im Resonator-Fenster, „Groß“, Mittel aus 3 Läufen)

| | vorher | nachher |
|---|---:|---:|
| Heap-Umsatz Hauptthread | 58,8 MB/s | 46,3 MB/s |
| GC-Einbrüche je 10 s | 30 | 21 |
| Long Tasks je 10 s (max) | 11 (74 ms) | 0 |
| Eventloop-Verzögerung max | 112 ms | 76 ms |
| Hauptthread ausgelastet | 74,8 % | 67,6 % |
| AudioParam-Aufrufe/s | 6.880 | 5.750 |

Audio-Last und Aussetzer im Leerlauf unverändert, ebenso Undo/Redo nach Resonator-Griffen (zwei Schritte vor und zurück, gespeicherter Zustand gleich).

## Worklets ohne Klangänderung schneller (Etappe 3)

- Track-FX (Reverb-Koeffizienten und Delay-Reads, Sättigung, Wrapper): Offline-Nullvergleich alt/neu in 84 Renderings ohne Abweichung (alle Modi, Automation, Bypass, Moduswechsel). `PhaseTrackEffect` 49 → 45 µs je Aufruf, Audio-Last rund −2 Punkte (5 Paare).
- da_resonator (Caches, ruhende Glättungen, EF-Taps nur bei Bedarf, Anzeige-Frames nur bei offenem Fenster): 16 Renderings bitgleich, Anzeige-Frames bei offenem Fenster identisch. `process` 222 → 198 µs pro Quantum im Leerlauf, beim Ziehen 263 → 254 µs; Audio-Last rund −1 bis −2 Punkte.
- Der Resonator kostet im Projekt des Nutzers rund 10,5 Punkte (5 Paare an/aus).

## Nicht umgesetzt

- **Busketten abkoppeln:** Trockene Tracks über einen Direktweg statt durch die Legacy-Kette und unbenutzte Busse ganz vom Graphen getrennt. Das sparte rund 250 GainNodes pro Quantum (stumm 612 → 361), aber in vier Paaren im Wechsel (stumm, je 10 s) keine messbare Audio-Last (Differenzen −3 bis +4 Punkte, Rauschen). Nur rund 100 der verbleibenden Gains rechnen überhaupt, der Rest hat stillen Eingang. Der Trace mit `webaudio.audionode` bläht die Zeit pro Knoten stark auf und überschätzt solche Knoten. Verworfen, weil der Umbau die erste Note auf freien Tracks und Effektfahnen berührt.
- **Gleiche AudioParam-Werte auslassen:** −83 % Aufrufe, rund −2 Punkte Last; Risiko für P-Locks und Slides.
- Messrauschen auf dem Mess-PC: dieselbe Fassung schwankte zwischen 63 und 83 % Last je 12-s-Lauf, je nachdem, was nebenher lief. Effekte unter etwa 5 Punkten nur stumm oder mit mindestens fünf Paaren im Wechsel bewerten.

---

# Code-Review der Änderungen vom 12. bis 16.12.2026

Geprüft: die 38 Commits `79e83bd..604bc14` (Kanalzug, Sample-Werkzeuge und -Ordner, Effekt-Lebenszyklus, Latenz „Groß“, Portamento/Slide/Accent, 16 Pattern mit Master/Change Length, T.Save/Reload, P-Lock-Markierung, mitgelieferte Plugins), jeweils im Zusammenspiel mit der übrigen App. Review und Fixes von Codex, jeder Befund und jeder Fix von Claude nachvollzogen und nachgemessen.

## Behoben

| Befund | Ursache | Korrektur |
| --- | --- | --- |
| Undo über einen Projektwechsel verlor die T.Saves des Projekts oder setzte die des anderen ein; der Autosave schrieb das fest (`484920f`). | `restoreSnapshot()` übernahm immer die Temp-Bank des gerade offenen Projekts. | Jede Projektsitzung behält ihre Bank, solange Undo oder Redo sie erreichen kann. |
| Eine Mono-Slide-Note hing bis Stop, wenn R (oder ein anderer Patchwechsel ohne Panic) die Spur auf Poly/Para stellte; ebenso ihr MIDI-Note-on (`163d5e8`). | Nur der Mono-Zweig von `noteOn()` beendet gehaltene Stimmen. | `updateTrack()` beendet offene Slide-Stimmen, wenn der neue Patch sie nicht fortsetzen kann, frühestens an ihrem Gate-Ende. |
| Live geänderte Längen griffen erst nach der alten Grenze: Im Modus Pattern sprang eine verlängerte Spur einmal auf Step 1 zurück, Master INF hielt eine Kette erst nach der alten Wechselgrenze an (`8a8c51d`). | Endliche Grenzen wurden nur bei `Infinity` neu berechnet. | Ändert sich das wirksame Intervall, wird die nächste Grenze neu bestimmt. |
| Nach Pause/Continue und MIDI Song Position zählten 1ST und A:B wieder ab dem ersten Durchlauf (`1731bf6`). | `resetCursors()` begann ohne die Zyklus-Offsets der Phase. | Pause trägt die Offsets mit, Song Position berechnet sie (Spans über eine Phasengrenze als Näherung). |
| Nach R konnte ein Sampler bis zum Ende der Decodierung das Factory-Sample spielen (`484920f`). | Nur Samples der aktuellen Track-Patches wurden vorbereitet. | Die Live-Engine bereitet auch den T.Save des aktiven Slots vor und behält seine Samples. |
| Eine ZIP-Wiederherstellung brachte von zwei Einträgen mit gleichem Audio und anderen Metadaten nur einen zurück (`7cfe449`). | Vorhanden hieß: gleiches Audio. | Vorhanden heißt: gleiches Audio bei gleicher ID oder gleichen Metadaten. |
| Ein älterer Sample-Editor in einem zweiten Tab überschrieb die neuere Fassung (`553d6c1`). | Ersetzen ohne Vergleich mit dem gespeicherten Eintrag. | Vergleich in derselben Transaktion; bei Abweichung Meldung mit Hinweis auf ALS NEUES SPEICHERN. |
| Ein verspäteter Datei-Import konnte ein inzwischen neues Projekt ersetzen, ein Preset auf der inzwischen gewählten Spur landen (vorbestehend). | Keine Bindung an Auftrag und Projektsitzung. | Auftragsnummer und Sitzung nach jedem `await` geprüft; das Preset geht an die Startspur. |
| Die Hilfe nannte die Höhe des Kompressor-Livepunkts „gemessenen Ausgangspegel“ (`5478e7d`). | Der Punkt zeigt den erkannten Pegel mit der aktuellen Verstärkung und liegt so auf der Kennlinie. | Hilfetext korrigiert; README nennt, dass die Einzeldatei ohne die mitgelieferten Plugins läuft. |

## Nicht geändert

- **Legato-Übernahme bei alten Mono-Sequenzen mit überlappenden Noten:** gewollt, gemessen und in README und `163d5e8` beschrieben.
- **Mitgelieferte Plugins in der Einzeldatei:** 9,4 MB würden `release/PHASE.html` auf rund 14 MB bringen; dokumentiert statt eingebettet.
- **Abbau-Timer bei angehaltenem Audio:** Sie warten auf die stehende Audio-Uhr und prüfen nur gelegentlich erneut; nichts bleibt hängen, nach dem Fortsetzen geben sie wie vorgesehen frei.
- **Offen, PHASE-Ablage:** Scheitert nach dem Überschreiben einer eigenen WAV das Schreiben von `phase-samples.json`, passt die WAV nicht mehr zu ihren Metadaten. PHASE meldet das. Ein neuer Dateiname je Speichern würde die IDs `phase:<datei>` in Projekten brechen und Dateien anhäufen.
- **Offen, externe Clock:** Schaltet ein Lock eine eingebaute Effekt-Stufe auf einer Spur ein, deren Rack auf den nativen Weg zurückgefallen ist, plant die externe Clock den Step nur 25 ms voraus; die Stufe setzt dann einige Millisekunden zu spät ein. Interner Transport nicht betroffen.

## Nachprüfung

- Transport mit Schein-Engine, alter gegen neuen Stand: vier unveränderte Projekte (Spur/INF/Längste Spur mit Kette, Pattern-Modus mit Kette und Bedingungen, Master 4 mit Spans, Master 64 mit Kette) planen exakt dieselben Ereignisse (1.534 bis 2.430 je Lauf). Verlängern im Pattern-Modus, Master 64 → INF und Pause nach einem Neustart verhalten sich wie oben beschrieben.
- Laufender `AudioContext` (Chrome headless): Slide-Stimme nach Wechsel auf Poly vorher hängend, jetzt beendet; ohne Wechsel und bei einer Cutoff-Änderung unverändert.
- Gebaute App: T.Save in A, neues Projekt, Undo, R: vorher war A01 danach leer (17 → 0 Trigs, gespeichert), jetzt bleiben 17.
- IndexedDB: Wiederherstellung und Zwei-Tab-Ersetzen wie beschrieben, zweiter Import fügt nichts hinzu.
- Offline-Rendering des Demo-Projekts: neu gegen alt so nah wie alt gegen alt (−132 dB). TypeScript und `npm run build:pages` ohne Fehler. Keine Testdateien angelegt.

---

# Audio-Last: Aussetzer mit Effekt-Plugins vom 14.12.2026

Basis: `4ae1671`. Meldung: Aussetzer, Knacken und Verzögerung, seit Fiasco-Plugins in den Track-FX laufen.

## Ursachen

1. **Vier eingebaute Effekt-Stufen je Plugin-Track.** Die Wahl eines Plugins setzt `fxVersion: 2` und legt den Track auf das Worklet-Rack. Dieses baute immer alle vier eingebauten Stufen mit zusammen 173 Effekt-Reglern auf, auch im Slot des Plugins und auch bei ausgeschalteten Effekten. Jeder Regler ist ein AudioParam, den der Browser bei jedem Block an den Prozessor übergibt: 17 bis 23 µs je Stufe im Bypass. Dazu schrieb jeder Step alle Werte neu (13.700 statt 2.200 Aufrufe pro Sekunde bei sechs Plugin-Tracks). Die Fiasco-Prozessoren selbst brauchen je 0,1 bis 2,6 % eines Kerns.
2. **`sampleRate` pro Sample.** Im AudioWorkletGlobalScope ist `sampleRate` ein Zugriff in den Browser. Die Effekte lesen den Wert je Sample bis zu einigen Dutzend Mal. Derselbe Code lief in einer Testschleife mit konstantem Wert drei- bis fünfmal schneller. Aufgefallen ist das erst mit den Plugins, weil ein Track nach der Plugin-Wahl auch Hall und Delay als Worklet statt nativ rechnet.
3. **Reglerwerte pro Sample.** Die eingebauten Effekte glätteten jeden Regler bei jedem Sample, auch wenn sich nichts bewegte.

Keine Ursachen: Die Garbage Collection kostet den Audio-Thread rund 1 ms pro Sekunde, und der Heap des Main-Threads schwankt ohne Plugins genauso. Abgeschnittene Stimmen sind mit und ohne Plugins gleich viele, sie folgen aus Stimmenlimit, Choke und Retrigger. Die Live-Anzeigen im Mix und in Master FX ändern an den Aussetzern nichts.

## Umsetzung

- `src/stage-slot.ts` baut die eingebaute Stufe eines Slots erst auf, wenn der Effekt, ein Lock oder eine Route auf seinen Bypass sie braucht, und gibt sie zehn Sekunden nach dem Ausschalten frei. Das Signal wechselt ungehört, weil die Stufe im Bypass den Eingang unverändert ausgibt. Ein Export baut nichts ab.
- Effekte, die ein Lock irgendwo im Track einschaltet, bleiben aufgebaut. Ein Step kann so knapp geplant sein (Transportstart, Pattern-Sprung, ausgelasteter Main-Thread), dass die Stufe sonst erst 20 bis 40 ms nach ihm bereit wäre.
- Das Worklet-Modul liest `sampleRate` einmal. Die LFO-Uhren und die Keys-Engine lesen `currentFrame`, denselben Zugriff, einmal pro Block statt pro Sample (LFO-Uhr 33 → 21 µs je Block).
- Die Effekte lesen ihre Regler innerhalb eines Blocks nur weiter, solange ein Wert gleitet oder sich im Block ändert.

## Messung

Chrome 158 headless auf dem Zielrechner (Ryzen 7 5700X), fertige `release/PHASE.html`, 44,1 kHz, Latenz *Stabil*. Anteil der Audiozeit, den der Audio-Thread rechnet:

| Projekt | vorher | nachher |
| --- | ---: | ---: |
| Demo ohne Plugins | 26 % | 26 % |
| Sechs Tracks mit je einem Fiasco-Plugin | 63 % | 34 % |
| Dieselben, Hall oder Delay zusätzlich per Lock | 72 % | 49 % |
| Zehn Plugins auf sechs Tracks, zwei Spektral-Plugins in den Sends | 76 % | 42 % |
| Sechs Tracks mit je einem eingebauten Worklet-Effekt | 80 % | 41 % |
| Sechs Tracks mit Hall, Delay und Plugin | 99 % | 55 % |
| Acht spielende Tracks ohne Effekte | 44 % | 42 % |
| Acht spielende Tracks, zwei davon mit RADIO, Flanger, TIME und DA SKY | 83 % | 58 % |
| Dieselben, vier davon mit dieser Kette | 99 % | 73 % |
| Dieselben, alle acht mit dieser Kette | überlastet | überlastet |

Mit Hall, Delay und Plugin auf sechs Tracks zählte der Browser in drei Läufen von je 30 Sekunden 66, 62 und 84 Aussetzer, nachher jedes Mal 0. Acht Tracks mit vier Ketten (je 25 Sekunden): 203, 614 und 389, nachher 0, 0 und 6. Mit acht Ketten bleibt der Audio-Thread überlastet (680 → 209 Aussetzer in 10 Sekunden). Je Kette rechnet dort DA SKY 2,7 % der Audiozeit, der Flanger 1 %, RADIO 0,5 % und TIME 0,4 %. Unverändert bleiben 3 bis 5 kurze Aussetzer (40 bis 60 ms) in den ersten Sekunden nach dem Audiostart.

Seit wann: Sechs eingebaute Worklet-Effekte lasteten schon den Stand vor den Plugins (`750336f`, 07.12.2026) zu 74 % aus, sechs Plugin-Tracks den ersten Stand mit Plugins (09.12.) zu 63 %. Das Rack war also schon vorher teuer; erst die Plugin-Wahl legte gewöhnliche Tracks darauf. Rechenzeit je Effekt und Block: Hall (Plate) 544 → 54 µs, Delay (Digital) 176 → 15 µs, Chorus 241 → 72 µs, Hard Clip 123 → 15 µs.

### Nachtrag vom Abend: ausgeschaltete Plugins

Eine Plugin-Instanz rechnete weiter, wenn ihr Slot aus war (am Projekt des Nutzers: DA HALL auf Track 6). Umgesetzt von Codex, geprüft von Claude:

- `PluginSlot` baut eine Instanz nur auf, wenn der Slot an ist oder ein Lock ihn einschaltet, und gibt sie zehn Sekunden nach dem Ausschalten frei, auch wenn das Rack auf den nativen Weg zurückfällt. Gehaltene Inhalte wie Freeze gehen dabei verloren.
- Eine neue Instanz bekommt ihr Signal erst, wenn ihr Prozessor läuft, und richtet sich am nächsten Taktanfang des Transports aus.

Geprüft in einem laufenden `AudioContext` mit Mess-Plugins: keine Instanz bei ausgeschaltetem Slot, kein Aussetzen des Signals beim Einschalten, Locks exakt auf ihrem Step bei 120, 70, 40 und 20 ms Vorlauf, nächster Takt in 24 von 24 Versuchen getroffen, auch nach Tempowechsel und Neustart. 17 Offline-Abläufe klingen wie `b9709fe`.

Last am Projekt des Nutzers (drei Läufe im Wechsel): 77 bis 80 % vorher, 72 bis 73 % nachher, Blöcke über der Zeitgrenze 548 → 375 von rund 3.440. **Offen:** In dieser Messreihe am Abend zählte der Browser je 25 Sekunden noch einzelne Aussetzer, vorher 0 bis 6 und nachher 1 bis 5; am Nachmittag waren es mit `b9709fe` in drei Läufen 0. Dieselbe Datei brauchte abends rund ein Zehntel mehr Zeit. Die größten verbleibenden Posten sind der Tech Kick auf Track 1 (5 bis 8 % der Audiozeit) und rund elf gleichzeitig klingende Sampler-Stimmen auf Track 3 durch 4 Sekunden Release (7 %).

### Nachtrag vom 15.12.2026: Latenz-Stufe „Groß“

Für dichte Projekte gibt es eine vierte Stufe bei **Latenz** (`latencyHint: 0.2`, unter Windows 180 ms Basislatenz). Planer, Piano-Track, Granular, Vorhören, MIDI-Ausgabe und der Aufbau von Effekt-Stufen rechnen dann um den Puffer weiter voraus; bei den drei bisherigen Stufen bleibt das Timing unverändert. Umgesetzt von Codex, geprüft von Claude.

- Projekt des Nutzers mit „Groß“: fünf Läufe von 25 Sekunden ohne Aussetzer, keine zu spät geplante Note.
- Unter Last liefert Chrome bei großem Puffer unbrauchbare `getOutputTimestamp()`-Werte (bis zu 3,9 s in der Zukunft). MIDI-Ausgabe und Debug-Monitor verlassen sich deshalb nicht darauf: MIDI rechnet mit einer geglätteten Zuordnung aus `currentTime` und Latenz, gemessene Clock-Abstände 16,4 ± 0,2 ms bei 152 BPM; der Monitor verwirft unplausible Zeitstempel.
- Nicht geprüft: Live Rec in der neuen Stufe und MIDI mit echter Hardware.

## Klanggleichheit

- Alle 21 eingebauten Effekte geben in Node bitgleiche Samples aus, auch mit Reglerbewegungen, Moduswechsel und Bypass.
- Offline-Renderings mit festem Zufalls-Seed: 311 Klänge (alle Werksklänge, Engines, Filterarten, Kanalzug-Module) gegen `4ae1671`. Fünf lagen über −90 dB; vier davon weichen auch zwischen zwei alten Renderings so weit voneinander ab, der fünfte war in der Wiederholung identisch. Locks, Live-Regler vor geplanten Locks, Panic, Routen und WAV-Export liegen im Rauschen.
- Bewusste Unterschiede: Wird ein freilaufender Modulationseffekt eingeschaltet, beginnt seine Schwingung an anderer Stelle; mit BPM-Sync sitzt sie wie bisher auf dem Takt. Wer beim Einschalten zugleich einen Regler ändert, bekommt in den ersten 80 ms geringfügig andere Werte, weil die neue Stufe nicht vom alten Wert herübergleitet. Live eingeschaltete Effekte setzen rund 40 ms nach dem Klick ein; mit weniger Vorlauf hatte das Signal unter Last Lücken. Per Lock eingeschaltete Effekte beginnen wie bisher auf ihrem Step, gemessen bei 120, 70, 40 und 20 ms Planungsvorlauf.
- In einem laufenden `AudioContext` blieb ein konstantes Signal durch das Rack beim Auf- und Abbau sample-genau konstant, auch neben einem rechenintensiven weiteren Worklet. Abgebaute Stufen hinterlassen keine Prozessoren.

Zweite, unabhängige Ursachensuche mit Codex: gleicher Befund auf Platz 1. Es wurden keine Testdateien oder Test-Abhängigkeiten angelegt; eine Hörprüfung am echten Projekt steht aus.

---

# Vertiefter Code-Review vom 10.12.2026

Geprüfter Stand ist [`e97d59e` auf GitHub `main`](https://github.com/hanshaller1/synthi/commit/e97d59ec08916787621bedb7401136e0c542bfad). Der erneute `git pull --ff-only origin main` meldete „Already up to date“. Lokaler HEAD, `origin/main` und GitHub stimmten überein. `e97d59e` ergänzt ausschließlich das erste Protokoll. Die Codekorrekturen stammen aus [`e528568`](https://github.com/hanshaller1/synthi/commit/e5285689d965dbdd33129d4ee34246fbd63e2cd2).

Die zweite Prüfung verfolgte besonders parallele Speicherzugriffe, Projektwechsel während laufender Operationen, Stop und Neustart von Audio, MIDI-Gerätewechsel, Plugin-Parameter im P-Lock-Modus sowie die Übereinstimmung von Signalweg und WAV-Planung.

| Neue Befunde | Anzahl |
| --- | ---: |
| Hoch (P1) | 2 |
| Mittel (P2) | 11 |
| Niedrig (P3) | 2 |

## Hoch (P1)

1. **Ein älterer Browser-Tab kann bereits gespeicherte Projektänderungen überschreiben.** Zwei Tabs derselben PHASE-Adresse bearbeiten unabhängige Projektkopien. Speichert Tab A eine Änderung und speichert danach Tab B seine ältere Kopie mit einer anderen Änderung, ersetzt dessen Autosave den gesamten Datensatz unter `project`. Die Änderung aus A fehlt nach dem Neuladen. Dasselbe Risiko besteht beim manuellen Speichern. Die gespeicherte Revision beim Schreiben in derselben IndexedDB-Transaktion prüfen und bei Konflikt beide Fassungen erhalten. [Autosave](src/App.tsx#L975) · [Manuelles Speichern](src/App.tsx#L1394) · [Schreibtransaktion](src/storage.ts#L20) · [IndexedDB-Transaktionen](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API/Basic_Terminology#transaction).
2. **Nach Audio-Stopp kann eine alte Mikrofonaufnahme beim Neustart beginnen.** Solange `getUserMedia()` aussteht, existiert noch kein Recorder, den `closeSession()` schließen könnte. Der Audio-Schalter pausiert den vorhandenen Kontext und setzt ihn beim Einschalten fort. Liefert eine alte Aufnahme-Anfrage ihren Stream erst nach diesem Neustart, bestehen die beiden Prüfungen auf Engine und Kontextzustand, und die frühere Aufnahme oder ARM-Sitzung startet. Jeden Start mit einer Sitzungs-ID binden, sie beim Stoppen oder Verlassen ungültig machen und spät gelieferte Medien-Tracks sofort stoppen. Den Stream auch freigeben, wenn das Erzeugen des Audio-Knotens scheitert. [Aufnahme-Start und Stream](src/Sampling.tsx#L180) · [Sitzungsende](src/Sampling.tsx#L152) · [Audio-Schalter](src/App.tsx#L1802) · [getUserMedia](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia) · [MediaStreamTrack.stop](https://developer.mozilla.org/en-US/docs/Web/API/MediaStreamTrack/stop).

## Mittel (P2)

1. **Ein Plugin-Preset kann im P-Lock-Modus bis auf den letzten Lock verloren gehen.** Ein Plugin-Fenster darf innerhalb einer Geste mehrere Werte mit `host.set()` schreiben. Erfolgen die Aufrufe synchron, verteilt React noch keinen neuen Renderzustand. Jeder Aufruf baut die Lock-Liste aus demselben gerenderten Step auf und ersetzt die gesamte Liste. Zwei unterschiedliche Parameter in einer Geste können dadurch mit genau einem gespeicherten neuen Lock enden. Jeden Wert im aktuellsten Projektzustand in die bestehende Lock-Liste übernehmen. [Plugin-API für Gesten](PLUGINS.md#erweiterung-12-grundregler-im-panel-alles-im-fenster) · [Plugin-Fenster](src/App.tsx#L2881) · [Lock-Schreibpfad](src/App.tsx#L430).
2. **Custom-Samples und ihre Metadaten können auseinanderlaufen.** Beim Ersetzen eines Samples wird die Audiodatei in einer eigenen Transaktion gespeichert. Scheitert danach der Metadaten-Schreibvorgang, steht unter der alten Zuweisung bereits das neue Audio. Gleichzeitige Speicher- oder Löschvorgänge können außerdem dieselbe alte Bibliotheksliste lesen und gegenseitig ihre Einträge verlieren. Audio und Index gemeinsam in einer Transaktion aktualisieren. [Sample-Bibliothek](src/sample-recorder.ts#L289) · [Speicherzugriffe](src/storage.ts#L12) · [IndexedDB-Transaktionen](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API/Basic_Terminology#transaction).
3. **Ein unterbrochener Piper-Import kann eine vorhandene Stimme beschädigen.** Die ID ist der Dateiname. Beim erneuten Import unter demselben Namen wird das Modell vor Konfiguration und Bibliotheksindex separat ersetzt. Wird der Browser dazwischen geschlossen oder ein späterer Schreibvorgang abgebrochen, kann beim nächsten Laden das neue Modell mit der alten Konfiguration verwendet werden. Modell, Konfiguration und Index gemeinsam veröffentlichen. [Import und ID](src/piper.ts#L60) · [Modell laden](src/piper.ts#L108).
4. **Eine verspätete Sample-Zuweisung kann im nächsten Projekt landen.** Upload und Custom-Zuweisung speichern die Tracknummer und warten auf Dateizugriff und Decodierung. Ein Projektwechsel währenddessen ändert die Bedeutung dieser Nummer. Beim Abschluss schreibt `changePatch` in das inzwischen aktive Projekt. Die Operation an die ursprüngliche Projektinstanz und den Zieltrack binden, wie beim korrigierten DA_VOICE-Pfad. [Upload](src/App.tsx#L1323) · [Custom-Zuweisung](src/App.tsx#L1351) · [Projektwechsel](src/App.tsx#L1465).
5. **DA_VOICE verwirft den 33. Stimmstil beim Laden.** Der Editor lässt Stimmstile ohne Obergrenze anlegen oder duplizieren. Der Lader behält 32. Eine Phrase, die auf einen weggefallenen Stil verweist, wird beim Laden dem ersten Stil zugewiesen. Bereits gerenderte Takes können erhalten bleiben, beim nächsten Rendern wird aber eine andere Stimme verwendet. Dieselbe Stilgrenze beim Anlegen durchsetzen oder die gespeicherten Stile erhalten. [Stil anlegen](src/VoiceEditor.tsx#L207) · [Stil beim Laden zuordnen](src/voice-model.ts#L228) · [Ladegrenze](src/voice-model.ts#L242).
6. **MIDI-Noten können nach Geräteverlust oder bei zwei Eingängen hängen bleiben.** Beim Abziehen eines Eingangs aktualisiert der Browser den Portzustand. PHASE aktualisiert dazu nur Anschlüsse und Anzeige, die gehaltenen Noten bleiben bestehen. Außerdem identifiziert der App-Code Noten über Kanal und Tonhöhe ohne Geräte-ID. Spielen zwei Geräte dieselbe Note auf demselben Kanal und wechselt dazwischen der Zieltrack, überschreibt der zweite Anschlag die Zuordnung des ersten. Noten und Sustain pro Port führen und beim Verlust dieses Ports gezielt freigeben. [Portzustand](src/midi.ts#L40) · [Notenzuordnung](src/App.tsx#L1001) · [Web-MIDI-Portereignis](https://developer.mozilla.org/en-US/docs/Web/API/MIDIConnectionEvent/port).
7. **Eine Projektdatei mit unbekannter Version wird als Preset importiert.** Die Datei landet bei einer Version außerhalb von 1 und 2 im Preset-Zweig. `sanitizePatch()` akzeptiert das Projektobjekt und füllt fehlende Patch-Felder mit Defaults. Der importierte Sound ersetzt dadurch den ausgewählten Track, obwohl der Anwender ein Projekt öffnen wollte. Projektform vor der Versionsprüfung erkennen und nicht unterstützte Projekte mit einer Fehlermeldung abweisen. [Dateiimport](src/App.tsx#L1422) · [Preset-Sanitizer](src/model.ts#L1932) · [Übernahme in den Track](src/App.tsx#L1227).
8. **Ein WAV mit ausgefallenem Plugin kann als erfolgreicher Export erscheinen.** Die Vorbereitung überspringt installierte Worklets mit Ladefehler nach einer Meldung in den Plugin-Einstellungen. Der WAV-Dialog erhält keinen Hinweis und meldet den Download wie einen normal gerenderten Mix. Aktive fehlende oder ausgefallene Instanzen vor dem Rendern erfassen und im Exportdialog nennen. Das beabsichtigte Bypass-Verhalten kann dabei erhalten bleiben. [Worklet-Vorbereitung](src/plugin-host.ts#L267) · [Exportmeldung](src/App.tsx#L1448).
9. **Spät eingeschaltete Track-Plugins können im WAV die Skala des letzten Patterns bekommen.** Der Export übergibt zuerst die Skalen aller Patterns an die Tracks. Ist ein Rack bis zum ersten FX-Lock aus, existiert seine Plugin-Instanz zu diesem Zeitpunkt noch nicht. Bei der späteren Anlage übernimmt sie die zuletzt gespeicherte Skala. In einer Kette mit zwei unterschiedlichen Skalen kann ein Plugin mit `setKey()` so bereits im ersten Pattern die zweite Skala erhalten. Skalenwechsel in Zeitreihenfolge mit der Rack-Aktivierung verarbeiten oder die Skalenereignisse bei der Instanzerstellung übernehmen. [Skalenplanung im Export](src/audio.ts#L3734) · [Rack entsteht bei Bedarf](src/effects.ts#L761) · [Startwert des Plugins](src/plugin-slot.ts#L103).
10. **Der WAV-Export begrenzt die Audiodauer, während die Ereignisplanung sehr groß werden kann.** Eine zulässige Kette mit 64 Einträgen, zwölf Spuren und 4.096 Piano-Noten pro Pattern kann mehr als drei Millionen Notenereignisse erzeugen. Das passt auch zeitlich ins Limit. Der Export baut die gesamte Liste mit Patch-Kopien auf dem Hauptthread auf und sortiert sie vor dem Rendern. Eine Grenze nach Ereigniszahl oder eine abschnittsweise Planung würde den Aufwand begrenzen. [Pattern- und Kettenlimits](src/model.ts#L639) · [Kettenlänge](src/model.ts#L1338) · [Ereignisplanung](src/audio.ts#L3561) · [Patch-Kopie](src/parameter-spec.ts#L60).
11. **Beim Ordnerwechsel kann PHASE weiter die Plugins des alten Ordners zeigen.** „Anderer Ordner“ bleibt während einer laufenden Suche bedienbar. Wählt der Nutzer einen neuen Ordner, wird sein Handle gespeichert. `reloadPlugins()` kehrt wegen der alten laufenden Suche aber sofort zurück. Die alte Suche kann danach ihren Katalog unter dem neuen Ordnernamen veröffentlichen. Ladeergebnisse an das jeweilige Handle binden und den neuen Ordner nach einer laufenden Suche tatsächlich abarbeiten. [Ordnerwechsel](src/plugin-host.ts#L119) · [Suchsperre](src/plugin-host.ts#L179) · [Ordnerknopf](src/PluginSettings.tsx#L52).

## Niedrig (P3)

1. **DA_VOICE kann eine Hörprobe nach Schließen des Editors starten.** Schließen stoppt die bereits erzeugte Quelle. Eine noch laufende Decodierung wird dadurch nicht ungültig. Wenn sie später fertig wird, kann die alte Hörprobe starten oder eine neuere verdrängen. Vorschauen vor und nach dem Decodieren an eine Anforderungs-ID binden. [Vorschau-Aufruf](src/App.tsx#L2090) · [Decodieren und Starten](src/audio.ts#L1195) · [Schließen des Editors](src/VoiceEditor.tsx#L124).
2. **Bei gleicher Grundversion kann eine Plugin-Vorabversion die stabile Version verdrängen.** Der Vergleich entfernt Vorab- und Build-Suffixe. Für `1.2.3-beta` und `1.2.3` meldet er Gleichstand. Der zuerst gescannte Eintrag gewinnt, auch wenn er die Vorabversion ist. Die SemVer-Reihenfolge für Vorabversionen anwenden. [Versionsvergleich](src/plugin-api.ts#L274) · [Duplikatauswahl](src/plugin-host.ts#L202) · [SemVer-Präzedenz](https://semver.org/#spec-item-11).

## Nachprüfung der 15 früheren Befunde

| Befund aus dem ersten Review | Im aktuellen Code nachvollzogen |
| --- | --- |
| DA_VOICE schreibt in den falschen Track | DA_VOICE bindet den Zieltrack und prüft beim Schreiben die ursprüngliche Voice-Bank. [Schreibbindung](src/App.tsx#L379) |
| 33. Sprachphrase geht verloren | Die Aufnahme-Funktion blockiert vor dem Import ab 32 Phrasen. [Importgrenze](src/VoiceEditor.tsx#L231) |
| WAV wartet nicht auf Send-Plugins | Beide Send-IDs gehören zur abgewarteten Worklet-Vorbereitung. Ladefehler bleiben ein eigener Exportfall, siehe oben. [Vorbereitung](src/audio.ts#L1243) |
| Serieller Plugin-Ausklang | Die Manifest-Tails der Track-Plugins werden addiert. [Track-Tail](src/audio.ts#L3541) |
| Send 2 hinter einer Sättigung | Die Verbindung über Send 1 zählt auch bei Tail null. [Send-Tail](src/audio.ts#L3713) |
| WAV-Länge von DA_VOICE | Die Planung berücksichtigt den längsten möglichen Take oder Slice der Auswahl. [Längenfunktion](src/voice-model.ts#L432) |
| Schneller Bypass-Lock | Ein Pegelwechsel ersetzt die geplante Abschaltung ab dem neuen Zeitpunkt. [Gain-Automation](src/plugin-slot.ts#L152) |
| Hängende Master-Plugin-Verbindungen | Der alte Feed wird auch vom dauerhaften Eingang getrennt. [Freigabe](src/master-plugin.ts#L74) |
| Fehlende Send-Parameter | Der Runner wendet dafür den Manifest-Default an. [Parameteranwendung](src/master-plugin.ts#L38) |
| Mono-Akkorde in der Piano-Einzelwiedergabe | Die Auswahl bevorzugt bei übernommenen Steps Note 1 und sonst die höchste tatsächlich ausgelöste Note derselben Position. [Mono-Auswahl](src/sequence.ts#L113) |
| Retrigs auf alten unendlichen Steps | Numerische Altdaten behalten eine feste Anzahl. Bereits unter einem Zwischenstand als boolescher Retrig gespeicherte Projekte enthalten diese Information nicht mehr eindeutig. [Migration](src/model.ts#L2112) |
| MIDI-Eingangswechsel | Die Auswahl eines anderen Geräts oder Kanals löst die bisherigen Note-off-Zuordnungen auf. Beim Abziehen eines Geräts fehlt diese Behandlung weiterhin, siehe oben. [Eingangswechsel](src/App.tsx#L832) |
| Quadratische Suche in der Bedingungshistorie | Für die geordnete Offline-Historie verwendet `latest()` eine binäre Suche. [Historienabfrage](src/sequence.ts#L209) |
| Sprach-Signatur wird abgeschnitten | Der Lader übernimmt bis zu 100.000 Zeichen statt 400. [Take-Signatur](src/voice-model.ts#L218) |
| Plugin-Fenster zieht nach Abbruch weiter | Abbruch und Verlust des Pointer-Captures löschen den Drag-Zustand. [Fenstergeste](src/PluginWindow.tsx#L48) |

## Verifikation und Grenzen

- TypeScript mit `--noEmit` und der Vite-Produktionsbuild im Speicher waren erfolgreich. Alle drei eingecheckten HTML-Ausgaben stimmen bytegenau mit dem daraus erzeugten Portable-Bundle überein. Vite meldete weiterhin zwei Warnungen zu den WASM-Pfaden von eSpeak und ONNX Runtime. `git diff --check` war sauber.
- Die Befunde folgen aus der statischen Durchsicht. Projektgemäß wurden keine Tests angelegt oder ausgeführt. Hörprüfung, WAV-Inhalt, MIDI-Hardware und Mikrofonverhalten wurden praktisch nicht geprüft. Die neuen Befunde sind offen. Diese Ergänzung ändert ausschließlich das Reviewprotokoll.

---

# Vollständiger Code-Review vom 10.12.2026

Geprüfter Stand ist [`d65fb6e` auf GitHub `main`](https://github.com/hanshaller1/synthi/commit/d65fb6e3a30fa06be751b4d1346cbe775c3fa6ec). Der Review umfasst Projekt- und Presetdaten, Migrationen, Step-Sequencer, Piano Roll, Synthese, Modulation, Sampling, DA_VOICE, Audio-Lebenszyklus, Track- und Master-FX, Plugin-Host, MIDI und WAV-Export.

| Priorität | Anzahl |
| --- | ---: |
| Hoch (P1) | 3 |
| Mittel (P2) | 10 |
| Niedrig (P3) | 2 |

## Hoch (P1)

1. **DA_VOICE kann die Sprachdaten der falschen Spur überschreiben.** Rendern und Aufnahme-Import schreiben die Voice-Bank nach Abschluss einer asynchronen Operation zurück. Der Dialog lässt sich vorher schließen. Wechselt der Nutzer anschließend den Track, ermittelt `changePatch` das Ziel beim Zurückschreiben über den dann ausgewählten Track. Den Zieltrack beim Start festhalten und das Ergebnis verwerfen, wenn Projekt oder Ausgangsdaten inzwischen gewechselt haben. [Rendern](src/VoiceEditor.tsx#L165) · [Aufnahme-Import](src/VoiceEditor.tsx#L217) · [Trackauswahl beim Schreiben](src/App.tsx#L356).
2. **DA_VOICE verliert Aufnahmen ab der 33. Phrase beim Laden.** Der Aufnahme-Import hängt eine Phrase auch an eine volle Voice-Bank an. Beim Laden behält der Sanitizer nur die ersten 32 Phrasen, sodass weitere Aufnahmen und ihre Slices entfallen. Das Limit vor dem Anlegen durchsetzen und eine Meldung anzeigen. [Aufnahme-Import](src/VoiceEditor.tsx#L217) · [Ladegrenze](src/voice-model.ts#L238).
3. **Der WAV-Export kann ein aktives Send-Plugin auslassen.** Die abgewartete Vorbereitung umfasst Track-Plugins und Master-Resonator. Die IDs der Send-Plugins fehlen. Send 1 und 2 stoßen das Laden nebenläufig an. Der Offline-Master reagiert auf die spätere Fertigmeldung nicht. Ist das Modul beim letzten Master-Update noch nicht geladen, bleibt sein Return stumm. Die Send-Plugins vor dem Rendern gemeinsam mit den übrigen Worklets abwarten. [Vorbereitung](src/audio.ts#L1243) · [Send-Routing](src/master-sends.ts#L72) · [Master-Update bei Ladeabschluss](src/master-audio.ts#L210).

## Mittel (P2)

1. **Der Ausklang serieller Track-Plugins kann abgeschnitten werden.** Die Slots liegen hintereinander. Die Exportplanung nimmt für alle Track-Plugins nur die längste einzelne Ausklingzeit. Ein Hall hinter einem Delay kann aber erst nach dessen letztem Echo ausklingen. Die Ausklingzeiten entlang der seriellen Kette berücksichtigen. [Track-Rack](src/worklet-rack.ts#L157) · [Exportreserve](src/audio.ts#L3538).
2. **Der WAV-Export kann den Ausklang von Send 2 unterschätzen.** Die Berechnung erkennt Send 1 → 2 nur bei positiver Ausklingzeit von Send 1. Eine Sättigung kann Send 2 trotz berechneter Ausklingzeit null speisen. Ohne direkten Track-Send zu Send 2 entfällt dann beispielsweise die Hallreserve. Den aktiven Signalweg separat von der Dauer ermitteln. [Rückweg vor dem Return](src/master-audio.ts#L317) · [Exportreserve](src/audio.ts#L3697).
3. **DA_VOICE kann im WAV mitten in einer Phrase enden.** Die Längenplanung setzt den Zähler für Take- und Slice-Gruppen stets auf null und löst Zufallsauswahlen separat aus. Beim Rendern zählt die Engine weiter und kann für die letzte Note längeres Material wählen. Planung und Rendering auf dieselbe Auswahl stützen oder für die längste mögliche Auswahl reservieren. [Längenplanung](src/audio.ts#L3663) · [Wiedergabeauswahl](src/audio.ts#L1127).
4. **Schnelle Bypass-Locks können einen Track-Plugin-Pfad stummschalten.** Beim Schließen wird ein fester Nullwert 40 ms später geplant. Öffnet ein späterer Lock den Pfad innerhalb dieses Fensters wieder, bleibt der Nullwert geplant. Der Cache führt den Zustand bereits als offen und überspringt weitere Updates auf denselben Wert. Den ausstehenden Nullwert beim Wiederöffnen aus der Automation entfernen. [Plugin-Pegelautomation](src/plugin-slot.ts#L152).
5. **Master-Plugin-Wechsel hinterlassen Audioverbindungen.** Beim Freigeben trennt `PluginRunner` die Ausgänge des Feed- und Return-Knotens. Die Verbindung vom dauerhaften Eingang zum Feed bleibt bestehen und kann sich bei wiederholten Wechseln ansammeln. Auch diese Kante beim Freigeben gezielt trennen. [Erzeugung und Freigabe](src/master-plugin.ts#L64).
6. **Fehlende Send-Parameter übernehmen den vorherigen Klang.** Bleibt bei einem Projektwechsel oder Undo dasselbe Plugin aktiv, überspringt die laufende Instanz Parameter ohne gespeicherten Wert. Die Oberfläche zeigt dafür bereits den Manifest-Default. Fehlende Werte beim Zustandswechsel auch am AudioParam auf den Default setzen. [Parameteranwendung](src/master-plugin.ts#L38) · [Send-Oberfläche](src/MasterFX.tsx#L134).
7. **Die Piano-Einzelwiedergabe kann bei Mono-Akkorden einen anderen Ton spielen.** Haupttransport und WAV verwenden die Mono-Auswahl aus der gemeinsamen Sequenzlogik. Die Einzelwiedergabe schickt alle passenden Noten an die Engine. Bei einem aus Steps übernommenen Mono-Akkord kann so der letzte Akkordton Note 1 verdrängen. Dieselbe Auswahl vor dem Einplanen der Noten anwenden. [Einzelwiedergabe](src/track-playback.ts#L201) · [Gemeinsame Sequenzlogik](src/sequence.ts#L228).
8. **Alte unendliche Steps ändern bei der Migration ihren Retrig-Rhythmus.** Früher lagen die Ratchets innerhalb des Steps und der letzte hielt bis zum nächsten Trig. Die Migration speichert nur eine Rate. Der neue Algorithmus wiederholt bei unendlichen Steps über den gesamten Abstand zum nächsten Trig. Aus vier Anschlägen in einem Step können bei vier Steps Abstand 16 werden. Die alte feste Zahl der Anschläge samt anschließendem Halten bei der Migration erhalten. [Migration](src/model.ts#L2103) · [Aktuelle Retrig-Berechnung](src/sequence.ts#L51) · [Frühere Berechnung](https://github.com/hanshaller1/synthi/blob/ba153fadea25e5635a7c9351f8fa54b88d58f197/src/sequence.ts).
9. **MIDI-Noten können nach einem Eingangswechsel hängen bleiben.** Geräte- und Kanalwechsel schalten den Eingangsfilter sofort um. Ein nachfolgendes Note-off oder das Lösen des Sustain-Pedals am alten Eingang kann dadurch herausgefiltert werden. Die betroffenen Noten und den Sustain-Zustand vor dem Filterwechsel auflösen. [MIDI-Filter](src/midi.ts#L49) · [Eingangswahl](src/App.tsx#L2389).
10. **Der Export sucht in dichten Patterns wiederholt durch die Nachbarhistorie.** Der Offline-Renderer wertet eine Spur vollständig vor der nächsten aus. Für jeden Trig läuft die Bedingungsabfrage vom Ende der bereits vollständigen Nachbarhistorie zurück. Das erzeugt bei vielen Chance- oder Bedingungsereignissen quadratischen Aufwand. Eine binäre Suche oder ein fortlaufender Index reicht für die zeitlich sortierte Historie. [Historienabfrage](src/sequence.ts#L189) · [Reihenfolge der Spuren](src/audio.ts#L3571).

## Niedrig (P3)

1. **DA_VOICE markiert aktuelle Takes nach dem Laden als veraltet.** Der gespeicherte Vergleichswert wird auf 400 Zeichen gekürzt, obwohl er Phrasentext, Stimme und Lexikon serialisiert. Bei längeren gültigen Werten schlägt der Vergleich nach dem Laden fehl. Die Signatur vollständig erhalten oder einen festen Hash speichern. [Ladegrenze](src/voice-model.ts#L213) · [Signaturbildung](src/voice-synth.ts#L64).
2. **Abgebrochenes Ziehen kann ein Plugin-Fenster weiter verschieben.** Der Drag-Zustand wird nur bei `pointerup` gelöscht. Beendet der Browser die Geste mit `pointercancel` oder geht der Pointer-Capture verloren, kann die nächste Zeigerbewegung das Fenster ohne gedrückte Taste verschieben. Den Zustand auch beim Abbruch und beim Verlust des Captures zurücksetzen. [Fenstergeste](src/PluginWindow.tsx#L35).

## Verifikation und Grenzen

- Der lokale Git-Abruf scheiterte am Schreibzugriff auf `.git/FETCH_HEAD`. Der direkte GitHub-Vergleich bestätigte, dass der geprüfte lokale Commit dem Remote-`main` entspricht.
- TypeScript mit `--noEmit` und der Vite-Produktionsbuild im Speicher waren erfolgreich. Die daraus erzeugte Einzeldatei stimmt bytegenau mit `index.html`, `docs/index.html` und `release/PHASE.html` überein. Vite meldete zwei Warnungen zu den WASM-Pfaden von eSpeak und ONNX Runtime. `git diff --check` war sauber.
- Die Befunde sind statisch hergeleitet und offen. Der Review hat keinen Anwendungs- oder Veröffentlichungscode geändert. Gemäß Projektvorgabe wurden keine Tests ausgeführt. Hörprüfung, gerenderter WAV-Inhalt und Hardware-MIDI sind unbestätigt.
- Referenzen zur Web-Audio-Semantik. [Worklet.addModule](https://developer.mozilla.org/en-US/docs/Web/API/Worklet/addModule) · [AudioParam](https://developer.mozilla.org/en-US/docs/Web/API/AudioParam).

---

# Effekte nach dem Ausschalten weiter hörbar vom 02.12.2026

Basis: GitHub-`main`, Commit `3d15ead`. Meldung: Nach dem Deaktivieren von Effekten waren sie weiter zu hören. Geprüft wurden Track-FX (Legacy und Worklet, Insert und gemeinsamer Send) und Master-FX.

## Ursachen und Korrekturen

- **Worklet-FX (fxVersion 2) liefen nach dem Ausschalten weiter (Hauptursache):** Waren alle Effekte eines Tracks aus, wechselte die Effektkette auf den nativen Pfad, ohne das Worklet-Rack zu benachrichtigen. Dessen Sends in den gemeinsamen Hall/Delay umgehen die ausgeblendete Rack-Ausgabe, deshalb blieb der Effekt in voller Stärke hörbar, auch für neue Noten. Das Rack schaltet jetzt beim Wechsel alle Stufen auf Bypass und schließt seine Sends.
- **Sequencer-Vorausplanung schaltete Effekte wieder ein:** Bei laufendem Transport sind Schritte etwa 120 ms im Voraus mit dem damaligen Patch geplant. Ein Live-Ausschalten ersetzt jetzt zuvor geplante Werte (Worklet-Parameter, Rack-Umschaltung, Bypass), und Parameter-Locks werden erst beim Übergeben des Schritts auf den aktuellen Patch angewendet. Unveränderte Werte lassen geplante Locks bestehen.
- **Fahnen gemeinsamer Instanzen:** Ein Insert endet beim Ausschalten sofort; ein gemeinsamer Send ließ die Fahne ausklingen, ebenso nach Stummschalten oder Solo eines anderen Tracks. Jetzt wird die Instanz stummgeschaltet oder, wenn andere Tracks weiter hineinsenden, für diese durch eine leere Instanz mit gleichen Einstellungen ersetzt. Liegt zu diesem Zeitpunkt noch Signal eines anderen Tracks in der Instanz (konservativ berechnet aus Stimmenende und Fahnen der vorherigen Effekte), bleibt sie unangetastet, damit dessen Klang nicht abgeschnitten wird; nur dann klingt die eigene Fahne aus.
- **Master-FX:** Ausschalten einzelner Effekte und des ganzen Master-FX wirkt sofort, auch während einer Fahne. Kein Fehler gefunden.
- Nebenbei: Freigegebene Sends wurden nicht vom Mute-Knoten getrennt (kleines Knotenleck bei langem Betrieb).

## Verifikation

Echtzeit-`AudioContext` in Chromium (Spitzenpegel am Master nach dem Ausschalten, jeweils während der Fahne und für spätere Noten): Track-Hall/Delay Legacy und Worklet, Insert und Send, Master-Hall/-Delay/alles aus: 0. Ausschalten während geplanter Sequencer-Schritte: 0. Zwei Tracks auf einer Instanz: der andere Track behält seinen Effekt, beide aus ergibt 0; Stummschalten, während ein zweiter, stiller Track dieselbe Instanz nutzt: vorher 0,0252, jetzt nur noch die 15-ms-Abblende des Mutes; hält der andere Track eine Note, bleibt seine Instanz unverändert. Alle Instanzen und ersetzten Instanzen werden wieder freigegeben. Offline-Vergleich gegen `9f27700` unverändert (−87 bis −142 dB). TypeScript-Build und `npm run build:pages`. Keine Testdateien oder Test-Abhängigkeiten; eine Hörprüfung war in der Cloud-Umgebung ohne Audioausgabe nicht möglich.

---

# Audio-Last: Knistern und Aussetzer vom 01.12.2026

Basis: GitHub-`main`, Commit `9f27700` (Audio-Fix aus `fix/audio-dropouts`, per Fast-Forward übernommen). Ziel: Der Audio-Thread soll auch bei vielen Stimmen und Effekten seine Frist halten. Klang und Bedienung bleiben erhalten; bewusste Abweichungen sind unten genannt.

## Umsetzung

- **Benchmark (Punkt 10):** `npm run benchmark:render` rendert neun Szenarien offline in Chromium mit echten Web-Audio-Knoten und Worklets und misst den Echtzeit-Faktor. Mit `--save`/`--compare` lassen sich Stände vergleichen. Playwright wird nur genutzt, wenn es vorhanden ist; keine neue Abhängigkeit.
- **Effekte bei Bedarf (2):** Legacy-Stufen entstehen beim Einschalten und werden nach dem Ausschalten abgebaut (vorher waren alle vier Stufen auf jedem Bus und im Master dauerhaft verkabelt, rund 80 % der Leerlauf-Last). Eingeschaltete Stufen mit Mix 0 rechnen weiter wie bisher. Worklet-Effekte kopieren bei Bypass blockweise und ruhen bei stillem Eingang, sobald ihr Inhalt unter −120 dB liegt. Der Master-Drive läuft nur, wenn er aktiv ist. Ohne FX-Routen entsteht kein FX-Modulator samt Track-Clock.
- **Gemeinsamer Hall/Delay (3):** Legacy- und Worklet-Hall bzw. -Delay laufen als Send in einer gemeinsamen Instanz pro identischer Einstellung, wenn das gleichwertig ist (letzte eingeschaltete Stufe, mittiger Bus, linearer Algorithmus, keine FX-Modulation, keine Locks auf Effekt, Effekt-Schalter oder v1-Panning). Wechsel zwischen Insert und Send erhalten jede Fahne. Impulsantworten enden unter −80 dB; ihre Normalisierung wird vorab nach dem Web-Audio-Verfahren aus der vollen Länge berechnet.
- **Stimmenlimit (4):** 8 pro Track, 24 insgesamt (vorher 32). Gestohlen wird zuerst die am längsten ausklingende, dann die älteste gehaltene Stimme.
- **LFO-Clocks bei Bedarf (6):** Die gemeinsame Phase läuft auf der CPU-Zeitleiste weiter; das Clock-Worklet entsteht nur für Stimmen, Worklet-FX-Modulation oder die geöffnete Anzeige und übernimmt exakt deren Zustand. Vorher liefen zwölf Clock-Worklets dauerhaft (rund 84 % der verbleibenden Leerlauf-Last).
- **Modulation (1):** Der Kernel wertet nur geroutete Generatoren und nur modulierte FX-Varianten aus; der Prozessor springt zwischen Ereignissen und 16-Sample-Raster und schreibt Ausgaben blockweise. Matrix-v1-Sinus/Dreieck-LFOs laufen nativ: FREE über die Track-Clock und einen geteilten WaveShaper (ein Worklet pro Track für alle Stimmen), TRIG als Oszillator. Bei Live-Änderungen, die das nicht abdeckt, wechselt die Stimme zum Steuer-Worklet.
- **Schlankere Stimmen (5):** Filter-Steuerquellen nur bei Bedarf (nativer Tiefpass 3 statt 13, Para-Stimme und ungenutzter Bus-Para-Filter 0). Wellenformen und Drive-Kurven werden wiederverwendet; Wavetable-/Additive-Anschläge brauchen etwa halb so viel Haupt-Thread-Zeit.
- **Paraphonie (7):** Para-Stimmen fassen ihren eigenen Durchgangsfilter nicht mehr an. Den gemeinsamen Filter moduliert nur die Prioritätsstimme (Gates sample-genau geplant). Vorher addierte jede gehaltene Note ihre Modulation, und im WAV-Export wirkten beendete Noten weiter.
- **Latenz (8):** Einstellungen → Latenz *Niedrig/Ausgewogen/Stabil* (`interactive/balanced/playback`), lokal gespeichert; der Wechsel startet die Audio-Engine neu (Klick = Benutzerinteraktion).
- **Anzeigen (9):** Telemetrie und Overlays 15 statt 30 pro Sekunde; Track-Meter-Analyser nur bei sichtbarem Instrument Rack.

## Messung

`npm run benchmark:render`, Chromium 158 headless, langsame Sandbox, Median aus drei Durchläufen. Echtzeit-Faktor: ≥ 1 hält mit, höher ist besser.

| Szenario | 9f27700 | neu |
|---|---|---|
| Demo, Leerlauf | 0,84 | 32,5 |
| Track 1 Poly, 8 gehaltene Stimmen | 0,66 | 4,34 |
| Track 1 Para, 8 gehaltene Stimmen | 0,66 | 5,11 |
| Tracks 1–8, je 1 gehaltene Stimme | 0,64 | 2,26 |
| Alle Tracks Hall+Delay (v1), 8 Stimmen | 0,65 | 2,44 |
| Track 1 Matrix v2 (LFO-Worklet), 8 Stimmen | 0,53 | 1,45 |
| Alle Tracks Worklet-FX Hall+Delay, 8 Stimmen | 0,13 | 0,77 |
| 6 Tracks spielen, je Worklet-Hall | 0,25 | 1,10 |
| WAV-Export Demo, 4 Takte | 0,25 | 1,36 |

## Klanggleichheit

Offline-Renderings von `9f27700` und neuem Stand mit festem Zufalls-Seed, Differenz relativ zum Signal:

- Ohne Modulation alle zwölf Demo-Engines −114 bis −148 dB, Demo-WAV-Export −125 dB, Lock-Projekt mit altem Stimmenlimit −124 dB (Rauschboden ca. −140 dB).
- Hall/Delay als Send und als Insert, Legacy und Worklet −105 bis −142 dB; Room −87 dB durch das Kürzen unter −80 dB. Master-Hall −110 dB; das Master-Delay ist schon im Original nicht deterministisch (−20,5 dB zwischen zwei Original-Renderings), der neue Stand liegt auf diesem Boden.
- Bewusste Unterschiede: Para-Akkorde modulieren den Filter nur noch einfach (Original = vierfache Tiefe bei vier Noten, Rest −50 dB). Das Stimmenlimit ersetzt bei dichten Sechzehnteln mit langen Releases ausklingende Stimmen (Lock-Export −65 dB). Native LFOs ohne die 3-ms-Glättung des Kernels: gegen `9f27700` −33 bis −105 dB, gegen die ungeglättete Referenz −97 bis −144 dB (reine Verzögerung bei stetigen Formen). Live-Änderungen am Hall-/Delay-Mix eines Sends wirken auf neues Signal. (Das Ausklingen nach Stummschalten ist seit dem 02.12.2026 behoben, siehe oben.)
- Nebenbei behoben: Offline wurde bei einem gelockten Wechsel des Legacy-Effektalgorithmus der alte Graph vor der Überblendung entfernt; live wurde er 80 ms nach dem Planen statt nach der Überblendung abgebaut.

## Nicht umgesetzt

- **Ein Worklet pro Track für alle übrigen Stimmen-Modulationen:** Acht leere Worklet-Knoten kosten zusammen rund 35 ms pro 5 s (0,7 % Echtzeit); die Last liegt in der Kernel-Rechnung und in der sample-genauen Biquad-Berechnung modulierter Filter. Der Umbau hätte keinen messbaren Gewinn gebracht. Einfache FREE-LFOs nutzen bereits das gemeinsame Track-Worklet.
- **Stimmen-Pool für ganze Stimmen:** Web-Audio-Quellen lassen sich nicht neu starten, und jede Engine baut einen anderen Graph. Wiederverwendet werden stattdessen Wellenformen, Kurven und Steuerquellen.
- **Filter-Parameter auf k-rate** würde schnelle Filterhüllkurven hörbar treppen lassen; das Drive-Oversampling bleibt aus Klanggründen.

## Verifikation

TypeScript-/Produktionsbuild und `npm run build:pages`; Benchmark wie oben; Offline-Vergleiche gegen `9f27700`; Echtzeit-Durchlauf in Chromium mit `AudioContext`: Effekt-Auf-/Abbau, gemeinsame Instanzen, Clock-Freigabe, Para-Live-Bearbeitung, Sequencer mit Locks und Latenz-Umschaltung in der Oberfläche ohne Konsolenfehler. Es wurden keine Testdateien oder Test-Abhängigkeiten angelegt. Eine Hörprüfung mit Kopfhörern war in der Cloud-Umgebung ohne Audioausgabe nicht möglich.

---

# Filter-Envelope, Grain-Lebensdauer und verbindliche Reglerbindung vom 25.10.2026

Basis: ausschließlich GitHub-`main`, Commit `5a6a461`; sauberer Checkout vor Beginn. Bestehende Bedienung, Panelgrößen und Smartphone-Darstellung bleiben erhalten. Keine Tests, Testdateien, Test-Abhängigkeiten, Hörprüfungen, Browserprüfungen oder Benchmarks.

- **Interne Filter-ADSR:** Cutoff verwendet die tatsächliche Filterfrequenz anstelle eines reinen Matrixwerts. Ein passiver Mess-Worklet liest bei nativen Biquads die identischen Frequenz-/Detune-Kontrollsignale, einschließlich zeitgeplanter ADSR und aller Matrixeingänge. Er verwendet die Grenzen der tatsächlich angelegten AudioParams und das Nyquist-Limit. Comb/Advanced melden ihre bereits berechneten DSP-Frequenzen; die Anzeige rekonstruiert keine zeitliche Hüllkurve. Env Depth und Velocity sind dadurch auch ohne explizite Matrixroute enthalten. Die statischen Bereichsgrenzen stammen aus denselben Envelope-Pegeln wie die Engine, bei klingenden Stimmen mit deren ursprünglicher Velocity-Skalierung. Komplexe Matrixbereiche bleiben ausdrücklich theoretisch.
- **Gemeinsame und wechselnde Filter:** Paraphonie zeigt ausschließlich den hörbaren gemeinsamen Track-Filter, Stereo-Comb die linke und rechte Frequenz. Bei Topologiewechseln bleiben noch hörbare Zweige getrennt erkennbar. Veraltete und vor dem Anschlag gemeldete Frequenzen werden verworfen; fehlen aktuelle Messdaten, erscheint nur der Bereich. Frequenzen außerhalb der 20-Hz-bis-20-kHz-Reglerskala bleiben im Tooltip unverändert und werden am Skalenrand dargestellt. Die passiven Messknoten sind nur am beobachteten Track aktiv und werden beim Abmelden bzw. Dispose freigegeben. Offline wird keine Anzeige-Telemetrie angelegt oder verschickt. Die Audio-Berechnung bleibt unverändert.
- **Granular:** Jeder tatsächlich geplante BufferSource erhält eigene Start-/Endzeit und die beim Planen verwendeten modulierten Kontrollwerte. Alle gleichzeitig aktiven Grains werden berücksichtigt; noch nicht gestartete oder beendete Quellen erscheinen nicht als aktuelle Werte. `onended`, Stimmenende und Dispose entfernen Einträge. Es gibt keinen Rückgriff auf den letzten Grain-/Anschlagwert oder kontinuierliche Worklet-Werte für Grain-Parameter. Freeze übernimmt die Kontrollwerte des tatsächlich wiederverwendeten Plans; neu ausgewertete Taktparameter werden gesondert übernommen, übersprungene Sync-/Scan-Parameter entfernt. Die Erfassung bleibt während der Lebensdauer der Grains erhalten, sodass das spätere Öffnen der Anzeige bereits klingende Grains berücksichtigt. Tooltip/Badge unterscheiden Grain-Anzahl von eindeutigen Stimmen.
- **Verbindliche Parameter-IDs:** Die zentrale Props-Union verlangt für jeden modulierbaren `Knob` und `Slider` eine `Param`-ID. Eine Laufzeitprüfung weist unbekannte IDs sowie fehlende oder widersprüchliche Bindungen ab. Registry-Grenzen/Kennlinie/Resetwert dienen als Standard; explizite vorhandene UI-Angaben bleiben bestehen. `modulation={false}` ist ausschließlich für tatsächlich nicht über die Track-Matrix modulierbare globale Regler zulässig und bei Master-FX ausdrücklich gesetzt. `AGENTS.md` dokumentiert diese Regel für Erweiterungen. Der Grain-Planer verwendet eine typisierte zentrale Kontrollliste, die auch die Lebensdauer-Klassifizierung in der Parameter-Registry speist.

Verifikation: statische Durchsicht der Kontrollsignal-Verbindungen, Grain-Lebensdauer und Ressourcenfreigabe; TypeScript-/Produktionsbuild einschließlich aller drei Pages-/Portable-Veröffentlichungsdateien mit `npm run build:pages`; syntaktische Kompilierung aller zehn eingebetteten Worklet-Quelltexte nach Minifizierung, ohne Prozessor-/DSP-Ausführung; `git diff --check`. Die bestehende Bundlegrößenwarnung bleibt bestehen. Browserdarstellung, Klang und Audio-CPU-Last wurden entsprechend der Vorgabe nicht praktisch geprüft.

---

# Modulationsanzeigen für Knobs und Slider vom 25.10.2026

Basis: ausschließlich GitHub-`main`, Commit `37bc85f`; sauberer Checkout vor Beginn. Keine Tests, Testdateien, Test-Abhängigkeiten, Hörprüfungen, Browserprüfungen oder Benchmarks. Keine Smartphone-Anpassungen.

- **Zentrale Komponenten:** Ein eigener äußerer Bogen ergänzt den bisherigen Knob-Ring; die zentrale `Slider`-Komponente zeichnet Bereich und Live-Marker auf die vorhandene Spur. Basiszeiger/-Thumb, Zahlenwert, Reset, Drag, Tastatur, MIDI Learn und bestehende Abmessungen bleiben erhalten. Noise, Glide, Filter-Envelope-Tiefe und die Slider sämtlicher Parameter-Locks verwenden diese Komponente. Globale Master-/Swing- und Sequencer-Ausdrucksregler sind keine Matrixziele und erhalten keine vorgetäuschte Track-Modulation.
- **Gemeinsame Datenquelle:** Kontinuierliche Stimmenwerte und ihre Basen stammen aus dem Kontroll-Worklet, FX-Werte aus den tatsächlichen, geglätteten FX-Prozessoren. Native Legacy-Verbindungen werden bei beobachtetem Track mit einem stillen AudioWorklet an den vorhandenen summierten Kontrollsignalen abgetastet; begrenzte Kontrollsignale werden vor ihrem Subtraktions-Bias gemessen. Dadurch werden Hüllkurven auf der Oberfläche nicht nachgebaut. Strukturelle Anschlagwerte und tatsächlich geplante Grain-Parameter werden direkt beim ursprünglichen Engine-Ereignis erfasst, mit Audio-Zeitstempel. Zukünftige Grains erzeugen keine vorauseilenden Marker.
- **Mehrere Stimmen:** Die Engine liefert alle noch aktiven Stimmen einschließlich Release, mit ID, Note und eigenem Basis-/Lock-Zustand. Live-Spanne und Stimmenzahl berücksichtigen alle gemeldeten Werte. Bis zu 32 Einzelmarker werden dargestellt, bei mehr Stimmen repräsentativ ausgewählt; Tooltip und Live-Spanne machen die Zusammenfassung ausdrücklich kenntlich. Track-FX und Track-Clock erhalten eigene Scope-Bezeichnungen. Der vorherige Fallback auf einen beliebigen FX-Wert für einen Stimmenregler entfällt.
- **Bereiche und Quellen:** Mehrere Routen werden wie bisher gemeinsam, bipolar und nach Kennlinie/Parametergrenze berücksichtigt. `MOD_SOURCES` beschreibt Quellbereiche und Generator-Abhängigkeiten an zentraler Stelle; neue Quellen benötigen keine eigene Reglerlogik. Fehlende Quellmetadaten ergeben einen konservativen vollen Parameterbereich. Das Ergebnis bleibt als theoretischer Bereich bezeichnet, weil Phasenkorrelationen und bedingte FX-Routen keine gleichzeitig erreichbaren Extrema garantieren. DSP-Basen einschließlich gelockter LFO-Tiefe/Polarität und Macros ergänzen die Vorschau. Duplizierte Routen bleiben im Tooltip durch ihre Routennummer unterscheidbar.
- **Skalierung und Locks:** Basisbedienung und Overlay verwenden dieselben Funktionen für lineare, logarithmische und Potenzkennlinien. Der Lock-Editor kann seinen vollständig gelockten Patch als Vorschau-Scope setzen; Live-Punkte behalten die tatsächlich laufenden Stimmenbasen. Presets, Import und Projektformat benötigen keine Migration. Veraltete bzw. vor dem Stimmenstart gemeldete Daten werden verworfen. Inaktive FX-Varianten erhalten keinen Marker eines anderen Algorithmus. Ohne aktuelle Telemetrie wird kein bewegter Marker aus LFO-Nachbildungen oder dem Basiswert erzeugt.
- **Entkopplung und Ressourcen:** Ein zentraler Store aktualisiert die Overlays imperativ mit maximal 30 FPS; nur der kleine FX-Status-/Vorschaubereich abonniert React-Snapshots. Ein gemeinsamer IntersectionObserver meldet nicht sichtbare Overlays ab. Browser-Tab-Wechsel, Track-Wechsel, Unmount und Engine-Dispose beenden die jeweiligen Abonnements, Messknoten und Anzeige-Nachrichten. Nur der beobachtete Track liefert volle Anzeige-Telemetrie. Die kleinen internen Delta-Rückmeldungen, die der FX-Graph zum Wiederverwenden von Ausgängen benötigt, bleiben unabhängig von der Oberfläche; Offline-Prozessoren versenden auch diese nicht.

Verifikation: statische Durchsicht der Datenwege und Kontrollsignal-Verbindungen, TypeScript-/Produktionsbuild mit `npm run build:pages`, syntaktische Kompilierung der eingebetteten Worklets nach Minifizierung ohne Prozessor-/DSP-Ausführung und `git diff --check`. Die drei Veröffentlichungsdateien werden neu erzeugt. Die bestehende Bundlegrößenwarnung bleibt bestehen. Praktische Audio-Last, Browserdarstellung und hörbare Übereinstimmung wurden entsprechend der Vorgabe nicht gemessen.

---

# Swing-Änderungen während der Piano-Track-Wiedergabe vom 25.10.2026

Basis: GitHub-`main`, Commit `bdbaaca`; sauberer Checkout vor Beginn. Ausschließlich die unabhängige Piano-Track-Wiedergabe wurde angepasst; bestehende Bedienung und Smartphone-Darstellung bleiben erhalten.

- Swing-Änderungen verwenden einen eigenen Pfad zum Neuplanen ausstehender Trigger. `onSilence()`, `panic()`, `restore()` und `rebase()` werden dabei nicht aufgerufen. Klingende Stimmen, geplante Gates/Releases, MIDI-Note-Offs, laufende Aufnahmen und der Abspielkopf bleiben erhalten.
- Der Wechsel erfolgt an der nächsten gemeinsamen Paargrenze der bisherigen und neuen Swing-Auflösung hinter dem 120-ms-Vorlauf. Bereits übergebene Audio-/MIDI-Ereignisse werden nicht storniert. Die abschnittsweise Zeitabbildung bleibt an den Übergängen monoton, auch bei 100 % und beim Wechsel zwischen 1/8 und 1/16. Wiederholtes Regeln ersetzt noch nicht wirksame spätere Einstellungen entsprechend ihrer Grenze.
- Neuplanung behält die ausgelösten Ereignis-IDs und Wahrscheinlichkeitsentscheidungen jedes Loop-Durchlaufs. Sie umfasst aktuelle und bereits vorbereitete folgende Segmente. Veraltete Swing-Abschnitte werden entfernt, sobald auch überlappende Noten an Bereichsanfängen sie nicht mehr benötigen; Pause/Stop räumen den Zustand auf.
- Bereichs-/Tempoänderungen und die Wiederaufnahme nach einer verspäteten Scheduler-Ausführung behalten ihren bestehenden Neustartpfad. Der Haupttransport und WAV-Export werden durch diese Korrektur nicht geändert.

Statische Durchsicht von Vorlauf, Loop-Grenzen, schnellen Swing-/Auflösungsänderungen, MIDI-Weitergabe und Ressourcenfreigabe. Produktionsbuild einschließlich Pages-/Portable-Dateien mit `npm run build:pages` und `git diff --check`. Keine Tests, Hörprüfungen, Browserprüfungen oder Benchmarks angelegt oder ausgeführt; hörbare Übergänge wurden nicht praktisch gemessen.

---

# LFO-Phasen, Random-Trigger und Swing 0–100 % vom 25.10.2026

Basis: ausschließlich GitHub-`main`, Commit `2ec66e1`; sauberer Checkout vor Beginn. Keine Tests, Testdateien, Test-Abhängigkeiten, Hörprüfungen, Browserprüfungen oder Benchmarks. Keine Smartphone-Anpassungen.

## Korrekturen

- **P1 / integrierte LFO-Phase:** `LfoPhase` schließt bei einem Ratewechsel zunächst das bisherige Segment mit der bisherigen Rate ab. Der neue gemeinsame `modulation-kernel.ts` wird unmittelbar auf der CPU ausgeführt und in das AudioWorklet eingebettet. Derselbe Kern berechnet Generator-Abhängigkeiten, Tempo-Sync, Trigger, HOLD-Abtastung, ONE-/HALF-Ende und Fades. CPU-Snapshots beziehen den Sieben-Kanal-Phasenbus mit derselben Float32-Quantisierung wie die Stimmen im Worklet. Die frühere separate Basisraten-Timeline und die Laufzeit-mal-Rate-Abtastung im Audio-Pfad entfallen. `lfoPreviewValue` ist ausdrücklich nur die statische Editor-Vorschau.
- **Ereignisse und Ressourcen:** Tempo, Rate-/Patch-Änderungen, Expression, Note-On, Legato-Trigger, Retune, Release und Panic verwenden zeitgestempelte Ereignisse auf demselben Sample-Raster. CPU-Vorhersagen werden ab dem frühesten geänderten Ereignis neu berechnet; unveränderte Abschnitte verwenden Checkpoints und einen begrenzten Phasen-Cache. Realtime-Historien werden mit acht Sekunden Rückblick verdichtet, solange keine abhängige Stimme ältere Daten benötigt. Unmodulierte Abschnitte werden analytisch übersprungen; sampleweise Rückrechnung bleibt bei komplexer Generator-Modulation erforderlich. Konfigurationen enthalten nur benötigte Werte. Temporäre Anschlag-Planer, Grain-Timer und Clock-Verbindungen werden freigegeben.
- **Grains und WAV:** Auch Sequencer-Noten erhalten im Live-Betrieb kurze Grain-Planungsfenster statt einer vollständigen Vorausplanung langer Gates. Geplante Releases begrenzen diese Fenster, ohne den Timer vorzeitig beim Einplanen des Releases zu stoppen. Offline werden erst alle Noten-/Clock-/Release-Ereignisse angelegt und danach Grains erzeugt; so sehen ältere Stimmen auch die späteren, durch Noten modulierten Track-Phasen. Zukünftige Grain-Pitch-Verbindungen werden schon beim Aufbau des Modulationsgraphs berücksichtigt. Die Tail-Reservierung tastet Anschlagparameter ebenfalls mit dem gemeinsamen Kontroll-Kern ab.
- **P2 / RANDOM + TRIG:** Ein eigener Anschlagszähler je Track erzeugt neue Seeds für TRIG sowie ONE/HALF. Stimmen, Track-Clock und FX erhalten denselben Anschlags-Seed. Der optionale Patch-Parameter `randomRepeat` bietet NEW/REPEAT für Random und Smooth Random; Import ergänzt den Standard NEW. REPEAT verwendet eine feste Folge je Track/LFO. FREE und HOLD behalten die laufende Track-Folge; HOLD wird beim Abtasten nicht neu geseedet. Transport-/Exportstart setzt den Anschlagszähler zurück.
- **P1 / Swing 0–100 %:** Beide bestehenden Regler und alle Importgrenzen für globale, Pattern- und Piano-Backup-Werte unterstützen 0…1. GLOBAL/CUSTOM/OFF und 1/8-/1/16-Auflösung bleiben bestehen. Die gemeinsame Zeitabbildung hat die Steigungen `1 + Swing` und `1 − Swing`; selbst bei 100 % läuft sie nicht rückwärts. Sie verwendet vollständige Triggerpositionen einschließlich Microtiming und Ratchets. Bei identischen Audio-Samples entscheidet die ursprüngliche Position über die Notenreihenfolge; Grid-Konfigurationen stehen davor. Haupttransport, Piano-Track-Wiedergabe, Migration und Export teilen Abbildung und Sortierung. Speichern, Kopien, Undo/Redo und Import behalten die Werte bis 100 %.

## Build und Grenzen

TypeScript-/Produktionsbuild und Pages-/Portable-Generierung mit `npm run build:pages`; syntaktische Kompilierung des eingebetteten, minifizierten Worklet-Quelltexts ohne Prozessor-/DSP-Ausführung; `git diff --check`. Die drei Veröffentlichungsdateien werden aus dem Quellcode neu erzeugt. Die bestehende Bundlegrößenwarnung bleibt bestehen.

Die Umsetzung wurde statisch durchgesehen. Hörbare Übergänge, reale Audio-CPU-Last und praktische Live-/WAV-Übereinstimmung wurden entsprechend der Projektvorgabe nicht gemessen. Andere Zufalls-Klangquellen und bereits vor Transportstart manuell laufende FREE-Sessions sind weiterhin keine bitidentische Aufnahme eines späteren Exports.

---

# LFO-Modi und Track-Swing vom 25.10.2026

Basis: ausschließlich GitHub-`main`, Commit `74aa9e0`; sauberer Checkout vor Beginn. Die lokale Bearbeitung erfolgt auf Branch `main`. Keine Tests, Hörprüfungen, Browserprüfungen oder Benchmarks angelegt oder ausgeführt; keine Smartphone-Anpassungen.

## Abgleich und Umsetzung

- **Übernommen:** bestehende Hz-/Sync-Bedienung, Start Phase 0–360°, Fade-In-Feld, acht Wellenformen, Skew/Slew/Pulsbreite/Polarität, globaler Swing-Regler sowie die gemeinsame Step-/Piano-Sequenzfunktion. Die vorhandenen Module, Auswahlfelder und Regler werden weiterverwendet.
- **FREE:** Drei gemeinsame Phasen je Track kommen aus einem persistenten AudioWorklet, auch ohne gehaltene Stimmen. Ein diskreter Sieben-Kanal-Bus überträgt drei getrennte Fraction-/Cycle-Paare und das Clock-Alter an Stimmen und Track-FX. Dadurch verlieren neue polyphone Stimmen bei Tempo-/Rate-Änderungen nicht die gemeinsame Phase. Note-On setzt diese Phase nicht zurück. Ein expliziter Transportstart initialisiert den Zeitursprung aller Tracks; Offline-Export verwendet entsprechend Ursprung 0. Die Phasen- und Parameterereignisse werden auf derselben Audio-Zeitachse verarbeitet.
- **TRIG/HOLD:** TRIG startet pro Note-On neu, auch beim Wiederverwenden einer Mono-Legato-Stimme, ohne zusätzliche Amp-/Filter-Retrigger. Eine Rückkehr zu einer gehaltenen Mono-Note beim Note-Off löst keinen zusätzlichen LFO-Trigger aus. HOLD tastet bei Note-On die tatsächlich gewählte Wellenform an der laufenden Track-Phase inklusive Start Phase ab; es ersetzt sie nicht mehr durch einen zyklischen Random-Generator. Der Rohwert bleibt bis zum nächsten Note-On stehen, Depth/Polarität/Fades liegen danach.
- **ONE/HALF:** Ein vollständiger beziehungsweise halber integrierter Zyklus; danach bleibt die Quelle auf null. Das Zyklusende besitzt eine kubische Ausblendung von mindestens 5 ms. Ein längerer Fade-Out-Wert wird auf die Zyklusdauer begrenzt. Fade Out wirkt außerdem nach Note-Off; Fade In bleibt vorhanden. FREE-Fade-In/Delay beziehen sich auf die Track-Clock. Die übrige Parameter-Glättung bleibt bestehen; hörbare Artefaktfreiheit wurde nicht praktisch bestätigt.
- **Parameter und Anzeige:** Separater Retrigger-Schalter und sein reguläres Registry-Ziel entfallen. Die fünf Modi heißen FREE, TRIG, HOLD, ONE und HALF; bestehende numerische Modus-Indizes bleiben erhalten. LFO-Sync bietet musikalische Divisionen bis 4 Bars einschließlich punktierter und triolischer Werte innerhalb des Bereichs. Der freie Hz-Wert wird bei Sync weiterhin durch die Division ersetzt. Depth ist −100…+100 %. Vorschau, CPU-Snapshots und Worklet teilen Wellenform und Fade-Kennlinie; Modus, Start Phase, Note-Off, Fade In und Fade Out erscheinen in der Vorschau.
- **Migration:** `FREE + retrigger:true` und der alte `retrigger`-Modus werden TRIG. `lfoVersion:2` verhindert wiederholte Migration. Alte Retrigger-IDs in Presets, Step-/Piano-Locks, Routen und MIDI-Bindings werden auf den Modus abgebildet. Ein Migrationsmarker begrenzt bisherige Boolean-Modulation auf FREE/TRIG, bis die Modusauswahl manuell bearbeitet wird; bisher wirkungslose Zusatz-Bits bei ONE/HALF ändern diese Modi nicht. Alte MIDI-Retrigger-Bindings schalten weiterhin gezielt FREE/TRIG. Beträge alter Depth-Routen werden wegen des verdoppelten Wertebereichs halbiert. Die neue negative Depth kann bei starker Modulation unterhalb null nun invertieren; der frühere Null-Anschlag des ausschließlich positiven Bereichs ist nicht erhalten. Alte zu lange Sync-Divisionen werden auf 4 Bars begrenzt. Native Legacy-FX-Versionen bleiben erhalten; für alte LFO-Routen werden die bisherigen linearen Cutoff-/Amplitude-Modulationstiefen berücksichtigt.
- **Swing:** Der globale Wert bleibt bestehen und erhält 1/8-/1/16-Auflösung. Pro Track/Pattern werden GLOBAL, CUSTOM oder OFF sowie Custom-Wert und -Auflösung gespeichert. Alte Projekte starten mit GLOBAL und globalem 1/16-Raster. Kopien/Duplikate, Piano-Backups und Projektimport übernehmen die Felder. Eine gemeinsame Funktion verschiebt Trigger innerhalb fester Swing-Paare; Paargrenzen, BPM-/MIDI-Clock, Playhead, Pattern-Dauer und Gate-Längen werden nicht verschoben. Feinere Unterteilungen werden stetig abgebildet, damit Trigger allein durch Swing nicht ihre Reihenfolge tauschen. Das frühere von der Step-Auflösung abhängige Verhalten wird durch das gewählte musikalische Raster ersetzt.
- **Timing-Integration:** Haupttransport, Step-/Piano-Noten, Ratchets, unabhängige Piano-Track-Wiedergabe, Migration zum Step-Editor und WAV-Export verwenden dieselbe Swing-Funktion. Unabhängige Swing-Werte verändern nicht die nominalen Track-Cursor. Für LFO-Anschlag-/Grain-Snapshots gibt es eine gemeinsame Basisrate-/Tempo-Timeline; Offline-Rendering registriert zukünftige Clock-Parameter vor dem Planen von Stimmen. Diese damalige Basisraten-Näherung für komplexe laufende Matrix-Modulation wird durch den gemeinsamen Kontroll-Kern der oben beschriebenen Korrektur ersetzt. Die Generator-Uhren und ihre Eingangsverbindungen werden bei Dispose freigegeben; Offline-Kontexte verschicken weiterhin keine UI-Telemetrie.

## Verifikation und Grenzen

Statische Durchsicht der Modi, Registry, Migration, Ereignisreihenfolge, Phasen-Bus-Verbindungen, Note-On/Legato/Release-/Panic-Pfade, Swing-Zeitfunktion und des Offline-Pfads. TypeScript-/Produktionsbuild mit `npm run build:pages`; syntaktische Kompilierung des gebündelten/minifizierten Modulations-Worklet-Quelltexts mit esbuild ohne Prozessor-/DSP-Ausführung; `git diff --check`. Die drei Veröffentlichungsdateien werden neu erzeugt. Die bestehende Bundlegrößenwarnung bleibt bestehen. Keine Testdateien, Test-Abhängigkeiten oder Testausführung.

Klang, reale CPU-Last, Hardware-MIDI und praktische Live-/Export-Übereinstimmung wurden nicht gemessen. Zufalls-Klangquellen außerhalb der LFOs und eine vor Transportstart bereits manuell laufende FREE-Session sind keine bitidentische Aufzeichnung eines späteren WAV-Exports. Keine unbeteiligten Synthese-, FX-Algorithmus- oder Smartphone-Erweiterungen.

---

# Modulations-/FX-Korrekturen vom 25.10.2026

Basis: GitHub-`main`, Commit `9fcc85c`; sauberer Checkout vor Beginn. Die fünf gemeldeten Befunde wurden bearbeitet. Keine Tests, Hörprüfungen oder Benchmarks angelegt oder ausgeführt.

## Korrekturen

- **P1 / Smooth Random:** Die gemeinsame LFO-Funktion interpoliert im Smooth-Modus über eine vollständige Periode, auch bei Slew 0. Kubisches Smoothstep wird mit steigendem Slew in quintisches Smootherstep überführt. Beide besitzen stetige Werte und eine Ableitung von null an den Periodengrenzen; quintisch ist dort zusätzlich die zweite Ableitung null. Die Slew-Dauer von Random/Sample & Hold bleibt separat. Dieselbe Funktion wird in den AudioWorklet-Quelltext eingebettet und für die Vorschau und das Abtasten von Anschlagparametern verwendet.
- **P1 / Delay-Zeiten:** Die bestehende Speichergrenze wird explizit auf 16 Sekunden je Kanal/Tap vereinheitlicht. `FX_DELAY_LIMIT_SECONDS` ist die gemeinsame Quelle für Worklet-Puffer, DSP-Lesegrenzen, Vorschau, Optionsauswahl und Export-Tail-Reserve. Multi-tap war bisher nicht ausdrücklich auf dieselbe Zeit begrenzt und ist jetzt einbezogen. Bei 20 BPM sind 8 Beats (= 24 s) in der UI gesperrt; Ping-pong-Rechtszeit und Multi-tap-Spacing werden mitgeprüft. Importierte Werte und Überschreitungen durch Tempo/Modulation werden als Basiswerte erhalten und sichtbar mit angeforderter sowie begrenzter wirksamer Grundzeit ausgewiesen. Wow/Flutter bewegen die Lesezeit innerhalb dieser Grenze. Die Korrektur entscheidet sich damit für klar begrenzte Auswahlmöglichkeiten, nicht für zusätzliche große Delay-Puffer pro Track und Übergangsmodell.
- **P2 / FX-Vorschauen:** Der Bitcrusher zeigt ein 12-ms-Beispielsignal mit sampleratenabhängiger Sample-&-Hold-/Quantisierungs-Treppe; Jitter ist eine deterministische Illustration. Tone/Mix sind ausdrücklich nicht simuliert. Beim Wavefolder ist zusätzlich ein separater normierter Postfilter-Tiefpassgang sichtbar. Alle Grafiken besitzen eine sichtbare Beschriftung als schematische Vorschau; statische Kennlinien, nicht simulierte Verarbeitung und fehlende Live-Daten sind entsprechend benannt.
- **P2 / Wirksamer FX-Zustand:** Variantenauswahl, Power-Button und zugehörige Parameter bleiben Basis-Bedienelemente. Daneben zeigt ein eigenes DSP-Statusfeld die gemeldete effektive Variante, ON/BYPASS und einen eventuell laufenden Algorithmusübergang. Modul-Abdunklung und Grafik folgen diesem Zustand. Die Telemetrie liefert dafür auch den vorherigen Algorithmus und den Übergangsfortschritt. Ohne Effektprozessor-Telemetrie erscheint eine Basisansicht; unbestätigte Modulations-Sollwerte werden nicht als Effektprozessor-Zustand ausgegeben.
- **P2 / Reglerbereiche:** Der aktuelle Punkt bleibt an die Prozessor-Telemetrie gebunden. Eine gecachte Intervallrechnung berücksichtigt nun abhängige Macros, modulierte LFO-Tiefe/Polarität, diskrete Optionen und bedingte kanonische FX-Aliase einschließlich einer möglichen Nichtaktivierung. Basiswerte während geglätteter Aktivierung/Deaktivierung werden eingeschlossen. Tooltips und Modulationseditor bezeichnen den Ring ausdrücklich als theoretischen, konservativen Bereich. Phasenkorrelationen, Ereignisabtastung und gegenseitig ausschließende Varianten werden nicht als exakt gemeinsam erreichbare Extrema dargestellt.

## Begrenzte Optimierungen und Verifikation

- Kein zusätzlicher Stimmen-Modulationsprozessor bei ausschließlich FX-/Anschlag-Zielen. Vorhandene Stimmenprozessoren reservieren nur die tatsächlich benötigten Ausgänge; die Track-Reserve für dynamische Routen bleibt bestehen.
- Prozessor-Konfigurationen enthalten nur ihre Ausgangsziele sowie die Generator-/FX-Modus-Routen. Generatoren laufen weiter, damit Routenänderungen keine laufenden LFOs einfrieren oder neu starten. Nicht benötigte Amp-/Filter-Quellen werden nicht sampleweise ausgewertet, und Random per Note wird je Notenstart/Seed zwischengespeichert.
- Im Offline-Kontext entfallen UI-Telemetrie und deren Objektserialisierung. DSP, Glättung und 32-ms-Algorithmusüberblendung bleiben ansonsten gemeinsam mit dem Echtzeitpfad. Dispose-Nachrichten werden vor dem Schließen des Ports vom Prozessor empfangen; der Hauptthread trennt seine Listener und Audioverbindungen.
- Statische Durchsicht, TypeScript-/Produktionsbuild mit `npm run build:pages`, syntaktische Kompilierung der eingebetteten Worklet-Quellen ohne DSP-Ausführung und `git diff --check`. Die drei Veröffentlichungsdateien werden aus dem aktuellen Quellcode erzeugt. Die bestehende Bundlegrößenwarnung bleibt bestehen.

Es wurden keine CPU-/Polyphonie-Werte gemessen und keine Klanggleichheit oder Artefaktfreiheit durch eine Hörprüfung bestätigt. Die Änderungen reduzieren konkret vermeidbare Arbeit; sie ersetzen keine Messung der vollständigen Anwendung auf dem Zielgerät. Zufallsquellen und Free-Run-Phasen bleiben zudem keine sampleidentische Aufzeichnung einer vorausgegangenen Live-Session.

---

# Modulation und Track-FX vom 23.10.2026

Basis: GitHub-`main`, Commit `575fd3a`, sauberer Checkout und identischer Remote-Stand bei Beginn. Umsetzung direkt auf `main`. Vorher abgeschlossene Synthese-/Filter-/Sequencer-Korrekturen wurden nicht erneut umgesetzt. Keine Tests, Hörprüfungen, Browserprüfungen oder Benchmarks angelegt oder ausgeführt.

## Parameter und Modulation

- Gemeinsame Registry aus numerischen Synthese-/Filter-/Amp-Parametern, LFO-Feldern und sämtlichen `FX_CONTROLS`. Metadaten enthalten ID, Gruppe, Beschriftung, Wertebereich, Default, Skalierung, Scope und kontinuierliche bzw. Trigger-Art. Jeder FX-Regler erzeugt automatisch eine eindeutige `fx.<slot>.<variante>.<parameter>`-ID. Gemeinsame Parameter wie Feedback und Mix werden über kanonische Aliase geführt; Alias-Routen beachten die tatsächlich aktive Variante. FX-Reihenfolge bleibt außerhalb der Matrix. Die sieben bisher fehlenden gemeinsamen FX-Ziele und zusätzliche gemeinsame Trim-/Reverb-Regler sind enthalten.
- 24 Routen mit Linear-/Exponential-/Logarithmic-Kurve, gemeinsamer Summierung und anschließender Begrenzung. Logarithmische Frequenz-/Zeitwerte werden multiplikativ skaliert. Ein gerichteter Generatorgraph sperrt Selbstmodulation und Rückkopplungszyklen zwischen LFOs, Macros, Mod-ADSRs und Smooth Random; Import entfernt ungültige Quellen/Ziele und unzulässige Routen.
- Ein AudioWorklet wertet kontinuierliche Modulation auf der Audio-Zeitachse aus und liefert geglättete Differenzen an die tatsächlichen AudioParams. LFO-Rate-Modulation integriert die Phase. Event-Ziele werden auf Note-/Step-Ereignissen abgetastet; Optionen werden auf gültige Werte gerundet. Bestehende Stimmentopologie-Verbindungen bleiben bis zum nächsten Anschlag bestehen; neue Routen-Ziele werden dort angeschlossen. Track-FX-Routen können ohne Neuaufbau des Audiographen ergänzt/entfernt werden.
- Drei erweiterte LFOs: Free Run, Note Retrigger, One Shot, Half Cycle und Sample & Hold; musikalische Divisionen 1/64 bis acht Takte mit punktierten Werten/Triolen, Phase, Delay/Fade, Skew, Slew, Pulsbreite und Polarität. Zwei Mod-ADSRs mit drei Kurvenreglern; Amp Envelope, Random per Note, Smooth Random, Channel/Poly Pressure, Pitch Bend und vier Macros als zusätzliche Quellen. Mod-ADSR- und Amp-/Filter-Envelope-Werte bleiben dem Anschlag zugeordnet. Polyphoner Druck und Mono-Retune werden auch an den passenden Track-FX-Noteneintrag weitergeleitet.

## Track-FX und Integration

- Vier serielle Worklet-Slots mit je fünf Varianten und tatsächlicher Verarbeitung aller ergänzten Regler: Saturation-Trim, Soft-Clip-2×-Oversampling mit 63-Tap-FIRs und zeitlich angepasstem Dry-Pfad, Hard-Symmetry, Fold-Postfilter, Crush-Samplerate/Jitter, Diode-Tone; Chorus-Voices/Delay/Phase, Flanger-Manual/Polarität, Vibrato-Phase/Fade/Sync, Phaser-Depth/Feedback/Stufen, Tremolo-Form/Phase/Sync; Delay-Sync sowie HP/Ducking/Offset, Wow/Flutter/Saturation, Ping-pong-L/R-Zeit bzw. Division und Cross Feedback, Multi-tap-Pegel/Pans, Dub-Modulation/Feedback-Sättigung; Reverb-Cuts/Width, Room-Pre-delay, Hall-Early/Late, Plate-Diffusion, Spring-Drive/Count und Gated-Threshold/Hold/Release.
- Geglättete kontinuierliche DSP-Steuerung ohne Curve-/IR-Neuberechnung pro LFO-Sample. Strukturänderungen verwenden zwei vorbereitete Modelle und 32-ms-Überblendung; weitere Variantenwechsel warten eine laufende Überblendung ab. Bypass wird geglättet und überspringt danach aufwendige DSP-Schleifen; Track-Modulationsgeneratoren laufen weiter. Koeffizienten werden gecacht, Delay-Puffer ohne vollständiges Löschen zurückgesetzt, schnelle Fluktuationen numerisch begrenzt.
- Pro-Voice-Quellen steuern jeweils ihre Stimme. Track-FX verwenden die zuletzt gehaltene Note, danach die zuletzt freigegebene Note mit Release. LFOs laufen im Effekt-Ausklang weiter. Gemeinsame FX-Locks folgen der Ereignisreihenfolge; eine Effektinstanz je polyphoner Note wird nicht erzeugt. Master-FX erhalten keine Track-Routen. Panic entfernt ausstehende Noten-/Step-Konfigurationen und FX-Automation und führt die Basiswerte zurück.
- Gruppierte Matrix und FX-/LFO-Auswahlen, konsistente Desktop-Module und 55-px-Regler. Knöpfe zeigen Grundwert, gemeinsamen Modulationsbereich und wirksame Position. FX-Grafiken übernehmen geglättete Prozessorwerte, tatsächliche Variante und interne Phase; sie sind ausdrücklich schematische Vorschauen, keine Spektralanalyse. Der erweiterte Modulationsbereich scrollt im Panel und bietet die Matrix über die volle Breite.
- Individuelle FX-/LFO-IDs funktionieren in Step-/Piano-Noten-Locks und MIDI Learn einschließlich logarithmischer und diskreter Zuordnung. Die P-Lock-Ansicht zeigt auch gesperrte Varianten und LFO-Werte. Presets, Projekte und Undo/Redo verwenden den vorhandenen serialisierten State; dynamische IDs werden in kanonische verschachtelte Felder übersetzt. Import ergänzt Defaults, begrenzt Werte und migriert neue Felder. Alte Sounds behalten versionierte native FX-/LFO-Pfade; Legacy Hold bleibt eingefroren und entsprechend beschriftet. Erst die neuen Funktionen aktivieren den erweiterten Klangpfad.
- Live und WAV nutzen dieselben Worklets, Generatoren, Locks und Ereigniszeitachsen. Die Tail-Reserve berücksichtigt mögliche FX-Umschaltung, modulierte Feedback-/Zeitwerte, Sync-Divisionen und Gate-/Reverb-Ausklang. Lange Feedback-Tails können große Exportpuffer benötigen. Zufallsquellen und Free-Run-Phase sind keine sampleidentische Aufzeichnung einer vorausgegangenen Live-Session.

## Verifikation und Grenzen

Statische Durchsicht der Registry-, DSP-, UI-, MIDI-, Lock-, Import- und Offline-Pfade. Zusätzlich syntaktische Kompilierung der minifiziert eingebetteten neuen Worklet-Quellen mit esbuild, ohne die Prozessoren oder DSP-Schleifen auszuführen. `npm run build:pages` kompiliert TypeScript, erstellt das Produktions-Bundle und erzeugt `index.html`, `docs/index.html` und `release/PHASE.html` neu. `git diff --check` prüft Whitespace. Die bestehende Vite-Warnung zur Bundlegröße bleibt bestehen. Keine Testdateien oder Test-Abhängigkeiten ergänzt.

Klang, CPU-Last, Browserdarstellung, Gerätekompatibilität und Hardware-MIDI sind nicht praktisch verifiziert. Die neuen FX-Modelle können nach Aktivierung neuer Funktionen von den Legacy-Modellen abweichen; unveränderte alte Presets bleiben auf dem alten Pfad. Keine Smartphone-Anpassungen, kein Master-FX-Umbau und keine unbeteiligten Sequencer-/Synthese-Erweiterungen.

---

# Subtractive / OSC 1 Free Phase bei Detune vom 23.10.2026

Basis: GitHub-`main`, Commit `1d24f1d`, sauberer Checkout und gleicher Remote-Stand bei Beginn. Die Free-Phase-Initialisierung von OSC 1 verwendet jetzt `hz * 2 ** (-detune / 2400)`. Startphase und laufender DSP teilen dieselbe Frequenzfunktion; die bisherige laufende Frequenzberechnung bleibt identisch. Phase Reset, gespeicherte Phasenwerte, andere Engines sowie das Desktop-UI bleiben unverändert. Echtzeit-Audio und WAV-Export verwenden denselben korrigierten Worklet.

Verifikation: statische Durchsicht, TypeScript-/Produktionsbuild und erneutes Erzeugen der drei App-Dateien mit `npm run build:pages`, außerdem `git diff --check`. Keine Tests, Hörprüfungen oder Benchmarks angelegt oder ausgeführt. Die bestehende Vite-Warnung zur Bundlegröße bleibt bestehen.

---

# Gezielte Synthese-Korrekturen vom 23.10.2026

Basis: ausschließlich GitHub-`main`, Commit `9b1d07e`; sauberer Checkout und gleicher Remote-Stand bei Beginn. Bearbeitet wurden nur die fünf ausgeführten Review-Punkte. Punkt 6 enthielt keinen Befund. Keine Tests, Hörprüfungen, Browserprüfungen oder Benchmarks angelegt oder ausgeführt.

1. **Subtractive / OSC 2 – korrigiert:** Free Phase verwendet die tatsächliche Slave-Frequenz einschließlich OSC-2-Tuning, halbem Detune-Anteil, Sync Amount, globaler Tonhöhe und bestehender Nyquist-Begrenzung. Initialisierung und Phasenschritt teilen dieselbe Funktion, ohne die laufende Frequenzformel zu ändern. Die Startzeit berücksichtigt den Sample-Index innerhalb des Audioblocks; Phase Reset und gespeicherte Startphasen bleiben erhalten.
2. **Ring / AM – korrigiert:** Die freie Modulatorphase verwendet dieselbe Frequenzfunktion wie der laufende Modulator. Ratio folgt der effektiven Carrier-Frequenz; Fixed Hz bleibt unabhängig von der gespielten Note und berücksichtigt weiterhin Transpose und Pitch-Steuerung. Offset, Anfangswert der Pitch-ADSR und Frequenzbegrenzung gehen ebenfalls ein. Reset-Verhalten und laufender Modulations-DSP bleiben erhalten.
3. **Physical / Pickup Position – korrigiert:** Zwischen 0 und 10 % wird der differenzielle Abnahmetap mit einer glatten Smoothstep-Gewichtung eingeblendet. Bei 0 bleibt der bisherige neutrale Ausgang exakt bestehen; ab 10 % gilt wieder die volle bisherige Differenzabnahme. Der Grenzübergang zu 0 ist damit stetig und löst nicht unmittelbar eine nahezu vollständige Auslöschung aus. Feedback, Anregung, Body und weitere Saitenparameter wurden nicht verändert.
4. **Subtractive / subOctave – auf main bereits korrekt integriert:** Der Parameter ist in `ENGINE_PARAMS`, `ENGINE_DISCRETE`, `ENGINE_TRIGGER` und damit im Matrixkatalog enthalten. `triggerPatch` wertet seine Routen beim Anschlag aus, begrenzt und rundet die Oktave; die Sub-Quelle verwendet anschließend `frequency * 2 ** p.subOctave`. Presets, Locks, MIDI und der gemeinsame Live-/WAV-Notenpfad nutzen diese Daten bereits. Keine erneute oder zusätzliche Audio-Rate-Bindung ergänzt.
5. **Sampler / Slice-Invariante – korrigiert:** Eine geteilte Funktion begrenzt die ganze Slice-Anzahl auf 1–32 und den ganzen Index auf 0 bis Anzahl−1. Sie gilt bei Patch-Erzeugung, Preset-/Projekt-Import, Patch-/MIDI-Änderungen, Projektbearbeitung, Lock-Anwendung und anschließender Trigger-Modulation. Bestehende Step-/Piano-Locks und Piano-Migrationsbackups werden bei geändertem Count passend begrenzt; ein eigener Count-Lock hat Vorrang vor dem Patch-Count. Es werden keine zusätzlichen Slice-Locks erzeugt, wenn nur die Anzahl gesperrt ist. Unveränderte Daten behalten ihre Referenzen. DSP-Initialisierung und WAV-Dauerberechnung verwenden dieselbe Begrenzung. Knopf, Lock-Editor und MIDI-CC verwenden den aktuellen gültigen Slice-Bereich; der Ein-Slice-Fall mit Min=Max=0 erzeugt keine NaN-Knopfgeometrie. Undo stellt die vorherige Anzahl samt vorherigen Locks aus dem vorhandenen Projektsnapshot wieder her.

Verifikation: statische Durchsicht der betroffenen Daten-, DSP-, UI-, MIDI-, Modulations- und WAV-Pfade, TypeScript-/Produktionsbuild mit `npm run build:pages` und `git diff --check`. Die drei generierten App-Dateien wurden neu erzeugt. Die bestehende Vite-Warnung zur Bundlegröße bleibt bestehen. Kein Desktop-Layout, keine Smartphone-Regeln, keine Preset-Rezepte, Projektformate oder unbeteiligten Klangfunktionen geändert. Klang und Laufzeitverhalten wurden nicht praktisch geprüft.

---

# Syntheseformenerweiterung vom 23.10.2026

Basis: GitHub-`main` auf `85bef5e`, sauberer Checkout und unveränderter Remote-Stand bei Beginn. Die vorher abgeschlossenen FM-/Filter-/Sequencer-Arbeiten bleiben erhalten. Keine Tests, Browser-/Hörprüfungen oder Benchmarks angelegt oder ausgeführt.

- Gemeinsamer numerischer Parameterkatalog für die sieben erweiterten Engines. Import-Sanitizer, diskrete Werte, Preset-/Projekt-JSON, Undo/Redo, MIDI Learn, sprechende Matrix-/Lock-Gruppen und Auswahlwerte im Lock-Editor. Aufwendige Topologie-/Phasen-/ADSR-Einstellungen werden beim Anschlag übernommen; Granular-Ziele pro Grain. Vorhandene Sounds erhalten `engineVersion: 1`, alte PWM-Werte werden auf beide Oszillatoren kopiert, auch bei Step-/Noten-Locks. Legacy-Ring-Bias und initialer Bogen bleiben kompatibel auswählbar. Neue Funktionen aktivieren den erweiterten Pfad. Alle bisherigen Factory-Sounds/Indizes bleiben erhalten, ergänzt um sieben Expansion-Presets.
- Lokaler Worklet für Hard Sync mit getrennter PWM, Phasenstart und Reset/Free. Getrennte Sub-Wellenform/Oktave und Noise Color im gemeinsamen Native-Pfad. Sync Amount erhöht die Slave-Frequenz; Rücksetzen wird mit einem kurzen ausklingenden Korrekturwert geglättet. Es handelt sich nicht um vollständig aliasfreien BLEP-Sync.
- Wavetable: Bend/Fold/Sync/Mirror, Spread je Unison-Position, Morph Skew, Reset/Random Phase und geglättete spektrale Koeffizienten. Neue Warp-Tabellen werden nach der Phasentransformation erneut per FFT bandbegrenzt und bei Änderungen überblendet. Der bisherige Phase-Warp bleibt im Legacy-Pfad erhalten.
- Additive: acht Harmonic-Bänder für je vier der 32 Partials, individuelle feste Verstimmung und langsamer Drift, spektral gestaffelter Decay, Blur und zufällige Startphasen. Sinus-Lookuptabelle und wiederverwendeter Partial-Speicher. Gain-Bänder werden nicht durch eine anschließende automatische Pegelnormalisierung wieder aufgehoben.
- Ring/AM: Ratio/Fixed Hz, Modulator-Startphase/Reset, getrennte Pitch-/Depth-ADSR mit Vorschauen, musikalisch begrenztes Sideband Tilt und Lowpass. Neuer Bias wirkt im Modulatorsignal vor der Multiplikation; alte Sounds behalten ihren Dry-Bias. Ratio-Referenzen gleiten bei Legato, Fixed Hz bleibt unabhängig von der gespielten Note. Pitch Bend/Transpose bleiben wirksam.
- Granular: Hann/Triangle/Gaussian/Tukey plus Legacy-Rampen, separate Attack/Release-Zeiten, chromatische/Dur/Moll/Pentatonik-Quantisierung mit Grundton, 1/64 bis zwei Takte, Freeze der aktiven Grain-Rezepte sowie Stereo Motion/Drift. Freeze hält Position, Rate, Fenster und Pan der Cloud und setzt den Scan anschließend fort. Live-Änderungen folgen dem bestehenden 150-ms-Scheduler. Beendete Knoten und Bindungen werden weiterhin entfernt.
- Sampler: gemeinsam gecachte PCM-Daten, kubische Abtastinterpolation, One-shot/Gate/Loop, gleiche Slices mit selektierbarem Index und Velocity-Versatz, Crossfade und geglätteter Ping-pong-Richtungswechsel. Pitch-unabhängiger Time Stretch über vier überlappende Hann-Fenster mit gemeinsamer Lookup-Tabelle. Der Cache wird auf 64 MiB begrenzt; aktive Stimmen behalten ihre PCM-Referenzen. One-shot-Ende wird aus Slice-Länge und Tonhöhe beim Anschlag geplant, unabhängig von Note-off. Nachträgliche starke Pitch-/Duration-Modulation kann deshalb das geplante Ende und den tatsächlichen PCM-Verlauf auseinanderlaufen lassen. Extreme Dehnung/Transposition kann Körnungsartefakte erzeugen; kein transientenerhaltender Phase-Vocoder.
- Physical: laufendes Fractional-Delay-Saitenmodell mit Pick Hardness, differenzieller Pickup-Abnahme, verlängerter Anregung, Body-Frequenz/Q und dispersiver Allpass-Steifigkeit. Begrenzte kontinuierliche Bogenreibung mit Pressure/Speed während des Gates. Drei Saiten tauschen begrenzt Energie aus; Dämpfung, Sättigung und DC-Block begrenzen den Umlauf. Saiten-/Body-Koeffizienten werden nur bei geänderten Werten berechnet. Sehr tiefe Physical-Noten sind auf 20 Hz begrenzt.
- Audio-Lebenszyklus: neue Quellen erhalten geplante Active/Gate-Werte, Release und Dispose; Ports, Timer, AudioNodes und Modulationsbindungen werden freigegeben. Live und WAV laden dieselben eingebetteten Worklets. Der Offline-Renderer decodiert importierte Samples einmal vor der Größenberechnung und reserviert One-shot-Ausklang samt Release und FX. Bestehendes Desktop-Raster und 55-px-Knöpfe, aufklappbare Character-Bereiche, Ring-ADSR-Regler in einer Reihe. Keine Smartphone-Regeln, Netzwerkdienste oder Abhängigkeiten ergänzt.

Verifikation: statische Code-Durchsicht, TypeScript-/Produktionsbuild und neu erzeugte portable App-Dateien über `npm run build:pages`; `git diff --check`. Die bestehende Vite-Warnung zur Bundlegröße bleibt bestehen. DSP-Klang, sichtbare Bedienung, Polyphonie und tatsächliche CPU-Last wurden gemäß Vorgabe nicht praktisch geprüft. Die Quellenvorschauen sind schematische Darstellungen und kein Oszilloskop des laufenden Signals.

---

# FM-/Filter-Korrekturen und neue Soundbank vom 23.10.2026

Basis: GitHub-`main` auf `ff77f42`, sauberer Checkout und unveränderter Remote-Stand bei Arbeitsbeginn. Keine Tests, Browser-/Hörprüfungen oder Benchmarks ausgeführt.

- FM-Randomize verwendet die tatsächlichen drei Operatoren samt Modi, Waveforms, Tuning, Pegeln, Feedback, ADSRs/Kurven, drei Indizes und sechs Algorithmen. Die alten FM-Ratio/Index-Felder werden nicht mehr für FM randomisiert; Ring/AM behält seinen Ratio-Regler. Neue FM-Patches beginnen mit wirksamen OP-3-Indizes. Nur explizite Legacy-Rezepte werden migriert; importierte Legacy-Patches und vorhandene Null-Indizes, auch in partiellen v2-Importen, behalten ihre Werte.
- MIDI Learn an der Algorithmusauswahl, sechs gleich große CC-Bereiche, persistente Bindings und Undo beim Routingwechsel. Numerische Operator-Bindings bleiben unverändert.
- Comb-Regler und Katalogziel heißen Wet gain; gespeicherter Schlüssel und Pegelwirkung bleiben unverändert. Die Beschriftung erklärt die Anhebung des gesamten Wet-Signals auch bei Feedback 0.
- Optionales 2×-Oversampling für Ladder/Acid mit zwei polyphasen 63-Tap-Halbband-FIR-Stufen, intern doppelter DSP-Rate und um 31 Basissamples verzögertem Dry-Pfad. Umschaltung verwendet die bestehende Topologie-Überblendung, Locks/MIDI/Matrix und WAV-Export. 1× bleibt Default. Notenlokale Filter-Locks und abgetastete Topologie bleiben bei unbeteiligten Projektänderungen erhalten; explizite Filteränderungen wirken weiter live. Notch/Peak und separates Post-Drive werden nicht oversampled. Kleinsignal-Response enthält beide FIRs, die beiden Multirate-Frequenzzweige und die Dry-Verzögerung.
- Der Filter berechnet pro Biquad-Cutoff-Aktualisierung nur ein Sinus-/Cosinus-Paar für alle Stufen/Branches. Polgüten, Resonanz-Kennlinien und Gain-Potenzen werden bei Änderung separat aktualisiert; ungenutzte SVF/Biquad/Ladder-Berechnungen entfallen. Ladder-Gewichte werden ohne neue Arrays rekursiv berechnet; die Worklet-Liste variierender Parameter wird wiederverwendet. Audio-Rate-Steuerung bleibt erhalten. Das reduziert berechnete Operationen; die tatsächliche CPU-Last wurde nicht gemessen.
- Filter-ADSR-Grafik auf 0–100 % normalisiert und vollständig von Cutoff, Tiefe, Vorzeichen und Velocity entkoppelt. Sie verwendet dieselben normierten Kurvenfunktionen wie die Filter-Envelope als Modulationsquelle; die bestehende asymptotische Hz-Rückkehr zur Basis bleibt im Klangpfad erhalten. Phasengrenzen werden exakt abgetastet, damit auch ein sehr kurzer Attack den 100-%-Peak zeigt. Zeitverhältnisse bleiben proportional. Vier ADSR-Knöpfe wieder nebeneinander, doppelter oberer Divider und Leerabstand entfernt.
- 56 handgeschriebene Soundrezepte, acht je Engine außer Sampler. Als feste Acht-Tupel typisiert. Alle bisherigen zwölf Demo-Presets und deren Indizes bleiben erhalten. Neue Presets sind im bestehenden Browser mit Suche/Engine-Filter ladbar; ausgewählte Sounds speichern bewusst FX-ON. Keine externen Audiodateien oder Dienste.

Abschlussprüfung: statische Durchsicht, TypeScript-/Produktionsbuild und portable App-Dateien über `npm run build:pages`, außerdem `git diff --check`. Die bestehende Vite-Warnung für das große Bundle bleibt bestehen. Preset-Klang und Oversampling wurden nicht gehörmäßig oder per Audiovergleich beurteilt.

---

# Filter-Ausbau vom 23.10.2026

Basis: GitHub-`main` auf `53d2c6f`. Bereits abgeschlossene FM-, Sequencer-, Hold- und Layout-Arbeiten wurden beibehalten. Keine Tests, Testabhängigkeiten, Browser-/Hörprüfungen oder Benchmarks für diesen Ausbau ausgeführt; ausschließlich statische Durchsicht und Produktionsbuild.

- Base-Width aus zwei TPT-Einpolfiltern vor dem Main Filter, eigener weich modulierbarer Bypass. Open/Open überbrückt beide Stufen. Alle acht Engines durchlaufen dieselbe Stimmen-/Para-Filterabstraktion.
- Neue Multimode-Endpunkte bis 48 dB, LP/BP/HP-Morph, negative Peak-Gains, Butterworth-Polverteilung, State-Variable-TPT, rückgekoppelte Ladder-/Acid-Kaskaden, Resonanzkompensation, Dry/Wet und umschaltbares Pre-/Post-Drive. Laufende Topologiewechsel überblenden die Signalpfade; Modulations-/Envelope-Steuerquellen bleiben über den Wechsel erhalten.
- Comb Feedback/Feedforward, Wet-Gain mit Begrenzung, musikalisches Keytracking, Fine, Stereo-Spread, Feedback-HP/Sättigung und wählbare kubische Lagrange-Interpolation. Feedback unter eins, gedämpfte Schleife, begrenzte interne Zustände und endlicher Ausgang. Der Legacy-Comb-DSP bleibt unverändert auswählbar und ist weiterhin der Default.
- Drei Filter-Envelope-Curves und Velocity-Einfluss. Kurve 0 verwendet die vorherigen AudioParam-Rampen/Release-Konstanten. Kurven werden als unterbrechbare zeitgesteuerte Rampen geplant; Para-Fortsetzung und Release berücksichtigen sie ebenfalls. Keytracking skaliert die Frequenz exakt exponentiell zur MIDI-Distanz von C4.
- Neue numerische Ziele im gemeinsamen Parameterkatalog: Locks, MIDI Learn, Matrix, Import/Export und Undo/Redo. Shape-/Kurven-Parameter sind als Matrixziele beim Anschlag abgetastet. Classic/neutral erhält die vorherigen nativen Biquads; ein Worklet wird nur bei Bedarf verwendet. Alte Peak-Gains, Lock-Werte einschließlich Backups, Modulationsbeträge/-Begrenzung, MIDI-Bindings und Multimode-Auswahlrouten werden kompatibel migriert.
- DSP und Anzeige verwenden dieselbe geteilte Koeffizienten-/Transferfunktion. Frequenzgang bei Base/Peak/Sustain, wählbare Vorschau-Note/Velocity, beide Stereo-Comb-Kanäle. Nichtlineare Signalwege zeigen die Kleinsignalantwort; die native Drive-Oversampling-Entzerrung wird nicht modelliert. Filter-Envelope zeigt den Hz-Verlauf vor Keytracking. Frequenzgänge werden außerhalb der Bildschirmschleife vorbereitet und bei unveränderten Filterwerten zwischengespeichert.
- DSP-Steuerwerte werden nur bei Änderung neu abgeleitet, feste Parameter einmal pro Audioblock eingelesen, Koeffizienten-/Delay-Speicher wiederverwendet. Kein zusätzliches Audio-Autoplay, kein externer Dienst und keine neue Abhängigkeit. Offline-WAV und Live nutzen dieselben Filterklassen und Worklet-Module. Dispose trennt Steuerverbindungen und beendet Worklets/Quellen; fehlende Worklet-Unterstützung führt zu einer verständlichen Fehlermeldung.

Abschluss: TypeScript-/Produktionsbuild und portable App-Dateien mit `npm run build:pages`; `git diff --check`. Die Vite-Warnung zur Bundlegröße über 500 kB besteht fort. Klanggleichheit alter Presets folgt dem unveränderten Default-DSP-Pfad; sie wurde nicht durch eine Hörprüfung oder einen Audiovergleich bestätigt. Keine Aussage über gemessene CPU-Last im Zielbrowser.

---

# FM-Ausbau: sechs Algorithmen und drei Operator-ADSRs

Basis: GitHub-`main` auf `bcae49b`. Die bestehenden vier Synthese-Panels bleiben erhalten; zuvor abgeschlossene Sequencer-/Hold-/Layout-Arbeiten wurden beibehalten.

- Alle sechs angeforderten Verschaltungen teilen dieselbe Routing-Definition zwischen Editor, Schaltbild und DSP: Serial, Parallel, Branched, Dual Carrier, Hybrid und Triple Carrier. Modulationspfeile 2→1, 3→2, 3→1 besitzen getrennte Indizes; Audioausgänge werden mit angepasstem Summenpegel gemischt.
- Drei vollständige Operatoren mit Waveform, Ratio/Fixed Hz, Fine, Level, eigenem Feedback und ADSR samt drei Kurven. OP-Auswahl in Oscillator und separat für die Envelope in Character / Unison. Level und ADSR liegen vor Audio-, FM- und Feedback-Ausgängen. OP-3-Waveform ist in die Oszillatoransicht integriert. Globale Amp-/Filter-ADSR und Unison bleiben erhalten.
- Ein Stereo-AudioWorklet pro Note enthält alle Unison-Layer. Frequenzmodulation und selbstbegrenztes Feedback werden samplegenau berechnet. Bandbegrenzte Tabellen sowie gemeinsame Envelope-/Steuerwert-Berechnung reduzieren CPU-Arbeit. Release/Stop/Dispose steuern die Audio-Zeitachse und geben die Worklets frei.
- Fixed Hz folgt bei Mono-Legato und Glide nicht der gespielten Note. Globale Transposition, Pitch Bend, Fine und gezielte Pitch-Modulation bleiben wirksam. Laufende Ratio-/Hz-/Fine-/Level-/Index-/Feedback-Änderungen sind geglättet und in die vorhandenen Modulationsbindungen integriert; Envelope-/Routing-/Waveform-Änderungen werden beim Anschlag übernommen.
- FM-Parameter sind in Locks, Modulationsauswahl, MIDI Learn, Preset-/Projekt-Serialisierung, Undo/Redo und Offline-Rendering integriert. Waveform/Frequenzmodus unterstützen MIDI Learn per Kontextmenü. Der FM-DSP ist im portablen HTML eingebettet; kein zusätzlicher Download ist nötig.
- Legacy-Presets, Factory-Rezepte, Modulationsrouten, Step-/Noten-Locks und Piano-Backups werden vor Nutzung automatisch migriert. Die alten Index-/Ratio-Skalierungen, OP-2-Index-Decay/-End und exponentielle Kontur werden übertragen. Ratio-Locks passen auch die Indizes an, um die alte absolute Abweichung zu erhalten. Alte Datenfelder und MIDI-Zuordnungen bleiben kompatibel; neue FM-Daten werden nicht erneut migriert.

Kompatibilitätsgrenzen: Der neue samplegenaue Feedbackpfad ersetzt die frühere zyklische DelayNode-Verbindung. Feedback wird jetzt von der OP-ADSR mitgeformt, und Release folgt einer echten Operator-ADSR. Alte laufende Ratio-Modulation kann unter der expliziten Indexdefinition anders wirken. Klanggleichheit ist deshalb keine Bitidentität; eine Hörprüfung im Zielbrowser wurde nicht durchgeführt.

## Gezielte Performance-Messung

Die aktuelle Anforderung erlaubt ausdrücklich CPU-/Polyphonie-Messungen. Dafür wurde `npm run benchmark:fm` ergänzt und ausgeführt; keine Test-Suite, Test-Assertions oder Test-Abhängigkeiten wurden hinzugefügt. Der Benchmark führt den tatsächlichen Worklet-DSP in Node aus, ohne VM-Proxy für globale Mathematikfunktionen. 48 kHz, 128 Frames, 96 Warmup-Blöcke, drei Messungen à 256 ms Audio; angegeben ist der Median. Waveforms sind gemischt, Feedback beträgt 95 %, Verbindungs-Indizes 6.

| Algorithmus | 16 Noten × 8 Unison: CPU / 256 ms Audio | Mit Audio-Rate-Modulation und Release |
| --- | ---: | ---: |
| Serial | 72,6 ms | 124,3 ms |
| Parallel | 78,5 ms | 119,7 ms |
| Branched | 67,7 ms | 134,5 ms |
| Dual Carrier | 67,0 ms | 115,6 ms |
| Hybrid | 73,1 ms | 125,7 ms |
| Triple Carrier | 72,7 ms | 120,1 ms |

Alle 30 Profile (auch 1/8 Noten ohne Unison und 32 × 8 als zusätzliche Überlast) lieferten ausschließlich endliche Samples. 16 × 8 bedeutet 384 Operatorinstanzen; je nach Algorithmus etwa 26–31 % einer Kern-Zeitspanne, mit Audio-Rate-Modulation/Release etwa 45–53 %. Das sind Messungen dieser Cloud-CPU inklusive Ergebnis-Erfassung, keine Garantie für die Echtzeitfähigkeit des gesamten Studios. Native Filter, Effekte, AudioParam-Verarbeitung, Browser-/Gerätepuffer und Rendering sind darin nicht enthalten.

Die Engine begrenzt aktive FM-Arbeit einschließlich Releases auf 32 Noten und 128 Unison-Layer. Zuerst werden ausklingende, dann die ältesten Stimmen über 15 ms ausgeblendet. Die zusätzlich gemessenen 32 × 8 Layer liegen über diesem dauerhaften Runtime-Budget. Kein automatisches Absenken der eingestellten Unison-Zahl.

Abschlussprüfung: statische Durchsicht von Migration, Routing, Stimmen-/Gate-Lebenszyklus, Modulation, Mono/Legato, Locks/MIDI und Export; TypeScript-/Produktions-Build und drei Veröffentlichungsdateien über `npm run build:pages`, außerdem `git diff --check`. Keine allgemeinen Funktions-, Browser- oder Hardware-Tests ausgeführt.

---

# Track-Wiedergabe und Bedienung vom 23.10.2026

Basis: GitHub-`main` auf `6318ee6`, identisch mit dem lokalen Commitstand bei der Übernahme. Vorhandene uncommittete Änderungen wurden geprüft und vervollständigt; die bereits veröffentlichten Erweiterungen wurden beibehalten.

- Eigene vorwärts laufende Piano-Track-Wiedergabe mit Start, Pause, Stop, Loop-Schalter und gespeicherten Bereichsmarkern. Mute wird berücksichtigt; andere Solo-Zustände beeinflussen diese Wiedergabe nicht und werden nicht verändert. Haupttransport und MIDI-Start beenden die Einzelwiedergabe, damit keine zwei Scheduler gleichzeitig spielen.
- Audio- und MIDI-Warteschlangen werden bei Pause/Stop bzw. Bereichsänderungen geleert, Locks zurückgesetzt und Live-Aufnahmen abgeschlossen. Aufnahme und Notenbearbeitung aktualisieren zukünftige Ereignisse ohne Clock-Neustart oder erneutes Auslösen gerade aufgenommener Noten. Eine fortlaufende Position erhält Aufnahmedauern über Loop-Grenzen. Nach gedrosselten Tabs werden keine veralteten Ereignisse als Burst nachgeholt.
- Hold hält freigegebene Live-/MIDI-Noten, löst gleiche Noten beim erneuten Anschlag sauber ab und berücksichtigt noch laufende Audioinitialisierung. Ausschalten von Hold, Stop und MIDI-Panic geben die gehaltenen Noten frei.
- Piano-Tracks sind im Step-Register schreibgeschützt sichtbar; Mute/Solo und Seitennavigation bleiben bedienbar. Einfügen verändert nur Tracks des aktiven Editorregisters. Belegte Steps werden zuerst ausgewählt und erst beim erneuten Klick auf die Auswahl deaktiviert.
- Gemeinsame größere Lock-Steuerung im Step-Editor, Rechtsklick-Dialog und Piano-Inspector: gruppierte Auswahl mit ausgeschriebenen Namen, Maus-Slider und frei bearbeitbare Zahlenfelder. Die zuvor ausgeschlossenen, pro Stimme erzeugten Unison-/Wavetable-/Sampler-/Additive-Parameter sind verfügbar. Gemeinsame Effekt-Kurven/Impulse (distortion/reverbSize) und separate FX-Zusatzparameter bleiben außerhalb der Note-Locks.
- Alle Synthesizer-/Master-Knöpfe verwenden die Oscillator-Größe von 55 px und dieselbe Geometrie. Space-Titel und Schalter sind an Dynamics angeglichen. Eine zu breite Space-SVG-Regel, die auch Icons und Knopf-Ringe erfasste, ist auf die Visualisierungen begrenzt. Env depth ist breiter und auf 0,01 einstellbar.
- Kompakte Piano-Symbolbuttons samt Tooltips, deutlich aktives Fill, Hold neben der Keyboard-Höhenwahl und Fokusfreigabe nach Combo-Auswahl. Follow und Fill sind in Hilfe und README erklärt.

Verifikation: statische Code-Durchsicht, TypeScript-/Produktions-Build und generierte HTML-Dateien über `npm run build:pages`, außerdem `git diff --check`. Keine Tests angelegt oder ausgeführt und keine Test-Abhängigkeiten hinzugefügt. Sichtbare Browserbedienung, Klang und Hardware-MIDI wurden nicht praktisch geprüft. Änderungen können innerhalb des bereits geplanten Audio-Vorlaufs von 120 ms verzögert hörbar werden; gemeinsam genutzte Track-FX bleiben nicht pro Note unabhängig.

---

# Desktop-Ausbau und Piano-Roll-Werkzeuge vom 23.10.2026

Basis: GitHub-`main` auf `4a8b771`. Umsetzung und Push nach `main` sind ausdrücklich beauftragt.

- Gemeinsames 128-Step-Limit für Factory-Daten, Import, Bearbeitung, acht Step-Seiten, Generator und Rückmigration. Alte Projekte werden mit leeren zusätzlichen Steps aufgefüllt. Bestehende Note-/Backup-Daten bleiben erhalten.
- Gespeicherte Skalen pro Pattern, Fold, Maus-Zoom am Zeitlineal, Zoom am Mauszeiger in beiden Achsen und Vorhören beim Verschieben. Horizontales Verschieben verändert keine Tonhöhe; Skalen-Pfeiltasten bleiben nicht zwischen zwei Tönen stecken.
- Melodie-/Euclid-/Arpeggio-Generator, neun Transformationen, Humanize mit begrenzten Abweichungen. Vorschau vor Anwendung, eine Undo-Aktion pro Übernahme. Neue MIDI-Aufnahmen invalidieren offene Vorschauen, damit sie nicht überschrieben werden.
- Desktop-Oberfläche ohne Smartphone-Media-Queries, mobile Navigation, Touch-Regeln oder verkürztes Smartphone-Keyboard. Footer, zusätzliche Editor-Toolbar und Roll-Hilfe entfernt; Shortcuts im oberen `?`. Track-Auswahl und Noten-Locks in vorhandene Werkzeugleisten integriert.
- Modulation und alle Master-FX gleichzeitig im Synthesizer-Moduldesign; angeglichene Amp-/Filter-Hüllkurven, mehr Platz für die Filter-Response. Preset-Paar, Stimmenmodus, MIDI und Register neu angeordnet. Keyboard-Höhe halbierbar, Track-Abstände reduziert, BPM per Maus und mit löschbarer Texteingabe.

Validierung: statische Durchsicht, TypeScript-/Produktions-Build und Erzeugen der HTML-Veröffentlichungsdateien mit `npm run build:pages`; Whitespace-Prüfung mit `git diff --check`. Keine Tests angelegt oder ausgeführt, keine Test-Abhängigkeiten hinzugefügt. Browserbedienung und Klang wurden nicht praktisch geprüft.

---

# Codeprüfung und Piano Roll vom 23.10.2026

Basis: ausdrücklich neu von GitHub geladenes `main`, Commit `a7f202d`. Der ursprünglich bereitgestellte Vier-Track-Checkout wurde vor jeder Änderung verworfen bzw. per Fast-forward aktualisiert. Die acht vorhandenen Tracks bleiben erhalten; vier weitere ergeben zwölf Tracks. Keine Veröffentlichung und kein Push.

## Korrigierte Befunde

- **Amplitudenmodulation:** Direkte Addition zur Amp-Hüllkurve konnte trotz Sustain 0 oder während Release ein Signal erzeugen. Ein separater multiplikativer Gain erhält die Artikulation.
- **Mono / Legato:** Überlappende Live-Tasten ersetzten zuvor die Stimme und sprangen auf Sustain. Bei unverändertem Patch wird die Stimme nun weitergeführt und ihre Tonhöhe gleitend geändert; Last-Note-Priority, Keytracking und Pitch Bend bleiben erhalten. Ein erster, nicht überlappender Mono-Anschlag gleitet nicht von der letzten alten Note. Der Worklet-Detune-Bereich deckt auch weite Legato-Intervalle ab.
- **Paraphonic Release:** Gemeinsame Bus-Hüllkurve und letzte Einzelstimme wurden gleichzeitig abgesenkt, wodurch die Release-Kurve quadriert wurde. Die letzte Stimme folgt jetzt ausschließlich dem gemeinsamen Release.
- **Physical-Tonhöhe:** Ganzzahlige Delay-Länge und die Phasenverschiebung der Saitenglättung verstimmten die erzeugte Saite. Die Wiedergaberate gleicht die aus dem Umlauf berechnete Grundfrequenz aus.
- **Kurze Noten:** Die pauschale Mindest-Gate-Dauer von 10 ms verfälschte kurze Noten und schnelle Ratchets. Minimum ist jetzt eine Audio-Sampleperiode.
- **Live-Scheduling:** Lange Ratchets wurden vollständig vor später eintreffenden, aber früher klingenden Noten anderer Tracks angelegt. Eine sortierte Ereigniswarteschlange vereinheitlicht die Reihenfolge mit dem Offline-Pfad. Negative Microtiming-Werte vergrößern den Planungsvorlauf. Überfällige Ereignisse nach stark gedrosselten Tabs werden nicht als Noten-Burst nachgeholt.
- **Step-Locks / Stop:** Bus-Locks werden an folgenden Trigger-Grenzen auf den Patch zurückgeführt; planbare Bus-/FX-Werte wechseln mit kurzer Glättung. Transport-Warteschlangen werden bei Stop geleert, und beim Dispose werden auch Limiter und Analyser getrennt.
- **MIDI-Überlappungen:** Das Note-off einer älteren Sequencer-Note konnte eine neuere, gleich hohe Note vorzeitig beenden. Die Ausgabe zählt überlappende Stimmen pro Kanal/Tonhöhe und verschickt das letzte Note-off erst nach deren Freigabe. Panic leert auch diese Warteschlange und sendet All Notes Off / All Sound Off.

## Ergänzungen und Datenbestand

- Zwölf unabhängige Tracks, MIDI-Kanäle 1–12; Import alter Vier-/Acht-Track-Projekte und Projektformat 2.
- Pro Track Step oder Piano Roll; eigene Register mit passender Track-Auswahl, gemeinsamer Wiedergabe, Mute/Solo, Recording und Export.
- Piano Roll mit polyphonen Noten, Raster/freier Platzierung, Zoom und Hand-Werkzeug, Mehrfach-/Rechteckauswahl, Verschieben, beidseitiger Längenänderung, Velocity-Spur, präzisem Inspector, Transposition, Quantisierung, Zwischenablage, Undo/Redo, Bedingungen und Noten-Locks.
- Automatische Step-Übernahme einschließlich Akkord-/Ratchet-Gruppen und ursprünglicher Step-Daten. Die Rückmigration zeigt ihre Auswirkungen auf alle acht Patterns und erfordert die Bestätigung in der App. Das vollständige Original bleibt samt Timing im lokalen Projekt wiederherstellbar.
- Gehaltene polyphone Live-/MIDI-Noten zeichnen ihre Dauer einschließlich Loop-Grenzen auf; Vorhören ist davon getrennt. Außerhalb eines verkürzten Patterns liegende Noten werden nicht gelöscht.

## Verifikation und Grenzen

Statische Prüfung der Daten-, Synthese-, Modulations-, Effekt-, Transport-, MIDI- und Editorpfade. `npm run build:pages` kompiliert TypeScript, baut das Produktions-Bundle und erzeugt die drei lokalen HTML-Artefakte. `git diff --check` prüft Whitespace. Gemäß `AGENTS.md` wurden keine Tests angelegt oder ausgeführt und keine Test-Abhängigkeiten ergänzt. Hörprüfung, Browser-Bedienung und Hardware-MIDI wurden nicht praktisch geprüft; der erfolgreiche Build allein belegt diese Eigenschaften nicht.

Externe Clock kann negative Zeitverschiebungen nur innerhalb verfügbarer Clock-Informationen planen. Track-Effekte bleiben gemeinsame Busse; widersprüchliche gleichzeitige FX-Locks besitzen keine unabhängige Effektinstanz pro Note. Zufallsquellen und Wahrscheinlichkeiten werden beim WAV-Export neu ausgewertet. Der erweiterte Vorlauf für negative Microtiming-Werte kann Änderungen an bereits geplanten Noten verzögern.

---

# Codeprüfung vom 22.10.2026

Basis ist `main` auf `e5e8175`, einschließlich Backlog-Umsetzung und der neuen Multimode-/Comb-Filter. Die Prüfung erfolgte statisch; die Projektvorgabe untersagt das Schreiben und Ausführen von Tests.

## Korrigierte Befunde

- **Audio-Start / Comb:** Gleichzeitige erste Noten konnten die Engine verwenden, bevor das Worklet registriert war. Die Initialisierung wird jetzt gemeinsam abgewartet; Audio wird innerhalb der Benutzerinteraktion aktiviert. Ein fehlgeschlagenes Worklet blockiert klassische Filter nicht mehr. Nicht verfügbare Comb-Auswahlen werden mit einer Meldung abgefangen.
- **Hüllkurven:** Das Entfernen zukünftiger Rampen-Endpunkte veränderte auch den bereits geplanten Attack-/Decay-Verlauf. Beim Release und beim Fortsetzen paraphoner Artikulationen wird der laufende Wert jetzt gehalten. Filter-Envelope-Modulationsrouten erhalten ebenfalls eine Release-Phase.
- **Freigabe von Stimmen:** Die frühere Toleranz von 100 ms konnte Filter vor dem tatsächlichen Stimmenende trennen. Bereinigung folgt jetzt der Audio-Zeit, berücksichtigt suspendierte Kontexte und wird bei Mono-Wechsel und Panic vorgezogen. Beim LFO-Wechsel werden alte Quellen entfernt und neue Quellen mit dem bestehenden Stimmenende gestoppt. Panic schließt die gemeinsame Para-Amplitude und setzt Comb-Puffer zurück.
- **WAV-Export:** Die feste Ausklangreserve berücksichtigte lange Step-Gates, Release-Locks und Master-Effekte nicht. Die Exportdauer ergibt sich jetzt aus den tatsächlich geplanten Noten und den Track-/Master-Effektfahnen. Noten werden zeitlich sortiert geplant; auch Fehler während der Vorbereitung geben die Offline-Engine frei.
- **Step-Editor:** Eine bei jeder Änderung neu erzeugte Schließen-Funktion löste wiederholt den Fokus-Effekt des Dialogs aus. Die Funktion ist jetzt stabil. Pattern-Längen werden auf ganze Steps gerundet.
- **Noten und Import:** Step-Auswahl und Import erhalten den vollständigen MIDI-Notenbereich 0–127. Ein numerisch eingelesener EQ-Modus wird auch als Zahl gespeichert, damit die richtige Gain-Bank verwendet wird.
- **Filteranzeigen:** Frequenzgänge verwenden nach Audio-Start die tatsächliche Samplerate und dieselbe Resonanz-Vorgabe wie der Signalweg. P-Lock-Hüllkurven und das Vorzeichen der Filtertiefe zeigen die gesperrten Werte.

## Weitere geprüfte Bereiche

- Backlog-Datenmodell und Bedienpfade für Step-Auswahl, variable Step-Längen, Notennamen, Unison, LFO-Modi und zusätzliche Syntheseparameter.
- 32 Wavetables aus acht Familien, 32 Granular-Texturen und 64 Sampler-Sounds aus 16 Kategorien; Ressourcen werden lokal erzeugt.
- Serielle, umsortierbare Track-FX mit separatem Bypass sowie Master-Drive, EQ, Dynamics, Stereo und Space.
- Multimode-Zuordnung zu nativen Biquads, zwei Filterstufen für 24-dB-Modi, Peak-Gain und Comb-Rückkopplung mit fraktionaler Verzögerung, Dämpfung, Polarität und begrenztem Feedback. Import, P-Locks, MIDI-Zuordnung und Offline-Pfad wurden mit betrachtet.

## Verifikation und Grenzen

Die spätere Damping-Nachprüfung ergab keinen DSP-Fehler: Im Comb sind Tiefpass-Koeffizient und Rückkopplungsfrequenzgang konsistent zwischen Worklet und Anzeige. Die Tiefpass-Grenze wird an die Samplerate angepasst; der Rückkopplungsbetrag bleibt unter eins. Der gemeinsame Steuerpfad überträgt manuelle Änderungen, Locks und Modulation. Im Physical-Modell bildet die nichtnegative, auf eins summierte Nachbarglättung zusammen mit `damping < 1` und dem zusätzlichen Decay-Faktor einen verlustbehafteten Saitenumlauf. `damping` ist hier ein Rückhaltefaktor, keine Verlustprozentzahl; die im Voraus erzeugte Saite übernimmt Änderungen ab dem nächsten Anschlag. Diese Bediensemantik ist jetzt in der README erklärt.

`npm run build:pages` kompiliert TypeScript, baut das Produktions-Bundle und erzeugt `index.html`, `docs/index.html` und `release/PHASE.html` neu. `git diff --check` prüft die Änderungen auf Whitespace-Fehler.

Es wurden keine Tests angelegt oder ausgeführt. Klang, Gerätekompatibilität, Hardware-MIDI und das sichtbare Layout wurden nicht praktisch geprüft; ein erfolgreicher Build belegt diese Eigenschaften nicht.
