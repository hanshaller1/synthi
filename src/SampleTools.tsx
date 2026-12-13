import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { SynthEngine } from "./audio";
import { formatTime, Select, SettingsSegments } from "./components";
import { createPeakLimiter } from "./master-limiter";
import { PluginRunner } from "./master-plugin";
import { HostedPluginWindow } from "./PluginWindow";
import { pluginsFor, usePluginHost } from "./plugin-host";
import type { LoadedPlugin } from "./plugin-host";
import { MAX_SAMPLE_SECONDS } from "./sample-recorder";
import type { Recording, SampleEdit } from "./sample-recorder";
import { copySource, prepareTool, renderTool, toolRegion, toolTiming } from "./sample-tool";
import type { ToolRegion } from "./sample-tool";
import { readStored, writeStored } from "./storage";

type Options = {
  /** What the tool works on: the take shown, or the template of its result. */
  take: Recording | null;
  edit: SampleEdit | null;
  name: string;
  /** The editor shows a result of the open tool; `restore` goes back. */
  derived: boolean;
  restore: () => void;
  open: boolean;
  audioReady: boolean;
  ensureAudio: () => Promise<SynthEngine>;
  tempo: number;
  busy: boolean;
  stopPreview: () => void;
  apply: (take: Recording, tool: string) => void;
  notify: (message: string) => void;
};

type Session = {
  plugin: LoadedPlugin;
  runner: PluginRunner;
  context: SynthEngine["context"];
  limiter: ReturnType<typeof createPeakLimiter>;
  region: ToolRegion;
  tempo: number;
  state: unknown;
  lifetime: AbortController;
};
const stateKey = (plugin: LoadedPlugin) => `sample-tool:${plugin.manifest.id}`;
const toolName = (plugin: LoadedPlugin) => plugin.manifest.id === "fiasco-lab" ? "Fiasco" : plugin.manifest.name;
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

function update(session: Session, source?: ReturnType<typeof copySource>) {
  const { runner, plugin, tempo, state } = session;
  if (!runner.update({ plugin, state, tempo, active: true, immediate: true, source }))
    throw new Error(`${plugin.manifest.name} konnte nicht gestartet werden: ${errorText(runner.failure)}`);
}
/** Ends a session: a playing tool fades out before its nodes go. */
function end({ plugin, runner, context, limiter, state, tempo, lifetime }: Session) {
  lifetime.abort();
  const free = () => { runner.dispose(); limiter.dispose(); };
  if (context.state !== "running") { free(); return; }
  try { runner.update({ plugin, state, tempo, active: false, immediate: false }); }
  finally { window.setTimeout(free, 200); }
}

/** The sample editor owns the live runner. Nothing here changes the project. */
export function useSampleTools({ take, edit, name, derived, restore, open, audioReady, ensureAudio, tempo, busy, stopPreview, apply, notify }: Options) {
  usePluginHost();
  const tools = pluginsFor("sample");
  const [id, setId] = useState("");
  const plugin = tools.find(p => p.manifest.id === id) ?? tools[0];
  const [bars, setBars] = useState(1);
  const [mode, setMode] = useState<"project" | "length">("project");
  const [opening, setOpening] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [live, setLive] = useState<Session | null>(null);
  const current = useRef<Session | null>(null);
  const request = useRef(0);
  const button = useRef<HTMLButtonElement>(null);
  const region = take && edit ? toolRegion(take, edit) : null;
  const timing = region && toolTiming(region, bars, tempo, mode === "length");
  const latest = useRef({ region, timing });
  latest.current = { region, timing };

  const release = useCallback(() => {
    request.current++;
    const session = current.current;
    current.current = null;
    if (session) end(session);
  }, []);
  const close = useCallback(() => {
    release();
    setLive(null);
    setOpening(false);
    setRendering(false);
  }, [release]);
  useLayoutEffect(() => release, [release]);
  useLayoutEffect(() => {
    if (!open || !audioReady || !take || (current.current && current.current.plugin !== plugin)) close();
  }, [open, audioReady, take, plugin, close]);

  const start = async () => {
    if (!plugin || opening || live) return;
    const token = ++request.current;
    setOpening(true);
    stopPreview();
    try {
      const engine = await ensureAudio();
      if (token !== request.current) return;
      const [state] = await Promise.all([
        readStored(stateKey(plugin)).catch(() => {
          if (token === request.current) notify("Werkzeug-Einstellungen konnten nicht gelesen werden. Starte mit Standardwerten.");
          return undefined;
        }),
        prepareTool(engine.context, plugin),
      ]);
      if (token !== request.current || engine.context.state !== "running" || !pluginsFor("sample").includes(plugin)) return;
      const { region, timing } = latest.current;
      if (!region || !timing) return;
      // Both sampleTap and AUDIO REC are upstream of the analyser. The
      // runner's input is silent: the tool plays its own copy of the take.
      // The master limiter is upstream too, so the tool has one of its own.
      const { context } = engine, limiter = createPeakLimiter(context);
      limiter.node.connect(engine.analyser);
      const runner = new PluginRunner(context, context.createGain(), limiter.node, false);
      const session: Session = { plugin, runner, context, limiter, state, region, tempo: timing.tempo, lifetime: new AbortController() };
      current.current = session;
      update(session, copySource(region, context.sampleRate));
      setLive(session);
    } catch (error) {
      if (token === request.current) { close(); notify(errorText(error)); }
    } finally {
      if (token === request.current) setOpening(false);
    }
  };

  // Debounce large channel copies during a drag. Play flushes any pending
  // trim immediately. Loop points and crossfade do not affect the source.
  const sync = useCallback((session: Session) => {
    const { region, timing } = latest.current;
    if (!region || !timing || current.current !== session) return;
    try {
      const old = session.region;
      if (old.take !== region.take || old.from !== region.from || old.to !== region.to) {
        session.runner.command("source", copySource(region, session.context.sampleRate));
        session.region = region;
      }
      if (session.tempo !== timing.tempo) {
        session.tempo = timing.tempo;
        update(session);
      }
    } catch (error) { close(); notify(errorText(error)); }
  }, [close, notify]);
  useLayoutEffect(() => {
    if (!live) return;
    if (live.region.take !== take || (live.region.from === region?.from && live.region.to === region?.to)) {
      sync(live);
      return;
    }
    const timer = window.setTimeout(() => sync(live), 100);
    return () => window.clearTimeout(timer);
  }, [live, take, region?.from, region?.to, timing?.tempo, sync]);

  const store = (state: unknown) => {
    if (!live || current.current !== live) return;
    live.state = state;
    try { update(live); } catch (error) { close(); notify(errorText(error)); return; }
    void writeStored(stateKey(live.plugin), state).catch(() => notify("Werkzeug-Einstellungen konnten nicht gespeichert werden."));
  };
  const render = async () => {
    if (!live || !region || !timing || busy || rendering || timing.problem) return;
    setRendering(true);
    try {
      stopPreview();
      live.runner.command("stop");
      const result = await renderTool(live.plugin, structuredClone(live.state), region, timing, live.lifetime.signal);
      if (current.current !== live) return;
      stopPreview();
      live.runner.command("stop");
      apply(result, toolName(live.plugin));
    } catch (error) {
      if (current.current === live) notify(`Übernehmen fehlgeschlagen: ${errorText(error)}`);
    } finally {
      if (current.current === live) setRendering(false);
    }
  };
  const controls = plugin && region && timing && open ? <>
    {tools.length > 1 && <Select label="Sample-Werkzeug" value={plugin.manifest.id} disabled={opening || rendering}
      onChange={value => { close(); setId(value); }}>
      {tools.map(p => <option key={p.manifest.id} value={p.manifest.id}>{p.manifest.name}</option>)}
    </Select>}
    <button ref={button} type="button" className={live ? "small-button on" : "small-button"} disabled={opening || busy}
      onClick={live ? close : () => void start()}>
      {live ? "WERKZEUG SCHLIESSEN" : opening ? "ÖFFNET …" : `MIT ${tools.length > 1 ? "WERKZEUG" : toolName(plugin).toUpperCase()} BEARBEITEN`}
    </button>
  </> : null;
  const toolbar = live && timing && region && <div className="sample-editor-info">
    <Select label="Länge in Takten" value={bars} disabled={rendering} onChange={value => setBars(+value)}>
      {[1, 2, 4, 8, 16].map(n => <option key={n} value={n}>{n} {n === 1 ? "Takt" : "Takte"}</option>)}
    </Select>
    <SettingsSegments label="Tempo-Quelle" value={mode} onChange={setMode} disabled={rendering}
      options={[{ id: "project", label: "Projekttempo" }, { id: "length", label: "Sample-Länge" }]} />
    <span>{Number(timing.tempo.toFixed(2))} BPM · {formatTime(timing.frames / region.take.sampleRate)}</span>
    <button type="button" className="small-button" disabled={busy || rendering || !!timing.problem}
      onClick={() => void render()}>{rendering ? "RENDERT …" : "ÜBERNEHMEN"}</button>
    {derived && <button type="button" className="small-button" disabled={busy || rendering} onClick={restore}>ZURÜCK ZUR VORLAGE</button>}
    {timing.problem ? <span role="alert">{timing.problem}</span>
      : <span>{derived ? "Bearbeitet weiter die Vorlage · erneutes Übernehmen ersetzt das Ergebnis"
        : `Neue Aufnahme · max. ${MAX_SAMPLE_SECONDS} s · Werkzeug-Einstellungen im Browser, kein Projekt-Undo`}</span>}
  </div>;
  const panel = toolbar && open && audioReady && plugin === live.plugin ?
    <HostedPluginWindow key={plugin.serial} plugin={plugin} placement="sample" location={`Sample · ${name || "Aufnahme"}`} toolbar={toolbar}
      state={live.state} readState={() => live.state} store={store} tempo={timing.tempo} checkpoint={() => {}}
      slot={() => ({
        monitor: () => live.runner.monitor(),
        command: (command, data) => {
          if (current.current !== live) return;
          if (command === "play") { stopPreview(); sync(live); }
          live.runner.command(command, data);
        },
      })} onClose={() => { close(); button.current?.focus({ preventScroll: true }); }} /> : null;
  return { controls, panel, active: !!live, rendering, close, stopTool: () => current.current?.runner.command("stop") };
}
