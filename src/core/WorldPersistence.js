import { GAME_CONFIG } from '../config/gameConfig.js';

const DB_VERSION = 1;
const WORLD_STORE = 'worlds';
const SECTOR_STORE = 'sectors';

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed'));
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
  });
}

/**
 * Asynchronous world persistence.
 *
 * Metadata (player, seed, origin, flags) lives in one small record per run
 * slot. Only modified sectors are written, and only when the caller supplies
 * a dirty batch. Sectors are keyed by their integer coordinates, never by a
 * huge floating world coordinate. The game can continue while writes happen.
 */
export class WorldPersistence {
  constructor({
    indexedDB = globalThis.indexedDB,
    localStorage = (() => {
      try {
        return globalThis.localStorage;
      } catch {
        return null;
      }
    })(),
    dbName = GAME_CONFIG.storage.worldDatabase,
    lastSlotKey = GAME_CONFIG.storage.worldLastSlotKey,
  } = {}) {
    this.indexedDB = indexedDB;
    this.localStorage = localStorage;
    this.dbName = dbName;
    this.lastSlotKey = lastSlotKey;
    this.db = null;
    this.mode = 'memory';
    this.memoryWorlds = new Map();
    this.memorySectors = new Map();
    this.memoryLastSlot = null;
    this._initializing = null;
  }

  async init() {
    if (this._initializing) return this._initializing;
    this._initializing = (async () => {
      if (this.indexedDB) {
        try {
          this.db = await new Promise((resolve, reject) => {
            const request = this.indexedDB.open(this.dbName, DB_VERSION);
            request.onupgradeneeded = () => {
              const db = request.result;
              if (!db.objectStoreNames.contains(WORLD_STORE)) {
                db.createObjectStore(WORLD_STORE, { keyPath: 'slot' });
              }
              if (!db.objectStoreNames.contains(SECTOR_STORE)) {
                const sectors = db.createObjectStore(SECTOR_STORE, { keyPath: 'id' });
                sectors.createIndex('slot', 'slot', { unique: false });
              }
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
          });
          this.mode = 'indexeddb';
          return;
        } catch {
          this.db = null;
        }
      }
      this.mode = this.localStorage ? 'localStorage' : 'memory';
    })();
    return this._initializing;
  }

  _localKey(slot) {
    return `phosma.world.meta.${slot}`;
  }

  _sectorKey(slot) {
    return `phosma.world.sectors.${slot}`;
  }

  _readLocal(key) {
    if (this.mode === 'memory' || !this.localStorage) return null;
    try {
      const raw = this.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  _writeLocal(key, value) {
    if (this.mode === 'memory' && this.localStorage) return; // memory has its own maps
    if (!this.localStorage) return;
    try {
      this.localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // A full or private storage must never break the simulation.
    }
  }

  async getLastSlot() {
    await this.init();
    if (this.mode === 'indexeddb') {
      if (this.localStorage) {
        try {
          const stored = this.localStorage.getItem(this.lastSlotKey);
          if (stored) return stored;
        } catch {
          // fall through to IndexedDB metadata
        }
      }
      const pointer = await this._getRecord(WORLD_STORE, '__last__');
      if (pointer?.lastSlot) return pointer.lastSlot;
      const worlds = await this._getAllWorlds();
      const latest = worlds
        .filter((world) => world && world.slot !== '__last__')
        .sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0))[0];
      return latest?.slot ?? null;
    }
    if (this.mode === 'localStorage') {
      try {
        return this.localStorage.getItem(this.lastSlotKey);
      } catch {
        return null;
      }
    }
    return this.memoryLastSlot;
  }

  async setLastSlot(slot) {
    await this.init();
    if (this.mode === 'indexeddb' || this.mode === 'localStorage') {
      try {
        this.localStorage?.setItem(this.lastSlotKey, slot);
      } catch {
        // ignore
      }
      if (this.mode === 'indexeddb' && this.db) {
        const transaction = this.db.transaction(WORLD_STORE, 'readwrite');
        transaction.objectStore(WORLD_STORE).put({ slot: '__last__', lastSlot: slot, savedAt: Date.now() });
        await transactionDone(transaction);
      }
      return;
    }
    this.memoryLastSlot = slot;
  }

  async loadMeta(slot) {
    await this.init();
    if (this.mode === 'indexeddb') {
      return this._getRecord(WORLD_STORE, slot);
    }
    if (this.mode === 'localStorage') return this._readLocal(this._localKey(slot));
    return this.memoryWorlds.get(slot) ?? null;
  }

  async saveMeta(meta) {
    if (!meta?.slot) return;
    await this.init();
    if (this.mode === 'indexeddb') {
      const transaction = this.db.transaction(WORLD_STORE, 'readwrite');
      transaction.objectStore(WORLD_STORE).put(meta);
      await transactionDone(transaction);
      return;
    }
    if (this.mode === 'localStorage') {
      this._writeLocal(this._localKey(meta.slot), meta);
      return;
    }
    this.memoryWorlds.set(meta.slot, meta);
  }

  async _getRecord(storeName, key) {
    if (!this.db) return null;
    const transaction = this.db.transaction(storeName, 'readonly');
    return requestToPromise(transaction.objectStore(storeName).get(key));
  }

  async _getAllWorlds() {
    if (!this.db) return [];
    const transaction = this.db.transaction(WORLD_STORE, 'readonly');
    return requestToPromise(transaction.objectStore(WORLD_STORE).getAll());
  }

  async _loadIndexedDbSectors(slot, runId = null) {
    if (!this.db) return [];
    const transaction = this.db.transaction(SECTOR_STORE, 'readonly');
    const store = transaction.objectStore(SECTOR_STORE);
    let records;
    if (store.indexNames.contains('slot')) {
      records = await requestToPromise(store.index('slot').getAll(slot));
    } else {
      records = await requestToPromise(store.getAll());
    }
    return records.filter(
      (record) =>
        record &&
        (record.slot === slot || record.slot === undefined) &&
        (!runId || record.runId === runId),
    );
  }

  async loadSectors(slot, runId = null) {
    await this.init();
    if (this.mode === 'indexeddb') {
      return this._loadIndexedDbSectors(slot, runId);
    }
    if (this.mode === 'localStorage') {
      const records = this._readLocal(this._sectorKey(slot));
      if (!Array.isArray(records)) return [];
      return records.filter((record) => !runId || record.runId === runId);
    }
    return [...this.memorySectors.values()].filter(
      (record) =>
        record.slot === slot && (!runId || record.runId === runId),
    );
  }

  async loadSector(slot, sx, sy, runId = null) {
    await this.init();
    const id = `${slot}|${sx}|${sy}`;
    if (this.mode === 'indexeddb') {
      const record = await this._getRecord(SECTOR_STORE, id);
      if (!record) return null;
      if (runId && record.runId && record.runId !== runId) return null;
      return record;
    }
    if (this.mode === 'localStorage') {
      const records = this._readLocal(this._sectorKey(slot)) ?? [];
      const record = records.find((entry) => entry.id === id);
      if (!record) return null;
      if (runId && record.runId && record.runId !== runId) return null;
      return record;
    }
    const record = this.memorySectors.get(id) ?? null;
    if (!record) return null;
    if (runId && record.runId && record.runId !== runId) return null;
    return record;
  }

  _markSector(record, slot, runId) {
    return {
      ...record,
      id: `${slot}|${record.sx}|${record.sy}`,
      slot,
      runId,
    };
  }

  async saveWorld({ slot, runId, meta, sectors = [], clearSectors = false }) {
    await this.init();
    if (clearSectors) await this.clearSectors(slot);
    if (this.mode === 'indexeddb') {
      const transaction = this.db.transaction([WORLD_STORE, SECTOR_STORE], 'readwrite');
      if (meta) transaction.objectStore(WORLD_STORE).put({ ...meta, slot, runId });
      const store = transaction.objectStore(SECTOR_STORE);
      for (const record of sectors) {
        store.put(this._markSector(record, slot, runId));
      }
      await transactionDone(transaction);
      return;
    }
    const storedSectors = sectors.map((record) => this._markSector(record, slot, runId));
    if (this.mode === 'localStorage') {
      if (meta) this._writeLocal(this._localKey(slot), { ...meta, slot, runId });
      const existing = clearSectors ? [] : this._readLocal(this._sectorKey(slot)) ?? [];
      const byId = new Map(existing.map((record) => [record.id, record]));
      for (const record of storedSectors) byId.set(record.id, record);
      this._writeLocal(this._sectorKey(slot), [...byId.values()]);
      return;
    }
    if (meta) this.memoryWorlds.set(slot, { ...meta, slot, runId });
    if (clearSectors) {
      for (const [id, record] of this.memorySectors) {
        if (record.slot === slot) this.memorySectors.delete(id);
      }
    }
    for (const record of storedSectors) {
      this.memorySectors.set(record.id, record);
    }
  }

  async saveSector(slot, runId, record) {
    await this.init();
    const marked = this._markSector(record, slot, runId);
    if (this.mode === 'indexeddb') {
      const transaction = this.db.transaction(SECTOR_STORE, 'readwrite');
      transaction.objectStore(SECTOR_STORE).put(marked);
      await transactionDone(transaction);
      return;
    }
    if (this.mode === 'localStorage') {
      const existing = this._readLocal(this._sectorKey(slot)) ?? [];
      const byId = new Map(existing.map((entry) => [entry.id, entry]));
      byId.set(marked.id, marked);
      this._writeLocal(this._sectorKey(slot), [...byId.values()]);
      return;
    }
    this.memorySectors.set(marked.id, marked);
  }

  async clearSectors(slot) {
    await this.init();
    if (this.mode === 'indexeddb') {
      const transaction = this.db.transaction(SECTOR_STORE, 'readwrite');
      const store = transaction.objectStore(SECTOR_STORE);
      const records = await requestToPromise(store.index('slot').getAll(slot));
      for (const record of records) store.delete(record.id);
      await transactionDone(transaction);
      return;
    }
    if (this.mode === 'localStorage') {
      try {
        this.localStorage?.removeItem(this._sectorKey(slot));
      } catch {
        // ignore
      }
      return;
    }
    for (const [id, record] of this.memorySectors) {
      if (record.slot === slot) this.memorySectors.delete(id);
    }
  }

  async clearSlot(slot) {
    await this.init();
    if (this.mode === 'indexeddb') {
      const transaction = this.db.transaction([WORLD_STORE, SECTOR_STORE], 'readwrite');
      transaction.objectStore(WORLD_STORE).delete(slot);
      const store = transaction.objectStore(SECTOR_STORE);
      const records = await requestToPromise(store.index('slot').getAll(slot));
      for (const record of records) store.delete(record.id);
      await transactionDone(transaction);
      return;
    }
    if (this.mode === 'localStorage') {
      try {
        this.localStorage?.removeItem(this._localKey(slot));
        this.localStorage?.removeItem(this._sectorKey(slot));
      } catch {
        // ignore
      }
      return;
    }
    this.memoryWorlds.delete(slot);
    for (const [id, record] of this.memorySectors) {
      if (record.slot === slot) this.memorySectors.delete(id);
    }
  }
}

/**
 * Small deterministic store used by tests and headless verification.
 */
export class MemoryWorldStore {
  constructor() {
    this.worlds = new Map();
    this.sectors = new Map();
    this.lastSlot = null;
  }

  async init() {}
  async getLastSlot() { return this.lastSlot; }
  async setLastSlot(slot) { this.lastSlot = slot; }
  async loadMeta(slot) { return this.worlds.get(slot) ?? null; }
  async saveMeta(meta) { if (meta?.slot) this.worlds.set(meta.slot, meta); }
  async loadSectors(slot, runId = null) {
    return [...this.sectors.values()].filter(
      (record) => record.slot === slot && (!runId || record.runId === runId),
    );
  }
  async loadSector(slot, sx, sy, runId = null) {
    const record = this.sectors.get(`${slot}|${sx}|${sy}`) ?? null;
    if (!record) return null;
    if (runId && record.runId && record.runId !== runId) return null;
    return record;
  }
  async saveWorld({ slot, runId, meta, sectors = [], clearSectors = false }) {
    if (clearSectors) await this.clearSectors(slot);
    if (meta) this.worlds.set(slot, { ...meta, slot, runId });
    for (const record of sectors) {
      this.sectors.set(`${slot}|${record.sx}|${record.sy}`, { ...record, slot, runId });
    }
  }
  async saveSector(slot, runId, record) {
    this.sectors.set(`${slot}|${record.sx}|${record.sy}`, { ...record, slot, runId });
  }
  async clearSectors(slot) {
    for (const [id, record] of this.sectors) {
      if (record.slot === slot) this.sectors.delete(id);
    }
  }
  async clearSlot(slot) {
    this.worlds.delete(slot);
    await this.clearSectors(slot);
  }
}
