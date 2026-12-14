import { useEffect, useRef, useState } from "react";
import { FolderPlus, ShieldCheck } from "lucide-react";
import {
  addSampleFolder, cancelSampleScan, grantSampleFolders, removeSampleFolder, scanSampleFolder, startSampleFolders, useSampleFolders,
} from "./sample-folders";
import type { SampleFolder } from "./sample-folders";
import { copyLibrary, grantPhaseFolder, phaseFolderState, refreshPhaseFolder, setPhaseFolder, usePhaseFolder } from "./phase-folder";
import { exportSampleBackup, importSampleBackup } from "./sample-backup";
import { listCustomSamples } from "./sample-recorder";
import type { CustomSample } from "./sample-recorder";
import { download } from "./storage";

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

export function SampleSettings({ library, onLibrary }: { library: CustomSample[]; onLibrary: (library: CustomSample[]) => void }) {
  const { supported, ready, folders, message } = useSampleFolders();
  const phase = usePhaseFolder();
  const [backupStatus, setBackupStatus] = useState<string>();
  const [backupBusy, setBackupBusy] = useState(false);
  const copy = useRef<AbortController | undefined>(undefined);
  const [copying, setCopying] = useState(false);
  const needsPhaseAccess = !!phase.folder && phase.permission !== "granted";
  useEffect(() => {
    void startSampleFolders();
    void refreshPhaseFolder();
    return () => copy.current?.abort();
  }, []);
  const needsPermission = needsPhaseAccess || folders.some(folder => folder.permission !== "granted");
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

  const copySamples = async () => {
    if (copy.current) return;
    const controller = new AbortController();
    copy.current = controller;
    setCopying(true);
    setBackupStatus("PHASE-Ablage wird geöffnet …");
    try {
      const { copied, present, failed, cancelled } = await copyLibrary(({ done, total }) =>
        setBackupStatus(`${number.format(done)} von ${number.format(total)} bearbeitet …`), controller.signal);
      setBackupStatus(`${cancelled ? "Abgebrochen. " : ""}${copied} kopiert, ${present} schon vorhanden.` +
        (failed.length ? ` Fehlgeschlagen: ${failed.join(", ")}` : ""));
    } catch (error) {
      setBackupStatus(error instanceof Error ? error.message : "Die Bibliothek konnte nicht kopiert werden.");
    } finally { copy.current = undefined; setCopying(false); }
  };
  const backup = async (file?: File) => {
    if (backupBusy || copy.current) return;
    setBackupBusy(true);
    setBackupStatus(file ? "Sicherung wird gelesen …" : "Sicherung wird erstellt …");
    try {
      if (file) {
        const { restored, present, failed } = await importSampleBackup(file);
        onLibrary(await listCustomSamples());
        setBackupStatus(`${restored} eingelesen, ${present} schon vorhanden.` +
          (failed.length ? ` Im Browser nicht gespeichert: ${failed.join(", ")}.` : ""));
      } else {
        download(await exportSampleBackup(), "PHASE-Custom-Bibliothek.zip");
        setBackupStatus("Sicherung zum Download bereit.");
      }
    } catch (error) {
      setBackupStatus(error instanceof Error && !(error instanceof DOMException) ? error.message : "Die Sicherung konnte nicht verarbeitet werden.");
    } finally { setBackupBusy(false); }
  };
  const removeFolder = async (id: string) => {
    if (phaseFolderState().folder?.id === id && !await setPhaseFolder(undefined)) return;
    await removeSampleFolder(id);
  };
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
              <button type="button" className="small-button" onClick={() => void (needsPhaseAccess ? grantPhaseFolder() : grantSampleFolders())}>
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
                    <button type="button" className={`small-button ${phase.folder?.id === folder.id ? "on" : ""}`}
                      aria-pressed={phase.folder?.id === folder.id} disabled={!!phase.busy}
                      title="Aufnahmen und bearbeitete Samples landen hier im Unterordner PHASE. Sonst ändert PHASE nichts in deinen Ordnern."
                      onClick={() => void setPhaseFolder(phaseFolderState().folder?.id === folder.id ? undefined : folder.id)}>Ablage</button>
                    <button type="button" className="small-button" disabled={!!phase.busy} onClick={() => void removeFolder(folder.id)}
                      title="Löst nur die Verknüpfung. Die Dateien bleiben unberührt.">Entfernen</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="toggle-row plugin-row">
        <span>
          <strong>Custom-Bibliothek</strong>
          <small>{number.format(library.length)} Samples im Browser</small>
        </span>
        <div className="output-options">
          {copying ? <button type="button" className="small-button" onClick={() => copy.current?.abort()}>Abbrechen</button>
            : phase.folder && <button type="button" className="small-button" disabled={!library.length || backupBusy || !!phase.busy}
              onClick={() => void copySamples()}>In die Ablage kopieren</button>}
          {library.length > 0 && <button type="button" className="small-button" disabled={backupBusy || copying}
            onClick={() => void backup()}>Sicherung exportieren</button>}
          <label className="small-button upload" tabIndex={backupBusy || copying ? -1 : 0} role="button"
            onKeyDown={event => { if (event.key === " " || event.key === "Enter") { event.preventDefault(); event.currentTarget.querySelector("input")?.click(); } }}>
            Sicherung einlesen
            <input type="file" accept=".zip,application/zip" disabled={backupBusy || copying} onChange={event => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void backup(file);
            }} />
          </label>
        </div>
      </div>
      {phase.message && <p className="plugin-message" role="status">{phase.message}</p>}
      {backupStatus && <p className="plugin-message" role="status">{backupStatus}</p>}
      <p className="plugin-warning">
        PHASE liest beim Einlesen nur Namen. Audio wird erst beim Vorhören oder Laden gelesen. Nichts wird hochgeladen.
        PHASE schreibt nur in den Unterordner PHASE des als Ablage markierten Ordners.
      </p>
    </div>
  );
}
