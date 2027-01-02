export interface PromptHistoryEntry {
  id?: number;
  historyId?: string;
  prompt: string;
  images: string[];
  timestamp: number;
}

const LEGACY_DB_NAME = 'mesheditor_ai_history_db';
const LEGACY_STORE_NAME = 'prompt_history';
const SHARED_DB_NAME = 'mesheditor_prompt_history_v2';
const SHARED_STORE_NAME = 'entries';
const DB_VERSION = 1;
const MAX_HISTORY_ENTRIES = 100;

export interface PromptHistoryStoreOptions {
  /** Unique per-instance history namespace (e.g. 'ai-agent', 'shader-studio', 'material-ai'). */
  historyId?: string;
  /** Optional custom IndexedDB database name (legacy override). */
  dbName?: string;
  /** Optional custom IndexedDB object store name (legacy override). */
  storeName?: string;
  /** Optional maximum retained entries per history ID (default: 100). */
  maxEntries?: number;
}

/**
 * IndexedDB-backed store for AI prompt history (text + attached images),
 * partitioned by per-instance `historyId`, with an in-memory cache for
 * synchronous ArrowUp/ArrowDown and button paging and automatic fallback
 * when IndexedDB is unavailable.
 */
export class PromptHistoryStore {
  private static readonly instances = new Map<string, PromptHistoryStore>();

  private entries: PromptHistoryEntry[] = [];
  private initPromise: Promise<PromptHistoryEntry[]> | null = null;
  private db: IDBDatabase | null = null;
  public readonly historyId: string;
  private readonly usePartitionedStore: boolean;
  private readonly dbName: string;
  private readonly storeName: string;
  private readonly maxEntries: number;

  constructor(options: PromptHistoryStoreOptions = {}) {
    const cleanId = (options.historyId || '').trim();
    this.historyId = cleanId || 'default';
    this.usePartitionedStore = Boolean(cleanId) && !options.dbName && !options.storeName;
    this.dbName = options.dbName || (this.usePartitionedStore ? SHARED_DB_NAME : LEGACY_DB_NAME);
    this.storeName =
      options.storeName || (this.usePartitionedStore ? SHARED_STORE_NAME : LEGACY_STORE_NAME);
    this.maxEntries = options.maxEntries || MAX_HISTORY_ENTRIES;
  }

  /**
   * Returns a shared PromptHistoryStore singleton for a given historyId so
   * re-mounted or re-rendered PromptArea instances with the same ID stay in sync
   * while remaining completely isolated from other IDs.
   */
  public static forId(
    historyId: string,
    options: Omit<PromptHistoryStoreOptions, 'historyId'> = {}
  ): PromptHistoryStore {
    const key = (historyId || 'default').trim() || 'default';
    let existing = PromptHistoryStore.instances.get(key);
    if (!existing) {
      existing = new PromptHistoryStore({ ...options, historyId: key });
      PromptHistoryStore.instances.set(key, existing);
    }
    return existing;
  }

  /** Clears the in-memory singleton cache (useful for test isolation). */
  public static clearInstanceCache(): void {
    PromptHistoryStore.instances.clear();
  }

  public async init(): Promise<PromptHistoryEntry[]> {
    if (this.initPromise) {
      return this.initPromise;
    }
    this.initPromise = this.loadFromIndexedDB();
    return this.initPromise;
  }

  public getEntries(): PromptHistoryEntry[] {
    return this.entries;
  }

  public get count(): number {
    return this.entries.length;
  }

  public async addEntry(prompt: string, images: string[] = []): Promise<void> {
    const cleanPrompt = (prompt || '').trim();
    const cleanImages = Array.isArray(images) ? images.filter(Boolean) : [];
    if (!cleanPrompt && cleanImages.length === 0) return;

    await this.init();

    const last = this.entries[this.entries.length - 1];
    if (
      last &&
      last.prompt === cleanPrompt &&
      last.images.length === cleanImages.length &&
      last.images.every((img, idx) => img === cleanImages[idx])
    ) {
      return;
    }

    const entry: PromptHistoryEntry = {
      ...(this.usePartitionedStore ? { historyId: this.historyId } : {}),
      prompt: cleanPrompt,
      images: [...cleanImages],
      timestamp: Date.now(),
    };

    const insertedId = await this.persistEntry(entry);
    if (insertedId !== undefined) {
      entry.id = insertedId;
    }
    this.entries.push(entry);

    if (this.entries.length > this.maxEntries) {
      const overflow = this.entries.splice(0, this.entries.length - this.maxEntries);
      for (const old of overflow) {
        if (old.id !== undefined) {
          await this.deleteEntryById(old.id);
        }
      }
    }
  }

  public async clear(): Promise<void> {
    await this.init();
    const toDelete = [...this.entries];
    this.entries = [];
    for (const item of toDelete) {
      if (item.id !== undefined) {
        await this.deleteEntryById(item.id);
      }
    }
  }

  private openDatabase(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') {
      return Promise.resolve(null);
    }
    if (this.db) {
      return Promise.resolve(this.db);
    }
    return new Promise((resolve) => {
      try {
        const req = indexedDB.open(this.dbName, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(this.storeName)) {
            const store = db.createObjectStore(this.storeName, {
              keyPath: 'id',
              autoIncrement: true,
            });
            store.createIndex('timestamp', 'timestamp', { unique: false });
            if (this.usePartitionedStore) {
              store.createIndex('historyId', 'historyId', { unique: false });
            }
          }
        };
        req.onsuccess = () => {
          this.db = req.result;
          resolve(this.db);
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  private async loadFromIndexedDB(): Promise<PromptHistoryEntry[]> {
    const db = await this.openDatabase();
    if (!db) return this.entries;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(this.storeName, 'readonly');
        const store = tx.objectStore(this.storeName);
        const req =
          this.usePartitionedStore && store.indexNames.contains('historyId')
            ? store.index('historyId').getAll(IDBKeyRange.only(this.historyId))
            : store.getAll();
        req.onsuccess = () => {
          const rawRows = Array.isArray(req.result) ? req.result : [];
          const rows = this.usePartitionedStore
            ? rawRows.filter((row: PromptHistoryEntry) => row.historyId === this.historyId)
            : rawRows;
          rows.sort((a: PromptHistoryEntry, b: PromptHistoryEntry) => (a.timestamp || 0) - (b.timestamp || 0));
          this.entries = rows.slice(-this.maxEntries);
          resolve(this.entries);
        };
        req.onerror = () => resolve(this.entries);
      } catch {
        resolve(this.entries);
      }
    });
  }

  private async persistEntry(entry: PromptHistoryEntry): Promise<number | undefined> {
    const db = await this.openDatabase();
    if (!db) return undefined;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(this.storeName, 'readwrite');
        const store = tx.objectStore(this.storeName);
        const req = store.add(entry);
        req.onsuccess = () => {
          resolve(typeof req.result === 'number' ? req.result : undefined);
        };
        req.onerror = () => resolve(undefined);
      } catch {
        resolve(undefined);
      }
    });
  }

  private async deleteEntryById(id: number): Promise<void> {
    const db = await this.openDatabase();
    if (!db) return;

    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(this.storeName, 'readwrite');
        const store = tx.objectStore(this.storeName);
        const req = store.delete(id);
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
}
