// Render benchmark: offline-renders demo scenarios in Chromium and reports how
// many times faster than real time the complete audio graph is computed.
// No assertions; compare the numbers between commits (see --save/--compare).
//
//   npm run benchmark:render
//   npm run benchmark:render -- --repeats 5 --only poly8,para8
//   npm run benchmark:render -- --save bench.json      # store a baseline
//   npm run benchmark:render -- --compare bench.json   # show the change
//   npm run benchmark:render -- --browser              # run in your own browser
//
// Playwright is used when it is installed (it is not a project dependency).
// Otherwise, or with --browser, open the printed localhost URL in Chrome.
import { build } from "esbuild";
import { createServer } from "node:http";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] && !args[index + 1].startsWith("--") ? args[index + 1] : fallback;
};
const repeats = Math.max(1, Number(option("repeats", 3)) || 3);
const only = option("only", "")?.split(",").filter(Boolean);
const save = option("save");
const compare = option("compare");
const manual = args.includes("--browser");

const root = fileURLToPath(new URL("../", import.meta.url));
const bundle = await build({
  entryPoints: [fileURLToPath(new URL("./benchmark-entry.ts", import.meta.url))],
  bundle: true, write: false, format: "esm", platform: "browser", target: "es2022",
  minify: true, logLevel: "silent", absWorkingDir: root,
});
const code = bundle.outputFiles[0].text;
const page = `<!doctype html><meta charset="utf-8"><title>PHASE Benchmark</title>
<body style="font:14px system-ui;background:#111;color:#ddd;padding:24px">
<p id="status">Rendering… (${repeats}× je Szenario)</p><pre id="out"></pre>
<script type="module">${code.replace(/<\/script/gi, "<\\/script")}
if (new URLSearchParams(location.search).has("auto")) {
  const results = await window.phaseBenchmark(${repeats}, ${JSON.stringify(only)});
  document.getElementById("status").textContent = "Fertig. Ergebnis steht im Terminal.";
  document.getElementById("out").textContent = JSON.stringify(results, null, 2);
  await fetch("/result", { method: "POST", body: JSON.stringify(results) });
}
</script>`;

let resolveResult;
const received = new Promise((resolve) => (resolveResult = resolve));
const server = createServer((request, response) => {
  if (request.method === "POST" && request.url === "/result") {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => { response.end("ok"); resolveResult(JSON.parse(body)); });
    return;
  }
  response.setHeader("content-type", "text/html; charset=utf-8");
  response.end(page);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const url = `http://localhost:${server.address().port}/`;

let results, browserName = "eigener Browser";
try {
  let playwright;
  if (!manual) {
    try { playwright = createRequire(import.meta.url)("playwright"); } catch { /* optional */ }
  }
  if (playwright) {
    const browser = await playwright.chromium.launch();
    browserName = `Chromium ${browser.version()}`;
    try {
      const tab = await browser.newPage();
      tab.on("pageerror", (error) => console.error(error));
      await tab.goto(url);
      results = await tab.evaluate(([n, ids]) => window.phaseBenchmark(n, ids), [repeats, only]);
    } finally { await browser.close(); }
  } else {
    console.log(`Playwright nicht gefunden. Bitte im Chrome öffnen: ${url}?auto`);
    results = await received;
  }
} finally { server.close(); }

const baseline = compare ? JSON.parse(await readFile(compare, "utf8")) : undefined;
console.log(`\nPHASE Render-Benchmark · ${browserName} · ${repeats}× Median · Echtzeit-Faktor (höher = weniger Last)\n`);
const rows = results.map((r) => {
  const before = baseline?.results?.find((b) => b.id === r.id);
  const change = before ? `${r.realtime >= before.realtime ? "+" : ""}${((r.realtime / before.realtime - 1) * 100).toFixed(0)} %` : "";
  return {
    Szenario: r.label,
    "× Echtzeit": r.realtime.toFixed(2),
    ...(baseline ? { "vorher": before ? before.realtime.toFixed(2) : "–", "Änderung": change } : {}),
    "Render ms": Math.round(r.renderMs),
    "Planung ms": r.scheduleMs.toFixed(1),
    "FX Insert/Send": r.inserts === undefined ? "–" : `${r.inserts}/${r.sends}`,
    "Peak": r.peak.toFixed(3),
    "RMS": r.rms.toFixed(4),
    ...(r.nonfinite ? { "NaN/Inf": r.nonfinite } : {}),
  };
});
console.table(rows);
if (results.some((r) => r.nonfinite)) console.warn("Achtung: Die Ausgabe enthält NaN/Inf-Samples.");
if (save) {
  await writeFile(save, JSON.stringify({ date: new Date().toISOString(), browser: browserName, repeats, results }, null, 2));
  console.log(`Ergebnis gespeichert: ${save}`);
}
