// Builds src/vendor/espeak-ng/ from the npm package @echogarden/espeak-ng-emscripten
// (eSpeak NG compiled to JavaScript, GPL-3.0-or-later).
//
// Usage: node scripts/espeak-vendor.mjs <directory with espeak-ng.js and espeak-ng.data>
//
// Changes to the original (see src/vendor/espeak-ng/README.md):
// 1. The data package keeps only what German and English need: phoneme
//    tables, intonations, the de and en dictionaries, the de and en language
//    files and all voice variants. Its file list in espeak-ng.js is rewritten
//    to the new offsets.
// 2. The Node.js branch is switched off (ENVIRONMENT_IS_NODE = false, no
//    import of "module"), so the bundler does not try to resolve Node modules.
// 3. The data is written as a base64 TypeScript module: the portable HTML
//    file inlines only the main script, so the data must be part of it.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const source = process.argv[2];
if (!source) throw new Error("Usage: node scripts/espeak-vendor.mjs <package directory>");
const out = resolve(fileURLToPath(new URL("../src/vendor/espeak-ng/", import.meta.url)));
mkdirSync(out, { recursive: true });

let js = readFileSync(join(source, "espeak-ng.js"), "utf8");
const data = readFileSync(join(source, "espeak-ng.data"));

const call = js.match(/loadPackage\(\{files:\[(.*?)\],remote_package_size:(\d+)\}\)/s);
if (!call || +call[2] !== data.length) throw new Error("Unexpected espeak-ng.js: file list not found or size mismatch");
const files = [...call[1].matchAll(/\{filename:"([^"]*)",start:(\d+),end:(\d+)\}/g)]
  .map((m) => ({ name: m[1], start: +m[2], end: +m[3] }));
const root = "/usr/share/espeak-ng-data/";
const keep = (name) => {
  const rest = name.slice(root.length);
  return ["phontab", "phonindex", "phondata", "intonations", "de_dict", "en_dict"].includes(rest)
    || /^lang\/gmw\/(de|en)(-|$)/.test(rest) || rest.startsWith("voices/!v/");
};
let offset = 0;
const parts = [], list = [];
for (const file of files.filter((f) => keep(f.name))) {
  const bytes = data.subarray(file.start, file.end);
  parts.push(bytes);
  list.push(`{filename:${JSON.stringify(file.name)},start:${offset},end:${offset + bytes.length}}`);
  offset += bytes.length;
}
js = js.replace(call[0], () => `loadPackage({files:[${list.join(",")}],remote_package_size:${offset}})`);

const node = /var ENVIRONMENT_IS_NODE=typeof process=="object"&&typeof process\.versions=="object"&&typeof process\.versions\.node=="string"&&process\.type!="renderer";/;
if (!node.test(js) || !js.includes('await import("module")')) throw new Error("Unexpected espeak-ng.js: Node branch not found");
js = js.replace(node, "var ENVIRONMENT_IS_NODE=false;").replace('await import("module")', "({createRequire:()=>null})");

const header = "// eSpeak NG, compiled to JavaScript (@echogarden/espeak-ng-emscripten 0.3.5).\n"
  + "// GPL-3.0-or-later. Modified by scripts/espeak-vendor.mjs: reduced data file list, Node branch off.\n";
writeFileSync(join(out, "espeak-ng.js"), header + js);
const bytes = Buffer.concat(parts);
writeFileSync(join(out, "espeak-data.ts"),
  "// eSpeak NG data for German and English (GPL-3.0-or-later), written by scripts/espeak-vendor.mjs.\n"
  + `export const ESPEAK_DATA_SIZE = ${bytes.length};\n`
  + `export const ESPEAK_DATA = "${bytes.toString("base64")}";\n`);
console.log(`eSpeak NG vendored: ${list.length} of ${files.length} data files, ${bytes.length} bytes data, ${js.length} bytes code`);
