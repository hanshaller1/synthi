import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { Minus, Plus } from "lucide-react";
import { IconButton } from "./components";
import { clamp } from "./model";

/** The visible part of a sample, in fractions of its length. */
export type WaveView = { from: number; to: number };
/** A marker that can be dragged, at a fraction of the sample. Where markers
 * coincide, the upper half of the display takes hold of the trim markers and
 * the lower half of the loop markers. */
export type WaveHandle<Id extends string> = { id: Id; at: number; loop?: boolean };
const ALL: WaveView = { from: 0, to: 1 };
/** The closest view shows this many samples. */
const MIN_FRAMES = 48;
/** Pixels around a marker that still take hold of it. */
const REACH = 14;

/** Zoom and markers of a waveform, for the sample editor and the sampler's
 * display: Ctrl/Cmd + wheel zooms at the pointer (as in the piano roll),
 * Shift + wheel or dragging beside the markers moves the view, a double click
 * shows all. `sample` identifies the audio: another one starts unzoomed. */
export function useWaveView<Id extends string>({ sample, frames, handles, onGrab, onMove }: {
  sample: unknown;
  frames: number;
  handles: WaveHandle<Id>[];
  /** A marker is taken hold of (one undo step per gesture). */
  onGrab?: (id: Id) => void;
  onMove: (id: Id, at: number) => void;
}) {
  const [stored, setStored] = useState({ sample, view: ALL });
  const view = stored.sample === sample ? stored.view : ALL;
  // Several wheel events can arrive before the next render.
  const now = useRef(view);
  now.current = view;
  const [node, setNode] = useState<Element | null>(null);
  const drag = useRef<{ id: Id; offset: number } | { x: number; from: number } | null>(null);
  /** The marker used last: the buttons zoom around it while it is visible. */
  const last = useRef<Id | undefined>(undefined);
  const smallest = Math.min(1, MIN_FRAMES / Math.max(1, frames));
  const show = (from: number, width: number) => {
    const span = clamp(width, smallest, 1), start = clamp(from, 0, 1 - span);
    now.current = { from: start, to: start + span };
    setStored({ sample, view: now.current });
  };
  const zoom = (factor: number, at?: number) => {
    const { from, to } = now.current, span = to - from;
    const marker = handles.find((handle) => handle.id === last.current)?.at;
    const anchor = at ?? (marker !== undefined && marker >= from && marker <= to ? marker : (from + to) / 2);
    const width = clamp(span * factor, smallest, 1);
    show(anchor - (anchor - from) / span * width, width);
  };
  /** Shows the surroundings of a marker, `width` wide unless closer already. */
  const focus = (id: Id, width: number) => {
    const handle = handles.find((item) => item.id === id);
    if (!handle) return;
    last.current = id;
    const span = Math.max(smallest, Math.min(width, now.current.to - now.current.from));
    show(handle.at - span / 2, span);
  };
  const fit = () => show(0, 1);

  const wheel = useRef<(event: WheelEvent) => void>(() => undefined);
  wheel.current = (event) => {
    const rect = node!.getBoundingClientRect(), { from, to } = now.current;
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      zoom(Math.exp(event.deltaY * .008), from + (event.clientX - rect.left) / rect.width * (to - from));
      return;
    }
    const by = event.deltaX || (event.shiftKey ? event.deltaY : 0);
    if (!by || to - from >= 1) return;
    event.preventDefault();
    show(from + by / rect.width * (to - from), to - from);
  };
  // React listens to the wheel passively, which could not stop the page.
  useEffect(() => {
    if (!node) return;
    const listen = (event: Event) => wheel.current(event as WheelEvent);
    node.addEventListener("wheel", listen, { passive: false });
    return () => node.removeEventListener("wheel", listen);
  }, [node]);

  const position = (event: ReactPointerEvent<Element>) => {
    const rect = event.currentTarget.getBoundingClientRect(), { from, to } = now.current;
    return { at: from + (event.clientX - rect.left) / rect.width * (to - from), lower: event.clientY - rect.top > rect.height / 2, pixels: rect.width / (to - from) };
  };
  const hit = (event: ReactPointerEvent<Element>) => {
    const { at, lower, pixels } = position(event);
    const nearest = (loop: boolean) => handles.filter((handle) => !!handle.loop === loop)
      .map((handle) => ({ handle, distance: Math.abs(handle.at - at) * pixels }))
      .filter(({ distance }) => distance <= REACH).sort((a, b) => a.distance - b.distance)[0]?.handle;
    return nearest(lower) ?? nearest(!lower);
  };
  const end = () => { drag.current = null; };
  const bind = {
    ref: setNode,
    onPointerDown: (event: ReactPointerEvent<Element>) => {
      if (event.button !== 0) return;
      const handle = hit(event), { from, to } = now.current;
      if (!handle && to - from >= 1) return;
      // The marker keeps its distance to the pointer: taking hold of it does
      // not move it.
      drag.current = handle ? { id: handle.id, offset: handle.at - position(event).at } : { x: event.clientX, from };
      event.currentTarget.setPointerCapture(event.pointerId);
      if (handle) { last.current = handle.id; onGrab?.(handle.id); }
    },
    onPointerMove: (event: ReactPointerEvent<SVGElement | HTMLElement>) => {
      const { from, to } = now.current, gesture = drag.current;
      if (!gesture) event.currentTarget.style.cursor = hit(event) ? "ew-resize" : to - from < 1 ? "grab" : "";
      else if ("id" in gesture) onMove(gesture.id, clamp(position(event).at + gesture.offset, from, to));
      else show(gesture.from - (event.clientX - gesture.x) / position(event).pixels, to - from);
    },
    onPointerUp: end,
    onPointerCancel: end,
    onDoubleClick: fit,
  };
  const span = view.to - view.from;
  return { view, zoomed: span < 1, closest: span <= smallest * 1.001, zoom, focus, fit, bind };
}

/** Zoom buttons of a waveform, as in the piano roll. */
export function WaveZoom({ wave, children }: {
  wave: Pick<ReturnType<typeof useWaveView>, "zoomed" | "closest" | "zoom" | "fit">;
  children?: ReactNode;
}) {
  return (
    <div className="wave-zoom" role="group" aria-label="Zoom der Wellenform">
      <IconButton label="Herauszoomen (Strg + Mausrad)" disabled={!wave.zoomed} onClick={() => wave.zoom(2)}><Minus size={12} /></IconButton>
      <IconButton label="Hineinzoomen (Strg + Mausrad)" disabled={wave.closest} onClick={() => wave.zoom(.5)}><Plus size={12} /></IconButton>
      <button type="button" className={`small-button ${wave.zoomed ? "" : "on"}`} aria-pressed={!wave.zoomed}
        title="Das ganze Sample zeigen (Doppelklick)" onClick={wave.fit}>Fit</button>
      {children}
    </div>
  );
}
