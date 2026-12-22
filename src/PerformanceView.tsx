import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, PointerEvent, ReactNode } from "react";
import { Clapperboard, Grid3X3, Hand, Layers3, Lock, Pencil, RotateCcw, SlidersHorizontal, Waves } from "lucide-react";
import type { SynthEngine } from "./audio";
import { PerformanceHelp } from "./HelpDialog";
import { IconButton, Knob, PanelHeader, SettingsSegments, Slider, formatHz, percent } from "./components";
import { ENGINES, PATTERN_COUNT, audibleTracks, patternHasContent, patternLabel, trackTitle } from "./model";
import type { Project } from "./model";
import { MacroDialog, SceneDialog, macroSummary } from "./PerformanceDialogs";
import { PUNCHES, REPEAT_TICKS, setupOf } from "./performance-model";
import type { PerformanceSetup, Punch } from "./performance-model";
import { freeTracks, jam, performed, useJam } from "./performance";
import { exampleScenes, jamControls, sceneHolds } from "./performance-controls";
import { FILTER_DEAD, filterFrequencies } from "./performance-filter";
import { useTrackMeters } from "./track-meters";

/** Keys by their place on the keyboard; the labels are those of a German one.
 * T, R, Space and Escape keep what they do everywhere. */
const TRACK_KEYS = ["Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "Digit6", "Digit7", "Digit8", "Digit9", "Digit0", "Minus", "Equal"];
const TRACK_LABELS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "ß", "´"];
const PATTERN_KEYS = ["KeyQ", "KeyW", "KeyE", "KeyY", "KeyU", "KeyI", "KeyO", "KeyP"];
const PATTERN_LABELS = ["Q", "W", "E", "Z", "U", "I", "O", "P"];
const SCENE_KEYS = ["KeyA", "KeyS", "KeyD", "KeyF", "KeyG", "KeyH", "KeyJ", "KeyK"];
const SCENE_LABELS = ["A", "S", "D", "F", "G", "H", "J", "K"];
const PUNCH_KEYS: Record<Punch, { code: string; label: string }> = {
  fill: { code: "KeyZ", label: "Y" }, repeat: { code: "KeyX", label: "X" }, dub: { code: "KeyC", label: "C" }, cut: { code: "KeyV", label: "V" },
};
const LATCH_KEY = "KeyB", RESET_KEY = "KeyN";
const TIMINGS = [{ id: "now", label: "Sofort" }, { id: "bar", label: "Takt" }, { id: "pass", label: "Pattern-Ende" }] as const;

/** A pad takes no focus: a second finger would take it from a held one, and
 * Enter would press it again. Space must reach Play, so nobody else keeps it. */
const unfocus = (event: { preventDefault: () => void }) => {
  event.preventDefault();
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
};

/** A pad that acts from the moment it is pressed until it is released. Enter
 * plays it from the keyboard; Space stays play and stop. */
function Pad({ id, onPress, className = "", style, pressed, label, title, disabled, children }: {
  id: string;
  onPress: (shift: boolean) => ((cancelled: boolean) => void) | void;
  className?: string;
  style?: CSSProperties;
  pressed?: boolean;
  label: string;
  title?: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  const key = `pad:${id}`;
  return <button type="button" className={`jam-pad ${className}`} style={style} aria-label={label} aria-pressed={pressed} title={title ?? label} disabled={disabled}
    onMouseDown={unfocus}
    onPointerDown={(event: PointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      const { shiftKey } = event;
      jamControls.press(key, () => onPress(shiftKey));
    }}
    onPointerUp={() => jamControls.release(key)}
    onPointerCancel={() => jamControls.release(key, true)}
    onLostPointerCapture={() => jamControls.release(key, true)}
    onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); const { shiftKey } = event; if (!event.repeat) jamControls.press(key, () => onPress(shiftKey)); } }}
    onKeyUp={(event) => { if (event.key === "Enter") jamControls.release(key); }}
    onBlur={() => jamControls.release(key, true)}>
    {children}
  </button>;
}

/** Where the pattern is: bar and beat, and the way to the end of its pass. */
function Position({ progress, playing }: { progress: () => { ticks: number; pass: number } | null; playing: boolean }) {
  const text = useRef<HTMLSpanElement>(null), bar = useRef<HTMLSpanElement>(null), beats = useRef<HTMLSpanElement>(null);
  const read = useRef(progress);
  read.current = progress;
  useEffect(() => {
    let frame = 0;
    const paint = () => {
      const at = read.current(), beat = at ? Math.floor(at.ticks / 8) % 4 : -1;
      if (text.current) text.current.textContent = !at ? "TAKT –"
        : `TAKT ${Math.floor(at.ticks % at.pass / 32) + 1 || 1}${Number.isFinite(at.pass) ? ` / ${Math.ceil(at.pass / 32)}` : ""}`;
      if (bar.current) bar.current.style.transform = `scaleX(${at ? Number.isFinite(at.pass) ? at.ticks % at.pass / at.pass : at.ticks % 32 / 32 : 0})`;
      beats.current?.childNodes.forEach((node, i) => (node as HTMLElement).classList.toggle("lit", i === beat));
      if (playing) frame = requestAnimationFrame(paint);
    };
    paint();
    return () => cancelAnimationFrame(frame);
  }, [playing]);
  return <span className="jam-position">
    <span className="tag" ref={text}>TAKT –</span>
    <span className="jam-beats" ref={beats} aria-hidden="true"><i /><i /><i /><i /></span>
    <span className="jam-progress" title="Weg bis zum Ende des Pattern-Durchlaufs" aria-hidden="true"><span ref={bar} /></span>
  </span>;
}

/** A low-pass to the left, a high-pass to the right, resonance upwards. */
function FilterPad() {
  const { filter, latch } = useJam();
  const move = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const x = Math.max(-1, Math.min(1, (event.clientX - box.left) / box.width * 2 - 1));
    jamControls.filter({ x, y: Math.max(0, Math.min(1, 1 - (event.clientY - box.top) / box.height)) });
  };
  const release = (cancelled: boolean) => { if (cancelled || !jam.get().latch) jamControls.filter(null); };
  const { low, high } = filterFrequencies(filter ?? { x: 0, y: 0 }), peak = (filter?.y ?? 0) * 34;
  // The curve of the display: 20 Hz to 20 kHz on 300 points of width.
  const at = (hz: number) => Math.log(hz / 20) / Math.log(1000) * 300;
  const curve = !filter ? "M0 62H300" : filter.x < 0
    ? `M0 62H${at(low) - 34}Q${at(low) - 8} 62 ${at(low)} ${62 - peak}L${at(low) + 40} 150V150`
    : `M${at(high) - 40} 150L${at(high)} ${62 - peak}Q${at(high) + 8} 62 ${at(high) + 34} 62H300`;
  const text = !filter ? "OFFEN" : filter.x < 0 ? `LOW-PASS ${formatHz(low)}` : `HIGH-PASS ${formatHz(high)}`;
  return <div className={`jam-filter ${filter ? "on" : ""}`} role="img" aria-label={`Filter-Pad: ${text}`}
    title="Links Low-Pass, rechts High-Pass, nach oben mehr Resonanz. Loslassen öffnet wieder, mit LATCH bleibt die Stellung."
    onMouseDown={unfocus}
    onPointerDown={(event) => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      jamControls.press("pad:filter", () => release);
      move(event);
    }}
    onPointerMove={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) move(event); }}
    onPointerUp={() => jamControls.release("pad:filter")}
    onPointerCancel={() => jamControls.release("pad:filter", true)}
    onLostPointerCapture={() => jamControls.release("pad:filter", true)}
    onDoubleClick={() => jamControls.filter(null)}>
    <svg className="heat-graph" viewBox="0 0 300 150" preserveAspectRatio="none" aria-hidden="true">
      <path className="fx-grid" d="M75 0V150M150 0V150M225 0V150M0 50H300M0 100H300" />
      <path d={curve} />
    </svg>
    {filter && <i style={{ left: `${(filter.x + 1) * 50}%`, top: `${(1 - filter.y) * 100}%` }} aria-hidden="true" />}
    <span>LOW-PASS</span><output>{text}{latch && filter ? " · LATCH" : ""}</output><span>HIGH-PASS</span>
  </div>;
}

export default function Performance({ project, engine, playing, progress, cuedPattern, fill, onSetup, onSend }: {
  project: Project;
  engine?: SynthEngine;
  playing: boolean;
  progress: () => { ticks: number; pass: number } | null;
  cuedPattern: number | null;
  /** The sequencer's own FILL switch. */
  fill: boolean;
  /** `step`: starts an undo step. */
  onSetup: (change: Partial<PerformanceSetup>, step: boolean) => void;
  onSend: (send: 0 | 1) => void;
}) {
  const state = useJam(), setup = setupOf(project), root = useRef<HTMLElement | null>(null);
  const [dialog, setDialog] = useState<{ kind: "scene" | "macro"; index: number } | null>(null);
  /** The changes of one open dialog are one undo step. */
  const edited = useRef(false);
  const open = (kind: "scene" | "macro", index: number) => { jamControls.releaseAll(); edited.current = false; setDialog({ kind, index }); };
  const edit = (change: Partial<PerformanceSetup>) => { onSetup(change, !edited.current); edited.current = true; };
  const { tracks, activePattern } = project;
  const shown = performed(project, state), audible = audibleTracks(shown.tracks), free = freeTracks(tracks);
  const filled = useMemo(() => Array.from({ length: PATTERN_COUNT }, (_, i) => tracks.some((track) => track.patterns[i] && patternHasContent(track.patterns[i]))), [tracks]);
  const waitingPattern = state.launches.find(({ pattern }) => pattern !== undefined)?.pattern ?? cuedPattern;
  const waitingScene = state.launches.find(({ scene }) => scene !== undefined)?.scene;
  const waitingMute = (track: number) => state.launches.some(({ mutes, scene }) => mutes?.[track] !== undefined &&
    (scene === undefined || mutes[track] !== tracks[track].mute));

  const bars = useRef<(HTMLSpanElement | null)[]>([]);
  useTrackMeters(engine, root, (track, level) => {
    const bar = bars.current[track];
    if (bar) bar.style.transform = `scaleX(${level})`;
  });

  const storeScene = (index: number) => {
    onSetup({ scenes: setup.scenes.map((scene, i) => i === index ? jamControls.capture(`SZENE ${i + 1}`) : scene) }, true);
  };
  const pressScene = (index: number) => { if (setup.scenes[index]) jamControls.scene(index); else storeScene(index); };
  const actions = useRef({ pressScene, dialog });
  actions.current = { pressScene, dialog };
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (event.ctrlKey || event.metaKey || event.altKey || actions.current.dialog || document.querySelector('[role="dialog"]') ||
        target.closest('input:not([type="range"]),select,textarea,[contenteditable="true"]')) return;
      const code = event.code, key = `key:${code}`;
      const track = TRACK_KEYS.indexOf(code), pattern = PATTERN_KEYS.indexOf(code), scene = SCENE_KEYS.indexOf(code);
      const punch = PUNCHES.find((id) => PUNCH_KEYS[id].code === code);
      if (track < 0 && pattern < 0 && scene < 0 && !punch && code !== LATCH_KEY && code !== RESET_KEY) return;
      event.preventDefault();
      if (event.repeat) return;
      if (track >= 0) jamControls.press(key, () => jamControls.track(track, event.shiftKey));
      else if (pattern >= 0) jamControls.pattern(pattern + (event.shiftKey ? 8 : 0));
      else if (scene >= 0) actions.current.pressScene(scene);
      else if (punch) jamControls.press(`key:${punch}`, () => jamControls.punch(punch));
      else if (code === LATCH_KEY) jamControls.latch();
      else jamControls.reset();
    };
    const keyup = (event: KeyboardEvent) => {
      if (event.key === "Shift") jamControls.switchMarked();
      const punch = PUNCHES.find((id) => PUNCH_KEYS[id].code === event.code);
      jamControls.release(`key:${punch ?? event.code}`);
    };
    // Shift may be released in another window or view.
    const away = () => { jamControls.releaseAll(); jamControls.switchMarked(); };
    window.addEventListener("keydown", keydown);
    window.addEventListener("keyup", keyup);
    window.addEventListener("blur", away);
    return () => {
      window.removeEventListener("keydown", keydown);
      window.removeEventListener("keyup", keyup);
      window.removeEventListener("blur", away);
      away();
    };
  }, []);

  const group = (punch: "repeat" | "dub" | "cut", name: string) => <div className="jam-group" role="group" aria-label={`Tracks für ${name}`}>
    {tracks.map((track, i) => {
      const on = setup[punch].tracks.includes(i);
      return <button key={track.id} type="button" className={`relation-track ${free[i] ? "is-free" : ""}`} aria-pressed={on} style={{ "--track-color": track.color } as CSSProperties}
        title={`${name} · Track ${i + 1} · ${trackTitle(track)}: ${on ? "gehört dazu" : "bleibt unberührt"}`}
        onClick={() => onSetup({ [punch]: { ...setup[punch], tracks: on ? setup[punch].tracks.filter((id) => id !== i) : [...setup[punch].tracks, i].sort((a, b) => a - b) } }, true)}>
        <b>{String(i + 1).padStart(2, "0")}</b>
      </button>;
    })}
  </div>;
  const send = project.masterFx.sends[setup.dub.send], sendOff = !project.masterFx.enabled || !send.enabled;
  const fillTrigs = tracks.some(({ mode, patterns }) => {
    const { steps, notes, length } = patterns[activePattern];
    return mode === "step" ? steps.some((step, i) => i < length && step.on && step.condition === "fill") : notes.some((note) => note.condition === "fill");
  });
  const punchRows: Record<Punch, { name: string; text: string; options: ReactNode }> = {
    fill: { name: "FILL", text: "Spielt die Trigs mit der Bedingung Fill", options: <p className="module-note">{fill ? "FILL ist im Sequencer eingeschaltet."
      : fillTrigs ? "Spielt die Trigs mit der Bedingung Fill." : `Pattern ${patternLabel(activePattern)} hat keine Trigs mit der Bedingung Fill (Step-Dialog, Condition).`}</p> },
    repeat: { name: "REPEAT", text: "Wiederholt die letzten Trigs der gewählten Tracks im Raster", options: <>
      <SettingsSegments label="Raster von REPEAT" value={setup.repeat.ticks} options={REPEAT_TICKS.map((id) => ({ id: id as number, label: `1/${32 / id}` }))}
        onChange={(ticks) => onSetup({ repeat: { ...setup.repeat, ticks } }, true)} />
      {group("repeat", "REPEAT")}</> },
    dub: { name: "DUB", text: "Schickt die gewählten Tracks in einen Send-Effekt", options: <>
      <SettingsSegments label="Send von DUB" value={setup.dub.send} options={[{ id: 0 as 0 | 1, label: "Send 1" }, { id: 1 as 0 | 1, label: "Send 2" }]}
        onChange={(id) => onSetup({ dub: { ...setup.dub, send: id } }, true)} />
      {sendOff ? <>
        <button type="button" className="small-button" onClick={() => onSend(setup.dub.send)}>Send einschalten</button>
        <p className="module-note">Send {setup.dub.send + 1} ist in Master FX aus, DUB ist so nicht zu hören.</p>
      </> : <>
        <Slider modulation={false} aria-label="Stärke von DUB" value={setup.dub.amount} defaultValue={.8} onChange={(amount) => onSetup({ dub: { ...setup.dub, amount } }, false)} />
        {group("dub", "DUB")}
      </>}</> },
    cut: { name: "CUT", text: "Schaltet die gewählten Tracks stumm", options: group("cut", "CUT") },
  };
  const timing = (kind: keyof PerformanceSetup["timing"], name: string) => <SettingsSegments label={`Start: ${name}`} value={setup.timing[kind]}
    options={kind === "mute" ? TIMINGS.slice(0, 2) : TIMINGS} onChange={(value) => onSetup({ timing: { ...setup.timing, [kind]: value } }, false)} />;

  return <section className="studio-panel performance-panel" id="workspace-panel-performance" role="tabpanel" aria-labelledby="workspace-tab-performance" ref={root}
    onContextMenu={(event) => event.preventDefault()}>
    <PanelHeader
      context={<><Position progress={progress} playing={playing} /><PerformanceHelp /></>}
      actions={<>
        <button type="button" className={`master-toggle ${state.latch ? "on" : ""}`} aria-pressed={state.latch}
          title="LATCH: Punch-Effekte und Filter-Pad bleiben nach dem Loslassen an. Noch einmal drücken löst sie. (B)" onClick={() => jamControls.latch()}>
          <Lock size={13} aria-hidden="true" /> LATCH <kbd>B</kbd>
        </button>
        <button type="button" className="master-toggle" title="Punch-Effekte, Makros, Filter und alles Wartende zurücknehmen; Mutes und Pattern bleiben (N)" onClick={() => jamControls.reset()}>
          <RotateCcw size={13} aria-hidden="true" /> RESET <kbd>N</kbd>
        </button>
      </>} />
    <div className="master-editor master-grid performance-grid">
      <section className="module master-module">
        <div className="module-title"><h3><Grid3X3 size={12} aria-hidden="true" /> Pattern</h3><div className="module-actions">{timing("pattern", "Pattern")}</div></div>
        <div className="jam-pads jam-patterns">
          {filled.map((has, i) => <Pad key={i} id={`pattern${i}`} label={`Pattern ${patternLabel(i)}`}
            title={`Pattern ${patternLabel(i)}${has ? "" : " · leer"}${waitingPattern === i ? " · wartet, noch einmal: zurücknehmen" : ""}`}
            className={`${i === activePattern ? "selected" : ""} ${i === waitingPattern && i !== activePattern ? "cued" : ""} ${has ? "" : "is-empty"}`}
            pressed={i === activePattern} onPress={() => jamControls.pattern(i)}>
            <strong>{patternLabel(i)}</strong><kbd>{i > 7 ? "⇧" : ""}{PATTERN_LABELS[i % 8]}</kbd>
          </Pad>)}
        </div>
      </section>
      <section className="module master-module">
        <div className="module-title"><h3><Layers3 size={12} aria-hidden="true" /> Tracks</h3><div className="module-actions">{timing("mute", "Track-Mutes")}</div></div>
        <div className="jam-pads jam-tracks">
          {tracks.map((track, i) => {
            const title = trackTitle(track), held = state.flips.has(i), waiting = waitingMute(i), marked = state.marked.has(i);
            const status = free[i] ? "FREI" : marked ? "VORGEMERKT" : shown.tracks[i].mute ? "STUMM" : audible[i] ? "AN" : "SOLO AUS";
            return <Pad key={track.id} id={`track${i}`} label={`Track ${i + 1} · ${title} · ${status}`} disabled={free[i]} pressed={audible[i]}
              title={free[i] ? `Track ${i + 1} ist frei` : `Track ${i + 1} · ${title}: tippen schaltet um, halten nur für die Dauer des Drucks · Shift + Klick: mehrere vormerken, beim Loslassen von Shift alle umschalten${!audible[i] && !shown.tracks[i].mute ? " · still, weil ein anderer Track auf Solo steht" : ""}`}
              className={`jam-track ${audible[i] ? "sounding" : ""} ${waiting ? "cued" : ""} ${held ? "held" : ""} ${marked ? "pending" : ""}`} style={{ "--track-color": track.color } as CSSProperties}
              onPress={(shift) => jamControls.track(i, shift)}>
              <span className="jam-pad-top"><b>{String(i + 1).padStart(2, "0")}</b><span>{ENGINES.find(({ id }) => id === track.patch.engine)?.short}</span><kbd>{TRACK_LABELS[i]}</kbd></span>
              <strong>{title}</strong>
              <small>{status}</small>
              <span className="rack-track-meter" aria-hidden="true"><span ref={(node) => { bars.current[i] = node; }} /></span>
            </Pad>;
          })}
        </div>
      </section>
      <section className="module master-module">
        <div className="module-title"><h3><Waves size={12} aria-hidden="true" /> Filter</h3></div>
        <FilterPad />
      </section>
      <section className="module master-module">
        <div className="module-title"><h3><Clapperboard size={12} aria-hidden="true" /> Szenen</h3><div className="module-actions">
          {setup.scenes.every((scene) => !scene) && <button type="button" className="small-button" title="Sieben Szenen aus den Tracks dieses Projekts anlegen" onClick={() => onSetup({ scenes: exampleScenes(project) }, true)}>Beispiele</button>}
          {timing("scene", "Szenen")}</div></div>
        <div className="jam-pads jam-scenes">
          {setup.scenes.map((scene, i) => {
            const active = !!scene && state.scene === i && sceneHolds(scene, project, jam.target);
            const parts = scene && [scene.mutes.filter((mute) => mute).length ? `${scene.mutes.filter((mute) => mute).length} stumm` : "alle an",
              scene.pattern !== null && patternLabel(scene.pattern), scene.bars > 0 && `${scene.bars} ${scene.bars === 1 ? "Takt" : "Takte"}`].filter(Boolean).join(" · ");
            return <div className="jam-cell" key={i} onContextMenu={() => { if (scene) open("scene", i); }}>
              <Pad id={`scene${i}`} label={scene ? `Szene ${i + 1} · ${scene.name}` : `Szene ${i + 1} · leer`} pressed={active}
                title={scene ? `${scene.name}: ${parts}${waitingScene === i ? " · wartet, noch einmal: zurücknehmen" : ""}` : "Speichert, was jetzt zu hören ist: Mutes und Makros"}
                className={`${active ? "selected" : ""} ${waitingScene === i ? "cued" : ""} ${scene ? "" : "is-empty"}`} onPress={() => pressScene(i)}>
                <strong>{scene?.name ?? "+ SPEICHERN"}</strong>{scene && <small>{parts}</small>}<kbd>{SCENE_LABELS[i]}</kbd>
              </Pad>
              {scene && <IconButton label={`Szene ${scene.name} bearbeiten`} onClick={() => open("scene", i)}><Pencil size={12} /></IconButton>}
            </div>;
          })}
        </div>
      </section>
      <section className="module master-module">
        <div className="module-title"><h3><Hand size={12} aria-hidden="true" /> Punch-Effekte</h3><small className="module-note">wirken, solange du drückst</small></div>
        <div className="jam-punches">
          {PUNCHES.map((id) => <div className="jam-punch" key={id}>
            <Pad id={id} label={punchRows[id].name} title={`${punchRows[id].text}, solange du drückst (${PUNCH_KEYS[id].label})`} className={state.punches.has(id) ? "selected" : ""} pressed={state.punches.has(id)}
              onPress={() => jamControls.punch(id)}><strong>{punchRows[id].name}</strong><kbd>{PUNCH_KEYS[id].label}</kbd></Pad>
            {punchRows[id].options}
          </div>)}
        </div>
      </section>
      <section className="module master-module">
        <div className="module-title"><h3><SlidersHorizontal size={12} aria-hidden="true" /> Makros</h3><small className="module-note">Doppelklick: zurück auf 0</small></div>
        <div className="jam-macros">
          {setup.macros.map((macro, i) => {
            const targets = macroSummary(macro, tracks);
            return <div className="jam-macro" key={i}>
              {/* A gesture over many tracks, not a parameter of one sound: it has no place in a track's matrix. */}
              <Knob modulation={false} label={macro.name} value={state.macros[i]} min={0} max={1} defaultValue={0} format={percent} onChange={(value) => jam.turn(i, value)} />
              <p className="module-note" title={targets.join("\n")}>{targets.length ? targets.slice(0, 3).join(", ") + (targets.length > 3 ? ` +${targets.length - 3}` : "") : "Keine Ziele"}</p>
              <button type="button" className="small-button" onClick={() => open("macro", i)}><Pencil size={11} aria-hidden="true" /> Ziele</button>
            </div>;
          })}
        </div>
      </section>
    </div>
    {dialog?.kind === "scene" && setup.scenes[dialog.index] && <SceneDialog key={dialog.index} project={project} scene={setup.scenes[dialog.index]!} macros={setup.macros} index={dialog.index}
      onChange={(scene) => edit({ scenes: setup.scenes.map((old, i) => i === dialog.index ? scene : old) })}
      onCapture={() => { const old = setup.scenes[dialog.index]!, now = jamControls.capture(old.name); edit({ scenes: setup.scenes.map((scene, i) => i === dialog.index ? { ...old, mutes: now.mutes, macros: now.macros } : scene) }); }}
      onClose={() => setDialog(null)} />}
    {dialog?.kind === "macro" && <MacroDialog key={dialog.index} project={project} macro={setup.macros[dialog.index]} index={dialog.index}
      onChange={(macro) => edit({ macros: setup.macros.map((old, i) => i === dialog.index ? macro : old) })} onClose={() => setDialog(null)} />}
  </section>;
}
/** Marks the tab while something of the view acts, also from other views. */
export function JamLight() {
  const state = useJam();
  const on = state.punches.size > 0 || state.macros.some((v) => v > 0) || !!state.filter && Math.abs(state.filter.x) > FILTER_DEAD;
  return on ? <i className="jam-light" title="Makros, Punch-Effekte oder Filter der Performance-Sicht wirken gerade" /> : null;
}
