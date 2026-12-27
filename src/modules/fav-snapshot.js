// Lightweight local IndexedDB snapshot store for Bilibili favorite videos
// Automatically preserves title, cover, author, duration & folder info before videos become invalid.

const BSM_IDB_NAME = 'bilibili-workbench-db';
const BSM_IDB_VERSION = 1;
const BSM_IDB_STORE = 'fav_snapshots';

let bsmIdbPromise = null;
const bsmMemorySnapshots = new Map();

function hasIndexedDB() {
  return typeof indexedDB !== 'undefined' && typeof indexedDB.open === 'function';
}

function openSnapshotDB() {
  if (!hasIndexedDB()) return Promise.resolve(null);
  if (!bsmIdbPromise) {
    bsmIdbPromise = new Promise((resolve, reject) => {
      try {
        const req = indexedDB.open(BSM_IDB_NAME, BSM_IDB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(BSM_IDB_STORE)) {
            db.createObjectStore(BSM_IDB_STORE, { keyPath: 'avid' });
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          db.onversionchange = () => {
            try { db.close(); } catch { /* ignore */ }
            bsmIdbPromise = null;
          };
          db.onclose = () => { bsmIdbPromise = null; };
          resolve(db);
        };
        req.onerror = () => { bsmIdbPromise = null; reject(req.error); };
        req.onblocked = () => { bsmIdbPromise = null; reject(new Error('IndexedDB blocked')); };
      } catch (err) {
        bsmIdbPromise = null;
        reject(err);
      }
    });
  }
  return bsmIdbPromise;
}

function normalizeSnapshotRecord(video, folderMeta = {}) {
  const avid = String(video?._avid || video?.id || '').trim();
  if (!avid || !/^\d+$/.test(avid)) return null;
  const title = String(video?.title || video?._displayTitle || '').trim();
  if (!title || title === '已失效视频' || video?._isInvalid) return null;
  return {
    avid,
    bvid: String(video?.bvid || video?.bv_id || '').trim(),
    title,
    cover: String(video?.cover || video?._displayCover || '').trim(),
    author: String(video?.upper?.name || video?._displayAuthor || '').trim(),
    duration: Number(video?.duration || 0),
    folderId: String(folderMeta.folderId || video?._sourceFid || ''),
    folderTitle: String(folderMeta.folderTitle || video?._folderTitle || ''),
    savedAt: Date.now(),
  };
}

export const favSnapshotStore = {
  async saveValidVideos(videos, folderMeta = {}) {
    const records = (Array.isArray(videos) ? videos : [])
      .map((v) => normalizeSnapshotRecord(v, folderMeta))
      .filter(Boolean);
    if (!records.length) return 0;
    if (!hasIndexedDB()) {
      for (const rec of records) bsmMemorySnapshots.set(rec.avid, rec);
      return records.length;
    }
    try {
      const db = await openSnapshotDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(BSM_IDB_STORE, 'readwrite');
        const store = tx.objectStore(BSM_IDB_STORE);
        for (const rec of records) store.put(rec);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } catch {
      for (const rec of records) bsmMemorySnapshots.set(rec.avid, rec);
    }
    return records.length;
  },

  async getAllMap() {
    const map = new Map();
    if (!hasIndexedDB()) {
      for (const [k, v] of bsmMemorySnapshots.entries()) map.set(k, v);
      return map;
    }
    try {
      const db = await openSnapshotDB();
      const rows = await new Promise((resolve, reject) => {
        const tx = db.transaction(BSM_IDB_STORE, 'readonly');
        const req = tx.objectStore(BSM_IDB_STORE).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
      for (const row of rows) {
        if (row?.avid) map.set(String(row.avid), row);
      }
    } catch {
      for (const [k, v] of bsmMemorySnapshots.entries()) map.set(k, v);
    }
    return map;
  },

  async count() {
    return (await this.getAllMap()).size;
  },

  async exportJSON() {
    const map = await this.getAllMap();
    return JSON.stringify({
      version: 1,
      exportedAt: Date.now(),
      items: [...map.values()],
    }, null, 2);
  },

  async importJSON(rawText) {
    const parsed = typeof rawText === 'string' ? JSON.parse(rawText) : rawText;
    const list = Array.isArray(parsed?.items) ? parsed.items : Array.isArray(parsed) ? parsed : [];
    const valid = list.filter((it) => it && /^\d+$/.test(String(it.avid || '')) && it.title);
    if (!valid.length) return 0;
    if (!hasIndexedDB()) {
      for (const rec of valid) bsmMemorySnapshots.set(String(rec.avid), { ...rec, avid: String(rec.avid) });
      return valid.length;
    }
    try {
      const db = await openSnapshotDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(BSM_IDB_STORE, 'readwrite');
        const store = tx.objectStore(BSM_IDB_STORE);
        for (const rec of valid) store.put({ ...rec, avid: String(rec.avid) });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      for (const rec of valid) bsmMemorySnapshots.set(String(rec.avid), { ...rec, avid: String(rec.avid) });
    }
    return valid.length;
  },

  async clear() {
    bsmMemorySnapshots.clear();
    if (!hasIndexedDB()) return;
    try {
      const db = await openSnapshotDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(BSM_IDB_STORE, 'readwrite');
        tx.objectStore(BSM_IDB_STORE).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // ignore
    }
  },

  _resetMemoryForTests() {
    bsmMemorySnapshots.clear();
  },
};

export function applyLocalSnapshotsToVideos(videos, snapshotMap) {
  if (!Array.isArray(videos) || !snapshotMap?.size) return videos;
  return videos.map((video) => {
    if (!video?._isInvalid || video._fixed) return video;
    const snap = snapshotMap.get(String(video._avid || video.id || ''));
    if (!snap) return video;
    return {
      ...video,
      _displayTitle: snap.title || video._displayTitle,
      _displayCover: snap.cover || video._displayCover,
      _displayAuthor: snap.author || video._displayAuthor,
      _fromSnapshot: true,
    };
  });
}
