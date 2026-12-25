/**
 * Clinic pilot (e) — a patient's prescriptions kept on their own phone for when there is no internet
 * (docs/PATIENT_EXPERIENCE_DESIGN.md). Browser only, and only on the person's own choice:
 *
 *   - off by default; the person turns it on for themselves ("self"), and, separately, for each family member they
 *     can see (a proxy with VIEW and PRESCRIPTIONS): a member's prescriptions are never kept unless that member was
 *     turned on, on this phone;
 *   - each copy is sealed with AES-GCM under a key made on this phone, non-extractable (the browser keeps it; no code
 *     can read it out), kept beside the copies in IndexedDB "aarogya-rx"; the opt-in list is sealed too;
 *   - turning one off deletes its copy; signing out (and an expired session reaching the sign-in page) deletes the
 *     whole database, key included (clearAppData deletes every IndexedDB database but the ward's).
 *
 * The storage is behind a small interface so the rules are tested without a browser (offlineRx.test.ts).
 */
export const OFFLINE_RX_DB = "aarogya-rx";
export const SELF = "self";

export interface Kv {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
  keys(): Promise<string[]>;
}

export interface SavedRx<T = unknown> { who: string; label: string; savedAt: string; prescriptions: T }
type Sealed = { iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer };

export class OfflineRxStore {
  constructor(private kv: Kv, private subtle: SubtleCrypto = crypto.subtle) {}

  private async key(): Promise<CryptoKey> {
    const have = await this.kv.get<CryptoKey>("key");
    if (have) return have;
    const k = await this.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    await this.kv.put("key", k);
    return k;
  }
  private async seal(value: unknown): Promise<Sealed> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    return { iv, data: await this.subtle.encrypt({ name: "AES-GCM", iv }, await this.key(), new TextEncoder().encode(JSON.stringify(value))) };
  }
  private async open<T>(s: Sealed | undefined): Promise<T | undefined> {
    if (!s) return undefined;
    try {
      return JSON.parse(new TextDecoder().decode(await this.subtle.decrypt({ name: "AES-GCM", iv: s.iv }, await this.key(), s.data))) as T;
    } catch {
      return undefined; // a copy that can't be opened (another key) is as good as none
    }
  }

  /** Who is turned on, on this phone: SELF and/or members' person ids. */
  async optedIn(): Promise<string[]> {
    return (await this.open<string[]>(await this.kv.get<Sealed>("optin"))) ?? [];
  }
  async isOptedIn(who: string): Promise<boolean> {
    return (await this.optedIn()).includes(who);
  }
  /** Turn keeping on or off for one person; off deletes their copy at once. */
  async setOptIn(who: string, on: boolean): Promise<string[]> {
    const now = new Set(await this.optedIn());
    if (on) now.add(who); else { now.delete(who); await this.kv.del(`rx:${who}`); }
    await this.kv.put("optin", await this.seal([...now]));
    return [...now];
  }
  /** Keep the latest copy — only for someone turned on. Returns whether it was kept. */
  async save<T>(who: string, label: string, prescriptions: T, now = new Date()): Promise<boolean> {
    if (!(await this.isOptedIn(who))) return false;
    const copy: SavedRx<T> = { who, label, savedAt: now.toISOString(), prescriptions };
    await this.kv.put(`rx:${who}`, await this.seal(copy));
    return true;
  }
  async load<T>(who: string): Promise<SavedRx<T> | undefined> {
    if (!(await this.isOptedIn(who))) return undefined;
    return this.open<SavedRx<T>>(await this.kv.get<Sealed>(`rx:${who}`));
  }
  /** Every saved copy (the offline view): self first. */
  async all<T>(): Promise<SavedRx<T>[]> {
    const out: SavedRx<T>[] = [];
    for (const who of await this.optedIn()) {
      const c = await this.load<T>(who);
      if (c) out.push(c);
    }
    return out.sort((a, b) => Number(b.who === SELF) - Number(a.who === SELF));
  }
}

// ── The browser's IndexedDB behind the interface ────────────────────────────

function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(OFFLINE_RX_DB, 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains("kv")) r.result.createObjectStore("kv"); };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await idb();
  try {
    return await new Promise<T>((resolve, reject) => { const r = fn(db.transaction("kv", mode).objectStore("kv")); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  } finally { db.close(); }
}

export const browserKv: Kv = {
  get: <T,>(key: string) => tx<T | undefined>("readonly", (s) => s.get(key) as IDBRequest<T | undefined>),
  put: async (key, value) => { await tx("readwrite", (s) => s.put(value, key)); },
  del: async (key) => { await tx("readwrite", (s) => s.delete(key)); },
  keys: async () => (await tx("readonly", (s) => s.getAllKeys())).map(String),
};

/** The phone's store, or null where the browser has no IndexedDB or WebCrypto (then nothing is kept). */
export function offlineRxStore(): OfflineRxStore | null {
  if (typeof indexedDB === "undefined" || typeof crypto === "undefined" || !crypto.subtle) return null;
  return new OfflineRxStore(browserKv);
}
