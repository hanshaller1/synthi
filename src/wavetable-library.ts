import { fileData, download } from "./storage";
import { readAudio, storeAudio } from "./sample-store";
import type { ProjectWavetable } from "./project-samples";
import { decodeWavetable, encodeWavetable } from "./wavetable-file";
import type { GeneratedTable } from "./wavetable-generator";
import { generateWavetable } from "./wavetable-generator";
import { retryWavetables } from "./wavetable-store";
import { RECIPE_MOMENT, RECIPE_NOTE, recipePatch, WAVETABLE_RECIPES } from "./wavetable-recipes";

/** Larger files are no wavetables: 256 waves of 4096 values are 4 MB. */
const MAX_FILE_BYTES = 32 * 1024 * 1024;

/** Puts a table file into the audio store; with the browser's storage full,
 * the project carries the table itself. */
export async function storeWavetable(file: Blob) {
  const audio = await storeAudio(file).catch(() => fileData(file));
  retryWavetables();
  return audio;
}

export async function importWavetable(file: File): Promise<ProjectWavetable> {
  if (file.size > MAX_FILE_BYTES) throw new Error("Die Datei ist zu groß für eine Wavetable.");
  const audio = await storeWavetable(encodeWavetable(decodeWavetable(await file.arrayBuffer())));
  return { audio, name: file.name.replace(/\.[^.]*$/, "").trim().slice(0, 60) || "Wavetable" };
}
export const saveWavetableFile = (file: Blob, name: string) =>
  download(file, `${name.replace(/[\\/:*?"<>|]/g, "-").trim() || "Wavetable"}.wav`);
export async function exportWavetable({ audio, name }: ProjectWavetable) {
  saveWavetableFile(new Blob([(await readAudio(audio)).bytes], { type: "audio/wav" }), name);
}

const made = new Map<string, Promise<Blob>>();
/** The table of a recipe. It is computed once while PHASE runs. */
export async function recipeWavetable(id: string): Promise<ProjectWavetable> {
  const recipe = WAVETABLE_RECIPES.find((entry) => entry.id === id);
  if (!recipe) throw new Error("Diese Wavetable gibt es nicht.");
  let work = made.get(id);
  if (!work) {
    work = generateWavetable({ patch: recipePatch(recipe), path: recipe.path, note: RECIPE_NOTE, moment: RECIPE_MOMENT, filter: !!recipe.filter, modulation: false },
      new AbortController().signal, () => undefined).then(({ frames }: GeneratedTable) => encodeWavetable(frames));
    made.set(id, work);
    work.catch(() => made.delete(id));
  }
  return { audio: await storeWavetable(await work), name: recipe.name, recipe: id };
}
