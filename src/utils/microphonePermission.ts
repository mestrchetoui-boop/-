interface NativeAudioPermissionBridge {
  hasAudioPermission?: () => boolean;
  requestAudioPermission?: () => void;
}

interface NativeAudioWindow {
  KorgAndroidAudio?: NativeAudioPermissionBridge;
  AndroidBridge?: NativeAudioPermissionBridge;
  __onNativeAudioPermissionResult?: (granted: boolean) => void;
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
}

/**
 * Ensures native Android RECORD_AUDIO permission is granted via the Java bridge
 * before WebView requests getUserMedia(), avoiding OEM WebView silent denials.
 * Returns true on Web / iOS WKWebView (where Info.plist + getUserMedia handle prompts)
 * or once Android grants RECORD_AUDIO.
 */
export async function ensureNativeAudioPermission(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as NativeAudioWindow;
  const bridge = win.KorgAndroidAudio || win.AndroidBridge;

  if (!bridge || typeof bridge.hasAudioPermission !== 'function') {
    return true;
  }

  try {
    if (bridge.hasAudioPermission()) {
      return true;
    }
  } catch {
    return true;
  }

  if (typeof bridge.requestAudioPermission !== 'function') {
    return true;
  }

  return await new Promise<boolean>((resolve) => {
    let settled = false;
    const prevCallback = win.__onNativeAudioPermissionResult;
    const timeoutId = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      if (win.__onNativeAudioPermissionResult === onResult) {
        win.__onNativeAudioPermissionResult = prevCallback;
      }
      try {
        resolve(Boolean(bridge.hasAudioPermission?.()));
      } catch {
        resolve(false);
      }
    }, 30000);

    const onResult = (granted: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      if (win.__onNativeAudioPermissionResult === onResult) {
        win.__onNativeAudioPermissionResult = prevCallback;
      }
      if (typeof prevCallback === 'function') {
        try {
          prevCallback(granted);
        } catch {}
      }
      resolve(Boolean(granted));
    };

    win.__onNativeAudioPermissionResult = onResult;

    try {
      bridge.requestAudioPermission?.();
    } catch {
      if (!settled) {
        settled = true;
        window.clearTimeout(timeoutId);
        if (win.__onNativeAudioPermissionResult === onResult) {
          win.__onNativeAudioPermissionResult = prevCallback;
        }
        resolve(false);
      }
    }
  });
}

/**
 * Instantiates and resumes an AudioContext synchronously within the user tap gesture
 * so iOS Safari / WKWebView preserves audio unlock across async getUserMedia prompts.
 */
export function createAndUnlockAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as NativeAudioWindow;
  const AudioCtx = window.AudioContext || win.webkitAudioContext;
  if (!AudioCtx) return null;

  try {
    const ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    return ctx;
  } catch {
    return null;
  }
}
