"use strict";

/* MediaStore: Content-addressed IndexedDB image store so localStorage & undoStack stay tiny and fast. */
window.MediaStore = (() => {
  const DB_NAME = "paper-workspace-media-v1";
  const DB_VERSION = 1;
  const MEDIA_STORE = "media";
  const WORKSPACE_STORE = "workspace";
  const REF_PREFIX = "idb-img:";
  const TRANSPARENT_PIXEL = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

  const idToData = new Map();
  const dataToId = new Map();
  const persistedIds = new Set();
  const pendingWrites = new Map();
  let dbPromise = null;
  let flushTimer = 0;
  let idbAvailable = typeof indexedDB !== "undefined";
  let idbConfirmed = false;
  let onIdbReady = null;
  let onIdbFailed = null;

  function isRef(value) {
    return typeof value === "string" && value.startsWith(REF_PREFIX);
  }

  function isDataImage(value) {
    return typeof value === "string" && value.startsWith("data:image/");
  }

  function hashDataUrl(str) {
    let h1 = 2166136261 >>> 0;
    let h2 = 3735928559 >>> 0;
    const len = str.length;
    const head = Math.min(len, 256);
    for (let i = 0; i < head; i++) {
      const c = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 16777619);
      h2 = Math.imul(h2 ^ c, 2246822519);
    }
    const stride = Math.max(1, Math.floor(len / 2048));
    for (let i = head; i < len; i += stride) {
      const c = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 16777619);
      h2 = Math.imul(h2 ^ (c + (i & 255)), 2246822519);
    }
    const tailStart = Math.max(head, len - 256);
    for (let i = tailStart; i < len; i++) {
      const c = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 16777619);
      h2 = Math.imul(h2 ^ c, 2246822519);
    }
    return `${REF_PREFIX}${(h1 >>> 0).toString(36)}-${(h2 >>> 0).toString(36)}-${len.toString(36)}`;
  }

  function openDb() {
    if (!idbAvailable) return Promise.resolve(null);
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(resolve => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(MEDIA_STORE)) db.createObjectStore(MEDIA_STORE, { keyPath: "id" });
          if (!db.objectStoreNames.contains(WORKSPACE_STORE)) db.createObjectStore(WORKSPACE_STORE, { keyPath: "key" });
        };
        req.onsuccess = () => {
          idbConfirmed = true;
          resolve(req.result);
          if (pendingWrites.size) scheduleFlush();
          if (typeof onIdbReady === "function") { const cb = onIdbReady; onIdbReady = null; cb(); }
        };
        req.onerror = () => {
          idbAvailable = false;
          idbConfirmed = false;
          resolve(null);
          if (typeof onIdbFailed === "function") onIdbFailed();
        };
      } catch {
        idbAvailable = false;
        idbConfirmed = false;
        resolve(null);
        if (typeof onIdbFailed === "function") onIdbFailed();
      }
    });
    return dbPromise;
  }
  if (idbAvailable) openDb();

  function scheduleFlush() {
    if (flushTimer || !pendingWrites.size) return;
    flushTimer = setTimeout(() => {
      flushTimer = 0;
      flushWrites();
    }, 30);
  }

  async function flushWrites() {
    if (!pendingWrites.size) return true;
    const db = await openDb();
    if (!db) return false;
    const batch = [...pendingWrites.entries()];
    pendingWrites.clear();
    return new Promise(resolve => {
      try {
        const tx = db.transaction(MEDIA_STORE, "readwrite");
        const store = tx.objectStore(MEDIA_STORE);
        const now = Date.now();
        for (const [id, data] of batch) {
          store.put({ id, data, updated: now });
        }
        tx.oncomplete = () => {
          for (const [id] of batch) persistedIds.add(id);
          resolve(true);
        };
        tx.onerror = () => {
          for (const [id, data] of batch) pendingWrites.set(id, data);
          resolve(false);
        };
      } catch {
        for (const [id, data] of batch) pendingWrites.set(id, data);
        resolve(false);
      }
    });
  }

  function register(value) {
    if (!value || typeof value !== "string") return value;
    if (isRef(value)) return value;
    if (!isDataImage(value)) return value;
    let id = dataToId.get(value);
    if (!id) {
      id = hashDataUrl(value);
      dataToId.set(value, id);
      idToData.set(id, value);
    }
    if (idbAvailable && !persistedIds.has(id) && !pendingWrites.has(id)) {
      pendingWrites.set(id, value);
      scheduleFlush();
    }
    return id;
  }

  function resolveSync(value) {
    if (!isRef(value)) return value || "";
    return idToData.get(value) || value;
  }

  function isSafeRasterDataUrl(value) {
    return typeof value === "string" && /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i.test(value);
  }

  function renderableSrc(value) {
    if (!value || typeof value !== "string") return "";
    const resolved = resolveSync(value);
    if (isRef(resolved)) return TRANSPARENT_PIXEL;
    return isSafeRasterDataUrl(resolved) ? resolved : "";
  }

  function dehydrateReplacer(key, value) {
    if (key === "image" && isDataImage(value)) {
      return idbConfirmed ? register(value) : value;
    }
    return value;
  }

  function rehydrateReviver(key, value) {
    if (key === "image" && isRef(value)) {
      return idToData.get(value) || value;
    }
    return value;
  }

  function collectMediaHolders(rootState) {
    const holders = [];
    if (!rootState || typeof rootState !== "object") return holders;
    const scanBoard = b => {
      for (const note of b?.notes || []) {
        if (note && typeof note.image === "string" && note.image) holders.push(note);
      }
    };
    if (Array.isArray(rootState.notes) && !Array.isArray(rootState.boards)) {
      scanBoard(rootState);
    }
    for (const board of rootState.boards || []) scanBoard(board);
    for (const trashed of rootState.trash || []) scanBoard(trashed);
    for (const asset of rootState.assets || []) {
      if (asset && typeof asset.image === "string" && asset.image) holders.push(asset);
    }
    return holders;
  }

  async function hydrateState(rootState, onHydrated = null) {
    const holders = collectMediaHolders(rootState);
    const missing = new Set();
    let changed = 0;
    let foundLegacyRaw = false;

    for (const holder of holders) {
      if (isDataImage(holder.image)) {
        register(holder.image);
        foundLegacyRaw = true;
      } else if (isRef(holder.image)) {
        const cached = idToData.get(holder.image);
        if (cached) {
          holder.image = cached;
          changed++;
        } else {
          missing.add(holder.image);
        }
      }
    }

    if (missing.size) {
      const db = await openDb();
      if (db) {
        const fetched = await new Promise(resolve => {
          const out = new Map();
          try {
            const tx = db.transaction(MEDIA_STORE, "readonly");
            const store = tx.objectStore(MEDIA_STORE);
            for (const id of missing) {
              const req = store.get(id);
              req.onsuccess = () => {
                if (req.result?.data) out.set(id, req.result.data);
              };
            }
            tx.oncomplete = () => resolve(out);
            tx.onerror = () => resolve(out);
          } catch {
            resolve(out);
          }
        });
        for (const [id, data] of fetched.entries()) {
          idToData.set(id, data);
          dataToId.set(data, id);
          persistedIds.add(id);
        }
        for (const holder of holders) {
          if (isRef(holder.image) && idToData.has(holder.image)) {
            holder.image = idToData.get(holder.image);
            changed++;
          }
        }
      }
    }

    if (foundLegacyRaw && idbAvailable) {
      await flushWrites();
    }
    if (changed > 0 && typeof onHydrated === "function") {
      onHydrated(changed);
    }
    return { changed, foundLegacyRaw, remainingUnresolved: holders.filter(h => isRef(h.image)).length };
  }

  async function saveWorkspaceBackup(key, jsonStr) {
    const db = await openDb();
    if (!db) return false;
    return new Promise(resolve => {
      try {
        const tx = db.transaction(WORKSPACE_STORE, "readwrite");
        tx.objectStore(WORKSPACE_STORE).put({ key, json: jsonStr, updated: Date.now() });
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  }

  async function loadWorkspaceBackup(key) {
    const db = await openDb();
    if (!db) return null;
    return new Promise(resolve => {
      try {
        const tx = db.transaction(WORKSPACE_STORE, "readonly");
        const req = tx.objectStore(WORKSPACE_STORE).get(key);
        req.onsuccess = () => resolve(req.result?.json || null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  return {
    isRef,
    isDataImage,
    register,
    resolveSync,
    renderableSrc,
    dehydrateReplacer,
    rehydrateReviver,
    hydrateState,
    flushWrites,
    saveWorkspaceBackup,
    loadWorkspaceBackup,
    ready: () => openDb(),
    setHooks: ({ onReady, onFailed } = {}) => {
      if (onReady) { if (idbConfirmed) onReady(); else onIdbReady = onReady; }
      if (onFailed) onIdbFailed = onFailed;
    },
    isAvailable: () => idbAvailable,
    isConfirmed: () => idbConfirmed,
    stats: () => ({ cachedImages: idToData.size, persistedImages: persistedIds.size, pendingWrites: pendingWrites.size, confirmed: idbConfirmed }),
  };
})();
