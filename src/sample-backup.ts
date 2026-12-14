import { fourCC } from "./aiff";
import { freeWavName, isPhaseSample, parsePhaseMetadata, sampleFromMetadata, sampleMetadata } from "./phase-folder";
import { sampleFileSeconds } from "./sample-files";
import { customSampleId, listCustomSamples, readBrowserSample, restoreCustomSample } from "./sample-recorder";
import { audioRef, isAudioRef } from "./sample-store";
import { fileData } from "./storage";
import { readStoredZip, storedZip } from "./zip";

async function* backupEntries() {
  const used = new Set<string>(), samples: Record<string, unknown> = Object.create(null);
  const library = await listCustomSamples();
  if (!library.length) throw new Error("In der Custom-Bibliothek gibt es keine Samples.");
  if (library.length >= 65535) throw new Error("Die Sicherung überschreitet das ZIP-Limit von 65.535 Einträgen.");
  for (const item of library) {
    const name = freeWavName(item.name, used);
    used.add(name.toLowerCase());
    const blob = await readBrowserSample(item), audio = await audioRef(blob);
    if (isAudioRef(item.audio) && item.audio !== audio) throw new Error(`„${item.name}“ wurde während des Exports geändert.`);
    samples[name] = { ...sampleMetadata(item, item.id), audio };
    yield { name: `PHASE/${name}`, blob };
  }
  yield { name: "PHASE/phase-samples.json", blob: new Blob([JSON.stringify({ version: 1, samples }, null, 2) + "\n"]) };
}

export const exportSampleBackup = () => storedZip(backupEntries());

export async function importSampleBackup(zip: Blob) {
  const files = await readStoredZip(zip);
  const manifest = files.get("phase-samples.json");
  if (!manifest) throw new Error("Die Sicherung enthält keine PHASE/phase-samples.json.");
  let metadata: ReturnType<typeof parsePhaseMetadata>;
  try { metadata = parsePhaseMetadata(await manifest.text()); }
  catch { throw new Error("Die Metadaten der Sicherung sind ungültig."); }
  if (metadata.version !== 1) throw new Error("Die Sicherung stammt aus einer neueren PHASE-Version.");
  files.delete("phase-samples.json");
  const samples = [];
  for (const [name, blob] of files) {
    const wav = blob.slice(0, blob.size, "audio/wav");
    const head = new DataView(await wav.slice(0, 12).arrayBuffer());
    if (!/\.wav$/i.test(name) || head.byteLength !== 12 || !["RIFF", "RF64"].includes(fourCC(head, 0)) || fourCC(head, 8) !== "WAVE")
      throw new Error(`„${name}“ ist keine WAV-Datei im unterstützten Sicherungsformat.`);
    const seconds = await sampleFileSeconds(wav);
    if (!seconds) throw new Error(`„${name}“ ist keine lesbare WAV-Datei.`);
    const value = metadata.samples[name], id = (value as { id?: unknown } | null)?.id;
    const entry = sampleFromMetadata(typeof id === "string" && id && !isPhaseSample(id) ? id : customSampleId(), name, seconds, Date.now(), value);
    samples.push({ entry, wav });
  }
  const result = { restored: 0, present: 0, failed: [] as string[] };
  for (const { entry, wav } of samples) {
    try {
      if (await restoreCustomSample(entry, await fileData(wav))) result.restored++;
      else result.present++;
    } catch { result.failed.push(entry.name); }
  }
  return result;
}
