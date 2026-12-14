import { isPhaseSample, phaseSampleRef, readPhaseSample } from "./phase-folder";
import { readBrowserSample } from "./sample-recorder";
import type { CustomSample } from "./sample-recorder";
import { audioRef } from "./sample-store";

export function readLibraryAudio(item: CustomSample) {
  return isPhaseSample(item.id) ? readPhaseSample(item.id, item) : readBrowserSample(item);
}

export async function libraryAudioRef(item: CustomSample) {
  return isPhaseSample(item.id) ? phaseSampleRef(item) : item.audio ?? audioRef(await readLibraryAudio(item));
}
