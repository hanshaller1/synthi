import { useSyncExternalStore } from "react";
import { Copy, Download, RotateCcw, X } from "lucide-react";
import { IconButton } from "./components";
import { debugMonitor, latencyHintText } from "./debug-monitor";
import type { DebugEvent, MeterReading, MeterTotals } from "./debug-monitor";

/* Debug window (debug-monitor.ts): a floating panel, so playing goes on
   while it is open. Switch on, play the passage that crackles, then copy or
   save the log. */

const dbfs = (value: number | undefined) => value === undefined || value <= 0 ? "−∞" : (20 * Math.log10(value)).toFixed(1);
const num = (value: number | null | undefined, digits = 1, unit = "") =>
  value === null || value === undefined || !Number.isFinite(value) ? "–" : `${value.toFixed(digits)}${unit}`;

function Row({ name, value, alert = false, title }: { name: string; value: string; alert?: boolean; title?: string }) {
  return <div className={`debug-row ${alert ? "alert" : ""}`} title={title}><span>{name}</span><b>{value}</b></div>;
}
function MeterRow({ name, reading, totals }: { name: string; reading: MeterReading | null; totals?: MeterTotals }) {
  const bad = !!totals && (totals.overs > 0 || totals.nan > 0);
  return <tr className={bad ? "alert" : totals && totals.jumps > 0 ? "warn" : ""}>
    <th>{name}</th>
    <td>{dbfs(reading?.peak)}</td>
    <td>{dbfs(reading?.rms)}</td>
    <td>{dbfs(totals?.peak)}</td>
    <td>{totals?.overs ?? 0}</td>
    <td>{totals?.jumps ?? 0}</td>
    <td>{totals?.nan ?? 0}</td>
    <td>{reading ? reading.dc.toFixed(3) : "–"}</td>
  </tr>;
}

export default function DebugPanel({ onClose }: { onClose: () => void }) {
  const state = useSyncExternalStore(debugMonitor.subscribe, debugMonitor.getState);
  const snap = state.snapshot, t = state.totals, e = snap?.engine;
  const save = () => {
    const blob = new Blob([JSON.stringify(debugMonitor.report(), null, 1)], { type: "application/json" });
    const url = URL.createObjectURL(blob), link = document.createElement("a");
    link.href = url;
    link.download = `phase-debug-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };
  const copy = () => { void navigator.clipboard?.writeText(debugMonitor.summary()); };
  const events: readonly DebugEvent[] = state.events.slice(-300).reverse();
  return <aside className="debug-panel" role="dialog" aria-label="Debug-Monitor">
    <header className="debug-head">
      <h3>Debug-Monitor</h3>
      <button type="button" className={`debug-switch ${state.enabled ? "on" : ""}`} aria-pressed={state.enabled}
        onClick={() => debugMonitor.setEnabled(!state.enabled)}>{state.enabled ? "DEBUG AN" : "DEBUG AUS"}</button>
      <div className="debug-actions">
        <IconButton label="Zusammenfassung kopieren" onClick={copy}><Copy size={13} /></IconButton>
        <IconButton label="Vollständiges Log als JSON speichern" onClick={save}><Download size={13} /></IconButton>
        <IconButton label="Log und Zähler zurücksetzen" onClick={() => debugMonitor.reset()}><RotateCcw size={13} /></IconButton>
        <IconButton label="Debug-Fenster schließen" onClick={onClose}><X size={14} /></IconButton>
      </div>
    </header>
    {!state.enabled ? <p className="debug-hint">
      Eingeschaltet misst der Monitor alles, was Knacken und Knarzen verursachen kann: Aussetzer und Last des Audio-Threads,
      die Audio-Uhr, Übersteuerung, Sprünge, NaN und Gleichanteil im Master und in jedem Track, abgeschnittene Stimmen,
      zu spät geplante Noten, lange Tasks und Verzögerungen im Main-Thread, Garbage Collection und Speicher. Die Einstellung
      bleibt gespeichert; ausgeschaltet kostet der Monitor nichts.
    </p> : !state.attached ? <p className="debug-hint">Wartet auf Audio – starte Audio (AUDIO START oder eine Taste spielen).</p> : <>
      <div className="debug-grid">
        <section>
          <h4>Audio-Thread</h4>
          <Row name="Zustand" value={`${snap?.audio.state ?? "–"} · ${snap?.audio.sampleRate ?? "–"} Hz`} alert={snap?.audio.state !== "running"} />
          <Row name="Latenz-Modus" value={snap?.audio.latencyMode ?? "–"} />
          <Row name="Latenz-Hint" value={latencyHintText(snap?.audio.latencyHint)} />
          <Row name="Basis / Ausgang" value={`${num(snap?.audio.baseLatencyMs)} / ${num(snap?.audio.outputLatencyMs)} ms`} title="Puffer des Audio-Threads und der Ausgabe" />
          <Row name="Aussetzer" value={snap?.audio.underruns === null ? "nicht gemeldet" : `${t.underruns} (${num(snap?.audio.underrunMs)} ms ges.)`} alert={t.underruns > 0} />
          <Row name="Ø / max Latenz" value={`${num(snap?.audio.averageLatencyMs)} / ${num(snap?.audio.maximumLatencyMs)} ms`} />
          <Row name="Renderlast Ø / Spitze" value={snap?.audio.renderLoad === null ? "nicht gemeldet" : `${num((snap?.audio.renderLoad ?? 0) * 100, 0)} / ${num((snap?.audio.renderPeak ?? 0) * 100, 0)} %`} alert={(snap?.audio.renderPeak ?? 0) > .9} />
          <Row name="Uhrabweichung" value={`${num(snap?.audio.clockDriftMs)} ms`} alert={!!snap && Math.abs(snap.audio.clockDriftMs) > snap.audio.clockToleranceMs} />
        </section>
        <section>
          <h4>Main-Thread</h4>
          <Row name="Long Tasks" value={`${snap?.main.longTasks ?? 0} · ges. ${t.longTasks}`} alert={(snap?.main.longTasks ?? 0) > 0} />
          <Row name="Längster Task" value={`${num(snap?.main.longestTaskMs, 0)} ms`} alert={(snap?.main.longestTaskMs ?? 0) >= 100} />
          <Row name="Eventloop-Verzug" value={`${num(snap?.main.loopLagMs, 0)} ms`} alert={(snap?.main.loopLagMs ?? 0) > 50} />
          <Row name="Bildrate" value={`${num(snap?.main.fps, 0)} fps · max ${num(snap?.main.slowestFrameMs, 0)} ms`} />
          <Row name="Tab" value={snap?.main.hidden ? "im Hintergrund (gedrosselt)" : "sichtbar"} alert={!!snap?.main.hidden} />
          <h4>Speicher</h4>
          <Row name="JS-Heap" value={snap?.memory ? `${num(snap.memory.usedMB, 0)} / ${num(snap.memory.totalMB, 0)} MB (Limit ${num(snap.memory.limitMB, 0)})` : "nicht gemeldet"} />
          <Row name="GC-Ereignisse" value={String(t.gcDrops)} title="Heap-Einbrüche über 4 MB zwischen zwei Messungen" />
        </section>
        <section>
          <h4>Engine</h4>
          <Row name="Stimmen" value={e ? `${e.voices} (${e.held} gehalten, ${e.releasing} im Release)` : "–"} alert={(e?.voices ?? 0) >= 22} />
          <Row name="Pro Track" value={e ? e.perTrack.map((n, i) => n ? `${i + 1}:${n}` : "").filter(Boolean).join(" ") || "–" : "–"} />
          <Row name="Machine-Layer" value={e ? `${e.machineLayers} / 48` : "–"} alert={(e?.machineLayers ?? 0) >= 44} />
          <Row name="Quellen / Knoten" value={e ? `${e.sources} / ${e.voiceNodes}` : "–"} />
          <Row name="Noten · zu spät" value={e ? `${e.notes} · ${e.lateNotes} (max ${num(e.maxLate * 1000)} ms)` : "–"} alert={(e?.lateNotes ?? 0) > 0} />
          <Row name="Abgeschnitten" value={String(t.cuts)} title="Voice-Limit, Choke und Retrigger" />
          <Row name="Samples" value={e ? `${e.samples} · ${num(e.sampleMB)} MB` : "–"} />
          <Row name="FX-Stufen · geteilt" value={e ? `${e.effects.insertStages} · ${e.effects.sharedInstances}` : "–"} />
          <Row name="Mix-Knoten · Analyzer" value={e ? `${e.effects.stripNodes} · ${e.effects.stripAnalysers}` : "–"} />
          <Row name="Limiter / Kompressor" value={e ? `${num(e.limiterReduction)} / ${num(e.compressorReduction)} dB` : "–"} alert={(e?.limiterReduction ?? 0) < -6} />
          <Row name="Timer · LFO-Uhren" value={e ? `${e.cleanupTimers} · ${e.lfoClocks}` : "–"} />
        </section>
      </div>
      <section className="debug-meters">
        <h4>Pegel (aktuell Spitze/RMS, seit Start: Spitze, Overs, Sprünge, NaN)</h4>
        <table>
          <thead><tr><th /><th>Spitze</th><th>RMS</th><th>Max</th><th>Overs</th><th>Sprünge</th><th>NaN</th><th>DC</th></tr></thead>
          <tbody>
            <MeterRow name="Master ein" reading={snap?.meters.masterIn ?? null} totals={t.masterIn} />
            <MeterRow name="Master aus" reading={snap?.meters.masterOut ?? null} totals={t.masterOut} />
            {(snap?.meters.tracks ?? []).map((reading, i) => <MeterRow key={i} name={`Track ${i + 1}`} reading={reading} totals={t.tracks[i]} />)}
          </tbody>
        </table>
      </section>
    </>}
    {state.enabled && <section className="debug-log">
      <h4>Ereignisse ({state.events.length})</h4>
      {events.length === 0 ? <p className="debug-hint">Noch nichts Auffälliges.</p>
        : <ol>{events.map((event, i) => <li key={state.events.length - i} className={event.level}><time>{event.clock}</time>{event.text}</li>)}</ol>}
    </section>}
  </aside>;
}
