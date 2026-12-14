import { useEffect, useRef, useState } from "react";
import { requestSeconds, sampleFileSeconds } from "./sample-files";
import { nextSlice, SampleRows, sessionFiles } from "./sample-browser";
import type { SampleSource } from "./sample-browser";
import type { SampleItem } from "./sample-loading";

type ResolveItem = (key: string) => SampleItem | undefined;
const fileLengths = new WeakMap<File, number>();
const rowHeight = 32;

export function useSampleWindow(count: number, version: unknown) {
  const ref = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ top: 0, height: 0 });
  const measure = () => {
    const node = ref.current;
    if (node) setViewport({ top: node.scrollTop, height: node.clientHeight });
  };
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = 0;
    measure();
  }, [version]);
  // Map scrollbar positions to logical rows once the spacer reaches the
  // browser's height limit. Render the rows themselves at their real height.
  const logical = count * rowHeight, height = Math.min(8_000_000, logical);
  const scale = logical > height ? (logical - viewport.height) / Math.max(1, height - viewport.height) : 1;
  const top = Math.min(viewport.top, Math.max(0, height - viewport.height)), start = top * scale;
  const first = Math.max(0, Math.floor(start / rowHeight) - 3);
  const last = Math.min(count, Math.ceil((start + viewport.height) / rowHeight) + 3);
  const reveal = (index: number) => {
    const node = ref.current;
    if (!node) return;
    const y = index * rowHeight, current = node.scrollTop * scale;
    if (y < current) node.scrollTop = y / scale;
    else if (y + rowHeight > current + node.clientHeight) node.scrollTop = (y + rowHeight - node.clientHeight) / scale;
    measure();
  };
  return { ref, measure, height, first, last, rowHeight, offset: Math.max(0, top + first * rowHeight - start), reveal };
}

function diskPath(key: string) {
  const slash = key.indexOf("/"), folder = key.slice(0, slash);
  if (!["audio", "factory", "custom", "file"].includes(folder)) return { folder, path: key.slice(slash + 1) };
}

function diskLength(key: string, signal: AbortSignal): Promise<number | undefined> {
  const path = diskPath(key);
  if (!path || signal.aborted) return Promise.resolve(undefined);
  return new Promise(resolve => {
    const done = (seconds: number | undefined) => {
      signal.removeEventListener("abort", abort);
      resolve(seconds);
    };
    const cancel = requestSeconds([path], (_, __, seconds) => done(seconds));
    const abort = () => { cancel(); done(undefined); };
    signal.addEventListener("abort", abort, { once: true });
  });
}

async function lengthOf(key: string, resolve: ResolveItem, signal: AbortSignal) {
  if (signal.aborted) return;
  const item = resolve(key);
  if (!item) return;
  if (item.seconds !== undefined) return item.seconds;
  const file = sessionFiles.get(key);
  if (!file) return diskLength(key, signal);
  let seconds = fileLengths.get(file);
  if (seconds === undefined) {
    seconds = await sampleFileSeconds(file, signal) ?? 0;
    if (!signal.aborted) fileLengths.set(file, seconds);
  }
  return seconds || undefined;
}

export const SAMPLE_LENGTHS = ["Alle Längen", "bis 1 s", "1–5 s", "5–15 s", "15–60 s", "über 60 s"];
const bounds = [0, 1, 5, 15, 60, Infinity];

export function useSampleRows(source: SampleSource, search: string, length: number, resolve: ResolveItem) {
  const itemOf = useRef(resolve);
  itemOf.current = resolve;
  const [result, setResult] = useState<{ source: SampleSource; search: string; length: number; rows: SampleRows; count: number;
    progress?: { read: number; total: number } }>();
  useEffect(() => {
    const controller = new AbortController(), { signal } = controller;
    const words = search.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const matches = new SampleRows(source);
    const root = source.name?.toLowerCase() ?? "";
    const run = async () => {
      let deadline = performance.now() + 8;
      for (let d = source.start; d < source.end; d++) {
        const { path, files } = source.dirs[d], directory = `${root} ${path.toLowerCase()}`;
        for (let f = 0; f < files.length; f++) {
          if (!words.length) matches.push(d, f);
          else {
            const item = source.folder ? undefined : itemOf.current(files[f]);
            const name = source.folder ? files[f] : sessionFiles.get(files[f])?.name ?? item?.name;
            const text = `${directory} ${item?.path ?? ""} ${name ?? ""}`.toLowerCase();
            if (name !== undefined && words.every(word => text.includes(word))) matches.push(d, f);
          }
          if (performance.now() >= deadline) {
            await nextSlice();
            if (signal.aborted) return;
            deadline = performance.now() + 8;
          }
        }
      }
      if (signal.aborted) return;
      if (!length) {
        setResult({ source, search, length, rows: matches, count: matches.size });
        return;
      }
      const rows = new SampleRows(source);
      const publish = (read: number) => setResult({ source, search, length, rows, count: rows.size, progress: { read, total: matches.size } });
      publish(0);
      let lastPaint = performance.now();
      deadline = lastPaint + 8;
      for (let start = 0; start < matches.size;) {
        const count = Math.min(8, matches.size - start);
        const durations = await Promise.all(Array.from({ length: count }, (_, i) => lengthOf(matches.key(start + i), itemOf.current, signal)));
        if (signal.aborted) return;
        durations.forEach((seconds, i) => {
          if (seconds !== undefined && seconds > bounds[length - 1] && seconds <= bounds[length]) rows.copyRow(matches, start + i);
        });
        start += count;
        const now = performance.now();
        if (start === matches.size || now - lastPaint >= 80) {
          publish(start);
          lastPaint = now;
        }
        if (now >= deadline) {
          await nextSlice();
          deadline = performance.now() + 8;
        }
        if (signal.aborted) return;
      }
    };
    void run();
    return () => controller.abort();
  }, [source, search, length]);
  return result?.source === source && result.search === search && result.length === length ? result : undefined;
}

export function useVisibleLengths(rows: SampleRows | undefined, first: number, last: number, resolve: ResolveItem) {
  const itemOf = useRef(resolve);
  itemOf.current = resolve;
  const [lengths, setLengths] = useState<Map<string, number>>(new Map());
  useEffect(() => {
    const controller = new AbortController(), { signal } = controller;
    const timer = setTimeout(async () => {
      if (!rows) return;
      const keys = Array.from({ length: Math.max(0, last - first) }, (_, index) => rows.key(first + index));
      const pairs = await Promise.all(keys.map(async key => [key, await lengthOf(key, itemOf.current, signal)] as const));
      if (!signal.aborted) setLengths(new Map(pairs.flatMap(([key, seconds]) => seconds === undefined ? [] : [[key, seconds]])));
    }, 140);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [rows, first, last]);
  return lengths;
}
