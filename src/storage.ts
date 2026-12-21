let connection: Promise<IDBDatabase> | undefined;
function database() {
  if (!connection)
    connection = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("phase-studio", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("data");
      request.onsuccess = () => {
        // The browser may close the database (storage cleared, disk error):
        // the next access opens it again.
        request.result.onclose = () => { connection = undefined; };
        resolve(request.result);
      };
      request.onerror = () => { connection = undefined; reject(request.error); };
    });
  return connection;
}
export async function readStored<T>(key: string): Promise<T | undefined> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const r = db.transaction("data").objectStore("data").get(key);
    r.onsuccess = () => resolve(r.result as T);
    r.onerror = () => reject(r.error);
  });
}
export async function writeStored(key: string, value: unknown) {
  const db = await database();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction("data", "readwrite");
    tx.objectStore("data").put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Lokaler Speicher voll."));
  });
}
/** Reads several keys in one transaction: values that belong together
 * (a project and its revision) come from the same moment. */
export async function readStoredMany(keys: string[]): Promise<unknown[]> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("data"), store = tx.objectStore("data"), values: unknown[] = [];
    keys.forEach((key, i) => { const r = store.get(key); r.onsuccess = () => { values[i] = r.result; }; });
    tx.oncomplete = () => resolve(values);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}
/** Runs `work` in one transaction (readwrite unless `mode` says so): what it reads and writes lands
 * together or not at all, and other writers (other tabs too) wait for it,
 * so a read-modify-write cannot lose their changes. `work` only queues
 * requests on the store and reacts in their callbacks: awaiting anything
 * else would end the transaction early. Resolves with what `work` passed to
 * `done`, once all of it is committed. */
export async function transactStored<T>(work: (store: IDBObjectStore, done: (result: T) => void) => void, mode: IDBTransactionMode = "readwrite"): Promise<T> {
  const db = await database();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction("data", mode);
    let result: T;
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Lokaler Speicher voll."));
    try {
      work(tx.objectStore("data"), (value) => { result = value; });
    } catch (error) {
      tx.abort();
      reject(error);
    }
  });
}
/** Replaces the value under `key` by `change(current)`, together with the
 * writes in `also` and the deletes in `remove`, in one transaction (see
 * transactStored). */
export function updateStored<T>(key: string, change: (current: unknown) => T, also: Record<string, unknown> = {}, remove: string[] = []) {
  return transactStored<T>((store, done) => {
    for (const [other, value] of Object.entries(also)) store.put(value, other);
    for (const other of remove) store.delete(other);
    const request = store.get(key);
    request.onsuccess = () => {
      const next = change(request.result);
      store.put(next, key);
      done(next);
    };
  });
}
/** Saves `value` under `key` with a new `revision`, if the stored revision
 * is still `expected` (the one this tab read or wrote last): checked and
 * written in one transaction, so no other tab can save in between.
 * Otherwise another tab has saved meanwhile: without `force` nothing is
 * replaced and `value` is kept under `aside` ("conflict"); with `force` the
 * other version goes to `aside` and `value` replaces it ("replaced"). */
export function writeRevisioned(key: string, value: unknown, expected: string | undefined, revision: string, aside: string, force: boolean) {
  const revisionKey = `${key}Revision`;
  return transactStored<"saved" | "replaced" | "conflict">((store, done) => {
    const save = () => { store.put(value, key); store.put(revision, revisionKey); };
    const stored = store.get(revisionKey);
    stored.onsuccess = () => {
      if (stored.result === expected) { save(); done("saved"); return; }
      if (!force) { store.put(value, aside); done("conflict"); return; }
      const other = store.get(key);
      other.onsuccess = () => {
        if (other.result !== undefined) store.put(other.result, aside);
        save();
        done("replaced");
      };
    };
  });
}
export async function deleteStored(key: string) {
  const db = await database();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction("data", "readwrite");
    tx.objectStore("data").delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 3000);
}
export const fileData = (file: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
