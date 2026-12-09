import { PadIndividualColorId } from '../types';

export interface SoloAudioRecord {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  blob: Blob;
  duration: number;
  startTime: number;
  endTime: number;
  speed: number;
  color?: PadIndividualColorId;
  addedAt: number;
}

const DB_NAME = 'korg_solo_mp3_db_v1';
const DB_VERSION = 1;
const STORE_NAME = 'solo_clips';

function openSoloAudioDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open solo audio DB'));
  });
}

export async function listSoloAudioClips(): Promise<SoloAudioRecord[]> {
  try {
    const db = await openSoloAudioDb();
    return await new Promise<SoloAudioRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const items = (req.result as SoloAudioRecord[]) || [];
        items.sort((a, b) => b.addedAt - a.addedAt);
        resolve(items);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function getSoloAudioClipById(id: string): Promise<SoloAudioRecord | null> {
  try {
    const db = await openSoloAudioDb();
    return await new Promise<SoloAudioRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(id);
      req.onsuccess = () => resolve((req.result as SoloAudioRecord) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function saveSoloAudioClip(record: SoloAudioRecord): Promise<void> {
  const db = await openSoloAudioDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteSoloAudioClip(id: string): Promise<void> {
  const db = await openSoloAudioDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
