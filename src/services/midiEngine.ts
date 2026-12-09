import {
  MidiDeviceOption,
  MidiLogMessage,
  NoteName,
  NoteTuning,
  KorgModelProfile,
  MidiChannelSettings,
  LockedSoloSound,
} from '../types';
import { NOTE_NAMES, KORG_MODELS } from '../data/korgPresets';
import { bleMidiService } from './bleMidiService';
import { registerPlugin } from '@capacitor/core';

export const NativeMidi = registerPlugin<any>('NativeMidi');

export type TuningProtocol =
  | 'korg_pa3x_gs'
  | 'pitch_bend_only';

export interface ManualTrackControls {
  easyEdit?: {
    enabled?: boolean;
    attack?: number;
    decay?: number;
    release?: number;
    cutoff?: number;
    resonance?: number;
    lfoDepth?: number;
    lfoSpeed?: number;
    lfoDelay?: number;
    portamentoOn?: boolean;
    portamentoTime?: number;
  };
  tuning?: {
    enabled?: boolean;
    pbSensitivity?: number;
    octTranspose?: number;
    detune?: number;
    muted?: boolean;
  };
  mixerFx?: {
    enabled?: boolean;
    volume?: number;
    pan?: number;
    reverbSend?: number;
    chorusSend?: number;
    delaySend?: number;
  };
}

const STORAGE_KEYS = {
  MODEL_ID: 'korg_selected_model_id',
  PROTOCOL: 'korg_tuning_protocol',
  OUT_ID: 'korg_midi_out_id',
  IN_ID: 'korg_midi_in_id',
  CHANNELS: 'korg_midi_channels',
};

const KORG_PA3X_RESET_SYSEX = [
  0xF0, 0x42, 0x7F, 0x60, 0x01, 0x01, 0x00, 0x7D,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xF7,
];

declare global {
  interface Window {
    __onNativeMidiIn?: (bytes: number[]) => void;
    __onCoreMidiIn?: (bytes: number[]) => void;
    webkit?: {
      messageHandlers?: {
        coreMidi?: {
          postMessage?: (data: unknown) => void;
        };
        nativeMidi?: {
          postMessage?: (data: unknown) => void;
        };
      };
    };
  }
}

export interface MidiRxStats {
  rxBytes: number;
  rxNotes: number;
  rxMessages: number;
}

type MidiLogCallback = (message: MidiLogMessage) => void;
type NoteEventCallback = (note: number, velocity: number, isNoteOn: boolean, channel?: number) => void;
type MidiRawInCallback = (bytes: number[], channel: number) => void;
type StateChangeCallback = () => void;
type RxStatsCallback = (stats: MidiRxStats) => void;

interface MidiStreamParserState {
  runningStatus: number;
  pendingBytes: number[];
  inSysEx: boolean;
  sysExBuffer: number[];
}

class MidiEngine {
  private midiAccess: MIDIAccess | null = null;
  private selectedOutput: MIDIOutput | null = null;
  private selectedInput: MIDIInput | null = null;
  private attachedOmniInputs: Map<string, MIDIInput> = new Map();
  private isSupported: boolean = false;
  private sysexEnabled: boolean = false;
  private logCallbacks: Set<MidiLogCallback> = new Set();
  private noteCallbacks: Set<NoteEventCallback> = new Set();
  private rawMidiInCallbacks: Set<MidiRawInCallback> = new Set();
  private stateCallbacks: Set<StateChangeCallback> = new Set();
  private rxCallbacks: Set<RxStatsCallback> = new Set();
  private activityCallbacks: Set<(dir: 'tx' | 'rx') => void> = new Set();
  private isSimulationMode: boolean = false;
  private korgModel: KorgModelProfile | null = null;
  private tuningProtocol: TuningProtocol = 'korg_pa3x_gs';
  private channels: MidiChannelSettings = {
    upper1: 1,
    upper2: 2,
    upper3: 3,
    lower: 4,
    arranger: 16,
  };
  private lastTunings: Record<NoteName, NoteTuning> | null = null;
  private lastStageSoundSnapshot: Omit<LockedSoloSound, 'enabled'> | null = null;
  private channelSoundSnapshots: Map<number, Omit<LockedSoloSound, 'enabled'>> = new Map();
  private pendingChannelBankMsb: Map<number, number> = new Map();
  private pendingChannelBankLsb: Map<number, number> = new Map();
  private sysexTimers: number[] = [];
  private soundTimers: number[] = [];
  private styleTimers: number[] = [];
  private pendingOpenPromise: Promise<void> | null = null;
  private openQueuedMessages: Array<{ output: MIDIOutput; bytes: number[] }> = [];
  private stateChangeTimer: number | null = null;
  private isAutoConnecting: boolean = false;
  private lastCapturedSysEx: string[] = [];
  private recentLogs: MidiLogMessage[] = [];
  private nativeMidiInBound: boolean = false;
  private lastNativeMidiInMs: number = 0;
  private lastPitchBendLogMs: number = 0;
  private rxStats: MidiRxStats = { rxBytes: 0, rxNotes: 0, rxMessages: 0 };
  private nativeStreamParser: MidiStreamParserState = {
    runningStatus: 0,
    pendingBytes: [],
    inSysEx: false,
    sysExBuffer: [],
  };
  private webStreamParser: MidiStreamParserState = {
    runningStatus: 0,
    pendingBytes: [],
    inSysEx: false,
    sysExBuffer: [],
  };
  private iosCoreMidiConnected: boolean = false;
  private iosCoreMidiDeviceName: string = '';
  private iosCoreMidiInitialized: boolean = false;
  private iosInputs: MidiDeviceOption[] = [];
  private iosOutputs: MidiDeviceOption[] = [];
  private iosSelectedInputId: string = '';
  private iosSelectedOutputId: string = '';

  constructor() {
    try {
      this.checkMidiSupport();
    } catch {
      this.isSupported = false;
      this.isSimulationMode = true;
    }
    try {
      this.loadSavedSettings();
    } catch {
      this.korgModel = KORG_MODELS.find(m => m.id === 'pa600') || KORG_MODELS[3];
      this.tuningProtocol = 'korg_pa3x_gs';
      this.channels = this.getModelDefaultChannels(this.korgModel);
    }
    try {
      this.bindNativeMidiInListener();
    } catch {}
    try {
      this.initIosCoreMidiBridge();
    } catch {}
  }

  private bindNativeMidiInListener() {
    if (typeof window === 'undefined' || this.nativeMidiInBound) return;
    this.nativeMidiInBound = true;

    window.__onNativeMidiIn = (bytes: number[]) => {
      if (!Array.isArray(bytes) || bytes.length === 0) return;
      this.lastNativeMidiInMs = Date.now();
      this.processIncomingStream(bytes, this.nativeStreamParser, 'Native USB MIDI');
    };

    window.addEventListener('native-midi-in', ((e: Event) => {
      const custom = e as CustomEvent<unknown>;
      const raw = custom?.detail;
      if (!Array.isArray(raw) && !(raw instanceof Uint8Array)) return;
      const bytes = Array.from(raw as ArrayLike<number>).map((b) => Number(b) & 0xFF);
      if (bytes.length === 0) return;
      this.lastNativeMidiInMs = Date.now();
      this.processIncomingStream(bytes, this.nativeStreamParser, 'Native USB MIDI');
    }) as EventListener);
  }

  public refreshNativeMidiIn() {
    if (typeof window === 'undefined') return;
    try {
      const bridge = (window as unknown as { KorgAndroidAudio?: { refreshMidiIn?: () => void } })
        .KorgAndroidAudio;
      bridge?.refreshMidiIn?.();
    } catch (_) {}
    try {
      this.initIosCoreMidiBridge();
    } catch (_) {}
  }

  public isIosDevice(): boolean {
    if (typeof window === 'undefined') return false;
    const ua = window.navigator.userAgent || '';
    const isIos =
      /iPad|iPhone|iPod/.test(ua) ||
      (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1);
    const cap = (window as unknown as {
      Capacitor?: { getPlatform?: () => string; isNativePlatform?: () => boolean };
    }).Capacitor;
    return Boolean(cap?.getPlatform?.() === 'ios' || isIos);
  }

  public isIosNativeCapacitor(): boolean {
    if (typeof window === 'undefined') return false;
    const cap = (window as unknown as {
      Capacitor?: { getPlatform?: () => string; isNativePlatform?: () => boolean };
    }).Capacitor;
    return cap?.getPlatform?.() === 'ios' || (this.isIosDevice() && Boolean(cap?.isNativePlatform?.()));
  }

  public hasIosCoreMidi(): boolean {
    return this.iosCoreMidiConnected || (this.isIosDevice() && this.isIosNativeCapacitor());
  }

  private initIosCoreMidiBridge() {
    if (typeof window === 'undefined' || this.iosCoreMidiInitialized) return;
    this.iosCoreMidiInitialized = true;

    window.__onNativeMidiIn = (bytes: number[]) => {
      if (!Array.isArray(bytes) || bytes.length === 0) return;
      this.lastNativeMidiInMs = Date.now();
      this.iosCoreMidiConnected = true;
      this.processIncomingStream(bytes, this.nativeStreamParser, 'NativeCoreMIDI (iOS)');
    };

    window.__onCoreMidiIn = (bytes: number[]) => {
      if (!Array.isArray(bytes) || bytes.length === 0) return;
      this.lastNativeMidiInMs = Date.now();
      this.iosCoreMidiConnected = true;
      this.processIncomingStream(bytes, this.nativeStreamParser, 'CoreMIDI (iOS)');
    };

    window.addEventListener('nativemidi-in', ((e: Event) => {
      const custom = e as CustomEvent<unknown>;
      const raw = custom?.detail;
      if (!Array.isArray(raw) && !(raw instanceof Uint8Array)) return;
      const bytes = Array.from(raw as ArrayLike<number>).map((b) => Number(b) & 0xFF);
      if (bytes.length === 0) return;
      this.lastNativeMidiInMs = Date.now();
      this.iosCoreMidiConnected = true;
      this.processIncomingStream(bytes, this.nativeStreamParser, 'NativeCoreMIDI (iOS)');
    }) as EventListener);

    window.addEventListener('coremidi-in', ((e: Event) => {
      const custom = e as CustomEvent<unknown>;
      const raw = custom?.detail;
      if (!Array.isArray(raw) && !(raw instanceof Uint8Array)) return;
      const bytes = Array.from(raw as ArrayLike<number>).map((b) => Number(b) & 0xFF);
      if (bytes.length === 0) return;
      this.lastNativeMidiInMs = Date.now();
      this.iosCoreMidiConnected = true;
      this.processIncomingStream(bytes, this.nativeStreamParser, 'CoreMIDI (iOS)');
    }) as EventListener);

    // 0. Register Primary Capacitor "NativeMidi" Plugin (CAP_PLUGIN(NativeMidiPlugin, "NativeMidi", ...))
    try {
      if (NativeMidi) {
        void NativeMidi.addListener('deviceChange', (data: any) => {
          this.applyIosDevicePayload(data, true);
          this.notifyStateCallbacks();
        }).catch(() => {});

        void NativeMidi.addListener('midiReceive', (cmd: any) => {
          this.handleIncomingCoreMidiCommand(cmd);
        }).catch(() => {});

        void NativeMidi.addListener('commandReceive', (cmd: any) => {
          this.handleIncomingCoreMidiCommand(cmd);
        }).catch(() => {});

        void NativeMidi.getDevices()
          .then((res: any) => {
            this.applyIosDevicePayload(res, false);
            this.notifyStateCallbacks();
          })
          .catch(() => {});
      }
    } catch (_) {}

    // 1. Register Embedded NativeMidiPlugin fallback for iOS (.ipa)
    try {
      const nativePlugin = registerPlugin<any>('NativeMidiPlugin');
      if (nativePlugin) {
        void nativePlugin
          .addListener('deviceChange', (data: any) => {
            this.applyIosDevicePayload(data, true);
            this.notifyStateCallbacks();
          })
          .catch(() => {});

        void nativePlugin
          .addListener('midiReceive', (cmd: any) => {
            this.handleIncomingCoreMidiCommand(cmd);
          })
          .catch(() => {});

        void nativePlugin
          .addListener('commandReceive', (cmd: any) => {
            this.handleIncomingCoreMidiCommand(cmd);
          })
          .catch(() => {});

        void nativePlugin
          .listDevices()
          .then((res: any) => {
            this.applyIosDevicePayload(res, false);
            this.notifyStateCallbacks();
          })
          .catch(() => {});
      }
    } catch (_) {}

    // 2. Register Embedded Native CoreMidiPlugin (Zero npm dependencies)
    try {
      const corePlugin = registerPlugin<any>('CoreMidiPlugin');
      if (corePlugin) {
        void corePlugin
          .addListener('deviceChange', (data: { devices?: any[] }) => {
            const rawDevs = data?.devices || [];
            const names = rawDevs
              .map((d: any) =>
                typeof d === 'string'
                  ? d
                  : d?.name || d?.displayName || d?.manufacturer || 'CoreMIDI Device'
              )
              .filter(Boolean);
            if (names.length > 0) {
              this.iosCoreMidiConnected = true;
              this.iosCoreMidiDeviceName = names.join(', ');
              this.log(
                'system',
                'in',
                `[CoreMIDI · iOS] تم اكتشاف أجهزة CoreMIDI: ${this.iosCoreMidiDeviceName}`,
                `DEV:${names.length}`
              );
            } else {
              this.iosCoreMidiConnected = false;
              this.iosCoreMidiDeviceName = '';
            }
            this.notifyStateCallbacks();
          })
          .catch(() => {});

        void corePlugin
          .addListener('commandReceive', (cmd: any) => {
            this.handleIncomingCoreMidiCommand(cmd);
          })
          .catch(() => {});

        void corePlugin
          .listDevices()
          .then((res: { devices?: any[] }) => {
            const rawDevs = res?.devices || [];
            const names = rawDevs
              .map((d: any) =>
                typeof d === 'string'
                  ? d
                  : d?.name || d?.displayName || d?.manufacturer || 'CoreMIDI Device'
              )
              .filter(Boolean);
            if (names.length > 0) {
              this.iosCoreMidiConnected = true;
              this.iosCoreMidiDeviceName = names.join(', ');
            }
            this.notifyStateCallbacks();
          })
          .catch(() => {});
      }
    } catch (_) {}

    // Register CapacitorMuseTrainerMidi fallback if present
    try {
      const plugin = registerPlugin<any>('CapacitorMuseTrainerMidi');
      if (plugin) {
        void plugin
          .addListener('deviceChange', (data: { devices?: any[] }) => {
            const rawDevs = data?.devices || [];
            const names = rawDevs
              .map((d: any) =>
                typeof d === 'string'
                  ? d
                  : d?.name || d?.displayName || d?.manufacturer || 'CoreMIDI Device'
              )
              .filter(Boolean);
            if (names.length > 0) {
              this.iosCoreMidiConnected = true;
              this.iosCoreMidiDeviceName = names.join(', ');
            } else {
              this.iosCoreMidiConnected = false;
              this.iosCoreMidiDeviceName = '';
            }
            this.notifyStateCallbacks();
          })
          .catch(() => {});

        void plugin
          .addListener('commandReceive', (cmd: any) => {
            this.handleIncomingCoreMidiCommand(cmd);
          })
          .catch(() => {});

        void plugin
          .listDevices()
          .then((res: { devices?: any[] }) => {
            const rawDevs = res?.devices || [];
            const names = rawDevs
              .map((d: any) =>
                typeof d === 'string'
                  ? d
                  : d?.name || d?.displayName || d?.manufacturer || 'CoreMIDI Device'
              )
              .filter(Boolean);
            if (names.length > 0) {
              this.iosCoreMidiConnected = true;
              this.iosCoreMidiDeviceName = names.join(', ');
            }
            this.notifyStateCallbacks();
          })
          .catch(() => {});
      }
    } catch (_) {}

    // Register CapacitorMidi plugin fallback if present
    try {
      const altPlugin = registerPlugin<any>('CapacitorMidi');
      if (altPlugin) {
        void altPlugin
          .addListener('MIDI_CON_EVENT', (data: { value?: string[] }) => {
            const devs = data?.value || [];
            if (devs.length > 0) {
              this.iosCoreMidiConnected = true;
              this.iosCoreMidiDeviceName = devs.join(', ');
              this.notifyStateCallbacks();
            }
          })
          .catch(() => {});

        void altPlugin
          .addListener('MIDI_MSG_EVENT', (msg: any) => {
            if (msg) {
              const b1 = Number(msg.note) || 0;
              const b2 = Number(msg.velocity) || 0;
              const isOff = String(msg.type || '').toLowerCase().includes('off');
              const bytes = [isOff ? 0x80 : 0x90, b1, b2];
              this.iosCoreMidiConnected = true;
              this.processIncomingStream(bytes, this.nativeStreamParser, 'CoreMIDI (iOS)');
            }
          })
          .catch(() => {});
      }
    } catch (_) {}
  }

  private handleIncomingCoreMidiCommand(cmd: any) {
    if (!cmd) return;
    this.lastNativeMidiInMs = Date.now();
    this.iosCoreMidiConnected = true;
    this.notifyActivity('rx');

    if (Array.isArray(cmd.command) || Array.isArray(cmd.bytes) || Array.isArray(cmd.data)) {
      const raw = cmd.command || cmd.bytes || cmd.data;
      this.processIncomingStream(raw, this.nativeStreamParser, 'CoreMIDI (iOS)');
      return;
    }

    const type = String(cmd.type || '').toLowerCase();
    const b1 = Number(cmd.dataByte1) || 0;
    const b2 = Number(cmd.dataByte2) || 0;

    let bytes: number[] = [];
    if (type === 'noteon') {
      bytes = [0x90, b1, b2];
    } else if (type === 'noteoff') {
      bytes = [0x80, b1, b2];
    } else if (type === 'controlchage' || type === 'controlchange') {
      bytes = [0xB0, b1, b2];
    } else if (type === 'programchange') {
      bytes = [0xC0, b1];
    } else if (type === 'pitchwheelchange') {
      bytes = [0xE0, b1, b2];
    } else if (type === 'channelpressure') {
      bytes = [0xD0, b1];
    } else if (type === 'polyphonickeypressure') {
      bytes = [0xA0, b1, b2];
    }

    if (bytes.length > 0) {
      this.processIncomingStream(bytes, this.nativeStreamParser, 'CoreMIDI (iOS)');
    }
  }

  private applyIosDevicePayload(data: any, logDiscovery: boolean) {
    if (!data || typeof data !== 'object') return;
    const rawInputs = Array.isArray(data.inputs) ? data.inputs : null;
    const rawOutputs = Array.isArray(data.outputs) ? data.outputs : null;
    const rawDevices = Array.isArray(data.devices) ? data.devices : [];

    const fallbackList = (prefix: string): MidiDeviceOption[] =>
      rawDevices
        .map((d: any, idx: number) => {
          const name =
            typeof d === 'string'
              ? d
              : d?.name || d?.displayName || d?.manufacturer || 'CoreMIDI Device';
          return {
            id: typeof d === 'object' && d?.id ? String(d.id) : `${prefix}_${idx}`,
            name: String(name),
            manufacturer: typeof d === 'object' && d?.manufacturer ? String(d.manufacturer) : 'CoreMIDI',
            state: 'connected' as const,
          };
        })
        .filter((d: MidiDeviceOption) => Boolean(d.name));

    const mapPorts = (arr: any[], prefix: string): MidiDeviceOption[] =>
      arr
        .map((d: any, idx: number) => ({
          id: String(d?.id || `${prefix}_${idx}`),
          name: String(d?.name || d?.displayName || `CoreMIDI Port ${idx + 1}`),
          manufacturer: String(d?.manufacturer || 'CoreMIDI'),
          state: (d?.state === 'disconnected' ? 'disconnected' : 'connected') as 'connected' | 'disconnected',
        }))
        .filter((d: MidiDeviceOption) => Boolean(d.name));

    const nextInputs = rawInputs ? mapPorts(rawInputs, 'ios_in') : fallbackList('ios_in');
    const nextOutputs = rawOutputs ? mapPorts(rawOutputs, 'ios_out') : fallbackList('ios_out');

    this.iosInputs = nextInputs;
    this.iosOutputs = nextOutputs;

    if (nextOutputs.length > 0) {
      if (!this.iosSelectedOutputId || !nextOutputs.some((p) => p.id === this.iosSelectedOutputId)) {
        let savedOut = '';
        try {
          savedOut = localStorage.getItem(STORAGE_KEYS.OUT_ID) || '';
        } catch {}
        const preferred = savedOut ? nextOutputs.find((p) => p.id === savedOut) : undefined;
        this.iosSelectedOutputId = (preferred || nextOutputs[0]).id;
      }
    } else {
      this.iosSelectedOutputId = '';
    }

    if (nextInputs.length > 0) {
      if (!this.iosSelectedInputId || !nextInputs.some((p) => p.id === this.iosSelectedInputId)) {
        let savedIn = '';
        try {
          savedIn = localStorage.getItem(STORAGE_KEYS.IN_ID) || '';
        } catch {}
        const preferred = savedIn ? nextInputs.find((p) => p.id === savedIn) : undefined;
        this.iosSelectedInputId = (preferred || nextInputs[0]).id;
      }
    } else {
      this.iosSelectedInputId = '';
    }

    const allNames = Array.from(
      new Set([
        ...nextInputs.map((p) => p.name),
        ...nextOutputs.map((p) => p.name),
        ...rawDevices.map((d: any) => (typeof d === 'string' ? d : d?.name)).filter(Boolean),
      ])
    );

    if (allNames.length > 0) {
      this.iosCoreMidiConnected = true;
      this.iosCoreMidiDeviceName = allNames.join(', ');
      if (logDiscovery) {
        this.log(
          'system',
          'in',
          `[CoreMIDI · iOS] تم اكتشاف منافذ MIDI: ${this.iosCoreMidiDeviceName}`,
          `DEV:${allNames.length}`
        );
      }
    } else {
      this.iosCoreMidiConnected = false;
      this.iosCoreMidiDeviceName = '';
    }
  }

  public async refreshIosCoreMidiDevices(): Promise<{ inputs: MidiDeviceOption[]; outputs: MidiDeviceOption[] }> {
    this.initIosCoreMidiBridge();
    const candidates: Array<() => Promise<any>> = [
      () => (typeof NativeMidi?.getDevices === 'function' ? NativeMidi.getDevices() : Promise.reject()),
      () => (typeof NativeMidi?.listDevices === 'function' ? NativeMidi.listDevices() : Promise.reject()),
      () => {
        const p = registerPlugin<any>('NativeMidiPlugin');
        return typeof p?.getDevices === 'function' ? p.getDevices() : p?.listDevices?.();
      },
      () => {
        const p = registerPlugin<any>('CoreMidiPlugin');
        return typeof p?.listDevices === 'function' ? p.listDevices() : Promise.reject();
      },
    ];

    for (const invoke of candidates) {
      try {
        const res = await invoke();
        if (res && (Array.isArray(res.inputs) || Array.isArray(res.outputs) || Array.isArray(res.devices))) {
          this.applyIosDevicePayload(res, true);
          this.notifyStateCallbacks();
          return { inputs: this.iosInputs, outputs: this.iosOutputs };
        }
      } catch {
        // try next fallback
      }
    }

    this.notifyStateCallbacks();
    return { inputs: this.iosInputs, outputs: this.iosOutputs };
  }

  public async openIosBluetoothMidiDialog(): Promise<boolean> {
    try {
      if (NativeMidi && typeof NativeMidi.openBluetoothMidiDialog === 'function') {
        await NativeMidi.openBluetoothMidiDialog();
        await this.refreshIosCoreMidiDevices();
        return true;
      }
    } catch (_) {}
    try {
      const nativePlugin = registerPlugin<any>('NativeMidiPlugin');
      if (nativePlugin && typeof nativePlugin.openBluetoothMidiDialog === 'function') {
        await nativePlugin.openBluetoothMidiDialog();
        await this.refreshIosCoreMidiDevices();
        return true;
      }
    } catch (_) {}
    try {
      const corePlugin = registerPlugin<any>('CoreMidiPlugin');
      if (corePlugin && typeof corePlugin.openBluetoothMidiDialog === 'function') {
        await corePlugin.openBluetoothMidiDialog();
        await this.refreshIosCoreMidiDevices();
        return true;
      }
    } catch (_) {}
    return false;
  }

  private sendCoreMidi(bytes: number[]): boolean {
    if (typeof window === 'undefined') return false;
    let handled = false;

    // 1. WebKit Script MessageHandler (Direct Fast-Path to Native Swift)
    try {
      const nativeMidiHandler = window.webkit?.messageHandlers?.nativeMidi;
      if (nativeMidiHandler && typeof nativeMidiHandler.postMessage === 'function') {
        nativeMidiHandler.postMessage({ bytes, command: bytes });
        handled = true;
      }
      const coreMidiHandler = window.webkit?.messageHandlers?.coreMidi;
      if (!handled && coreMidiHandler && typeof coreMidiHandler.postMessage === 'function') {
        coreMidiHandler.postMessage({ bytes, command: bytes });
        handled = true;
      }
    } catch (_) {}

    // 2. Primary Capacitor "NativeMidi" plugin
    try {
      if (NativeMidi) {
        if (typeof NativeMidi.sendRaw === 'function') {
          void NativeMidi.sendRaw({ bytes }).catch(() => {});
          handled = true;
        } else if (typeof NativeMidi.sendCommand === 'function') {
          void NativeMidi.sendCommand({ command: bytes, bytes }).catch(() => {});
          handled = true;
        }
      }
    } catch (_) {}

    // 3. Fallback NativeMidiPlugin / CoreMidiPlugin
    try {
      const nativePlugin = registerPlugin<any>('NativeMidiPlugin');
      if (nativePlugin) {
        if (typeof nativePlugin.sendRaw === 'function') {
          void nativePlugin.sendRaw({ bytes }).catch(() => {});
          handled = true;
        } else if (typeof nativePlugin.sendCommand === 'function') {
          void nativePlugin.sendCommand({ command: bytes, bytes }).catch(() => {});
          handled = true;
        }
      }
    } catch (_) {}

    try {
      const corePlugin = registerPlugin<any>('CoreMidiPlugin');
      if (corePlugin) {
        if (typeof corePlugin.sendRaw === 'function') {
          void corePlugin.sendRaw({ bytes }).catch(() => {});
          handled = true;
        } else if (typeof corePlugin.sendCommand === 'function') {
          void corePlugin.sendCommand({ command: bytes, bytes }).catch(() => {});
          handled = true;
        }
      }
    } catch (_) {}

    // 4. Fallbacks
    try {
      const plugin = registerPlugin<any>('CapacitorMuseTrainerMidi');
      if (plugin && typeof plugin.sendCommand === 'function') {
        void plugin.sendCommand({ command: bytes, timestamp: 0 }).catch(() => {});
        handled = true;
      }
    } catch (_) {}

    try {
      const altPlugin = registerPlugin<any>('CapacitorMidi');
      if (altPlugin && typeof altPlugin.sendCommand === 'function') {
        void altPlugin.sendCommand({ command: bytes }).catch(() => {});
        handled = true;
      }
    } catch (_) {}

    return handled;
  }

  public getRxStats(): MidiRxStats {
    return { ...this.rxStats };
  }

  public subscribeRx(cb: RxStatsCallback): () => void {
    this.rxCallbacks.add(cb);
    cb({ ...this.rxStats });
    return () => this.rxCallbacks.delete(cb);
  }

  public subscribeActivity(cb: (dir: 'tx' | 'rx') => void): () => void {
    this.activityCallbacks.add(cb);
    return () => this.activityCallbacks.delete(cb);
  }

  private notifyActivity(dir: 'tx' | 'rx') {
    this.activityCallbacks.forEach((cb) => {
      try {
        cb(dir);
      } catch (e) {
        console.error(e);
      }
    });
  }

  private notifyRxCallbacks() {
    const snap = { ...this.rxStats };
    this.rxCallbacks.forEach((cb) => {
      try {
        cb(snap);
      } catch (e) {
        console.error(e);
      }
    });
  }

  private clampChannel(val: unknown, fallback: number): number {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(1, Math.min(16, Math.round(n)));
  }

  private getModelDefaultChannels(model: KorgModelProfile): MidiChannelSettings {
    return {
      upper1: model.upper1Channel,
      upper2: model.upper2Channel,
      upper3: model.upper3Channel,
      lower: model.lowerChannel,
      arranger: model.arrangerChannel,
    };
  }

  private loadSavedSettings() {
    if (typeof window === 'undefined') return;
    try {
      const savedModelId = localStorage.getItem(STORAGE_KEYS.MODEL_ID);
      const defaultModel = KORG_MODELS.find(m => m.id === 'pa600') || KORG_MODELS[3];
      this.korgModel = (savedModelId && KORG_MODELS.find(m => m.id === savedModelId)) || defaultModel;
      if (!savedModelId) {
        localStorage.setItem(STORAGE_KEYS.MODEL_ID, this.korgModel.id);
      }

      const savedProto = localStorage.getItem(STORAGE_KEYS.PROTOCOL) as TuningProtocol | null;
      if (savedProto === 'korg_pa3x_gs' || savedProto === 'pitch_bend_only') {
        this.tuningProtocol = savedProto;
      } else {
        this.tuningProtocol = 'korg_pa3x_gs';
        localStorage.setItem(STORAGE_KEYS.PROTOCOL, this.tuningProtocol);
      }

      const defaults = this.getModelDefaultChannels(this.korgModel);
      const savedChannelsRaw = localStorage.getItem(STORAGE_KEYS.CHANNELS);
      if (savedChannelsRaw) {
        const parsed = JSON.parse(savedChannelsRaw) as Partial<MidiChannelSettings>;
        this.channels = {
          upper1: this.clampChannel(parsed.upper1, defaults.upper1),
          upper2: this.clampChannel(parsed.upper2, defaults.upper2),
          upper3: this.clampChannel(parsed.upper3, defaults.upper3),
          lower: this.clampChannel(parsed.lower, defaults.lower),
          arranger: this.clampChannel(parsed.arranger, defaults.arranger),
        };
      } else {
        this.channels = defaults;
        localStorage.setItem(STORAGE_KEYS.CHANNELS, JSON.stringify(this.channels));
      }
    } catch (_) {
      this.korgModel = KORG_MODELS.find(m => m.id === 'pa600') || KORG_MODELS[3];
      this.tuningProtocol = 'korg_pa3x_gs';
      this.channels = this.getModelDefaultChannels(this.korgModel);
    }
  }

  public reloadFromStorage() {
    this.loadSavedSettings();
    this.notifyStateCallbacks();
  }

  public checkMidiSupport(): boolean {
    if (this.isIosNativeCapacitor()) {
      this.isSupported = true;
      return true;
    }
    try {
      if (
        typeof window !== 'undefined' &&
        typeof navigator !== 'undefined' &&
        'requestMIDIAccess' in navigator &&
        typeof navigator.requestMIDIAccess === 'function'
      ) {
        this.isSupported = true;
        return true;
      }
    } catch {
      // Restricted WebView or Android browser throwing on navigator access
    }
    this.isSupported = false;
    this.isSimulationMode = true;
    return false;
  }

  private scorePort(port: MIDIPort): number {
    const name = (port.name || '').toLowerCase();
    const mfg = (port.manufacturer || '').toLowerCase();
    const combined = `${name} ${mfg}`;

    if (/through|microsoft|gs wavetable|wavetable|virtual|dummy|loopback|iac|android usb peripheral/i.test(combined)) {
      return -200;
    }
    if (/korg|pa3x|pa4x|pa5x|pa600|pa700|pa800|pa900|pa1000|kronos|triton|nautilus|pa\d/i.test(combined)) {
      return 200;
    }
    if (/usb|otg|ch345|qinheng|roland|yamaha|focusrite|m-audio|steinberg|midisport|esi|icon|mio|cable|interface/i.test(combined)) {
      return 100;
    }
    if (/midi/i.test(combined)) {
      return 20;
    }
    return 10;
  }

  private pickBestPort<T extends MIDIPort>(ports: Iterable<T>, preferredId?: string | null): T | null {
    const connected: T[] = [];
    for (const p of ports) {
      if (p.state === 'connected') {
        connected.push(p);
      }
    }
    if (connected.length === 0) return null;

    const sorted = [...connected].sort((a, b) => this.scorePort(b) - this.scorePort(a));

    if (preferredId) {
      const preferred = connected.find(p => p.id === preferredId);
      // Use saved port if connected and not a degraded virtual/through port when real hardware exists
      if (preferred && (this.scorePort(preferred) >= 0 || this.scorePort(sorted[0]) < 0)) {
        return preferred;
      }
    }

    return sorted[0];
  }

  public async initialize(): Promise<{ success: boolean; sysex: boolean; error?: string }> {
    if (this.isIosNativeCapacitor()) {
      this.isSupported = true;
      this.isSimulationMode = false;
      this.sysexEnabled = true;
      this.initIosCoreMidiBridge();
      try {
        await this.refreshIosCoreMidiDevices();
      } catch {}
      this.log(
        'system',
        'in',
        'تم توجيه عمليات MIDI تلقائياً إلى NativeMidi (CoreMIDI) على iOS مع دعم كامل للـ SysEx والقنوات 1..16!',
        'IOS_NATIVE_MIDI_READY'
      );
      this.notifyStateCallbacks();
      return { success: true, sysex: true };
    }

    if (!this.checkMidiSupport()) {
      this.isSimulationMode = true;
      this.sysexEnabled = false;
      this.log('system', 'out', 'Web MIDI API غير مدعوم في هذا المتصفح. تم تفعيل وضع المحاكاة الداخلي الكامل.', 'SIMULATOR_ACTIVE');
      try {
        void bleMidiService.autoCheckPermissionsAndBluetoothOnLaunch().catch(() => {});
      } catch {}
      this.notifyStateCallbacks();
      return { success: false, sysex: false, error: 'Web MIDI API not supported in this browser' };
    }

    try {
      this.midiAccess = await navigator.requestMIDIAccess({ sysex: true });
      this.sysexEnabled = true;
      this.isSimulationMode = false;
      this.log('system', 'in', 'تم تهيئة اتصال MIDI بنجاح مع صلاحية SysEx الكاملة!', 'INIT_SYSEX_OK');
    } catch (sysexErr: unknown) {
      try {
        this.midiAccess = await navigator.requestMIDIAccess({ sysex: false });
        this.sysexEnabled = false;
        this.isSimulationMode = false;
        const msg = sysexErr instanceof Error ? sysexErr.message : String(sysexErr);
        this.log(
          'system',
          'out',
          `تم الاتصال بـ MIDI بنجاح (الأصوات والإيقاعات والكلافيي تعمل بشكل طبيعي، SysEx غير مفعل: ${msg}).`,
          'INIT_NO_SYSEX'
        );
      } catch (err: unknown) {
        this.midiAccess = null;
        this.sysexEnabled = false;
        this.isSimulationMode = true;
        const errorMsg = err instanceof Error ? err.message : String(err);
        this.log('system', 'out', `تعذر الوصول لأجهزة MIDI (${errorMsg}). تم تفعيل المحاكاة الصوتية.`, 'SYS_FALLBACK');
        try {
          void bleMidiService.autoCheckPermissionsAndBluetoothOnLaunch().catch(() => {});
        } catch {}
        this.notifyStateCallbacks();
        return { success: false, sysex: false, error: errorMsg };
      }
    }

    try {
      await this.autoConnectPorts(true);
    } catch {}

    try {
      void bleMidiService.autoCheckPermissionsAndBluetoothOnLaunch().catch(() => {});
    } catch {}

    try {
      if (this.midiAccess) {
        this.midiAccess.onstatechange = (e: MIDIConnectionEvent) => {
          try {
            if (e && e.port && e.port.state === 'connected') {
              void bleMidiService.handleUsbMidiPlugged().catch(() => {});
            }
            if (this.stateChangeTimer !== null) {
              clearTimeout(this.stateChangeTimer);
            }
            this.stateChangeTimer = window.setTimeout(async () => {
              this.stateChangeTimer = null;
              try {
                await this.autoConnectPorts(false);
                this.log('system', 'in', 'تم اكتشاف تغيير في كابل/أجهزة MIDI المتصلة.', 'STATE_CHANGE');
                this.notifyStateCallbacks();
              } catch {}
            }, 120);
          } catch {}
        };
      }
    } catch {}

    this.notifyStateCallbacks();
    return { success: true, sysex: this.sysexEnabled };
  }

  private async autoConnectPorts(forceResync: boolean) {
    if (!this.midiAccess || this.isAutoConnecting) return;
    this.isAutoConnecting = true;
    try {
      let savedOutId: string | null = null;
      let savedInId: string | null = null;
      try {
        savedOutId = localStorage.getItem(STORAGE_KEYS.OUT_ID);
        savedInId = localStorage.getItem(STORAGE_KEYS.IN_ID);
      } catch (_) {}

      const currentOutputs = this.midiAccess.outputs ? Array.from(this.midiAccess.outputs.values()) : [];
      const stillValidOut = this.selectedOutput && currentOutputs.some(
        o => o.id === this.selectedOutput?.id && o.state === 'connected'
      );

      if (!stillValidOut) {
        this.selectedOutput = null;
        const bestOut = this.pickBestPort(currentOutputs, savedOutId);
        if (bestOut) {
          await this.selectOutput(bestOut.id, false);
        }
      } else if (forceResync && this.selectedOutput) {
        try {
          if (this.selectedOutput.connection !== 'open') {
            await this.selectedOutput.open();
          }
        } catch (_) {}
      }

      const currentInputs = this.midiAccess.inputs ? Array.from(this.midiAccess.inputs.values()) : [];
      const stillValidIn = this.selectedInput && currentInputs.some(
        i => i.id === this.selectedInput?.id && i.state === 'connected'
      );

      if (!stillValidIn) {
        this.selectedInput = null;
        const bestIn = this.pickBestPort(currentInputs, savedInId);
        if (bestIn) {
          await this.selectInput(bestIn.id, false);
        }
      } else if (forceResync && this.selectedInput) {
        try {
          if (this.selectedInput.connection !== 'open') {
            await this.selectedInput.open();
          }
        } catch (_) {}
      }

      // Attach Omni MIDI IN listeners across ALL connected Web MIDI inputs (Ch 1..16)
      await this.syncAllWebMidiInputListeners(currentInputs);
    } catch {
      // Safe fallback when WebView blocks MIDIAccess port iteration
    } finally {
      this.isAutoConnecting = false;
    }
  }

  private async syncAllWebMidiInputListeners(inputs: MIDIInput[]) {
    const activeIds = new Set<string>();
    for (const input of inputs) {
      if (input.state !== 'connected') continue;
      activeIds.add(input.id);
      if (!this.attachedOmniInputs.has(input.id)) {
        try {
          if (input.connection !== 'open') {
            await input.open();
          }
        } catch (_) {}
        input.onmidimessage = (e) => this.handleIncomingMidi(e);
        this.attachedOmniInputs.set(input.id, input);
      }
    }
    for (const [id, oldInput] of this.attachedOmniInputs.entries()) {
      if (!activeIds.has(id)) {
        try {
          oldInput.onmidimessage = null;
        } catch (_) {}
        this.attachedOmniInputs.delete(id);
      }
    }
  }

  public setModel(model: KorgModelProfile, applyModelChannels: boolean = false) {
    this.korgModel = model;
    try {
      localStorage.setItem(STORAGE_KEYS.MODEL_ID, model.id);
    } catch (_) {}
    if (applyModelChannels) {
      this.channels = this.getModelDefaultChannels(model);
      try {
        localStorage.setItem(STORAGE_KEYS.CHANNELS, JSON.stringify(this.channels));
      } catch (_) {}
    }
    this.log('system', 'out', `تم اختيار وحفظ طراز كورج: ${model.name}`, `MODEL:${model.id}`);
    this.notifyStateCallbacks();
  }

  public getModel(): KorgModelProfile {
    return this.korgModel || KORG_MODELS.find(m => m.id === 'pa600') || KORG_MODELS[3];
  }

  public getChannels(): MidiChannelSettings {
    return { ...this.channels };
  }

  public setChannels(next: MidiChannelSettings) {
    const model = this.getModel();
    const defaults = this.getModelDefaultChannels(model);
    this.channels = {
      upper1: this.clampChannel(next.upper1, defaults.upper1),
      upper2: this.clampChannel(next.upper2, defaults.upper2),
      upper3: this.clampChannel(next.upper3, defaults.upper3),
      lower: this.clampChannel(next.lower, defaults.lower),
      arranger: this.clampChannel(next.arranger, defaults.arranger),
    };
    try {
      localStorage.setItem(STORAGE_KEYS.CHANNELS, JSON.stringify(this.channels));
    } catch (_) {}
    this.log(
      'system',
      'out',
      `تم حفظ إعدادات القنوات: U1=${this.channels.upper1}, U2=${this.channels.upper2}, U3=${this.channels.upper3}, Low=${this.channels.lower}, Arr=${this.channels.arranger}`,
      'CHANNELS_SAVED'
    );
    this.notifyStateCallbacks();
  }

  public setTuningProtocol(protocol: TuningProtocol) {
    this.tuningProtocol = protocol;
    try {
      localStorage.setItem(STORAGE_KEYS.PROTOCOL, protocol);
    } catch (_) {}
    this.log('system', 'out', `تم تغيير وحفظ بروتوكول التشريق: ${protocol}`, `PROTO:${protocol}`);
    this.notifyStateCallbacks();
  }

  public getTuningProtocol(): TuningProtocol {
    return this.tuningProtocol;
  }

  public isSysExEnabled(): boolean {
    return this.sysexEnabled;
  }

  public hasConnectedOutput(): boolean {
    return (
      (this.selectedOutput !== null && this.selectedOutput.state === 'connected') ||
      this.iosCoreMidiConnected ||
      (this.isIosDevice() && this.isIosNativeCapacitor())
    );
  }

  public getSelectedOutputName(): string {
    if (this.selectedOutput?.name) {
      return this.selectedOutput.name;
    }
    if (this.iosCoreMidiDeviceName) {
      return `CoreMIDI (${this.iosCoreMidiDeviceName})`;
    }
    if (this.isIosDevice() && this.isIosNativeCapacitor()) {
      return 'CoreMIDI (Lightning/USB/BLE)';
    }
    return '';
  }

  public getSelectedOutputId(): string {
    return this.selectedOutput?.id || this.iosSelectedOutputId || '';
  }

  public getSelectedInputId(): string {
    return this.selectedInput?.id || this.iosSelectedInputId || '';
  }

  public setInitialTunings(tunings: Record<NoteName, NoteTuning>) {
    this.lastTunings = tunings;
  }

  public getCapturedSysEx(): string[] {
    return this.lastCapturedSysEx;
  }

  public clearCapturedSysEx() {
    this.lastCapturedSysEx = [];
    this.notifyStateCallbacks();
  }

  public getRecentLogs(): MidiLogMessage[] {
    return this.recentLogs;
  }

  public clearLogs() {
    this.recentLogs = [];
  }

  public getOutputs(): MidiDeviceOption[] {
    if (!this.midiAccess?.outputs) {
      return this.iosOutputs;
    }
    const list: MidiDeviceOption[] = [];
    try {
      this.midiAccess.outputs.forEach((output) => {
        list.push({
          id: output.id,
          name: output.name || `MIDI Output (${output.id})`,
          manufacturer: output.manufacturer || 'Unknown',
          state: output.state as 'connected' | 'disconnected',
        });
      });
    } catch {
      return this.iosOutputs;
    }
    return list.length > 0 ? list : this.iosOutputs;
  }

  public getInputs(): MidiDeviceOption[] {
    if (!this.midiAccess?.inputs) {
      return this.iosInputs;
    }
    const list: MidiDeviceOption[] = [];
    try {
      this.midiAccess.inputs.forEach((input) => {
        list.push({
          id: input.id,
          name: input.name || `MIDI Input (${input.id})`,
          manufacturer: input.manufacturer || 'Unknown',
          state: input.state as 'connected' | 'disconnected',
        });
      });
    } catch {
      return this.iosInputs;
    }
    return list.length > 0 ? list : this.iosInputs;
  }

  public async selectOutput(id: string, persistSelection: boolean = true): Promise<boolean> {
    if (!this.midiAccess) {
      const iosOut = this.iosOutputs.find((o) => o.id === id);
      if (iosOut) {
        this.iosSelectedOutputId = iosOut.id;
        this.iosCoreMidiConnected = true;
        this.iosCoreMidiDeviceName = iosOut.name;
        if (persistSelection) {
          try { localStorage.setItem(STORAGE_KEYS.OUT_ID, id); } catch (_) {}
        }
        this.log('system', 'out', `تم ربط مخرج CoreMIDI: ${iosOut.name}`, `OUT_SELECT:${id}`);
        this.notifyStateCallbacks();
        return true;
      }
      return false;
    }
    const output = this.midiAccess.outputs.get(id);
    if (output) {
      try {
        if (output.connection !== 'open') {
          await output.open();
        }
      } catch (_) {}
      this.selectedOutput = output;
      if (persistSelection) {
        try { localStorage.setItem(STORAGE_KEYS.OUT_ID, id); } catch (_) {}
      }
      this.log('system', 'out', `تم ربط مخرج MIDI: ${output.name}`, `OUT_SELECT:${id}`);
      this.notifyStateCallbacks();
      return true;
    }
    return false;
  }

  public getLastNativeMidiInMs(): number {
    return this.lastNativeMidiInMs;
  }

  public async selectInput(id: string, persistSelection: boolean = true): Promise<boolean> {
    if (!this.midiAccess) {
      const iosIn = this.iosInputs.find((inp) => inp.id === id);
      if (iosIn) {
        this.iosSelectedInputId = iosIn.id;
        this.iosCoreMidiConnected = true;
        if (persistSelection) {
          try { localStorage.setItem(STORAGE_KEYS.IN_ID, id); } catch (_) {}
        }
        this.log('system', 'in', `تم ربط مدخل CoreMIDI: ${iosIn.name}`, `IN_SELECT:${id}`);
        this.notifyStateCallbacks();
        return true;
      }
      return false;
    }
    const input = this.midiAccess.inputs.get(id);
    if (input) {
      try {
        if (input.connection !== 'open') {
          await input.open();
        }
      } catch (_) {}
      this.selectedInput = input;
      input.onmidimessage = (e) => this.handleIncomingMidi(e);
      this.attachedOmniInputs.set(input.id, input);
      if (persistSelection) {
        try { localStorage.setItem(STORAGE_KEYS.IN_ID, id); } catch (_) {}
      }
      this.log('system', 'in', `تم ربط مدخل MIDI: ${input.name}`, `IN_SELECT:${id}`);
      this.notifyStateCallbacks();
      return true;
    }
    return false;
  }

  private handleIncomingMidi(e: MIDIMessageEvent) {
    if (!e.data || e.data.length === 0) return;
    this.processIncomingStream(Array.from(e.data), this.webStreamParser, 'Web MIDI');
  }

  /**
   * Parses raw MIDI byte streams with full MIDI 1.0 Running Status support
   * (remembers last statusByte across consecutive data bytes and separate packets)
   * and dispatches all parsed messages immediately on Omni Ch 1..16.
   */
  private processIncomingStream(
    rawBytes: ArrayLike<number>,
    parser: MidiStreamParserState,
    sourceLabel: string
  ) {
    const count = rawBytes?.length || 0;
    if (count === 0) return;

    let addedNonRealtimeBytes = 0;

    for (let i = 0; i < count; i++) {
      const b = Number(rawBytes[i]) & 0xFF;

      // System Real-Time (0xF8..0xFF): ignore Clock/Active Sensing without clearing Running Status
      if (b >= 0xF8) {
        continue;
      }

      addedNonRealtimeBytes++;

      // SysEx Start (0xF0)
      if (b === 0xF0) {
        parser.runningStatus = 0;
        parser.pendingBytes = [];
        parser.inSysEx = true;
        parser.sysExBuffer = [0xF0];
        continue;
      }

      // SysEx End (0xF7)
      if (b === 0xF7) {
        parser.runningStatus = 0;
        parser.pendingBytes = [];
        if (parser.inSysEx) {
          parser.sysExBuffer.push(0xF7);
          this.rxStats.rxMessages++;
          this.handleIncomingMidiBytes(parser.sysExBuffer, sourceLabel);
          parser.inSysEx = false;
          parser.sysExBuffer = [];
        }
        continue;
      }

      // System Common (0xF1..0xF6) clears Running Status
      if (b >= 0xF1 && b <= 0xF6) {
        parser.runningStatus = 0;
        parser.inSysEx = false;
        parser.sysExBuffer = [];
        if (b === 0xF6) {
          parser.pendingBytes = [];
        } else {
          parser.pendingBytes = [b];
        }
        continue;
      }

      // Channel Voice Status Byte (0x80..0xEF) updates Running Status
      if (b >= 0x80 && b <= 0xEF) {
        if (parser.inSysEx) {
          parser.inSysEx = false;
          parser.sysExBuffer = [];
        }
        parser.runningStatus = b;
        parser.pendingBytes = [b];
        continue;
      }

      // Data Byte (0x00..0x7F)
      if (parser.inSysEx) {
        parser.sysExBuffer.push(b);
        continue;
      }

      if (parser.pendingBytes.length === 0) {
        if (parser.runningStatus >= 0x80 && parser.runningStatus <= 0xEF) {
          // Running Status: reuse remembered statusByte
          parser.pendingBytes = [parser.runningStatus];
        } else {
          continue;
        }
      }

      parser.pendingBytes.push(b);

      const st = parser.pendingBytes[0];
      let expectedLen = 3;
      if (st >= 0xF0) {
        expectedLen = st === 0xF2 ? 3 : 2;
      } else {
        const cmd = st & 0xF0;
        expectedLen = cmd === 0xC0 || cmd === 0xD0 ? 2 : 3;
      }

      if (parser.pendingBytes.length >= expectedLen) {
        const completed = parser.pendingBytes;
        parser.pendingBytes = [];
        if (st < 0xF0) {
          this.rxStats.rxMessages++;
          this.handleIncomingMidiBytes(completed, sourceLabel);
        }
      }
    }

    if (addedNonRealtimeBytes > 0) {
      this.rxStats.rxBytes += addedNonRealtimeBytes;
      this.notifyRxCallbacks();
      this.notifyActivity('rx');
    }
  }

  private handleIncomingMidiBytes(bytes: number[], sourceLabel: string = 'MIDI') {
    if (!bytes || bytes.length === 0) return;
    const status = bytes[0] & 0xFF;
    const channel = (status & 0x0f) + 1; // Omni Ch 1..16
    const command = status & 0xf0;
    const data1 = (bytes[1] ?? 0) & 0x7F;
    const data2 = (bytes[2] ?? 0) & 0x7F;

    const hex = bytes.map(b => (b & 0xFF).toString(16).padStart(2, '0').toUpperCase()).join(' ');

    this.notifyRawMidiInCallbacks(bytes, channel);

    if (status === 0xF0) {
      // Capture incoming SysEx for inspection ONLY — never update tuning UI or echo back (prevents MIDI Loopback)
      this.lastCapturedSysEx = [hex, ...this.lastCapturedSysEx.filter(h => h !== hex)].slice(0, 12);
      this.log('sysex', 'in', `SysEx وارد من الأورغ (${bytes.length} bytes)`, hex);
      this.notifyStateCallbacks();
    } else if (command === 0x90 && data2 > 0) {
      this.rxStats.rxNotes++;
      this.log('note_on', 'in', `[${sourceLabel} · Ch ${channel}] Note On: Key ${data1} Vel ${data2}`, hex, channel);
      this.notifyNoteCallbacks(data1, data2, true, channel);
    } else if (command === 0x80 || (command === 0x90 && data2 === 0)) {
      this.log('note_off', 'in', `[${sourceLabel} · Ch ${channel}] Note Off: Key ${data1}`, hex, channel);
      this.notifyNoteCallbacks(data1, 0, false, channel);
    } else if (command === 0xB0) {
      if (data1 === 0) {
        this.pendingChannelBankMsb.set(channel, data2);
      } else if (data1 === 32) {
        this.pendingChannelBankLsb.set(channel, data2);
      }
      this.log('cc', 'in', `[${sourceLabel} · Ch ${channel}] CC #${data1} = ${data2}`, hex, channel);
    } else if (command === 0xC0) {
      const msb = this.pendingChannelBankMsb.get(channel) ?? 0;
      const lsb = this.pendingChannelBankLsb.get(channel) ?? 0;
      this.channelSoundSnapshots.set(channel, {
        channel,
        msb,
        lsb,
        pc: data1,
        soundName: `Program #${data1 + 1}`,
        routingMode: 'direct_channel',
      });
      this.log('pc', 'in', `[${sourceLabel} · Ch ${channel}] Program Change: ${data1}`, hex, channel);
    }
  }

  public subscribeLog(cb: MidiLogCallback): () => void {
    this.logCallbacks.add(cb);
    return () => this.logCallbacks.delete(cb);
  }

  public subscribeNotes(cb: NoteEventCallback): () => void {
    this.noteCallbacks.add(cb);
    return () => this.noteCallbacks.delete(cb);
  }

  public subscribeRawMidiIn(cb: MidiRawInCallback): () => void {
    this.rawMidiInCallbacks.add(cb);
    return () => this.rawMidiInCallbacks.delete(cb);
  }

  public subscribeState(cb: StateChangeCallback): () => void {
    this.stateCallbacks.add(cb);
    return () => this.stateCallbacks.delete(cb);
  }

  private notifyNoteCallbacks(note: number, velocity: number, isNoteOn: boolean, channel?: number) {
    this.noteCallbacks.forEach(cb => {
      try { cb(note, velocity, isNoteOn, channel); } catch (e) { console.error(e); }
    });
  }

  private notifyRawMidiInCallbacks(bytes: number[], channel: number) {
    this.rawMidiInCallbacks.forEach(cb => {
      try { cb(bytes, channel); } catch (e) { console.error(e); }
    });
  }

  private notifyStateCallbacks() {
    this.stateCallbacks.forEach(cb => {
      try { cb(); } catch (e) { console.error(e); }
    });
  }

  private log(type: MidiLogMessage['type'], direction: 'out' | 'in', description: string, hex: string, channel?: number) {
    const now = new Date();
    const time = now.toLocaleTimeString('en-GB', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' }) +
      '.' + String(now.getMilliseconds()).padStart(3, '0');

    const msg: MidiLogMessage = {
      id: Math.random().toString(36).substring(2, 9),
      timestamp: time,
      type,
      direction,
      channel,
      description,
      hex,
    };

    this.recentLogs = [msg, ...this.recentLogs.slice(0, 79)];

    this.logCallbacks.forEach(cb => {
      try { cb(msg); } catch (e) { console.error(e); }
    });
  }

  public sendRaw(bytes: number[], description: string, type: MidiLogMessage['type'] = 'sysex', channel?: number): boolean {
    if (!Array.isArray(bytes) || bytes.length === 0) return false;
    const isSysExMsg = bytes[0] === 0xF0;
    const clamp7 = (val: unknown): number => Math.max(0, Math.min(127, Math.round(Number(val) || 0)));
    const sanitized = isSysExMsg
      ? bytes.map((b, idx) => {
          if (idx === 0) return 0xF0;
          if (idx === bytes.length - 1) return 0xF7;
          return clamp7(b);
        })
      : (() => {
          const out: number[] = [];
          let expectedDataRemaining = 0;
          for (let i = 0; i < bytes.length; i++) {
            const val = Math.round(Number(bytes[i]) || 0);
            if (expectedDataRemaining === 0) {
              const st = Math.max(0x80, Math.min(0xFF, val));
              out.push(st);
              if (st >= 0xF8) {
                expectedDataRemaining = 0;
              } else {
                const cmd = st & 0xF0;
                expectedDataRemaining = cmd === 0xC0 || cmd === 0xD0 ? 1 : 2;
              }
            } else {
              out.push(clamp7(val));
              expectedDataRemaining--;
            }
          }
          return out;
        })();
    const hex = sanitized.map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');

    const bleConnected = bleMidiService.isConnected();
    if (bleConnected) {
      bleMidiService.sendMidi(sanitized);
    }

    const isIos = this.isIosDevice();
    let coreMidiSent = false;
    if (isIos) {
      coreMidiSent = this.sendCoreMidi(sanitized);
    }

    if (this.selectedOutput && this.selectedOutput.state === 'connected') {
      if (isSysExMsg && !this.sysexEnabled) {
        this.log(
          type,
          'out',
          `[SysEx محظور في المتصفح] ${description}`,
          hex,
          channel
        );
        return bleConnected || coreMidiSent;
      }

      const targetOutput = this.selectedOutput;
      try {
        if (targetOutput.connection !== 'open') {
          this.openQueuedMessages.push({ output: targetOutput, bytes: sanitized });
          if (!this.pendingOpenPromise) {
            this.pendingOpenPromise = targetOutput
              .open()
              .then(() => {
                const queued = this.openQueuedMessages.splice(0);
                for (const item of queued) {
                  if (item.output.state === 'connected') {
                    item.output.send(item.bytes);
                  }
                }
              })
              .catch(() => {
                this.openQueuedMessages = [];
              })
              .finally(() => {
                this.pendingOpenPromise = null;
              });
          }
          this.log(type, 'out', description, hex, channel);
          this.notifyActivity('tx');
          return true;
        }
        targetOutput.send(sanitized);
        this.log(type, 'out', description, hex, channel);
        this.notifyActivity('tx');
        return true;
      } catch (err: unknown) {
        const errorMsg = err instanceof Error ? err.message : String(err);
        this.log(type, 'out', `فشل الإرسال: ${errorMsg}`, hex, channel);
        return bleConnected || coreMidiSent;
      }
    } else if (this.iosCoreMidiConnected || (isIos && coreMidiSent)) {
      this.log(type, 'out', `[CoreMIDI · iOS] ${description}`, hex, channel);
      this.notifyActivity('tx');
      return true;
    } else if (bleConnected) {
      this.log(type, 'out', `[BLE · ${bleMidiService.getDeviceName() || 'Bluetooth'}] ${description}`, hex, channel);
      this.notifyActivity('tx');
      return true;
    } else {
      this.log(type, 'out', `[محاكاة KORG] ${description}`, hex, channel);
      this.notifyActivity('tx');
      return true;
    }
  }

  public clearPendingSoundQueues() {
    this.soundTimers.forEach(t => clearTimeout(t));
    this.soundTimers = [];
  }

  public clearPendingStyleQueues() {
    this.styleTimers.forEach(t => clearTimeout(t));
    this.styleTimers = [];
  }

  public scheduleSoundAction(delayMs: number, fn: () => void) {
    const t = window.setTimeout(fn, delayMs);
    this.soundTimers.push(t);
  }

  public scheduleStyleAction(delayMs: number, fn: () => void) {
    const t = window.setTimeout(fn, delayMs);
    this.styleTimers.push(t);
  }

  /**
   * Sends Bank Select MSB (CC#0), Bank Select LSB (CC#32), and Program Change (PC)
   * with safe 4ms USB-OTG pacing so hardware & CH345/Android cables never drop or swap banks.
   */
  private sendBankAndProgramOrdered(
    targetCh: number,
    msb: number,
    lsb: number,
    pc: number,
    soundName: string,
    bucket: 'sound' | 'style' = 'sound',
    baseDelayMs: number = 0,
    channelMax16: boolean = false
  ) {
    const maxOffset = channelMax16 ? 15 : 14;
    const chOffset = Math.max(0, Math.min(maxOffset, targetCh - 1));
    const ccStatus = 0xB0 | chOffset;
    const pcStatus = 0xC0 | chOffset;
    const safeMsb = Math.max(0, Math.min(127, Math.round(Number(msb) || 0)));
    const safeLsb = Math.max(0, Math.min(127, Math.round(Number(lsb) || 0)));
    const safePc = Math.max(0, Math.min(127, Math.round(Number(pc) || 0)));

    const schedule = (delay: number, fn: () => void) => {
      if (delay <= 0 || bucket === 'sound') {
        fn();
      } else {
        this.scheduleStyleAction(delay, fn);
      }
    };

    const prefix = bucket === 'style' ? `Style [Ch ${targetCh}]` : `[Ch ${targetCh}]`;
    schedule(baseDelayMs, () => {
      this.sendRaw([ccStatus, 0, safeMsb], `${prefix} Bank Select MSB #${safeMsb}`, 'cc', targetCh);
    });
    schedule(baseDelayMs + (bucket === 'sound' ? 0 : 4), () => {
      this.sendRaw([ccStatus, 32, safeLsb], `${prefix} Bank Select LSB #${safeLsb}`, 'cc', targetCh);
    });
    schedule(baseDelayMs + (bucket === 'sound' ? 0 : 8), () => {
      this.sendRaw([pcStatus, safePc], `${prefix} ${soundName} (PC #${safePc})`, 'pc', targetCh);
    });
  }

  public sendQuarterToneScale(tunings: Record<NoteName, NoteTuning>): { sent: boolean; sysexBlocked: boolean } {
    this.lastTunings = tunings;

    this.sysexTimers.forEach(t => clearTimeout(t));
    this.sysexTimers = [];

    const activeNotes = NOTE_NAMES.filter(n => tunings[n]?.isQuarterTone);
    const quarterTunedList = activeNotes
      .map(n => `${tunings[n].nameAr} (${n})`)
      .join('، ');

    const descSummary = quarterTunedList.length > 0
      ? `تشريق المقامات [ربع تون]: ${quarterTunedList}`
      : 'إلغاء التشريق (استعادة السلم الطبيعي Equal Temperament)';

    if (this.tuningProtocol === 'pitch_bend_only') {
      this.log('system', 'out', `[وضع Pitch-Bend] ${descSummary}`, 'PB_MICROTUNE');
      return { sent: true, sysexBlocked: false };
    }

    if (this.hasConnectedOutput() && !this.sysexEnabled) {
      this.log(
        'system',
        'out',
        `[تحذير: SysEx محظور في المتصفح] ${descSummary} — افتح التطبيق في متصفح يدعم MIDI مباشرة أو فعّل وضع Pitch-Bend`,
        'SYSEX_BLOCKED'
      );
      return { sent: false, sysexBlocked: true };
    }

    let sysexBytes: number[];
    if (activeNotes.length === 0) {
      // Exact Reset / Natural SysEx (all 12 notes = 0x00)
      sysexBytes = [...KORG_PA3X_RESET_SYSEX];
    } else {
      // Unified 12-note Korg PA 7-bit packed mapping:
      // NOTE_NAMES order: C=0, C#=1, D=2, D#=3, E/MI=4, F/FA=5, F#=6, G=7, G#=8, A/LA=9, A#=10, B/SI=11
      // Block 1 (bytes 6..13): [msb1, 0x7D, 0x00, C, C#, D, D#, E]
      // Block 2 (bytes 14..21): [msb2, F, F#, G, G#, A, A#, B]
      const noteBytes12 = NOTE_NAMES.map((note) =>
        tunings[note]?.isQuarterTone ? 0xCE : 0x00
      );

      const block1Raw = [
        0x7D,
        0x00,
        noteBytes12[0], // C  (DO)
        noteBytes12[1], // C# (DO#)
        noteBytes12[2], // D  (RE)
        noteBytes12[3], // D# (RE#)
        noteBytes12[4], // E  (MI)
      ];
      const block2Raw = [
        noteBytes12[5],  // F  (FA)
        noteBytes12[6],  // F# (FA#)
        noteBytes12[7],  // G  (SOL)
        noteBytes12[8],  // G# (SOL#)
        noteBytes12[9],  // A  (LA)
        noteBytes12[10], // A# (LA#)
        noteBytes12[11], // B  (SI)
      ];

      let msb1 = 0;
      const group1: number[] = [];
      for (let i = 0; i < 7; i++) {
        if (block1Raw[i] & 0x80) msb1 |= 1 << (6 - i);
        group1.push(block1Raw[i] & 0x7F);
      }

      let msb2 = 0;
      const group2: number[] = [];
      for (let j = 0; j < 7; j++) {
        if (block2Raw[j] & 0x80) msb2 |= 1 << (6 - j);
        group2.push(block2Raw[j] & 0x7F);
      }

      sysexBytes = [
        0xF0, 0x42, 0x7F, 0x60, 0x01, 0x01,
        msb1, ...group1,
        msb2, ...group2,
        0xF7,
      ];
    }

    const sent = this.sendRaw(sysexBytes, descSummary, 'sysex');
    return { sent, sysexBlocked: false };
  }

  public sendNoteOn(channel: number, midiNote: number, velocity: number = 110) {
    const ch = Math.max(0, Math.min(15, channel - 1));
    this.sendRaw([0x90 | ch, midiNote, velocity], `Note On: Key ${midiNote} Vel ${velocity}`, 'note_on', channel);
  }

  public sendNoteOnWithMicrotune(channel: number, midiNote: number, velocity: number = 110) {
    const ch = Math.max(0, Math.min(15, channel - 1));
    const usePitchBendMicrotune =
      this.tuningProtocol === 'pitch_bend_only' || (!this.sysexEnabled && this.hasConnectedOutput());

    if (usePitchBendMicrotune && this.lastTunings) {
      const noteName = NOTE_NAMES[midiNote % 12];
      const t = this.lastTunings[noteName];
      const cents = t?.isQuarterTone ? (t.cents ?? -50) : 0;
      const normalized = Math.max(-1, Math.min(1, cents / 200));
      const rawVal = Math.round(8192 + normalized * 8191);
      this.sendRaw([0xE0 | ch, rawVal & 0x7F, (rawVal >> 7) & 0x7F], `Microtune PitchBend (${cents}¢)`, 'system', channel);
    }

    this.sendRaw([0x90 | ch, midiNote, velocity], `Note On: Key ${midiNote} Vel ${velocity}`, 'note_on', channel);
  }

  public sendNoteOff(channel: number, midiNote: number) {
    const ch = Math.max(0, Math.min(15, channel - 1));
    this.sendRaw([0x80 | ch, midiNote, 0], `Note Off: Key ${midiNote}`, 'note_off', channel);
  }

  public applyTrackControlsNow(
    targetCh: number,
    controls?: ManualTrackControls,
    label: string = 'Track'
  ) {
    this.emitTrackControls(targetCh, controls, label);
  }

  private emitTrackControls(
    targetCh: number,
    controls?: ManualTrackControls,
    label: string = 'Track'
  ) {
    if (!controls) return;
    const chIdx = Math.max(0, Math.min(15, targetCh - 1));
    const ccStatus = 0xB0 | chIdx;
    const clamp7 = (v: unknown, def: number) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(0, Math.min(127, Math.round(n))) : def;
    };
    const offsetToMidi = (offset: unknown) => clamp7(64 + (Number(offset) || 0), 64);

    if (controls.mixerFx?.enabled) {
      const mf = controls.mixerFx;
      if (!controls.tuning?.muted && mf.volume !== undefined) {
        const v = clamp7(mf.volume, 100);
        this.sendRaw([ccStatus, 7, v], `[Ch ${targetCh}] ${label} Volume CC#7=${v}`, 'cc', targetCh);
      }
      if (mf.pan !== undefined) {
        const p = clamp7(mf.pan, 64);
        this.sendRaw([ccStatus, 10, p], `[Ch ${targetCh}] ${label} Pan CC#10=${p}`, 'cc', targetCh);
      }
      if (mf.reverbSend !== undefined) {
        const r = clamp7(mf.reverbSend, 40);
        this.sendRaw([ccStatus, 91, r], `[Ch ${targetCh}] ${label} FX 1 (Rev) CC#91=${r}`, 'cc', targetCh);
      }
      if (mf.chorusSend !== undefined) {
        const c = clamp7(mf.chorusSend, 0);
        this.sendRaw([ccStatus, 93, c], `[Ch ${targetCh}] ${label} FX 2 (Cho) CC#93=${c}`, 'cc', targetCh);
      }
      if (mf.delaySend !== undefined) {
        const d = clamp7(mf.delaySend, 0);
        this.sendRaw([ccStatus, 94, d], `[Ch ${targetCh}] ${label} Delay CC#94=${d}`, 'cc', targetCh);
      }
    }

    if (controls.tuning?.muted) {
      this.sendRaw([ccStatus, 7, 0], `[Ch ${targetCh}] ${label} Mute (CC#7=0)`, 'cc', targetCh);
    }

    if (controls.tuning?.enabled) {
      const t = controls.tuning;
      if (t.pbSensitivity !== undefined) {
        const pb = Math.max(0, Math.min(24, Math.round(Number(t.pbSensitivity) || 0)));
        this.sendRaw([ccStatus, 101, 0], `[Ch ${targetCh}] RPN MSB (PB Sens)`, 'cc', targetCh);
        this.sendRaw([ccStatus, 100, 0], `[Ch ${targetCh}] RPN LSB (PB Sens)`, 'cc', targetCh);
        this.sendRaw([ccStatus, 6, pb], `[Ch ${targetCh}] ${label} PB Sens=${pb}`, 'cc', targetCh);
      }
      if (t.octTranspose !== undefined) {
        const oct = Math.max(-2, Math.min(2, Math.round(Number(t.octTranspose) || 0)));
        const coarse = clamp7(64 + oct * 12, 64);
        this.sendRaw([ccStatus, 101, 0], `[Ch ${targetCh}] RPN MSB (Octave)`, 'cc', targetCh);
        this.sendRaw([ccStatus, 100, 2], `[Ch ${targetCh}] RPN LSB (Octave)`, 'cc', targetCh);
        this.sendRaw([ccStatus, 6, coarse], `[Ch ${targetCh}] ${label} Oct=${oct > 0 ? `+${oct}` : oct}`, 'cc', targetCh);
      }
      if (t.detune !== undefined) {
        const cents = Math.max(-50, Math.min(50, Math.round(Number(t.detune) || 0)));
        const raw14 = Math.max(0, Math.min(16383, Math.round(8192 + (cents / 100) * 8192)));
        this.sendRaw([ccStatus, 101, 0], `[Ch ${targetCh}] RPN MSB (Detune)`, 'cc', targetCh);
        this.sendRaw([ccStatus, 100, 1], `[Ch ${targetCh}] RPN LSB (Detune)`, 'cc', targetCh);
        this.sendRaw([ccStatus, 6, (raw14 >> 7) & 0x7F], `[Ch ${targetCh}] ${label} Detune MSB (${cents}¢)`, 'cc', targetCh);
        this.sendRaw([ccStatus, 38, raw14 & 0x7F], `[Ch ${targetCh}] ${label} Detune LSB`, 'cc', targetCh);
      }
      this.sendRaw([ccStatus, 101, 127], `[Ch ${targetCh}] RPN Null MSB`, 'cc', targetCh);
      this.sendRaw([ccStatus, 100, 127], `[Ch ${targetCh}] RPN Null LSB`, 'cc', targetCh);
    }

    if (controls.easyEdit?.enabled) {
      const ee = controls.easyEdit;
      if (ee.attack !== undefined) this.sendRaw([ccStatus, 73, offsetToMidi(ee.attack)], `[Ch ${targetCh}] Attack (${ee.attack})`, 'cc', targetCh);
      if (ee.decay !== undefined) this.sendRaw([ccStatus, 75, offsetToMidi(ee.decay)], `[Ch ${targetCh}] Decay (${ee.decay})`, 'cc', targetCh);
      if (ee.release !== undefined) this.sendRaw([ccStatus, 72, offsetToMidi(ee.release)], `[Ch ${targetCh}] Release (${ee.release})`, 'cc', targetCh);
      if (ee.cutoff !== undefined) this.sendRaw([ccStatus, 74, offsetToMidi(ee.cutoff)], `[Ch ${targetCh}] Cutoff (${ee.cutoff})`, 'cc', targetCh);
      if (ee.resonance !== undefined) this.sendRaw([ccStatus, 71, offsetToMidi(ee.resonance)], `[Ch ${targetCh}] Resonance (${ee.resonance})`, 'cc', targetCh);
      if (ee.lfoDepth !== undefined) this.sendRaw([ccStatus, 77, offsetToMidi(ee.lfoDepth)], `[Ch ${targetCh}] LFO Depth (${ee.lfoDepth})`, 'cc', targetCh);
      if (ee.lfoSpeed !== undefined) this.sendRaw([ccStatus, 76, offsetToMidi(ee.lfoSpeed)], `[Ch ${targetCh}] LFO Speed (${ee.lfoSpeed})`, 'cc', targetCh);
      if (ee.lfoDelay !== undefined) this.sendRaw([ccStatus, 78, offsetToMidi(ee.lfoDelay)], `[Ch ${targetCh}] LFO Delay (${ee.lfoDelay})`, 'cc', targetCh);
      if (ee.portamentoOn !== undefined) {
        this.sendRaw([ccStatus, 65, ee.portamentoOn ? 127 : 0], `[Ch ${targetCh}] Portamento ${ee.portamentoOn ? 'ON' : 'OFF'}`, 'cc', targetCh);
      }
      if (ee.portamentoTime !== undefined) {
        const pt = clamp7(ee.portamentoTime, 0);
        this.sendRaw([ccStatus, 5, pt], `[Ch ${targetCh}] Portamento Time=${pt}`, 'cc', targetCh);
      }
    }
  }

  /**
   * Zero-latency MIDI RPN Coarse Tuning burst for instant per-sound Octave (-2..+2).
   * Never sends CC#121 or Pitch Bend reset, and never touches Ch 16 Arranger.
   */
  public sendRpnOctaveBurst(octaveShift: number, explicitChannels?: number[]) {
    const safeOct = Math.max(-2, Math.min(2, Math.round(Number(octaveShift) || 0)));
    const coarseVal = Math.max(0, Math.min(127, 64 + safeOct * 12));
    const defaultTargets = [
      this.channels.upper1 || 1,
      this.channels.upper2 || 2,
      this.channels.upper3 || 3,
    ];
    const targetList = Array.from(
      new Set(
        (explicitChannels && explicitChannels.length > 0 ? explicitChannels : defaultTargets)
          .map((c) => Math.max(1, Math.min(15, Math.round(Number(c) || 1))))
      )
    );

    targetList.forEach((chNum) => {
      const chIdx = chNum - 1;
      const cc = 0xB0 | chIdx;
      this.sendRaw([cc, 101, 0], `[Ch ${chNum}] RPN Coarse Tune MSB`, 'cc', chNum);
      this.sendRaw([cc, 100, 2], `[Ch ${chNum}] RPN Coarse Tune LSB`, 'cc', chNum);
      this.sendRaw(
        [cc, 6, coarseVal],
        `[Ch ${chNum}] Octave ${safeOct > 0 ? `+${safeOct}` : safeOct} (Coarse=${coarseVal})`,
        'cc',
        chNum
      );
      this.sendRaw([cc, 101, 127], `[Ch ${chNum}] RPN Null MSB`, 'cc', chNum);
      this.sendRaw([cc, 100, 127], `[Ch ${chNum}] RPN Null LSB`, 'cc', chNum);
    });
  }

  /**
   * Zero-Latency Single-Burst Performance & Octave Recall.
   * Sends on Control Channel (Ch 16) so Korg PA opens the full Performance (Upper 1 + Upper 2 + Upper 3).
   * Sends CC#0 (MSB=1) -> CC#32 (LSB=Bank) -> PC back-to-back with zero setTimeout lag.
   * Strictly NO CC#121 (Reset All Controllers) and NO 0xE0 Pitch Bend reset.
   */
  public sendPerformanceBurst(
    targetChannel: number,
    bankNumber: number,
    performanceNumber: number,
    perfName: string = 'Performance',
    octaveShift?: number
  ) {
    this.clearPendingSoundQueues();

    const safeCh = this.clampChannel(targetChannel, 16);
    const chIdx = safeCh - 1;
    const safeBank = Math.max(0, Math.min(15, Math.round(Number(bankNumber) || 0)));
    const safePerf = Math.max(1, Math.min(32, Math.round(Number(performanceNumber) || 1)));
    const safePc = safePerf - 1;

    this.sendRaw(
      [0xB0 | chIdx, 0, 1],
      `[Ch ${safeCh} Control Perf] Bank Select MSB = 1`,
      'cc',
      safeCh
    );
    this.sendRaw(
      [0xB0 | chIdx, 32, safeBank],
      `[Ch ${safeCh} Control Perf] Bank Select LSB = ${safeBank}`,
      'cc',
      safeCh
    );
    this.sendRaw(
      [0xC0 | chIdx, safePc],
      `[Ch ${safeCh} Control Perf] ${perfName} (Bank ${safeBank} · #${safePerf} → PC ${safePc})`,
      'pc',
      safeCh
    );

    if (octaveShift !== undefined && octaveShift !== 0) {
      this.sendRpnOctaveBurst(octaveShift, [
        this.channels.upper1 || 1,
        this.channels.upper2 || 2,
        this.channels.upper3 || 3,
      ]);
    }
  }

  /**
   * Backward-compatible Performance sender on Control Channel Ch 16.
   */
  public sendPerformanceCh16(
    bankNumber: number,
    performanceNumber: number,
    perfName: string = 'Performance',
    targetChannel: number = 16,
    octaveShift?: number
  ) {
    this.sendPerformanceBurst(targetChannel, bankNumber, performanceNumber, perfName, octaveShift);
  }

  /**
   * Unified Pa3X-Style Zero-Latency Sound Recall Engine (Auto-Routed by Selected Model):
   * - korg_perf (Pa3X / Pa600 / Pa900 / Pa800 / Pa500 / Pa300): Ch 16 Control · Performance (MSB=1, LSB=Bank, PC=Perf-1).
   * - korg_kb_set (Pa4X / Pa5X / Pa700 / Pa1000): Ch 16 Control · Keyboard Set Library (MSB=1, LSB=Bank, PC=Perf-1).
   * - yamaha (PSR-A5000 / Genos / SX / A3000 / OR700): Ch 16 Control · Registration / Voice (MSB=1, LSB=Bank, PC=Perf-1).
   * - synth (Kronos / Triton / M3 / Roland / Nord): Ch 1 Global ONLY · Program / Combi (MSB=0, LSB=Bank, PC=Perf-1), NO Ch 16.
   * Never sends MSB=0 on Ch 16 so Styles are strictly untouched.
   */
  public sendUnifiedSoundBurst(options: {
    mode: 'korg_perf' | 'korg_kb_set' | 'yamaha' | 'synth';
    modelLabel: string;
    bankNumber: number;
    performanceNumber: number;
    soundId?: string;
    soundName?: string;
    octaveShift?: number;
  }) {
    this.clearPendingSoundQueues();

    const safeBank = Math.max(0, Math.min(15, Math.round(Number(options.bankNumber) || 0)));
    const safePerf = Math.max(1, Math.min(32, Math.round(Number(options.performanceNumber) || 1)));
    const safePc = safePerf - 1;
    const soundName = options.soundName || 'Sound';
    const modelLabel = options.modelLabel || 'Keyboard';
    const octaveShift = options.octaveShift;

    let activeSoundId = options.soundId;
    if (!activeSoundId) {
      try {
        activeSoundId = localStorage.getItem('korg_stage_active_sound_id') || undefined;
      } catch {}
    }

    if (options.mode === 'synth') {
      this.lastStageSoundSnapshot = {
        channel: 1,
        msb: 0,
        lsb: safeBank,
        pc: safePc,
        soundId: activeSoundId,
        soundName,
        bankNumber: safeBank,
        performanceNumber: safePerf,
        routingMode: 'synth',
        octaveShift,
      };
      this.channelSoundSnapshots.set(1, { ...this.lastStageSoundSnapshot });

      // Synth Mode (Kronos / M3 / Triton): direct on Ch 1 Global ONLY (NEVER Ch 16 Control)
      this.sendRaw(
        [0xB0, 0x00, 0x00],
        `[Ch 1 Global · ${modelLabel}] Bank MSB = 0`,
        'cc',
        1
      );
      this.sendRaw(
        [0xB0, 0x20, safeBank],
        `[Ch 1 Global · ${modelLabel}] Bank LSB = ${safeBank}`,
        'cc',
        1
      );
      this.sendRaw(
        [0xC0, safePc],
        `[Ch 1 Global · ${modelLabel}] ${soundName} (Bank ${safeBank} · #${safePerf} → PC ${safePc})`,
        'pc',
        1
      );

      if (octaveShift !== undefined && octaveShift !== 0) {
        this.sendRpnOctaveBurst(octaveShift, [1]);
      }
      return;
    }

    this.lastStageSoundSnapshot = {
      channel: 16,
      msb: 1,
      lsb: safeBank,
      pc: safePc,
      soundId: activeSoundId,
      soundName,
      bankNumber: safeBank,
      performanceNumber: safePerf,
      routingMode: options.mode,
      octaveShift,
    };
    this.channelSoundSnapshots.set(this.channels.upper1 || 1, { ...this.lastStageSoundSnapshot });

    // All Korg PA Arrangers & Yamaha Arrangers: fast synchronous Pa3X-style burst on Ch 16 Control
    // MSB = 1 strictly guarantees Styles (MSB = 0) are never modified.
    const modeTag =
      options.mode === 'korg_kb_set'
        ? `Ch 16 Control · ${modelLabel} Keyboard Set`
        : options.mode === 'yamaha'
        ? `Ch 16 Control · ${modelLabel} Reg/Voice`
        : `Ch 16 Control · ${modelLabel} Perf`;

    this.sendRaw([0xBF, 0x00, 0x01], `[${modeTag}] Bank Select MSB = 1`, 'cc', 16);
    this.sendRaw([0xBF, 0x20, safeBank], `[${modeTag}] Bank Select LSB = ${safeBank}`, 'cc', 16);
    this.sendRaw(
      [0xCF, safePc],
      `[${modeTag}] ${soundName} (Bank ${safeBank} · #${safePerf} → PC ${safePc})`,
      'pc',
      16
    );

    if (octaveShift !== undefined && octaveShift !== 0) {
      const octChannels =
        options.mode === 'yamaha'
          ? [this.channels.upper1 || 1]
          : [this.channels.upper1 || 1, this.channels.upper2 || 2, this.channels.upper3 || 3];
      this.sendRpnOctaveBurst(octaveShift, octChannels);
    }
  }

  public sendSound(
    channel: number | string,
    msb: number,
    lsb: number,
    pc: number,
    soundName: string
  ) {
    this.clearPendingSoundQueues();

    const normalizedStr = typeof channel === 'string'
      ? channel.trim().toLowerCase().replace(/\s+/g, '')
      : '';
    const isCh16Requested =
      channel === 16 ||
      normalizedStr === '16' ||
      normalizedStr === 'ch16';

    const targetCh = isCh16Requested
      ? (this.channels.upper1 || 1)
      : this.clampChannel(channel, this.channels.upper1 || 1);

    this.channelSoundSnapshots.set(targetCh, {
      channel: targetCh,
      msb: Math.max(0, Math.min(127, Math.round(Number(msb) || 0))),
      lsb: Math.max(0, Math.min(127, Math.round(Number(lsb) || 0))),
      pc: Math.max(0, Math.min(127, Math.round(Number(pc) || 0))),
      soundName,
      routingMode: 'direct_channel',
    });

    this.sendBankAndProgramOrdered(
      targetCh,
      msb,
      lsb,
      pc,
      `تغيير الصوت: ${soundName}`,
      'sound',
      0,
      false
    );
  }

  public sendProgramChange(channel: number | string, msb: number, lsb: number, pc: number, soundName: string = 'Sound') {
    this.sendSound(channel, msb, lsb, pc, soundName);
  }

  public getActiveSoundSnapshot(channel?: number): Omit<LockedSoloSound, 'enabled'> | null {
    const safeCh = this.clampChannel(channel ?? this.channels.upper1 ?? 1, 1);
    const chSnap = this.channelSoundSnapshots.get(safeCh);
    if (chSnap) {
      return { ...chSnap };
    }
    if (this.lastStageSoundSnapshot) {
      return { ...this.lastStageSoundSnapshot };
    }
    try {
      const savedSoundId = localStorage.getItem('korg_stage_active_sound_id') || undefined;
      if (savedSoundId) {
        return {
          channel: safeCh,
          msb: 0,
          lsb: 0,
          pc: 0,
          soundId: savedSoundId,
          soundName: savedSoundId,
          routingMode: 'direct_channel',
        };
      }
    } catch {}
    return null;
  }

  public recallLockedSoloSound(lockedSound: LockedSoloSound, targetChannel: number) {
    const safeCh = this.clampChannel(targetChannel, this.channels.upper1 || 1);
    const upper1Ch = this.channels.upper1 || 1;
    const chIdx = safeCh - 1;
    const safeMsb = Math.max(0, Math.min(127, Math.round(Number(lockedSound.msb) || 0)));
    const safeLsb = Math.max(0, Math.min(127, Math.round(Number(lockedSound.lsb) || 0)));
    const safePc = Math.max(0, Math.min(127, Math.round(Number(lockedSound.pc) || 0)));
    const label = lockedSound.soundName || lockedSound.soundId || `PC #${safePc}`;

    // If recorded from a Stage Arranger sound pad on the main Upper 1 track, recall Stage Performance/KB Set;
    // If Solo plays on an independent track (safeCh !== upper1Ch) or recorded via direct MIDI PC/Bank, send strictly on safeCh so Upper 1 remains free for live playing.
    const isStagePadOnUpper1 =
      (lockedSound.routingMode === 'korg_perf' ||
        lockedSound.routingMode === 'korg_kb_set' ||
        lockedSound.routingMode === 'yamaha') &&
      safeCh === upper1Ch &&
      lockedSound.performanceNumber !== undefined;

    if (isStagePadOnUpper1) {
      const safeBank = Math.max(0, Math.min(15, Math.round(Number(lockedSound.bankNumber ?? safeLsb) || 0)));
      const safePerf = Math.max(1, Math.min(32, Math.round(Number(lockedSound.performanceNumber) || safePc + 1)));
      const perfPc = safePerf - 1;
      this.sendRaw([0xBF, 0x00, 0x01], `[Locked Solo Stage] Bank MSB = 1 (${label})`, 'cc', 16);
      this.sendRaw([0xBF, 0x20, safeBank], `[Locked Solo Stage] Bank LSB = ${safeBank} (${label})`, 'cc', 16);
      this.sendRaw([0xCF, perfPc], `[Locked Solo Stage] ${label} (PC ${perfPc})`, 'pc', 16);
      return;
    }

    this.sendRaw([0xB0 | chIdx, 0x00, safeMsb], `[Locked Solo Ch ${safeCh}] Bank MSB = ${safeMsb}`, 'cc', safeCh);
    this.sendRaw([0xB0 | chIdx, 0x20, safeLsb], `[Locked Solo Ch ${safeCh}] Bank LSB = ${safeLsb}`, 'cc', safeCh);
    this.sendRaw([0xC0 | chIdx, safePc], `[Locked Solo Ch ${safeCh}] ${label} (PC ${safePc})`, 'pc', safeCh);
  }

  public sendSTS(stsNumber: 1 | 2 | 3 | 4, forceCh16: boolean = false) {
    const safeSts = Math.max(1, Math.min(4, Math.round(Number(stsNumber) || 1)));
    const controlCh = forceCh16 ? 16 : this.clampChannel(this.channels.arranger, 16);
    const chIdx = controlCh - 1;
    // Official Korg PA Control Channel: PC 64 = STS 1, PC 65 = STS 2, PC 66 = STS 3, PC 67 = STS 4
    const pc = 63 + safeSts;
    this.sendRaw([0xC0 | chIdx, pc], `[Ch ${controlCh} Control] تفعيل STS ${safeSts} (PC #${pc})`, 'pc', controlCh);
  }

  public sendArrangerCommand(command: 'start' | 'stop' | 'continue' | 'synchro_start' | 'synchro_stop' | 'tap_tempo' | 'fade') {
    switch (command) {
      case 'start':
        this.sendRaw([0xFA], 'تشغيل الإيقاع (Arranger Start)', 'realtime');
        break;
      case 'stop':
        this.sendRaw([0xFC], 'إيقاف الإيقاع (Arranger Stop)', 'realtime');
        break;
      case 'continue':
        this.sendRaw([0xFB], 'متابعة الإيقاع (Arranger Continue)', 'realtime');
        break;
      case 'synchro_start': {
        const ch = this.channels.arranger - 1;
        this.sendRaw([0xB0 | ch, 82, 127], 'تفعيل المزامنة التلقائية (Synchro Start)', 'cc', ch + 1);
        break;
      }
      case 'synchro_stop': {
        const ch = this.channels.arranger - 1;
        this.sendRaw([0xB0 | ch, 83, 127], 'إيقاف المزامنة (Synchro Stop)', 'cc', ch + 1);
        break;
      }
      case 'fade': {
        const ch = this.channels.arranger - 1;
        this.sendRaw([0xB0 | ch, 84, 127], 'تلاشي الصوت تدريجياً (Fade In / Out)', 'cc', ch + 1);
        break;
      }
      case 'tap_tempo': {
        const ch = this.channels.arranger - 1;
        this.sendRaw([0xB0 | ch, 85, 127], 'تحديد السرعة باللمس (Tap Tempo)', 'cc', ch + 1);
        break;
      }
    }
  }

  public sendStyleElement(type: 'variation' | 'fill' | 'intro' | 'ending' | 'break', index: number) {
    const ch = this.channels.arranger - 1;
    let label = '';
    let ccNum = 86;
    let ccVal = 0;

    if (type === 'variation') {
      label = `تنويع الإيقاع Variation ${index}`;
      ccNum = 86;
      ccVal = (index - 1) * 32;
    } else if (type === 'fill') {
      label = `قفلة إيقاعية Fill In ${index}`;
      ccNum = 87;
      ccVal = (index - 1) * 40;
    } else if (type === 'intro') {
      label = `مقدمة Intro ${index}`;
      ccNum = 88;
      ccVal = (index - 1) * 40;
    } else if (type === 'ending') {
      label = `خاتمة Ending ${index}`;
      ccNum = 89;
      ccVal = (index - 1) * 40;
    } else if (type === 'break') {
      label = `كسرة / سكتة Break`;
      ccNum = 90;
      ccVal = 127;
    }

    this.sendRaw([0xB0 | ch, ccNum, ccVal], label, 'cc', ch + 1);
  }

  public sendStyleSelect(
    msb: number,
    lsb: number,
    pc: number,
    styleName: string,
    options?: { singleNumberOnly?: boolean; forceCh16?: boolean; autoStart?: boolean }
  ) {
    this.clearPendingStyleQueues();

    const targetCh = options?.forceCh16 ? 16 : this.clampChannel(this.channels.arranger, 16);
    const chIdx = Math.max(0, Math.min(15, targetCh - 1));
    const safePc = Math.max(0, Math.min(127, Math.round(Number(pc) || 0)));

    if (options?.singleNumberOnly) {
      // Mode 1 (Single Number Only): send ONLY [0xCF, pc] on Ch 16 without altering banks
      this.sendRaw(
        [0xC0 | chIdx, safePc],
        `تغيير الإيقاع مباشرة: ${styleName} (PC #${safePc} [Ch ${targetCh}])`,
        'pc',
        targetCh
      );
      if (options?.autoStart) {
        this.scheduleStyleAction(35, () => {
          this.sendArrangerCommand('start');
        });
      }
      return;
    }

    // Mode 2 (Factory / User Bank + Number): ordered MSB -> +4ms LSB -> +8ms PC
    this.sendBankAndProgramOrdered(
      targetCh,
      msb,
      lsb,
      safePc,
      `تغيير الإيقاع: ${styleName}`,
      'style',
      0,
      true
    );

    if (options?.autoStart) {
      this.scheduleStyleAction(48, () => {
        this.sendArrangerCommand('start');
      });
    }
  }

  public sendPartControl(channel: number, type: 'volume' | 'pan' | 'reverb' | 'chorus' | 'expression', value: number) {
    const ch = Math.max(0, Math.min(15, channel - 1));
    const val = Math.max(0, Math.min(127, Math.round(value)));
    let ccNum = 7;
    let name = 'Volume';

    switch (type) {
      case 'volume': ccNum = 7; name = 'مستوى الصوت (Volume)'; break;
      case 'pan': ccNum = 10; name = 'الموازنة الصوتية (Pan)'; break;
      case 'reverb': ccNum = 91; name = 'الصدى (Reverb)'; break;
      case 'chorus': ccNum = 93; name = 'الكورس (Chorus)'; break;
      case 'expression': ccNum = 11; name = 'التعبير الديناميكي (Expression)'; break;
    }

    this.sendRaw([0xB0 | ch, ccNum, val], `${name}: ${val} [قناة ${channel}]`, 'cc', channel);
  }

  public sendPitchBend(
    normalized: number,
    channel: number = this.channels.upper1,
    sendAllUpper: boolean = true,
    exactRaw14?: number
  ) {
    const clamped = Math.max(-1, Math.min(1, normalized));
    const rawVal =
      typeof exactRaw14 === 'number' && Number.isFinite(exactRaw14)
        ? Math.max(0, Math.min(16383, Math.round(exactRaw14)))
        : clamped === 0
        ? 8192
        : clamped > 0
        ? Math.min(16383, Math.round(8192 + clamped * 8191))
        : Math.max(0, Math.round(8192 + clamped * 8192));

    const lsb = rawVal & 0x7F;
    const msb = (rawVal >> 7) & 0x7F;

    const channels = sendAllUpper
      ? [
          this.channels.upper1,
          this.channels.upper2,
          this.channels.upper3,
        ]
      : [channel];

    const uniqueChannels = Array.from(new Set(channels));
    const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const shouldLog = rawVal === 8192 || nowPerf - this.lastPitchBendLogMs >= 75;

    const targetOut =
      this.selectedOutput && this.selectedOutput.state === 'connected' ? this.selectedOutput : null;
    const bleConnected = bleMidiService.isConnected();
    const isIos = this.isIosDevice();

    if (targetOut && targetOut.connection === 'open') {
      for (let i = 0; i < uniqueChannels.length; i++) {
        const chNum = uniqueChannels[i];
        const ch = Math.max(0, Math.min(15, chNum - 1));
        const msg = [0xE0 | ch, lsb, msb];
        try {
          targetOut.send(msg);
        } catch (_) {}
        if (bleConnected) {
          bleMidiService.sendMidi(msg);
        }
        if (isIos) {
          this.sendCoreMidi(msg);
        }
      }
      this.notifyActivity('tx');
      if (shouldLog) {
        this.lastPitchBendLogMs = nowPerf;
        const primaryCh = uniqueChannels[0];
        const ch = Math.max(0, Math.min(15, primaryCh - 1));
        const hex = `${(0xE0 | ch).toString(16).padStart(2, '0').toUpperCase()} ${lsb.toString(16).padStart(2, '0').toUpperCase()} ${msb.toString(16).padStart(2, '0').toUpperCase()}`;
        this.log(
          'system',
          'out',
          rawVal === 8192
            ? `Pitch Bend Center: 8192 (0.0 ST) [Ch ${primaryCh}]`
            : `Pitch Bend 14-bit: ${rawVal} [Ch ${primaryCh}]`,
          hex,
          primaryCh
        );
      }
      return;
    }

    if (targetOut && targetOut.connection !== 'open') {
      uniqueChannels.forEach((chNum, i) => {
        const ch = Math.max(0, Math.min(15, chNum - 1));
        if (i === 0) {
          if (shouldLog) this.lastPitchBendLogMs = nowPerf;
          this.sendRaw(
            [0xE0 | ch, lsb, msb],
            rawVal === 8192
              ? `Pitch Bend Center: 8192 (0.0 ST) [Ch ${chNum}]`
              : `Pitch Bend 14-bit: ${rawVal} [Ch ${chNum}]`,
            'system',
            chNum
          );
        } else {
          if (bleConnected) {
            bleMidiService.sendMidi([0xE0 | ch, lsb, msb]);
          }
          if (isIos) {
            this.sendCoreMidi([0xE0 | ch, lsb, msb]);
          }
        }
      });
      return;
    }

    if (bleConnected) {
      for (let i = 0; i < uniqueChannels.length; i++) {
        const chNum = uniqueChannels[i];
        const ch = Math.max(0, Math.min(15, chNum - 1));
        bleMidiService.sendMidi([0xE0 | ch, lsb, msb]);
      }
    }

    if (isIos) {
      for (let i = 0; i < uniqueChannels.length; i++) {
        const chNum = uniqueChannels[i];
        const ch = Math.max(0, Math.min(15, chNum - 1));
        this.sendCoreMidi([0xE0 | ch, lsb, msb]);
      }
    }

    this.notifyActivity('tx');
    if (shouldLog) {
      this.lastPitchBendLogMs = nowPerf;
      const primaryCh = uniqueChannels[0];
      const ch = Math.max(0, Math.min(15, primaryCh - 1));
      const hex = `${(0xE0 | ch).toString(16).padStart(2, '0').toUpperCase()} ${lsb.toString(16).padStart(2, '0').toUpperCase()} ${msb.toString(16).padStart(2, '0').toUpperCase()}`;
      const desc =
        rawVal === 8192
          ? `Pitch Bend Center: 8192 (0.0 ST) [Ch ${primaryCh}]`
          : `Pitch Bend 14-bit: ${rawVal} [Ch ${primaryCh}]`;
      this.log(
        'system',
        'out',
        this.iosCoreMidiConnected || isIos
          ? `[CoreMIDI · iOS] ${desc}`
          : bleConnected
          ? `[BLE · ${bleMidiService.getDeviceName() || 'Bluetooth'}] ${desc}`
          : `[محاكاة KORG] ${desc}`,
        hex,
        primaryCh
      );
    }
  }

  public sendModulation(value: number, channel: number = this.channels.upper1, sendAllUpper: boolean = true) {
    const val = Math.max(0, Math.min(127, Math.round(Number(value) || 0)));
    const channels = sendAllUpper
      ? [
          this.channels.upper1,
          this.channels.upper2,
          this.channels.upper3,
        ]
      : [channel];

    const isIos = this.isIosDevice();
    const uniqueChannels = Array.from(new Set(channels));
    uniqueChannels.forEach((chNum, i) => {
      const ch = Math.max(0, Math.min(15, chNum - 1));
      if (i === 0) {
        this.sendRaw([0xB0 | ch, 1, val], `Modulation: ${val} [Ch ${chNum}]`, 'cc', chNum);
      } else {
        if (this.selectedOutput && this.selectedOutput.state === 'connected') {
          try {
            this.selectedOutput.send([0xB0 | ch, 1, val]);
          } catch (_) {}
        }
        if (bleMidiService.isConnected()) {
          bleMidiService.sendMidi([0xB0 | ch, 1, val]);
        }
        if (isIos) {
          this.sendCoreMidi([0xB0 | ch, 1, val]);
        }
      }
    });
  }

  public sendPadTrigger(padNum: 1 | 2 | 3 | 4, isDown: boolean = true) {
    const arrangerCh = this.channels.arranger - 1;
    const padCCVal = isDown ? padNum * 30 : 0;
    this.sendRaw([0xB0 | arrangerCh, 84, padCCVal], `KORG Pad ${padNum} ${isDown ? 'ON' : 'OFF'}`, 'cc', arrangerCh + 1);

    const padNote = 35 + padNum;
    if (isDown) {
      this.sendRaw([0x90 | arrangerCh, padNote, 120], `Pad ${padNum} Note On`, 'note_on', arrangerCh + 1);
    } else {
      this.sendRaw([0x80 | arrangerCh, padNote, 0], `Pad ${padNum} Note Off`, 'note_off', arrangerCh + 1);
    }
  }

  public sendTranspose(semitones: number) {
    const uniqueChs = Array.from(new Set([
      this.channels.upper1 - 1,
      this.channels.upper2 - 1,
      this.channels.upper3 - 1,
      this.channels.lower - 1,
    ]));
    for (const ch of uniqueChs) {
      this.sendRaw([0xB0 | ch, 101, 0], `RPN MSB (Coarse Tune)`, 'cc', ch + 1);
      this.sendRaw([0xB0 | ch, 100, 2], `RPN LSB (Coarse Tune)`, 'cc', ch + 1);
      this.sendRaw([0xB0 | ch, 6, 64 + semitones], `Transpose: ${semitones > 0 ? '+' : ''}${semitones} st`, 'cc', ch + 1);
    }
  }

  public sendPanic() {
    for (let ch = 0; ch < 16; ch++) {
      this.sendRaw([0xB0 | ch, 123, 0], `All Notes Off [Ch ${ch + 1}]`, 'cc', ch + 1);
    }
    this.log('system', 'out', 'تم تنفيذ أمر الطوارئ (Panic): كتم جميع الأصوات وإيقاف النوتات العالقة.', 'PANIC_ALL');
  }

  public getIsSimulationMode(): boolean {
    return this.isSimulationMode;
  }
}

export const midiEngine = new MidiEngine();
