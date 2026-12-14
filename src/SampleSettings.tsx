import { useEffect } from "react";
import { FolderPlus, ShieldCheck } from "lucide-react";
import {
  addSampleFolder, cancelSampleScan, grantSampleFolders, removeSampleFolder, scanSampleFolder, startSampleFolders, useSampleFolders,
} from "./sample-folders";
import type { SampleFolder } from "./sample-folders";

const number = new Intl.NumberFormat("de-DE");
const date = new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeStyle: "short" });

function folderStatus(folder: SampleFolder, outer?: SampleFolder) {
  if (outer) return `liegt in „${outer.name}“ und erscheint dort`;
  if (folder.progress) return folder.progress.dirs
    ? `liest ein … ${number.format(folder.progress.files)} Dateien`
    : "wartet";
  if (folder.permission !== "granted") return "Freigabe nötig";
  if (folder.error) return folder.error;
  return folder.scanned === undefined ? "noch nicht eingelesen" : `eingelesen am ${date.format(folder.scanned)}`;
}

export function SampleSettings() {
  const { supported, ready, folders, message } = useSampleFolders();
  useEffect(() => { void startSampleFolders(); }, []);
  const needsPermission = folders.some(folder => folder.permission !== "granted");
  const fileCount = folders.reduce((total, folder) => total + (folder.inside ? 0 : folder.files), 0);
  const hint = !supported
    ? "Dieser Browser bietet keinen Ordnerzugriff. Sample-Ordner lassen sich in Chrome oder Edge am Desktop wählen."
    : !ready
      ? "Ordnerverknüpfungen werden geladen …"
      : needsPermission
        ? "Der Browser braucht die Freigabe für verknüpfte Ordner erneut."
        : folders.length
          ? `${number.format(folders.length)} Ordner · ${number.format(fileCount)} Dateien`
          : "Ordner mit Samples wählen. PHASE merkt sich die Verknüpfungen im Browser.";
  return (
    <div className="plugin-settings">
      <div className="toggle-row plugin-row">
        <span>
          <strong>Samples</strong>
          <small>{hint}</small>
        </span>
        {supported && (
          <div className="output-options">
            {needsPermission && (
              <button type="button" className="small-button" onClick={() => void grantSampleFolders()}>
                <ShieldCheck size={12} /> Freigabe erteilen
              </button>
            )}
            <button type="button" className="small-button" onClick={() => void addSampleFolder()}>
              <FolderPlus size={12} /> Ordner hinzufügen
            </button>
          </div>
        )}
      </div>
      {message && <p className="plugin-message" role="alert">{message}</p>}
      {folders.length > 0 && (
        <table className="plugin-table">
          <thead>
            <tr><th>Ordner</th><th>Dateien</th><th>Status</th><th>Aktionen</th></tr>
          </thead>
          <tbody>
            {folders.map(folder => (
              <tr key={folder.id} className={folder.error ? "plugin-error" : undefined}>
                <td><strong>{folder.name}</strong></td>
                <td>
                  {number.format(folder.files)}
                  <small>{number.format(folder.dirs)} Ordner</small>
                </td>
                <td>
                  {folderStatus(folder, folders.find(outer => outer.id === folder.inside))}
                  {folder.permission !== "granted" && folder.error && <small>{folder.error}</small>}
                  {!folder.inside && !!folder.unreadable && (
                    <small>{number.format(folder.unreadable)} Unterordner nicht lesbar</small>
                  )}
                </td>
                <td>
                  <div className="output-options">
                    {folder.progress ? (
                      <button type="button" className="small-button" onClick={() => cancelSampleScan(folder.id)}>Abbrechen</button>
                    ) : !folder.inside && (
                      <button type="button" className="small-button" disabled={folder.permission !== "granted"}
                        onClick={() => scanSampleFolder(folder.id)}>Neu einlesen</button>
                    )}
                    <button type="button" className="small-button" onClick={() => void removeSampleFolder(folder.id)}
                      title="Löst nur die Verknüpfung. Die Dateien bleiben unberührt.">Entfernen</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="plugin-warning">
        PHASE liest beim Einlesen nur Namen. Audio wird erst beim Vorhören oder Laden gelesen. Nichts wird hochgeladen.
      </p>
    </div>
  );
}
