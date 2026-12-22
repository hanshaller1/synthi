/** Loads worklet code kept as text. A page without an origin of its own (the
 * portable HTML opened as a file) gets blob URLs Chrome refuses as worklet
 * modules, `blob:null/…`; there the code travels in a data URL instead. */
export async function addWorkletCode(context: BaseAudioContext, ...code: string[]) {
  const blob = URL.createObjectURL(new Blob(code, { type: "text/javascript" }));
  try {
    await context.audioWorklet.addModule(blob.startsWith("blob:null/")
      ? `data:text/javascript;charset=utf-8,${encodeURIComponent(code.join(""))}` : blob);
  } finally { URL.revokeObjectURL(blob); }
}

/** Seconds of audio a disposed processor gets to end before it is parked. */
const PARK_AFTER = 1;
const parking = new WeakMap<BaseAudioContext, { sink: GainNode; nodes: { node: AudioWorkletNode; at: number }[]; timer?: number }>();
/** Call after disconnecting a worklet node whose processor was told to end.
 * Chrome pulls every worklet node without a connected output in each render
 * quantum, also once its processor has ended, until the garbage collection
 * removes the node. While a pattern plays these nodes pile up by the hundred.
 * Connected to a sink outside the graph they are no longer pulled. That must
 * wait until the processor has ended: a node with a running processor is
 * never collected. */
export function parkWorklet(node: AudioWorkletNode) {
  const context = node.context;
  if (!(context instanceof AudioContext) || context.state === "closed") return;
  let lot = parking.get(context);
  if (!lot) parking.set(context, lot = { sink: context.createGain(), nodes: [] });
  lot.nodes.push({ node, at: context.currentTime });
  if (lot.timer === undefined) schedulePark(context, lot);
}
function schedulePark(context: AudioContext, lot: NonNullable<ReturnType<typeof parking.get>>) {
  lot.timer = window.setTimeout(() => {
    lot.timer = undefined;
    if (context.state === "closed") { lot.nodes.length = 0; return; }
    const due = context.currentTime - PARK_AFTER;
    let count = 0;
    while (count < lot.nodes.length && lot.nodes[count].at <= due) lot.nodes[count++].node.connect(lot.sink);
    lot.nodes.splice(0, count);
    if (lot.nodes.length) schedulePark(context, lot);
  }, PARK_AFTER * 1000);
}
