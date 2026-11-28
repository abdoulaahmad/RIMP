/**
 * Memory of the highest revision accepted for each media ID (FR-12).
 * A player never goes back to a lower revision, so an old manifest cannot be
 * replayed after its publisher has replaced or withdrawn it.
 */
export interface RevisionStore {
  get(key: string): Promise<number | undefined>;
  set(key: string, revision: number): Promise<void>;
}

export const revisionKey = (publisher: string, mediaId: string) => `${publisher}|${mediaId}`;

export function memoryRevisionStore(): RevisionStore {
  const map = new Map<string, number>();
  return {
    get: async (key) => map.get(key),
    set: async (key, revision) => void map.set(key, revision),
  };
}

const STORE = "revisions";

/** Kept in IndexedDB so it survives page loads. Falls back to memory where IndexedDB is unavailable. */
export function indexedDbRevisionStore(databaseName = "rimp"): RevisionStore {
  if (typeof indexedDB === "undefined") return memoryRevisionStore();
  const fallback = memoryRevisionStore();

  const open = () =>
    new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(databaseName, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("database is blocked"));
    });

  const run = async <T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const db = await open();
    try {
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const request = work(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(request.result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  };

  return {
    async get(key) {
      const remembered = await fallback.get(key);
      try {
        const stored = (await run("readonly", (s) => s.get(key))) as unknown;
        const value = typeof stored === "number" ? stored : undefined;
        return value === undefined ? remembered : Math.max(value, remembered ?? 0);
      } catch {
        return remembered; // private browsing or a blocked database
      }
    },
    async set(key, revision) {
      await fallback.set(key, revision);
      try {
        await run("readwrite", (s) => s.put(revision, key));
      } catch {
        // Kept in memory for this page at least.
      }
    },
  };
}

/** Accept `revision` unless a higher one is already on record; record it if accepted. */
export async function acceptRevision(store: RevisionStore, key: string, revision: number): Promise<boolean> {
  const seen = await store.get(key);
  if (seen !== undefined && revision < seen) return false;
  if (seen === undefined || revision > seen) await store.set(key, revision);
  return true;
}
