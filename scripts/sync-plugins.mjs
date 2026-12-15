import { readFile, readdir, realpath } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isPluginFile, mirrorPluginFiles, readPluginDirectory } from "./plugin-files.mjs";

async function syncPlugins() {
  const repo = await realpath(fileURLToPath(new URL("../", import.meta.url)));
  const source = await realpath(resolve(process.argv[2] ?? dirname(repo)));
  const projects = await readdir(source, { withFileTypes: true });
  const origins = new Map();
  const byName = new Map();

  for (const project of projects) {
    if (!project.isDirectory() || project.name.startsWith(".") || project.name.toLowerCase() === "node_modules") continue;
    const projectPath = join(source, project.name);
    if (projectPath === repo) continue;
    const phasefx = join(projectPath, "phasefx");
    const entries = await readPluginDirectory(phasefx) ?? [];
    for (const entry of entries) {
      if (!entry.isFile() || !isPluginFile(entry.name)) continue;
      const key = entry.name.toLowerCase();
      const previous = byName.get(key);
      if (previous) throw new Error(`Doppelter Plugin-Dateiname „${entry.name}“ in „${previous}“ und „${project.name}“.`);
      byName.set(key, project.name);
      origins.set(entry.name, { project: project.name, path: join(phasefx, entry.name) });
    }
  }

  const plugins = new Map();
  const files = [];
  for (const file of [...origins.keys()].sort()) {
    const { project, path } = origins.get(file);
    plugins.set(file, await readFile(path));
    files.push({ file, project });
  }

  const index = Buffer.from(`${JSON.stringify({ files }, null, 2)}\n`);
  const { added, changed, removed, unchanged } = await mirrorPluginFiles(join(repo, "public", "phasefx"), plugins, index);
  console.log(`Effekt-Plugins · ${added} neu · ${changed} geändert · ${removed} entfernt · ${unchanged} unverändert`);
}

try {
  await syncPlugins();
} catch (error) {
  console.error(`Effekt-Plugins konnten nicht synchronisiert werden: ${error.message}`);
  process.exitCode = 1;
}
