import { FolderOpen, RefreshCw, ShieldCheck } from "lucide-react";
import { Select } from "./components";
import { MASTER_RESONATOR_ID, PHASE_PLUGIN_API_VERSION } from "./plugin-api";
import { choosePluginFolder, grantPluginFolder, reloadPlugins, setPluginAssignment, usePluginHost } from "./plugin-host";
import type { PluginAssignment, PluginFileStatus } from "./plugin-host";

const TYPES: { value: PluginAssignment; label: string }[] = [
  { value: "", label: "Nicht anbieten" },
  { value: "saturationMode", label: "Track FX · Saturation" },
  { value: "modulationMode", label: "Track FX · Modulation" },
  { value: "delayMode", label: "Track FX · Delay" },
  { value: "reverbMode", label: "Track FX · Reverb" },
  { value: "send", label: "Master · Send 1 / 2" },
];
const STATES: Record<PluginFileStatus["state"], string> = {
  loaded: "geladen",
  error: "Fehler",
  incompatible: "inkompatible API-Version",
  duplicate: "doppelt, nicht geladen",
};

/** Studio settings · Effekt-Plugins: the folder of `*.phasefx.js` files, its
 * plugins with status and the Track FX type each is offered for. */
export function PluginSettings() {
  const host = usePluginHost();
  const hint = !host.supported
    ? "Dieser Browser bietet keinen Ordnerzugriff (File System Access API). Plugins laden nur Chrome oder Edge am Desktop, über HTTPS, localhost oder als lokale Datei."
    : host.permission === "none"
      ? "Ordner mit Effekt-Plugins (*.phasefx.js) wählen. Er bleibt im Browser gespeichert."
      : host.permission === "granted"
        ? `Ordner „${host.folder}“ · ${Object.keys(host.plugins).length} Plugin(s) geladen.`
        : `Ordner „${host.folder}“ · Der Browser braucht die Freigabe erneut.`;
  return (
    <div className="plugin-settings">
      <div className="toggle-row plugin-row">
        <span>
          <strong>Effekt-Plugins</strong>
          <small>{hint}</small>
        </span>
        {host.supported && (
          <div className="output-options">
            {host.permission !== "none" && host.permission !== "granted" && (
              <button type="button" className="small-button" onClick={() => void grantPluginFolder()}>
                <ShieldCheck size={12} /> Freigabe erteilen
              </button>
            )}
            {host.permission === "granted" && (
              <button type="button" className="small-button" disabled={host.loading} onClick={() => void reloadPlugins()}>
                <RefreshCw size={12} /> {host.loading ? "Lädt …" : "Neu laden"}
              </button>
            )}
            <button type="button" className="small-button" onClick={() => void choosePluginFolder()}>
              <FolderOpen size={12} /> {host.folder ? "Anderer Ordner" : "Ordner wählen"}
            </button>
          </div>
        )}
      </div>
      {host.message && <p className="plugin-message" role="alert">{host.message}</p>}
      {host.files.length > 0 && (
        <table className="plugin-table">
          <thead>
            <tr><th>Plugin</th><th>Version</th><th>Status</th><th>Angeboten in</th></tr>
          </thead>
          <tbody>
            {host.files.map((file) => (
              <tr key={file.file} className={`plugin-${file.state}`}>
                <td>
                  <strong>{file.name ?? file.file}</strong>
                  <small>{file.file}</small>
                </td>
                <td>{file.version ?? "–"}</td>
                <td title={file.error}>
                  {STATES[file.state]}
                  {file.error && <small>{file.error}</small>}
                </td>
                <td>
                  {file.state === "loaded" && file.id === MASTER_RESONATOR_ID ? (
                    "Master · Resonator-Slot (fest)"
                  ) : file.state === "loaded" && file.id ? (
                    <Select label={`${file.name} anbieten in`} value={host.assignments[file.id] ?? ""} onChange={(v) => setPluginAssignment(file.id!, v as PluginAssignment)}>
                      {TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                    </Select>
                  ) : "–"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {host.permission === "granted" && !host.loading && host.files.length === 0 && (
        <p className="plugin-message">Keine *.phasefx.js im Ordner gefunden.</p>
      )}
      <p className="plugin-warning">
        Plugins sind ausführbarer Code und laufen mit denselben Rechten wie PHASE. Nur Plugins aus vertrauenswürdiger Quelle in den Ordner legen.
        PHASE lädt sie nur aus dem gewählten Ordner, nichts wird hochgeladen. Plugin-API v{PHASE_PLUGIN_API_VERSION}.
      </p>
    </div>
  );
}
