import { mkdir, readFile, readdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const isPluginFile = (name) => /\.phasefx\.js$/i.test(name);
export const PLUGIN_INDEX = "index.json";

export async function readPluginDirectory(path) {
  try {
    return await readdir(path, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return undefined;
    throw error;
  }
}

/** Mirrors the generated files, leaving other files in the destination alone. */
export async function mirrorPluginFiles(destination, plugins, index) {
  await mkdir(destination, { recursive: true });
  const entries = await readdir(destination, { withFileTypes: true });
  const existing = new Set(entries.filter(entry => entry.isFile()).map(entry => entry.name));
  const counts = { added: 0, changed: 0, removed: 0, unchanged: 0 };

  // Remove obsolete names first so a case-only rename also works on Windows.
  for (const name of existing) {
    if (isPluginFile(name) && !plugins.has(name)) {
      await unlink(join(destination, name));
      counts.removed++;
    }
  }

  async function writeIfChanged(name, contents) {
    const path = join(destination, name);
    if (!existing.has(name)) {
      await writeFile(path, contents, { flag: "wx" });
      return "added";
    }
    if ((await readFile(path)).equals(contents)) return "unchanged";
    await writeFile(path, contents);
    return "changed";
  }

  for (const [name, contents] of plugins) counts[await writeIfChanged(name, contents)]++;
  if (index !== undefined) await writeIfChanged(PLUGIN_INDEX, index);
  else if (existing.has(PLUGIN_INDEX)) await unlink(join(destination, PLUGIN_INDEX));
  return counts;
}
