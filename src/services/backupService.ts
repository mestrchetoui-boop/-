import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { midiEngine } from './midiEngine';
import { autoBassEngine } from './autoBassEngine';

export interface KorgBackupPayload {
  app: 'KORG Oriental Commander';
  version: number;
  exportedAt: string;
  settings: Record<string, string>;
}

const BACKUP_KEY_PREFIX = 'korg_';
const EXCLUDED_KEYS = new Set(['korg_device_id', 'korg_pro_license']);

export const FULL_BACKUP_FILENAME = 'Korg_Yamaha_Pro_Backup.json';

export function createBackupPayload(): KorgBackupPayload {
  const settings: Record<string, string> = {};

  if (typeof window !== 'undefined' && window.localStorage) {
    // Ensure core engine state is flushed to localStorage before collecting all keys
    try {
      const model = midiEngine.getModel();
      const protocol = midiEngine.getTuningProtocol();
      const channels = midiEngine.getChannels();
      if (!localStorage.getItem('korg_selected_model_id')) {
        localStorage.setItem('korg_selected_model_id', model.id);
      }
      if (!localStorage.getItem('korg_tuning_protocol')) {
        localStorage.setItem('korg_tuning_protocol', protocol);
      }
      if (!localStorage.getItem('korg_midi_channels')) {
        localStorage.setItem('korg_midi_channels', JSON.stringify(channels));
      }
      const bassState = autoBassEngine.getState();
      if (!localStorage.getItem('korg_auto_bass_channel_v2')) {
        localStorage.setItem('korg_auto_bass_channel_v2', String(bassState.channel));
      }
    } catch (_) {}

    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(BACKUP_KEY_PREFIX) && !EXCLUDED_KEYS.has(key)) {
        const value = localStorage.getItem(key);
        if (value !== null) {
          settings[key] = value;
        }
      }
    }
  }

  return {
    app: 'KORG Oriental Commander',
    version: 2,
    exportedAt: new Date().toISOString(),
    settings,
  };
}

export async function downloadBackupFile(
  dialogTitle: string = 'Save / Share Korg & Yamaha Pro Backup'
): Promise<{ filename: string; keyCount: number; isNativeShare: boolean }> {
  const payload = createBackupPayload();
  const json = JSON.stringify(payload, null, 2);
  const filename = FULL_BACKUP_FILENAME;
  const keyCount = Object.keys(payload.settings).length;

  let isNative = false;
  try {
    isNative = typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform();
  } catch {
    isNative = false;
  }

  if (isNative) {
    await Filesystem.writeFile({
      path: filename,
      data: json,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
      recursive: true,
    });

    const { uri } = await Filesystem.getUri({
      path: filename,
      directory: Directory.Cache,
    });

    await Share.share({
      title: filename,
      text: `${filename} (${keyCount} settings)`,
      url: uri,
      files: [uri],
      dialogTitle,
    });

    return {
      filename,
      keyCount,
      isNativeShare: true,
    };
  }

  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1500);

  return {
    filename,
    keyCount,
    isNativeShare: false,
  };
}

export function importBackupJson(rawText: string): { ok: boolean; count: number; error?: string } {
  try {
    const parsed = JSON.parse(rawText) as Partial<KorgBackupPayload> | Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, count: 0, error: 'INVALID_JSON_OBJECT' };
    }

    const rawSettings =
      'settings' in parsed && parsed.settings && typeof parsed.settings === 'object'
        ? (parsed.settings as Record<string, unknown>)
        : (parsed as Record<string, unknown>);

    const entries: [string, string][] = [];
    for (const [key, val] of Object.entries(rawSettings)) {
      if (!key.startsWith(BACKUP_KEY_PREFIX) || EXCLUDED_KEYS.has(key)) continue;
      if (val === undefined || val === null) continue;
      const serialized = typeof val === 'string' ? val : JSON.stringify(val);
      entries.push([key, key === 'korg_active_tab' && serialized === 'keyboard' ? 'stage' : serialized]);
    }

    if (entries.length === 0) {
      return { ok: false, count: 0, error: 'NO_SETTINGS_FOUND' };
    }

    // Clear existing non-license korg_* keys so deleted/changed presets match the backup accurately
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(BACKUP_KEY_PREFIX) && !EXCLUDED_KEYS.has(k)) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));

    entries.forEach(([key, val]) => {
      localStorage.setItem(key, val);
    });

    // Reload MIDI & Auto-Bass singletons from localStorage immediately without sending SysEx
    midiEngine.reloadFromStorage();
    autoBassEngine.reloadFromStorage();

    return { ok: true, count: entries.length };
  } catch {
    return { ok: false, count: 0, error: 'PARSE_ERROR' };
  }
}
