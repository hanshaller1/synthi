import { useSyncExternalStore } from "react";
import { TRACK_COUNT } from "./model";

/** The sequencer playheads, one step per track (-1: none), kept outside React
 * state. They move on every step of every track; as App state each move
 * re-rendered the whole app, about 45 MB/s of garbage while playing. Only the
 * few views that show a playhead follow them: small components through
 * usePlayhead, the step grid by setting attributes (see Sequencer). */
class PlayheadStore {
  private heads: readonly number[] = Array(TRACK_COUNT).fill(-1);
  private readonly listeners = new Set<() => void>();
  readonly get = () => this.heads;
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  set(track: number, step: number) {
    if (this.heads[track] === step || track < 0 || track >= this.heads.length) return;
    const next = this.heads.slice();
    next[track] = step;
    this.heads = next;
    this.emit();
  }
  clear(track?: number) {
    if (track !== undefined) { this.set(track, -1); return; }
    if (this.heads.every((head) => head < 0)) return;
    this.heads = Array(TRACK_COUNT).fill(-1);
    this.emit();
  }
  private emit() { for (const listener of this.listeners) listener(); }
}

export const playheads = new PlayheadStore();
/** One track's playhead; re-renders only the component that asks. */
export const usePlayhead = (track: number) => useSyncExternalStore(playheads.subscribe, () => playheads.get()[track] ?? -1);
