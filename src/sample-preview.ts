import { useEffect, useRef, useState } from "react";
import type { SynthEngine } from "./audio";
import { decodeSample } from "./sample-loading";
import type { SampleItem } from "./sample-loading";
import { wavePeaks } from "./sample-recorder";

type Preview = { item: SampleItem; ready?: Promise<SynthEngine | undefined>; request: number };
let decoding: Promise<AudioBuffer> | undefined;

export function useSamplePreview(ensureAudio: () => Promise<SynthEngine>, notify: (message: string) => void) {
  const [wave, setWave] = useState<{ key: string; seconds: number; points: string }>();
  const [playing, setPlaying] = useState(false);
  const state = useRef<{ request: number; busy: boolean; latest?: Preview; engine?: SynthEngine;
    cached?: { key: string; buffer: AudioBuffer } }>({ request: 0, busy: false });
  const job = state.current;
  const cancel = () => {
    job.request++;
    job.latest = undefined;
    job.engine?.stopRegionPreview();
    job.engine = undefined;
  };
  useEffect(() => () => { cancel(); job.cached = undefined; }, []);
  const stop = () => { cancel(); setPlaying(false); };
  const start = (item: SampleItem, play: boolean) => {
    stop();
    // Audio is requested synchronously from the gesture, before any reads.
    const ready = play ? ensureAudio().catch(() => undefined) : undefined;
    job.latest = { item, ready, request: job.request };
    if (job.busy) return;
    job.busy = true;
    void (async () => {
      try {
        while (job.latest) {
          const { item, request, ready } = job.latest;
          job.latest = undefined;
          const current = () => request === job.request;
          try {
            let buffer = job.cached?.key === item.key ? job.cached.buffer : undefined;
            if (!buffer) {
              job.cached = undefined;
              const blob = await item.read();
              if (!current()) continue;
              if (blob.size > 200 * 1024 * 1024) throw new Error(`„${item.name}“ ist zu groß zum Vorhören (max. 200 MB).`);
              while (decoding && current()) await decoding.catch(() => undefined);
              if (!current()) continue;
              decoding = decodeSample(blob, item.name);
              try { buffer = await decoding; }
              finally { decoding = undefined; }
              if (!current()) continue;
              job.cached = { key: item.key, buffer };
              const peaks = wavePeaks([buffer.getChannelData(0)], 200);
              const points = [...peaks.map(([, max], i) => `${i},${35 - max * 30}`),
                ...peaks.map(([min], i) => `${i},${35 - min * 30}`).reverse()].join(" ");
              setWave({ key: item.key, seconds: buffer.duration, points });
            }
            void ready?.then(engine => {
              const cached = job.cached;
              if (!current() || !engine || engine.context.state === "closed" || cached?.key !== item.key) return;
              engine.previewBuffer(cached.buffer, () => {
                if (current()) {
                  job.engine = undefined;
                  setPlaying(false);
                }
              });
              job.engine = engine;
              setPlaying(true);
            }).catch(error => {
              if (current()) notify(error instanceof Error ? error.message : String(error));
            });
          } catch (error) {
            if (current()) { setPlaying(false); notify(error instanceof Error ? error.message : String(error)); }
          }
        }
      } finally { job.busy = false; }
    })();
  };
  return { wave, playing, start, stop };
}
