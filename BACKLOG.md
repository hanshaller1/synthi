# PHASE – Backlog

**Status: durch „Setze backlog um“ freigegeben und umgesetzt.**

Die Umsetzung der folgenden Anforderungen wurde ausdrücklich freigegeben. Neue Ergänzungen am Backlog sind weiterhin keine automatische Implementierungsfreigabe. Bedienung und Umsetzungsdetails stehen in `README.md`.

## Sequencer

- [x] **SEQ-01 – Step-Auswahl reparieren:** Laut Nutzer haben Shift + Klick und Rechtsklick derzeit keine Funktion. Beide sollen einen Step zum Bearbeiten auswählen, ohne den Trig umzuschalten.
- [x] **SEQ-02 – Unterschiedliche Schrittlängen:** Steps innerhalb desselben Tracks sollen unterschiedliche Längen haben können. Die jeweilige Länge muss im Sequencer erkennbar sein; derzeit sieht jeder Step wie ein 1/16-Step aus.
- [x] **SEQ-03 – Notenauswahl pro Step:** Noten je Step über eine verständliche Auswahl mit Notennamen einstellen können, statt über eine MIDI-Zahl.

## UI

- [x] **UI-01 – Größe bei normalem Browserzoom:** Elemente und insbesondere Texte bei 100 % so skalieren, dass ihre Größe der bisher als passend empfundenen Darstellung bei 110–120 % Browserzoom entspricht. Das bestehende Ziel, die Oberfläche ohne Seiten-Scrollleiste anzuzeigen, beibehalten.
- [x] **UI-02 – Workspace-Bar auflösen:** Die Workspace-Bar entfernen und ihre Buttons an geeigneten Stellen in die Topbar verschieben.

## Synthesizer

- [x] **SYN-01 – Oszillator-Visualisierungen:** Bei Subtractive und „Ring/FM“ pro Oszillator eine eigene Visualisierung direkt über dem jeweiligen Oszillator anzeigen.
- [x] **SYN-02 – Wavetable-Auswahl:** Insgesamt 32 auswählbare Wavetables aus acht verschiedenen Typen bereitstellen.
- [x] **SYN-03 – Granular-Sample-Auswahl:** Insgesamt 32 auswählbare Samples mit breiter, für unterschiedliche granulare Anwendungen geeigneter Variation bereitstellen.
- [x] **SYN-04 – Sampler-Bibliothek:** Jeweils vier Samples für jede der folgenden 16 Kategorien bereitstellen, insgesamt 64 Samples: Kick, Hat, Percussion, Tom, Ride, Shaker, Rimshot, Snare, FX, Chord, Lead, Bass, Acid, Piano, Stab und Pad.
- [x] **SYN-05 – FX-Reihenfolge:** Die Reihenfolge der vier Effekt-Slots veränderbar machen; die eingestellte Reihenfolge muss auch die Signalverarbeitung bestimmen.
- [x] **SYN-06 – Unison:** Unison je Track einstellbar machen.
- [x] **SYN-07 – FX deaktivieren:** Jeden Effekt-Slot einzeln deaktivieren beziehungsweise auf Bypass schalten können. Nachtrag des Nutzers zum Backlog.
- [x] **SYN-08 – Individuelle Effekt-Bedienung und Bilder:** Jede Effektvariante soll eigene, für den jeweiligen Effekt sinnvolle Parameter und ein eigenes passendes Bild beziehungsweise eine eigene Visualisierung bekommen. Das bisher überall gleiche Standardbild ersetzen.
- [x] **SYN-09 – LFO-Typen und Modi erweitern:** Zusätzlich zu den bisherigen LFO-Typen **exp**, **ramp** und **random** anbieten. Als zusätzliche Modi **hold**, **one** und **half** ergänzen.
- [x] **SYN-10 – Syntheseformen vertiefen:** Bei allen acht Syntheseformen zusätzliche Parameter ergänzen, wo sie musikalisch und technisch sinnvoll sind. Ziel ist mehr Klanggestaltungstiefe; laut Nutzer wirken die bisherigen Engines überwiegend wie Light-Varianten.

## Master FX

- [x] **MFX-01 – Eigener Arbeitsbereich:** Ein neues Register „Master FX“ neben „Synthesizer“ und „Sequencer“ ergänzen.
- [x] **MFX-02 – Master-Effekte und Drive:** Eine sinnvolle Auswahl an Master-Effekten sowie eine von Analog Heat MK II inspirierte Drive-Sektion mit verschiedenen Modi bereitstellen.
- [x] **MFX-03 – Umschaltbarer EQ:** Einen Band-EQ mit wählbarem 2-Band-, 3-Band- und 8-Band-Modus bereitstellen.

## DA_VOICE (optional, offen)

- [ ] **VOX-01 – Stimmformung für eigene Aufnahmen:** Die PSOLA-Stimmformung (Tonhöhe, Melodie, Formant, Rauheit, Hauch), die für Piper-Stimmen gebaut wird, auch auf in DA_VOICE importierte eigene Aufnahmen anwenden, damit sie sich wie synthetische Stimmen verändern lassen statt nur chromatisch transponiert zu werden. Vom Nutzer am 7. Dezember 2026 als optionales Todo für später zurückgestellt; erst auf ausdrückliche Aufforderung umsetzen.

## Effekt-Plugins (weitgehend umgesetzt)

Vom Nutzer am 9. Dezember 2026 als Konzept aufgenommen; erst auf ausdrückliche Aufforderung umsetzen. Am 9. Dezember 2026 freigegeben und umgesetzt: PLG-01, PLG-02, PLG-03, PLG-05, PLG-06, PLG-07, PLG-08 und PLG-09 sowie ein Teil von PLG-04 (Vertrag in `PLUGINS.md`); die übrigen Punkte bleiben vorgemerkt. Ziel: die eigenen Effekt-Webapps (Locate Echo, Verb Night, DA SKY, da_resonator) in PHASE nutzen, ohne sie in den Quellcode zu übernehmen. Sie werden beim Start oder später nachgeladen und bleiben eigenständige Webapps. Fremde VST3-Plugins sind ausdrücklich nicht Ziel.

- [x] **PLG-01 – Plugin-Format und API v1:** Jeder Effekt ist ein einzelnes Artefakt `<name>.phasefx.js` mit Manifest (ID, Name, Version, `apiVersion`, Kanäle, Latenz, vorgeschlagene Verwendung: Track-FX-Typ, Send, Master-Slot), Parameterliste im Schema von `FxControl`, Worklet-Code und Factory `create(context, { wet })`. Die Factory liefert Ein-/Ausgang, die Regler als echte `AudioParam`s (sample-genau für P-Locks und Sequencer), `align()` für den Transport-Start und `dispose()`. Tempo sowie Grundton und Skala reicht PHASE an das Plugin durch. Plugins müssen auch im `OfflineAudioContext` laufen.
- [x] **PLG-02 – Optionale eigene Oberfläche** (umgesetzt als iframe statt Web Component, Begründung in `PLUGINS.md`; Fenster mit Host-Objekt im Resonator-Slot, in Send 1 / 2 und – auf Wunsch des Nutzers vom 9. Dezember 2026 – auch in Track FX: Das Panel zeigt Grundregler aus `manifest.panel`, **Öffnen** die eigene Oberfläche mit allen Parametern, im P-Lock-Modus als Locks; Erweiterung 1.2, Vorlage Locate Echo; „Parametermenü öffnen“ aus dem Fenster ist nicht umgesetzt)**:** Ein Plugin kann eine eigene Oberfläche als Web Component (Shadow DOM) mitliefern. Sie spricht nie direkt mit dem Audio-Knoten, sondern nur über ein Host-Objekt von PHASE (Werte lesen/setzen und abonnieren, Tempo, Mess-/Pegeldaten, Parametermenü öffnen), damit Patch, P-Locks und Undo konsistent bleiben.
- [x] **PLG-03 – Effekt-Apps umbauen** (umgesetzt: Locate Echo, Verb Night und DA SKY je mit Grundreglern im Panel und ihrer Original-Oberfläche im Fenster – Vorlage Locate Echo, Anleitung in `PLUGIN-AGENT.md` –, da_resonator mit Oberfläche im festen Master-Slot)**:** Jede Effekt-App in Core (DSP, Manifest, Factory, optionale dialogtaugliche Oberfläche) und App-Hülle (Ein-/Ausgang, MIDI, Patch-Bank, Seiten-UI) trennen. Die Webapp nutzt den Core selbst weiter; ein zusätzlicher Build-Schritt (z. B. `npm run build:plugin`) erzeugt das `.phasefx.js`. Reihenfolge: zuerst Locate Echo als Prototyp, danach da_resonator, Verb Night und DA SKY.
- [ ] **PLG-04 – Plugin-Ordner in den Studio-Einstellungen** (teilweise: Ordner, Liste und Zuordnung umgesetzt; der gewählte Ordner darf ein Projektordner wie C:\Projekte sein, dann liest PHASE beim Start den Ordner `phasefx` jedes Projekts; ein Plugin lässt sich beliebig vielen Track-FX-Typen und Send 1 / 2 zuordnen; offen ist der Import-Fallback)**:** Neuer Abschnitt „Effekt-Plugins“. Den Ordner mit den Artefakten wählt der Nutzer über den Ordner-Dialog des Browsers (File System Access API; nur Chrome/Edge am Desktop); PHASE merkt sich ihn und fragt beim Start ggf. die Freigabe erneut an. Alle `*.phasefx.js` darin werden mit Name, Version und Status (geladen, Fehler, inkompatible API-Version) aufgelistet. Je Plugin festlegen, wofür es angeboten wird: Track FX mit Typ (Saturation, Modulation, Delay, Reverb) und/oder Send. Hinweis, dass Plugins ausführbarer Code sind. Fallback für andere Browser und das Smartphone: Plugin-Dateien importieren und im Browser speichern. Keine externen Dienste oder Uploads.
- [x] **PLG-05 – Plugins in Track FX** (Modus-Menü, Überblendung, Grundregler und der Knopf „Öffnen“ umgesetzt; den zwischenzeitlich gestrichenen Knopf hat der Nutzer am 9. Dezember 2026 wieder gewünscht)**:** Die vier Typ-Panels bleiben unverändert. Im Modus-Menü eines Typs erscheinen zusätzlich die ihm zugeordneten Plugins; der Wechsel zwischen eingebautem Modus und Plugin wird überblendet. Ist ein Plugin gewählt, zeigt das Panel dessen Standard-Regler aus dem Manifest und einen Knopf „Öffnen“, der die eigene Oberfläche in einem nicht modalen, verschiebbaren Dialog öffnet. Kein Auf-/Zuklappen oder Maximieren der Panels.
- [x] **PLG-06 – Plugin-Parameter modulierbar:** Plugin-Parameter erhalten den Namensraum `plugin.<id>.<param>`. `PARAMETER_REGISTRY` lernt dafür dynamische, zur Laufzeit geprüfte Einträge, sodass P-Locks, Track-Matrix-Modulation und Parametermenü wie bei eingebauten Reglern funktionieren (keine stillen Opt-outs).
- [x] **PLG-07 – Space wird zu Send 1 und Send 2** (umgesetzt mit Regler „Send 1 → 2“, abgegriffen vor dem Return von Send 1, für Reihe statt nur parallel; auf Wunsch des Nutzers kommen die Rückwege jetzt vor Kompressor und Stereobreite zur Summe, auch in älteren Projekten – mit eingeschaltetem Dynamics / Stereo klingen diese daher anders; abweichend vom ursprünglichen Text stehen Send 1 und Send 2 auf Wunsch des Nutzers vom 9. Dezember 2026 wieder als zwei Register statt untereinander)**:** Die Delay-/Reverb-Tabs der Master-Sektion durch zwei untereinander angeordnete Send-Panels mit eigenem An/Aus ersetzen. Jeder Send kann beliebige eingebaute Effektmodi oder dafür freigegebene Plugins verwenden (Plugin wieder mit Standard-Reglern und „Öffnen“-Dialog). Die Send-Regler der Tracks heißen „Send 1/2“. Bestehende Projekte migrieren: Delay → Send 1, Reverb → Send 2, einschließlich Parameter-IDs, P-Locks und Modulationszielen; alte Projekte klingen danach gleich. Platzbedarf im Layout prüfen.
- [x] **PLG-08 – Fester da_resonator-Slot im Master** (Mono-Bass steht in der Spalte Dynamics / Stereo und wirkt nach der Stereobreite, also auch auf die Sends)**:** Mono-Bass aus dem Output-Modul ins Stereo-Modul verschieben (Projekte mit eingeschaltetem Mono-Bass klingen unverändert). An seine Stelle tritt ein fester Resonator-Slot mit Standard-Reglern, An/Aus und „Öffnen“-Dialog; in der Kette nach der Summe mit den Sends und vor dem Limiter. Der Slot erwartet das Plugin `da-resonator` aus dem Plugin-Ordner; fehlt es, zeigt das Panel einen Hinweis und bleibt auf Bypass. Limiter, Pegelanzeigen und Scopes bleiben immer hinter der Kette.
- [x] **PLG-09 – Speichern und fehlende Plugins:** Projekte und Patches speichern Plugin-ID, Version und Werte. Fehlt ein Plugin beim Laden, wird der Slot auf Bypass gesetzt und angezeigt, was fehlt; die gespeicherten Werte bleiben erhalten. Unbekannte Parameter einer neueren oder älteren Plugin-Version werden ignoriert, fehlende mit Defaults belegt.

## Aufnahme und Export (offen)

Vom Nutzer am 10. Dezember 2026 aufgenommen; erst auf ausdrückliche Aufforderung umsetzen.

- [x] **REC-01 – Audio-Aufnahme ohne Zeitlimit:** Ein eigener Knopf in der Titelleiste (z. B. „AUDIO REC“ mit roter Lampe), klar getrennt von Live Rec (Noten) und Sampling (Samples bis 48 s). Er nimmt in Echtzeit auf, was zu hören ist, und zeigt währenddessen laufende Zeit und Dateigröße. Audio startet nur nach einer Benutzerinteraktion; keine externen Dienste oder Uploads.
  - **Quelle:** standardmäßig die Gesamtsumme nach Master FX und Limiter; wahlweise ein einzelner Track nach seinen Effekten und seinem Pegel (wie beim Sampling).
  - **Konfigurationsdialog:** Alle folgenden Einstellungen sind dort wählbar und werden gemerkt. Voreinstellung jeweils der erste Eintrag.
    - **Speichern:** direkt in eine Datei, die beim Start über den Speichern-Dialog des Browsers gewählt wird (File System Access API, Chrome/Edge am Desktop). PHASE schreibt laufend in diese Datei, der Arbeitsspeicher füllt sich nicht, die Länge ist nur durch den Plattenplatz begrenzt. **Oder** Aufnahme im Speicher sammeln und beim Stoppen als Download speichern; das ist zugleich der Fallback für andere Browser und das Smartphone, dann durch den Arbeitsspeicher begrenzt.
    - **Format:** WAV mit 24 Bit oder 16 Bit, in der Abtastrate des Audio-Kontexts. Eine WAV-Datei endet bei 4 GB (bei 48 kHz / 24 Bit Stereo gut 4 Stunden); dann sauber beenden und darauf hinweisen. RF64 für längere Aufnahmen erst bei Bedarf.
    - **Start:** frei per Klick (Start und Stopp unabhängig vom Transport), **oder** an den Transport gekoppelt: Die Aufnahme startet sample-genau mit Play und endet mit Stop.
  - **Hinweise in der Bedienung:** Es ist eine Echtzeitaufnahme; Aussetzer durch Überlast landen mit in der Datei (anders als beim WAV-Export). Eine unterbrochene Aufnahme (Tab geschlossen, Fehler) soll eine gültige WAV-Datei bis zum letzten geschriebenen Block hinterlassen.
  - **Umsetzung:** Direktaufnahmen landen blockweise in einer WAV im privaten Browserspeicher. Beim Stoppen kopiert PHASE sie an das gewählte Ziel. Bei Tab-Abbruch oder Kopierfehler lässt sie sich aus den Studio-Einstellungen wiederherstellen. Die Browser-Speicherquote kann vor dem freien Plattenplatz erreicht sein. Der RAM-Fallback übersteht das Schließen des Tabs nicht. Einzeltracks werden passiv abgegriffen, gemeinsame Sends bleiben in der Summe.
- [ ] **EXP-01 – WAV-Export gründlich von Hand prüfen:** Kein automatischer Test (Projektvorgabe), sondern eine Prüfung im Browser mit Protokoll der Ergebnisse. Mindestens: alle Effekt-Plugins (Locate Echo, Verb Night, DA SKY, da_resonator) in Track FX, in Send 1 / 2 und im Resonator-Slot; P-Locks und Track-Matrix-Modulation auf Plugin-Reglern; Tempo-Sync; Ausklang am Ende; Pattern-Ketten und Taktlängen; Vergleich mit dem, was live zu hören ist; Projekte ohne Plugins klingen wie bisher. Gefundene Abweichungen als eigene Backlog-Punkte festhalten.

## Mix (offen)

Vom Nutzer am 10. Dezember 2026 aufgenommen; erst auf ausdrückliche Aufforderung umsetzen. Ziel: präzise Mischwerkzeuge pro Spur. Für die Summe übernimmt das der da_resonator-Slot im Master (10-Band-EQ mit Güte je Band, DYN EQ, Analyse); pro Spur fehlen sie bisher.

- [x] **MIX-01 – Channel Strip pro Spur** (umgesetzt als Patch-Modul mit Gesamt-Bypass, ziehbarem Frequenzgang aus Filtern und EQ, Spur-Spektrum und integriertem Dynamics-Worklet; De-Esser vertagt)**:** Fest eingebauter Kanalzug je Track in einem eigenen Register „Mix“ zwischen „Effects“ und „Relations“. Das Effects-Register ist mit vier Spalten voll, und als Plugin würde der Strip einen der vier Effekt-Slots belegen; deshalb eingebaut und unabhängig von den Track FX.
  - **Filter:** Hoch- und Tiefpass mit 12 oder 24 dB/Oktave.
  - **Parametrischer EQ:** vier Bänder (unten Shelf oder Glocke, zwei Glocken, oben Shelf oder Glocke), je Frequenz, Gain und Güte; ziehbare Kurve über dem Spektrum der Spur.
  - **Kompressor:** Threshold, Ratio, Attack, Release, Knee, Makeup, Mix (Parallelkompression), Hochpass im Detektor, Gain-Reduction-Anzeige. Er hört nur auf die eigene Spur, **kein Sidechain**: Ducking durch andere Spuren bleibt bei Relations, das Pumpen des ganzen Mixes beim Master-Kompressor.
  - **Transient-Shaper:** Attack und Sustain.
  - **Gate / Expander:** Threshold, Range, Attack, Hold, Release.
  - **Reihenfolge und Position:** EQ vor oder nach dem Kompressor umschaltbar; der Strip wirkt wahlweise vor oder nach den Track FX (Standard: vor).
  - **Optional:** De-Esser als dynamischer Modus des oberen EQ-Bands, für Gesang mit DA_VOICE.
  - **Bedienung:** Gesamt-Bypass pro Spur und An/Aus pro Modul. Die Zahl am Register zeigt wie bei „Effects“ die eingeschalteten Teile.
  - **Technik:** ohne Lookahead, also ohne Latenz. Alle Regler bekommen eine `parameterId` aus `PARAMETER_REGISTRY` (P-Locks, Track-Matrix, MIDI Learn). Läuft auch im WAV-Export. Neue und bestehende Projekte starten mit allen Modulen auf BYPASS und klingen unverändert; der Gesamt-Bypass steht dabei auf ON, damit ein Modul mit einem Klick wirkt.
  - **Nicht enthalten:** Sättigung (eigener Effekt-Slot und Heat im Master), Limiter pro Spur (am Ende sitzt der True-Peak-Limiter), M/S.
  - Die Registerleiste wurde bei 1280 × 768 geprüft.

## Sample-Werkzeuge (weitgehend umgesetzt)

Vom Nutzer am 10. Dezember 2026 aufgenommen; erst auf ausdrückliche Aufforderung umsetzen.

- [x] **SMP-01 – Samples mit einem Plugin bearbeiten, zuerst da_fiasco** (umgesetzt mit Fiasco LAB; die Punkte unter „Später“ sind offen): Ein Plugin kann als Sample-Werkzeug dienen. Als erstes die komplette da_fiasco-App als eigenes großes Artefakt (z. B. `fiasco-lab.phasefx.js`), getrennt von den Effekt-Plugins aus `FIASCO-PLUGIN-AGENT.md`. Dort spielen Latenz und doppelte Sequencer keine Rolle, und die eigenen Sequencer, Macros und Modulatoren der App sind ein Vorteil.
  - **Ort:** Im Dialog „Sample bearbeiten“ (Sampling) ein Knopf „MIT FIASCO BEARBEITEN“ neben VORHÖREN; bei mehreren Werkzeugen eine Auswahl. Er öffnet das Plugin-Fenster mit den Seiten TIME, FX und ANIMATE. PERFORM entfällt auf Wunsch des Nutzers, weil das Ergebnis nur Reglerstellungen enthält und keine gespielten Bewegungen; die vier Makros und PAD X/Y stehen als Regler neben MAIN. Das Fenster öffnet groß und lässt sich neben den Editor stellen. Das getrimmte Sample ist der Loop, den das Werkzeug bearbeitet.
  - **Vorhören:** Das Werkzeug spielt den Loop im Projekttempo über die Vorhör-Ausgabe des Sampling-Dialogs, unabhängig vom Sequencer. Abspielen und Stoppen im Fenster.
  - **Übernehmen:** mit einer Länge in Takten. PHASE rendert offline (`OfflineAudioContext`) und legt das Ergebnis als **neue Aufnahme** in den Editor; das Original bleibt erhalten, auch nach mehrmaligem Übernehmen. Danach Trim, Loop, Crossfade, Speichern und Zuweisen wie bisher. Höchstens 48 s, die Grenze der Aufnahmen.
  - **Vertrag (Erweiterung 1.3):** Ein neuer Einsatzort `sample` in `uses` statt einer festen ID wie beim Resonator-Slot, damit später auch andere Apps (z. B. da_orbit) Sample-Werkzeug sein können. Dazu:
    - eine Erzeugungsoption für das Sample, damit es auch im Offline-Render ab dem ersten Sample anliegt
    - Abspielen und Stoppen des Werkzeugs
    - die Platzierung `sample` für das Fenster
    - der Zustand nach Erweiterung 1.1 (bei da_fiasco das vorhandene Preset-JSON)
    - Dokumentation in `PLUGINS.md` und `PLUGIN-AGENT.md`
  - **In da_fiasco:** ganze Engine und komplette Oberfläche im Artefakt, die Oberfläche über einen Host-Adapter nach dem Vorbild da_resonator. Im eingebetteten Betrieb ohne Quellenwahl, LIVE IN und MIDI, denn das Sample kommt von PHASE. Der Prozessor registriert sich unter `PHASEFX_PROCESSOR`, nicht als `debacle`.
  - **Bedienung:** Neue Knöpfe im Dialog übernehmen die vorhandenen Stile, Vorbild ist der Knopf VORHÖREN (`small-button`).
  - **Später:** die verwendeten Einstellungen mit dem Ergebnis speichern, damit „Erneut bearbeiten“ möglich ist.
  - **Bewusst nicht:** da_fiasco als fester Live-Slot im Master oder in den Tracks. Sequencer und Modulation wären doppelt, und PHASE gleicht die Latenz nicht aus.
- [x] **SMP-02 – Vorhandene Samples bearbeiten, Zoom und eigene Wellenformen** (Vom Nutzer am 13. Dezember 2026 beauftragt):
  - **Wellenform:** Das Sampler-Display zeigt auch importierte und eigene Samples; Start, Ende und Loop lassen sich darin ziehen.
  - **Zoom:** im Editor und im Sampler-Display mit − und +, Fit und Strg + Mausrad wie in der Piano Roll, bis auf einzelne Samples. Im Editor zusätzlich ZUM START und ZUM ENDE.
  - **Bearbeiten:** Custom-Samples aus der Bibliothek, Factory-Samples aus einer Liste im Editor, das Sample eines Tracks über EDIT im Sampler. Factory-Samples bleiben erhalten, gespeicherte lassen sich ersetzen oder als neue ablegen.

## Weiter geltende Projektvorgaben

- Keine Tests anlegen, schreiben oder ausführen; keine Test-Abhängigkeiten hinzufügen.
- Die bestehenden acht Tracks, drei LFOs je Track und das Keyboard mit vier Oktaven berücksichtigen.
- Neue offene Backlog-Punkte erst nach ausdrücklicher Aufforderung umsetzen.
