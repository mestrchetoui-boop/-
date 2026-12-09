export interface KaraokeTrackRecord {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  isVideo: boolean;
  blob: Blob;
  lyrics: string;
  addedAt: number;
}

export interface KaraokeRecordingRecord {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  durationSec: number;
  blob: Blob;
  savedFolder?: string;
  createdAt: number;
}

const DB_NAME = 'korg_karaoke_db_v1';
const DB_VERSION = 2;
const STORE_NAME = 'tracks';
const RECORDINGS_STORE = 'recordings';
const ACTIVE_TRACK_STORAGE_KEY = 'korg_karaoke_active_track_id_v1';
const SCRATCH_LYRICS_STORAGE_KEY = 'korg_karaoke_scratch_lyrics_v1';

function openKaraokeDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      reject(new Error('IndexedDB is not available'));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('addedAt', 'addedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(RECORDINGS_STORE)) {
        const recStore = db.createObjectStore(RECORDINGS_STORE, { keyPath: 'id' });
        recStore.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open Karaoke IndexedDB'));
  });
}

export async function listKaraokeTracks(): Promise<KaraokeTrackRecord[]> {
  try {
    const db = await openKaraokeDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = (req.result as KaraokeTrackRecord[]) || [];
        rows.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
        resolve(rows);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function getKaraokeTrackById(id: string): Promise<KaraokeTrackRecord | null> {
  try {
    const db = await openKaraokeDb();
    return await new Promise<KaraokeTrackRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(id);
      req.onsuccess = () => resolve((req.result as KaraokeTrackRecord) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function saveKaraokeTrack(track: KaraokeTrackRecord): Promise<void> {
  const db = await openKaraokeDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.put(track);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to save track'));
  });
}

export async function updateKaraokeTrackLyrics(id: string, lyrics: string): Promise<void> {
  const db = await openKaraokeDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const existing = getReq.result as KaraokeTrackRecord | undefined;
      if (existing) {
        store.put({ ...existing, lyrics });
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to update lyrics'));
  });
}

export async function deleteKaraokeTrack(id: string): Promise<void> {
  const db = await openKaraokeDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to delete track'));
  });
}

export async function listKaraokeRecordings(): Promise<KaraokeRecordingRecord[]> {
  try {
    const db = await openKaraokeDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(RECORDINGS_STORE, 'readonly');
      const store = tx.objectStore(RECORDINGS_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = (req.result as KaraokeRecordingRecord[]) || [];
        rows.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        resolve(rows);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveKaraokeRecording(rec: KaraokeRecordingRecord): Promise<void> {
  const db = await openKaraokeDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(RECORDINGS_STORE, 'readwrite');
    const store = tx.objectStore(RECORDINGS_STORE);
    store.put(rec);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to save recording'));
  });
}

export async function deleteKaraokeRecording(id: string): Promise<void> {
  const db = await openKaraokeDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(RECORDINGS_STORE, 'readwrite');
    const store = tx.objectStore(RECORDINGS_STORE);
    store.delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to delete recording'));
  });
}

export function getSavedActiveKaraokeTrackId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_TRACK_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setSavedActiveKaraokeTrackId(id: string | null): void {
  try {
    if (id) localStorage.setItem(ACTIVE_TRACK_STORAGE_KEY, id);
    else localStorage.removeItem(ACTIVE_TRACK_STORAGE_KEY);
  } catch {}
}

export function getSavedScratchLyrics(): string {
  try {
    return localStorage.getItem(SCRATCH_LYRICS_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function setSavedScratchLyrics(text: string): void {
  try {
    localStorage.setItem(SCRATCH_LYRICS_STORAGE_KEY, text);
  } catch {}
}
