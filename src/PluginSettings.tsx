import { CircleAlert, FolderOpen, RefreshCw, ShieldCheck } from "lucide-react";
import { MASTER_RESONATOR_ID, PHASE_PLUGIN_API_VERSION } from "./plugin-api";
import { canAssignPlugin, choosePluginFolder, grantPluginFolder, reloadPlugins, setPluginAssignment, setPluginFolderEnabled, usePluginHost } from "./plugin-host";
import type { PluginAssignment, PluginFileStatus } from "./plugin-host";

/** The places a plugin can be offered; any number of them. */
const PLACES: { value: PluginAssignment; label: string; title: string }[] = [
  { value: "saturationMode", label: "Saturation", title: "Track FX · Saturation" },
  { value: "modulationMode", label: "Modulation", title: "Track FX · Modulation" },
  { value: "delayMode", label: "Delay", title: "Track FX · Delay" },
  { value: "reverbMode", label: "Reverb", title: "Track FX · Reverb" },
  { value: "send", label: "Send 1 / 2", title: "Master FX · Send 1 und Send 2" },
  { value: "sample", label: "Sample", title: "Sample bearbeiten" },
];
const STATES: Record<PluginFileStatus["state"], string> = {
  loaded: "geladen",
  error: "Fehler",
  incompatible: "inkompatible API-Version",
  duplicate: "doppelt, nicht geladen",
};

const SEND_HINTS = {
  mild: {
    color: "#8cc2f0",
    label: "im Send eher unkritisch",
    description: "Im Send eher unkritisch: erzeugt Fläche oder Raum.",
  },
  caution: {
    color: "#d65a4a",
    label: "auch im Send heikel, vor allem bei Drums",
    description: "Auch im Send heikel: klingt wie eine Variante des Originals und kann sich mit dem trockenen Signal doppeln, vor allem bei Drums.",
  },
};

const SEND_HINT_BY_ID: ReadonlyMap<string, keyof typeof SEND_HINTS> = new Map([
  ["fiasco-smear", "mild"],
  ["fiasco-specdelay", "mild"],
  ["fiasco-snapshot", "mild"],
  ["fiasco-sieve", "mild"],
  ["fiasco-spectra", "mild"],
  ["fiasco-fwarp", "mild"],
  ["fiasco-formshift", "caution"],
  ["fiasco-magnet", "caution"],
  ["fiasco-codec", "caution"],
  ["fiasco-contrast", "caution"],
  ["fiasco-separate", "caution"],
]);

function PluginSendHint({ id }: { id?: string }) {
  const kind = id && SEND_HINT_BY_ID.get(id);
  if (!kind) return null;
  const { color, description } = SEND_HINTS[kind];
  return (
    <span role="img" aria-label={description} title={description}>
      <CircleAlert size={12} color={color} aria-hidden="true" />
    </span>
  );
}

/** Studio settings · Effekt-Plugins: both sources, their status and assignments. */
export function PluginSettings() {
  const host = usePluginHost();
  const folderFiles = host.files.filter(file => file.source === "folder");
  const bundledCount = host.files.length - folderFiles.length;
  const hint = !host.supported
    ? "Dieser Browser bietet keinen Ordnerzugriff (File System Access API). Mitgelieferte Plugins funktionieren auch ohne Ordnerzugriff."
    : !host.folderEnabled
      ? "Nur mitgelieferte Plugins. Die lokale Suche ist aus, daher erscheint jedes Plugin nur einmal."
    : host.permission === "none"
      ? "Projektordner wählen, z. B. C:\\Projekte: PHASE durchsucht dann bei jedem Start jedes Projekt darin nach einem Ordner „phasefx“ mit Effekt-Plugins (*.phasefx.js). Ein Ordner mit den Plugin-Dateien selbst geht auch. Die Wahl bleibt im Browser gespeichert."
      : host.permission === "granted"
        ? `Ordner „${host.folder}“ · ${host.folders.length} phasefx-Ordner · ${folderFiles.filter(file => file.state === "loaded").length} Plugin(s) geladen.`
        : `Ordner „${host.folder}“ · Der Browser braucht die Freigabe erneut. Wählt man dabei „Bei jedem Besuch zulassen“, liest PHASE den Ordner künftig beim Start ohne Klick.`;
  return (
    <div className="plugin-settings">
      <div className="toggle-row plugin-row">
        <span>
          <strong>Effekt-Plugins</strong>
          <small>{host.supported && !host.loadingBundled && bundledCount > 0 ?`${hint.slice(0, -1)} · ${bundledCount} mitgeliefert.` : hint}</small>
        </span>
        {host.supported && (
          <div className="output-options">
            {host.folderEnabled && host.permission !== "none" && host.permission !== "granted" && (
              <button type="button" className="small-button" onClick={() => void grantPluginFolder()}>
                <ShieldCheck size={12} /> Freigabe erteilen
              </button>
            )}
            {host.folderEnabled && host.permission === "granted" && (
              <button type="button" className="small-button" disabled={host.loading} onClick={() => void reloadPlugins()}>
                <RefreshCw size={12} /> {host.loading ? "Lädt …" : "Neu laden"}
              </button>
            )}
            <button type="button" className="small-button" disabled={!host.folderEnabled}
              title={host.folderEnabled ? undefined : "Erst „Lokal suchen“ einschalten"} onClick={() => void choosePluginFolder()}>
              <FolderOpen size={12} /> {host.folder ? "Anderer Ordner" : "Ordner wählen"}
            </button>
          </div>
        )}
      </div>
      {host.supported && (
        <label className="toggle-row">
          <span>
            <strong>Lokal suchen</strong>
            <small>Plugins auch aus dem gewählten Ordner laden. Aus: nur die mitgelieferten, keine doppelten Einträge.</small>
          </span>
          <input type="checkbox" checked={host.folderEnabled} onChange={(e) => void setPluginFolderEnabled(e.target.checked)} />
        </label>
      )}
      {host.message && <p className="plugin-message" role="alert">{host.message}</p>}
      {host.loadingBundled && <p className="plugin-message" role="status">Mitgelieferte Plugins werden geladen …</p>}
      {host.folderEnabled && host.permission === "granted" && host.folder?.toLowerCase() === "phasefx" && (
        <p className="plugin-message">
          Gewählt ist ein einzelner Ordner „phasefx“ eines Projekts. Um die Plugins aller Projekte zu laden, mit „Anderer Ordner“ den Projektordner darüber wählen, z. B. C:\Projekte.
        </p>
      )}
      {host.folderEnabled && host.permission === "granted" && host.folders.length > 0 && (
        <ul className="plugin-folders" aria-label="Gefundene phasefx-Ordner">
          {host.folders.map((folder) => (
            <li key={folder.path} title={`${host.folder}/${folder.path}`}>
              <strong>{folder.project ?? host.folder}</strong>
              <small>{folder.path} · {folder.files ? `${folder.files} Datei(en)` : "leer"}</small>
            </li>
          ))}
        </ul>
      )}
      {host.files.some((file) => file.state === "loaded" && file.id && SEND_HINT_BY_ID.has(file.id)) && (
        <ul className="plugin-folders plugin-send-legend">
          {Object.values(SEND_HINTS).map(({ color, label }) => (
            <li key={label}>
              <CircleAlert size={12} color={color} aria-hidden="true" />
              {label}
            </li>
          ))}
        </ul>
      )}
      {host.files.length > 0 && (
        <table className="plugin-table">
          <thead>
            <tr><th>Plugin</th><th>Projekt</th><th>Version</th><th>Status</th><th>Angeboten in</th></tr>
          </thead>
          <tbody>
            {host.files.map((file) => (
              <tr key={`${file.source}:${file.file}`} className={`plugin-${file.state}`}>
                <td>
                  <strong className="plugin-name">
                    {file.name ?? file.file}
                    <PluginSendHint id={file.id} />
                  </strong>
                  <small>{file.file}</small>
                </td>
                <td>
                  {file.source === "bundled" ? (
                    <>
                      <strong className="plugin-name">{file.project}</strong>
                      <small>mitgeliefert</small>
                    </>
                  ) : file.project ?? "–"}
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
                    <div className="plugin-places" role="group" aria-label={`${file.name} anbieten in`}>
                      {PLACES.map((place) => {
                        if (!canAssignPlugin(host.plugins[file.id!].manifest, place.value)) return null;
                        const on = host.assignments[file.id!]?.includes(place.value) ?? false;
                        return (
                          <button key={place.value} type="button" className={`small-button ${on ? "on" : ""}`} aria-pressed={on}
                            title={`${place.title}: ${on ? "angeboten" : "nicht angeboten"}`}
                            onClick={() => setPluginAssignment(file.id!, place.value, !on)}>
                            {place.label}
                          </button>
                        );
                      })}
                    </div>
                  ) : "–"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {host.permission === "granted" && !host.loading && folderFiles.length === 0 && (
        <p className="plugin-message">Keine *.phasefx.js im Ordner gefunden.</p>
      )}
      <p className="plugin-warning">
        Plugins sind ausführbarer Code und laufen mit denselben Rechten wie PHASE. Nur Plugins aus vertrauenswürdiger Quelle in den Ordner legen.
        PHASE lädt Plugins aus dem gewählten Ordner und mitgelieferte Plugins von derselben Adresse wie die App. Nichts wird hochgeladen. Plugin-API v{PHASE_PLUGIN_API_VERSION}.
      </p>
    </div>
  );
}
