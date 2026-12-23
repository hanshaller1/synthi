import { copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isPluginFile, mirrorPluginFiles, PLUGIN_INDEX, readPluginDirectory } from "./plugin-files.mjs";

// GitHub Pages publishes main → /(root): the app, its shipped plugins and its
// recorded instruments live in the repository root only.
const root = new URL("../", import.meta.url);

await copyFile(new URL("dist/PHASE.html", root), new URL("index.html", root));
await writeFile(new URL(".nojekyll", root), "");
await mkdir(new URL("release/", root), { recursive: true });
await copyFile(
  new URL("dist/PHASE.html", root),
  new URL("release/PHASE.html", root),
);

const source = fileURLToPath(new URL("public/phasefx/", root));
const entries = await readPluginDirectory(source);
if (entries) {
  const plugins = new Map();
  let index;
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (isPluginFile(entry.name)) plugins.set(entry.name, await readFile(join(source, entry.name)));
    else if (entry.name === PLUGIN_INDEX) index = await readFile(join(source, PLUGIN_INDEX));
  }
  await mirrorPluginFiles(fileURLToPath(new URL("phasefx/", root)), plugins, index);
}

// Written only when it changed: a recorded instrument has over 20 MB.
const instruments = new URL("public/instruments/", root);
await mkdir(new URL("instruments/", root), { recursive: true });
for (const name of await readdir(instruments)) {
  const data = await readFile(new URL(name, instruments)), target = new URL(`instruments/${name}`, root);
  if (!(await readFile(target).catch(() => undefined))?.equals(data)) await writeFile(target, data);
}

console.log(`GitHub Pages output written to the repository root (${fileURLToPath(root)}).`);
