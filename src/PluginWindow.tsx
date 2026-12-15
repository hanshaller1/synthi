import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { Columns2, Maximize2, X } from "lucide-react";
import type { PhasePluginHost, PluginMonitor, PluginPlacement } from "./plugin-api";
import { subscribePluginInstances } from "./plugin-host";
import type { LoadedPlugin } from "./plugin-host";
import type { Param } from "./model";
import { pluginParameterId } from "./plugin-parameters";
import { paintPluginLocks } from "./plugin-lock-marks";

type Point = { x: number; y: number };
export const PatternShortcutContext = createContext<((event: KeyboardEvent) => void) | undefined>(undefined);
/** The window of a sample tool: large over the editor, or beside it, so both
 * can be used at once (the right half on wide screens, else the lower one;
 * the editor makes room, see styles.css). The content scrolls instead of
 * being scaled, so width and height fit the screen independently. The height
 * includes the title bar and the toolbar. */
function sampleBounds(ui: { width: number; height: number }, beside: boolean) {
  const gap = 8, vw = window.innerWidth, vh = window.innerHeight;
  const width = Math.min(ui.width, vw - 2 * gap), height = Math.min(ui.height + 80, vh - 2 * gap);
  if (!beside) return { width, height, x: (vw - width) / 2, y: (vh - height) / 2 };
  if (window.matchMedia("(min-width: 1240px)").matches) {
    const half = Math.min(ui.width, Math.floor(vw / 2) - 32);
    return { width: half, height, x: Math.min(vw / 2 + gap, vw - half - 16), y: (vh - height) / 2 };
  }
  const lower = Math.round(vh * .55);
  return { width, height: lower, x: (vw - width) / 2, y: vh - lower - gap };
}

/**
 * The window of a plugin's own interface (PLG-02): non-modal, movable, with
 * the plugin's document in an iframe of its own, so its styles, popovers and
 * keyboard handling stay apart from PHASE. The app-wide pattern shortcuts
 * also listen inside the frame. The interface reaches PHASE through `host`
 * (`window.phasefxHost` in the frame).
 */
export function PluginWindow({ plugin, host, toolbar, lockedKeys, onClose }: {
  plugin: LoadedPlugin; host: PhasePluginHost; toolbar?: ReactNode; lockedKeys: string; onClose: () => void;
}) {
  const title = `${plugin.manifest.name} ${plugin.manifest.version} · ${host.location}`;
  const ui = plugin.module.ui!;
  const frame = useRef<HTMLIFrameElement>(null);
  const patternShortcut = useContext(PatternShortcutContext);
  const shortcutRef = useRef(patternShortcut);
  shortcutRef.current = patternShortcut;
  // The largest size that fits the screen, in the plugin's aspect ratio.
  const fit = () => {
    const scale = Math.min(1, (window.innerWidth * 0.94) / ui.width, (window.innerHeight * 0.88 - 32) / ui.height);
    return { width: Math.round(ui.width * scale), height: Math.round(ui.height * scale) };
  };
  const sample = host.placement === "sample";
  const [size, setSize] = useState(fit);
  // A sample tool's window stays where its mode puts it until it is moved.
  const [beside, setBeside] = useState(false);
  const [position, setPosition] = useState<Point | null>(() => sample ? null
    : { x: Math.max(8, (window.innerWidth - size.width) / 2), y: Math.max(8, (window.innerHeight - size.height - 32) / 2) });
  const visible = ({ x, y }: Point, width: number) => ({
    x: Math.min(window.innerWidth - 80, Math.max(-width + 80, x)),
    y: Math.min(window.innerHeight - 32, Math.max(0, y)),
  });
  const bounds = sample ? sampleBounds(ui, beside) : undefined;
  const width = bounds?.width ?? size.width;
  const at = bounds ? (position ? visible(position, width) : bounds) : position!;
  const [, resized] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!sample) return;
    window.addEventListener("resize", resized);
    return () => window.removeEventListener("resize", resized);
  }, [sample]);
  // The document is set once; the host object stays the same for its life.
  useLayoutEffect(() => {
    const element = frame.current as (HTMLIFrameElement & { __phasefxHost?: PhasePluginHost }) | null;
    if (!element) return;
    element.__phasefxHost = host;
    // Key events in the plugin document never bubble to the parent.
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) host.close();
    };
    const shortcut = (event: KeyboardEvent) => shortcutRef.current?.(event);
    const loaded = () => {
      element.contentWindow?.addEventListener("keydown", shortcut, true);
      if (sample) {
        element.contentWindow?.addEventListener("keydown", escape);
        element.focus({ preventScroll: true });
      }
    };
    element.addEventListener("load", loaded);
    const bootstrap = "<script>window.phasefxHost = Promise.resolve(window.frameElement && window.frameElement.__phasefxHost);</script>";
    element.srcdoc = ui.html.includes("<head>") ? ui.html.replace("<head>", `<head>${bootstrap}`) : bootstrap + ui.html;
    return () => {
      element.removeEventListener("load", loaded);
      element.contentWindow?.removeEventListener("keydown", shortcut, true);
      if (sample) element.contentWindow?.removeEventListener("keydown", escape);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useLayoutEffect(() => {
    const element = frame.current;
    if (!element || !lockedKeys) return;
    const keys = new Set(lockedKeys.split(" "));
    const parameters = plugin.manifest.parameters.filter(({ key }) => keys.has(key));
    let clear: (() => void) | undefined;
    const paint = () => {
      clear?.();
      clear = paintPluginLocks(element, plugin.manifest.id, parameters);
    };
    element.addEventListener("load", paint);
    paint();
    return () => {
      element.removeEventListener("load", paint);
      clear?.();
    };
  }, [lockedKeys, plugin]);
  const drag = useRef<Point | null>(null);
  const start = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    if (sample) e.currentTarget.focus({ preventScroll: true });
    drag.current = { x: e.clientX - at.x, y: e.clientY - at.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    setPosition(visible({ x: e.clientX - drag.current.x, y: e.clientY - drag.current.y }, width));
  };
  const end = () => { drag.current = null; };
  const larger = () => {
    if (sample) { setBeside(!beside); setPosition(null); }
    else setSize(size.width < fit().width ? fit() : { width: Math.round(size.width * 0.75), height: Math.round(size.height * 0.75) });
  };
  return (
    <div className={sample ? `plugin-window sample-tool-window ${beside ? "beside" : ""}` : "plugin-window"}
      onKeyDown={sample ? (event) => {
        if (event.key === "Escape") { event.stopPropagation(); onClose(); }
      } : undefined}
      role="dialog" aria-label={`${plugin.manifest.name} – eigene Oberfläche`} style={{ left: at.x, top: at.y, width, height: bounds?.height }}>
      {/* The gesture also ends when the browser cancels it or the capture is
          lost: else the next move without a pressed button would drag on. */}
      <div className="plugin-window-title" tabIndex={sample ? -1 : undefined} onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
        onDoubleClick={(e) => { if (!(e.target as HTMLElement).closest("button")) larger(); }}
        title="Ziehen: verschieben · Doppelklick: Größe wechseln">
        <span title={title}>{title}</span>
        {sample && <button type="button" className="small-button" onClick={larger}
          aria-label={beside ? "Fenster groß anzeigen" : "Fenster neben dem Editor anzeigen"} title={beside ? "Groß anzeigen" : "Neben dem Editor anzeigen"}>
          {beside ? <Maximize2 size={12} /> : <Columns2 size={12} />}</button>}
        <button type="button" className="small-button" aria-label="Fenster schließen" onClick={onClose}><X size={12} /></button>
      </div>
      {toolbar}
      <iframe ref={frame} title={`${plugin.manifest.name} – Oberfläche`} style={sample ? undefined : size} />
    </div>
  );
}

/** What a host needs from where the plugin lives: a Track FX slot, Send 1/2
 * or the master's resonator slot. */
export type PluginHostBinding = {
  plugin: LoadedPlugin;
  placement: PluginPlacement;
  location: string;
  /** The stored state, read when called (never a stale copy). */
  state(): unknown;
  /** Stores a state (the host passes its own copy). */
  store(state: unknown): void;
  /** The values of the manifest parameters as the panel shows them, and how
   * to store them: all at once (a send's plugin) or, with `write`, one value
   * as a panel knob does (a Track FX slot: a step lock in P-Lock mode). The
   * resonator has none. */
  values?(): Record<string, number> | undefined;
  storeValues?(values: Record<string, number>): void;
  write?(key: string, value: number): void;
  checkpoint(): void;
  tempo(): number;
  monitor(): PluginMonitor | undefined;
  command(name: string, data?: unknown): void;
  close(): void;
};

/**
 * The host object a plugin's interface gets. Its own writes are not echoed
 * back to it; `external()` passes changes from elsewhere (undo, the panel's
 * knobs, a loaded project) and `monitorChanged()`/`tempoChanged()` the rest.
 */
export function createPluginHost(binding: PluginHostBinding) {
  const copy = <T,>(value: T): T => (value === undefined ? value : structuredClone(value));
  const stateListeners = new Set<(state: unknown) => void>();
  const valueListeners = new Set<(key: string, value: number) => void>();
  const tempoListeners = new Set<(bpm: number) => void>();
  const monitorListeners = new Set<(monitor: PluginMonitor | undefined) => void>();
  let own: { state: unknown } | undefined;
  let lastState = binding.state();
  let editing = false;
  /** The window is gone: no more writes, and every monitor subscription ends
   * (the instance must not keep calling into a removed frame). */
  let closed = false;
  const subscriptions = new Set<() => void>();
  const watched = (monitor: PluginMonitor | undefined): PluginMonitor | undefined => monitor && {
    subscribe(listener) {
      if (closed) return () => {};
      const stop = monitor.subscribe(listener);
      const end = () => { if (subscriptions.delete(end)) stop(); };
      subscriptions.add(end);
      return end;
    },
    analysers: monitor.analysers && (() => monitor.analysers?.()),
  };
  const controls = binding.plugin.module.stateControls;
  const manifestParameters = new Map(binding.plugin.manifest.parameters.map((c) => [c.key, c]));
  // Standard controls: the manifest parameters, then those of the state.
  const values = (state: unknown, stored = binding.values?.()): Record<string, number> => ({
    ...controls?.read(state),
    ...Object.fromEntries(binding.plugin.manifest.parameters.map((c) => [c.key, stored?.[c.key] ?? c.default])),
  });
  const host: PhasePluginHost = {
    apiVersion: binding.plugin.manifest.apiVersion,
    manifest: binding.plugin.manifest,
    placement: binding.placement,
    get location() { return binding.location; },
    get: (key) => values(binding.state())[key] ?? NaN,
    set: (key, value) => {
      if (closed || !Number.isFinite(value)) return;
      const parameter = manifestParameters.get(key);
      if (parameter && binding.write) {
        const next = Math.min(parameter.max, Math.max(parameter.min, value));
        lastValues = { ...lastValues, [key]: next };
        binding.write(key, next);
      } else if (parameter && binding.storeValues) {
        const next = { ...binding.values?.(), [key]: Math.min(parameter.max, Math.max(parameter.min, value)) };
        lastValues = values(binding.state(), next);
        binding.storeValues(next);
      } else if (controls && !parameter) host.setState(controls.write(binding.state(), key, value));
    },
    subscribe: (listener) => { valueListeners.add(listener); return () => valueListeners.delete(listener); },
    getState: () => copy(binding.state()),
    setState: (state) => {
      if (closed) return;
      const stored = copy(state);
      own = { state: stored };
      binding.store(stored);
    },
    subscribeState: (listener) => { stateListeners.add(listener); return () => stateListeners.delete(listener); },
    beginEdit: () => { if (!editing && !closed) binding.checkpoint(); editing = true; },
    endEdit: () => { editing = false; },
    tempo: () => binding.tempo(),
    subscribeTempo: (listener) => { tempoListeners.add(listener); return () => tempoListeners.delete(listener); },
    monitor: () => (closed ? undefined : watched(binding.monitor())),
    subscribeMonitor: (listener) => { monitorListeners.add(listener); return () => monitorListeners.delete(listener); },
    command: (name, data) => { if (!closed) binding.command(name, copy(data)); },
    close: () => binding.close(),
  };
  let lastValues = values(binding.state());
  return {
    host,
    /** The stored state or values changed; tells the interface unless it
     * wrote them. */
    external(state: unknown, stored?: Record<string, number>) {
      const stateChanged = !Object.is(state, lastState);
      const ownWrite = own && Object.is(state, own.state);
      lastState = state;
      own = undefined;
      const next = values(state, stored);
      for (const [key, value] of Object.entries(next)) if (lastValues[key] !== value) for (const listener of valueListeners) listener(key, value);
      lastValues = next;
      if (stateChanged && !ownWrite)
        for (const listener of stateListeners) listener(copy(state));
    },
    tempoChanged(bpm: number) { for (const listener of tempoListeners) listener(bpm); },
    monitorChanged() {
      if (closed) return;
      // A new or released instance: subscriptions to the old one end here.
      for (const end of [...subscriptions]) end();
      const monitor = watched(binding.monitor());
      for (const listener of monitorListeners) listener(monitor);
    },
    /** The window is shown (again: React's StrictMode remounts once). */
    open() { closed = false; },
    /** The window closed. */
    dispose() {
      closed = true;
      for (const end of [...subscriptions]) end();
    },
  };
}

/** The window of a plugin's own interface with its host: a Track FX slot,
 * Send 1/2 or the resonator slot. Kept by the App, so it stays open across
 * the workspaces. */
export function HostedPluginWindow({ plugin, placement, location, toolbar, state, values, stepLocks, tempo, readState, store, readValues, storeValues, write, checkpoint, slot, onClose }: {
  plugin: LoadedPlugin;
  placement: PluginPlacement;
  location: string;
  /** PHASE's own controls below the title bar (sample tools). */
  toolbar?: ReactNode;
  /** The stored state and manifest values as rendered now (for external
   * changes). */
  state: unknown;
  values?: Record<string, number>;
  stepLocks?: Partial<Record<Param, number>>;
  readValues?: () => Record<string, number> | undefined;
  storeValues?: (values: Record<string, number>) => void;
  write?: (key: string, value: number) => void;
  tempo: number;
  readState: () => unknown;
  store: (state: unknown) => void;
  checkpoint: () => void;
  /** The engine's playing plugin (slot or send) while audio runs. */
  slot: () => { monitor(): PluginMonitor | undefined; command(name: string, data?: unknown): void } | undefined;
  onClose: () => void;
}) {
  const latest = useRef({ readState, store, readValues, storeValues, write, checkpoint, slot, onClose, tempo, location });
  latest.current = { readState, store, readValues, storeValues, write, checkpoint, slot, onClose, tempo, location };
  const [bridge] = useState(() => createPluginHost({
    plugin,
    placement,
    get location() { return placement === "sample" ? latest.current.location : location; },
    state: () => latest.current.readState(),
    store: (s) => latest.current.store(s),
    values: () => latest.current.readValues?.(),
    storeValues: (v) => latest.current.storeValues?.(v),
    write: write ? (key, v) => latest.current.write?.(key, v) : undefined,
    checkpoint: () => latest.current.checkpoint(),
    tempo: () => latest.current.tempo,
    monitor: () => latest.current.slot()?.monitor(),
    command: (name, data) => latest.current.slot()?.command(name, data),
    close: () => latest.current.onClose(),
  }));
  useEffect(() => bridge.external(state, values), [bridge, state, values]);
  useEffect(() => bridge.tempoChanged(tempo), [bridge, tempo]);
  useEffect(() => {
    bridge.open();
    bridge.monitorChanged();
    const stop = subscribePluginInstances(() => bridge.monitorChanged());
    return () => { stop(); bridge.dispose(); };
  }, [bridge]);
  const lockedKeys = useMemo(() => stepLocks ? plugin.manifest.parameters
    .filter(({ key }) => Object.hasOwn(stepLocks, pluginParameterId(plugin.manifest.id, key)))
    .map(({ key }) => key).join(" ") : "", [plugin, stepLocks]);
  return <PluginWindow plugin={plugin} host={bridge.host} toolbar={toolbar} lockedKeys={lockedKeys} onClose={onClose} />;
}
