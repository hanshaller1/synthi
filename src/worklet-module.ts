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
