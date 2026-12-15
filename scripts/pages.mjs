import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isPluginFile, mirrorPluginFiles, PLUGIN_INDEX, readPluginDirectory } from "./plugin-files.mjs";

const root = new URL("../", import.meta.url);
const docs = new URL("docs/", root);

await mkdir(docs, { recursive: true });
await copyFile(new URL("dist/PHASE.html", root), new URL("index.html", docs));
await writeFile(new URL(".nojekyll", docs), "");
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
  for (const base of [root, docs]) {
    await mirrorPluginFiles(fileURLToPath(new URL("phasefx/", base)), plugins, index);
  }
}

console.log(
  `GitHub Pages output written to ${fileURLToPath(docs)} and repository root.`,
);
