import { Capacitor, registerPlugin } from '@capacitor/core';
import { BleClient } from '@capacitor-community/bluetooth-le';
import { numbersToDataView, dataViewToNumbers } from '@capacitor-community/bluetooth-le/dist/esm/conversion';

export const BLE_MIDI_SERVICE_UUID = '03b80e5a-ede8-4b33-a751-6ce34ec4c700';
export const BLE_MIDI_CHARACTERISTIC_UUID = '7772e5db-3868-4112-a1a9-f2669d106bf3';

const BLE_STORAGE_KEYS = {
  DEVICE_ID: 'korg_ble_midi_device_id',
  DEVICE_NAME: 'korg_ble_midi_device_name',
};

interface BleGattCharacteristicLike {
  properties?: {
    writeWithoutResponse?: boolean;
    write?: boolean;
    notify?: boolean;
  };
  writeValueWithoutResponse?: (value: BufferSource) => Promise<void>;
  writeValue?: (value: BufferSource) => Promise<void>;
  startNotifications?: () => Promise<BleGattCharacteristicLike>;
}

interface BleGattServiceLike {
  getCharacteristic: (uuid: string) => Promise<BleGattCharacteristicLike>;
}

interface BleGattServerLike {
  connected: boolean;
  connect: () => Promise<BleGattServerLike>;
  disconnect: () => void;
  getPrimaryService: (uuid: string) => Promise<BleGattServiceLike>;
}

interface BleDeviceLike {
  id?: string;
  name?: string;
  uuids?: string[];
  gatt?: BleGattServerLike;
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
}

interface NavigatorBluetoothLike {
  requestDevice: (options: {
    filters?: Array<{ services?: string[] }>;
    optionalServices?: string[];
  }) => Promise<BleDeviceLike>;
  getDevices?: () => Promise<BleDeviceLike[]>;
}

export type BleBridgeSource =
  | 'android_bridge'
  | 'muse_trainer'
  | 'core_midi'
  | 'capacitor_ble'
  | 'web';

export interface BleDiscoveredDevice {
  id: string;
  name: string;
  rssi?: number;
  isMidiService?: boolean;
  bonded?: boolean;
  source: BleBridgeSource;
}

export interface BleConnectResult {
  success: boolean;
  deviceName?: string;
  error?: string;
  code?:
    | 'unsupported'
    | 'cancelled'
    | 'permission_denied'
    | 'bluetooth_disabled'
    | 'native_scan_started'
    | 'error';
  devices?: BleDiscoveredDevice[];
}

export type BleAutoEvent =
  | { type: 'connected'; deviceName: string }
  | { type: 'prompt_permission' };

interface NativeAndroidBleBridge {
  hasBlePermissions?: () => boolean;
  requestBlePermissions?: () => void;
  isBluetoothEnabled?: () => boolean;
  promptEnableBluetooth?: () => boolean;
  startBleScan?: () => boolean;
  stopBleScan?: () => void;
  getDiscoveredBleDevices?: () => string;
  connectBleDevice?: (address: string) => boolean;
  disconnectBleDevice?: () => void;
  isBleConnected?: () => boolean;
  getConnectedBleDeviceName?: () => string;
  sendBleMidiPacket?: (base64Packet: string) => boolean;
}

interface NativePluginGeneric {
  requestPermissions?: () => Promise<{ granted?: boolean; bluetooth?: string; location?: string } | void>;
  checkPermissions?: () => Promise<{ bluetooth?: string; location?: string } | void>;
  initialize?: (opts?: Record<string, unknown>) => Promise<void>;
  scanDevices?: (opts?: Record<string, unknown>) => Promise<{ devices?: unknown[] } | unknown[]>;
  scanBleDevices?: (opts?: Record<string, unknown>) => Promise<{ devices?: unknown[] } | unknown[]>;
  startScan?: (opts?: Record<string, unknown>) => Promise<{ devices?: unknown[] } | unknown[] | void>;
  stopScan?: () => Promise<void>;
  stopLEScan?: () => Promise<void>;
  requestLEScan?: (
    opts: Record<string, unknown>,
    cb: (result: { device?: { deviceId?: string; name?: string }; localName?: string; rssi?: number }) => void
  ) => Promise<void>;
  listDevices?: () => Promise<{ devices?: unknown[] } | unknown[]>;
  getDevices?: () => Promise<{ devices?: unknown[] } | unknown[]>;
  showBluetoothPicker?: () => Promise<{ connected?: boolean; deviceName?: string; devices?: unknown[] } | void>;
  openBluetoothCentral?: () => Promise<{ connected?: boolean; deviceName?: string; devices?: unknown[] } | void>;
  openBluetoothMidiDialog?: () => Promise<{ status?: string; connected?: boolean } | void>;
  connect?: (opts: Record<string, unknown>) => Promise<{ connected?: boolean; deviceName?: string; name?: string } | void>;
  connectDevice?: (opts: Record<string, unknown>) => Promise<{ connected?: boolean; deviceName?: string; name?: string } | void>;
  disconnect?: (opts?: Record<string, unknown>) => Promise<void>;
  sendRaw?: (opts: { bytes: number[] }) => Promise<{ status?: string } | void>;
  sendMidi?: (opts: { bytes: number[]; deviceId?: string }) => Promise<void>;
  send?: (opts: { data: number[]; bytes?: number[] }) => Promise<void>;
  writeWithoutResponse?: (opts: Record<string, unknown>) => Promise<void>;
  addListener?: (event: string, cb: (payload: unknown) => void) => Promise<{ remove: () => void }> | { remove: () => void };
}

type StateCallback = () => void;
type AutoEventCallback = (event: BleAutoEvent) => void;

type BleWindow = Window & {
  AndroidBridge?: NativeAndroidBleBridge;
  KorgAndroidAudio?: NativeAndroidBleBridge;
  MuseTrainerMidi?: NativePluginGeneric;
  CoreMIDI?: NativePluginGeneric;
  CoreMidi?: NativePluginGeneric;
  NativeMidiPlugin?: NativePluginGeneric;
  NativeMidi?: NativePluginGeneric;
  webkit?: {
    messageHandlers?: Record<string, { postMessage?: (arg: unknown) => void }>;
  };
  __onNativeBlePermissionsResult?: (granted: boolean, status?: string) => void;
  __onNativeBleBluetoothEnabled?: (enabled: boolean) => void;
  __onNativeBleScanUpdate?: (devices: unknown) => void;
  __onNativeBleStateChanged?: (connected: boolean, deviceName?: string, error?: string) => void;
  __onNativeMidiIn?: (bytes: number[]) => void;
};

let cachedMuseTrainerProxy: NativePluginGeneric | null = null;
let cachedCoreMidiProxy: NativePluginGeneric | null = null;
let cachedCapBleProxy: NativePluginGeneric | null = null;

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

class BleMidiService {
  private device: BleDeviceLike | null = null;
  private characteristic: BleGattCharacteristicLike | null = null;
  private connecting: boolean = false;
  private scanning: boolean = false;
  private scanError: string | null = null;
  private discoveredDevices: BleDiscoveredDevice[] = [];
  private nativeConnected: boolean = false;
  private nativeDeviceName: string = '';
  private nativeDeviceId: string = '';
  private activeSource: BleBridgeSource | null = null;
  private writeQueue: Uint8Array[] = [];
  private isFlushing: boolean = false;
  private stateCallbacks: Set<StateCallback> = new Set();
  private autoEventCallbacks: Set<AutoEventCallback> = new Set();
  private scanPollTimer: number | null = null;
  private scanAutoStopTimer: number | null = null;
  private pendingPermissionResolver: ((granted: boolean) => void) | null = null;
  private pendingBtEnableResolver: ((enabled: boolean) => void) | null = null;
  private pendingNativeConnectResolver: ((res: BleConnectResult) => void) | null = null;
  private nativeCallbacksBound: boolean = false;
  private pluginListenersBound: boolean = false;

  constructor() {
    try {
      this.bindNativeCallbacks();
    } catch {}
  }

  private getWin(): BleWindow | null {
    if (typeof window === 'undefined') return null;
    return window as BleWindow;
  }

  private getAndroidBridge(): NativeAndroidBleBridge | null {
    const win = this.getWin();
    if (!win) return null;
    const candidate = win.AndroidBridge || win.KorgAndroidAudio;
    if (candidate && typeof candidate.startBleScan === 'function') {
      return candidate;
    }
    if (win.AndroidBridge) return win.AndroidBridge;
    return null;
  }

  private getMuseTrainerPlugin(): NativePluginGeneric | null {
    const win = this.getWin();
    if (win?.MuseTrainerMidi) return win.MuseTrainerMidi;
    const capPlugins = (Capacitor as unknown as { Plugins?: Record<string, NativePluginGeneric> })?.Plugins;
    if (capPlugins?.MuseTrainerMidi) return capPlugins.MuseTrainerMidi;
    try {
      if (typeof Capacitor !== 'undefined' && Capacitor.isPluginAvailable('MuseTrainerMidi')) {
        if (!cachedMuseTrainerProxy) {
          cachedMuseTrainerProxy = registerPlugin<NativePluginGeneric>('MuseTrainerMidi');
        }
        return cachedMuseTrainerProxy;
      }
    } catch {
      // ignore unavailable plugin
    }
    return null;
  }

  private getCoreMidiPlugin(): NativePluginGeneric | null {
    const win = this.getWin();
    if (win?.NativeMidi) return win.NativeMidi;
    if (win?.NativeMidiPlugin) return win.NativeMidiPlugin;
    if (win?.CoreMIDI) return win.CoreMIDI;
    if (win?.CoreMidi) return win.CoreMidi;
    const capPlugins = (Capacitor as unknown as { Plugins?: Record<string, NativePluginGeneric> })?.Plugins;
    if (capPlugins?.NativeMidi) return capPlugins.NativeMidi;
    if (capPlugins?.NativeMidiPlugin) return capPlugins.NativeMidiPlugin;
    if (capPlugins?.CoreMIDI) return capPlugins.CoreMIDI;
    if (capPlugins?.CoreMidi) return capPlugins.CoreMidi;
    try {
      if (typeof Capacitor !== 'undefined') {
        if (Capacitor.isPluginAvailable('NativeMidi')) {
          if (!cachedCoreMidiProxy) cachedCoreMidiProxy = registerPlugin<NativePluginGeneric>('NativeMidi');
          return cachedCoreMidiProxy;
        }
        if (Capacitor.isPluginAvailable('NativeMidiPlugin')) {
          if (!cachedCoreMidiProxy) cachedCoreMidiProxy = registerPlugin<NativePluginGeneric>('NativeMidiPlugin');
          return cachedCoreMidiProxy;
        }
        if (Capacitor.isPluginAvailable('CoreMIDI')) {
          if (!cachedCoreMidiProxy) cachedCoreMidiProxy = registerPlugin<NativePluginGeneric>('CoreMIDI');
          return cachedCoreMidiProxy;
        }
        if (Capacitor.isPluginAvailable('CoreMidi')) {
          if (!cachedCoreMidiProxy) cachedCoreMidiProxy = registerPlugin<NativePluginGeneric>('CoreMidi');
          return cachedCoreMidiProxy;
        }
      }
    } catch {
      // ignore
    }
    return null;
  }

  private getCapacitorBlePlugin(): NativePluginGeneric | null {
    const capPlugins = (Capacitor as unknown as { Plugins?: Record<string, NativePluginGeneric> })?.Plugins;
    if (capPlugins?.BluetoothLe) return capPlugins.BluetoothLe;
    try {
      if (typeof Capacitor !== 'undefined' && Capacitor.isPluginAvailable('BluetoothLe')) {
        if (!cachedCapBleProxy) {
          cachedCapBleProxy = registerPlugin<NativePluginGeneric>('BluetoothLe');
        }
        return cachedCapBleProxy;
      }
    } catch {
      // ignore
    }
    return null;
  }

  public isNativeEnvironment(): boolean {
    const win = this.getWin();
    if (typeof Capacitor !== 'undefined' && typeof Capacitor.isNativePlatform === 'function') {
      try {
        if (Capacitor.isNativePlatform()) return true;
      } catch {
        // ignore
      }
    }
    if (!win) return false;
    if (win.AndroidBridge || win.KorgAndroidAudio) return true;
    if (this.getMuseTrainerPlugin() || this.getCoreMidiPlugin() || this.getCapacitorBlePlugin()) {
      return true;
    }
    const handlers = win.webkit?.messageHandlers;
    if (handlers && (handlers.MuseTrainerMidi || handlers.CoreMIDI || handlers.CoreMidi || handlers.bleMidi || handlers.nativeMidi || handlers.coreMidi)) {
      return true;
    }
    return false;
  }

  private bindNativeCallbacks() {
    const win = this.getWin();
    if (!win || this.nativeCallbacksBound) return;
    this.nativeCallbacksBound = true;

    win.__onNativeBlePermissionsResult = (granted: boolean) => {
      if (this.pendingPermissionResolver) {
        const resolve = this.pendingPermissionResolver;
        this.pendingPermissionResolver = null;
        resolve(Boolean(granted));
      }
    };

    win.__onNativeBleBluetoothEnabled = (enabled: boolean) => {
      if (this.pendingBtEnableResolver) {
        const resolve = this.pendingBtEnableResolver;
        this.pendingBtEnableResolver = null;
        resolve(Boolean(enabled));
      }
    };

    win.__onNativeBleScanUpdate = (rawDevices: unknown) => {
      const parsed = this.normalizeDeviceList(rawDevices, 'android_bridge');
      this.mergeDiscoveredDevices(parsed);
    };

    win.__onNativeBleStateChanged = (connected: boolean, deviceName?: string, error?: string) => {
      if (connected) {
        this.nativeConnected = true;
        this.nativeDeviceName = deviceName || this.nativeDeviceName || 'BLE MIDI';
        this.activeSource = this.activeSource || 'android_bridge';
        this.connecting = false;
        this.scanning = false;
        this.stopScanTimers();
        if (this.pendingNativeConnectResolver) {
          const resolve = this.pendingNativeConnectResolver;
          this.pendingNativeConnectResolver = null;
          resolve({ success: true, deviceName: this.nativeDeviceName });
        }
        this.emitAutoEvent({ type: 'connected', deviceName: this.nativeDeviceName });
      } else {
        this.nativeConnected = false;
        this.nativeDeviceName = '';
        this.nativeDeviceId = '';
        if (this.activeSource === 'android_bridge') {
          this.activeSource = null;
        }
        this.connecting = false;
        if (this.pendingNativeConnectResolver) {
          const resolve = this.pendingNativeConnectResolver;
          this.pendingNativeConnectResolver = null;
          resolve({
            success: false,
            code: 'error',
            error: error || 'BLE MIDI connection failed',
          });
        }
      }
      this.notifyState();
    };
  }

  private normalizeDeviceList(raw: unknown, source: BleBridgeSource): BleDiscoveredDevice[] {
    let arr: unknown[] = [];
    if (typeof raw === 'string') {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) arr = parsed;
      } catch {
        arr = [];
      }
    } else if (Array.isArray(raw)) {
      arr = raw;
    } else if (raw && typeof raw === 'object' && Array.isArray((raw as { devices?: unknown[] }).devices)) {
      arr = (raw as { devices: unknown[] }).devices;
    }

    const out: BleDiscoveredDevice[] = [];
    for (const entry of arr) {
      if (!entry || typeof entry !== 'object') continue;
      const obj = entry as Record<string, unknown>;
      const id = String(obj.id || obj.deviceId || obj.address || obj.uuid || '').trim();
      if (!id) continue;
      const name = String(obj.name || obj.localName || `BLE MIDI (${id})`).trim();
      out.push({
        id,
        name,
        rssi: typeof obj.rssi === 'number' ? obj.rssi : undefined,
        isMidiService: Boolean(obj.isMidiService),
        bonded: Boolean(obj.bonded),
        source,
      });
    }
    return out;
  }

  private mergeDiscoveredDevices(incoming: BleDiscoveredDevice[]) {
    if (incoming.length === 0) {
      this.notifyState();
      return;
    }
    const map = new Map<string, BleDiscoveredDevice>();
    for (const prev of this.discoveredDevices) {
      map.set(prev.id, prev);
    }
    for (const next of incoming) {
      const existing = map.get(next.id);
      map.set(next.id, {
        ...existing,
        ...next,
        isMidiService: Boolean(existing?.isMidiService || next.isMidiService),
        bonded: Boolean(existing?.bonded || next.bonded),
      });
    }
    this.discoveredDevices = Array.from(map.values()).sort((a, b) => {
      if (Boolean(a.isMidiService) !== Boolean(b.isMidiService)) {
        return a.isMidiService ? -1 : 1;
      }
      if (Boolean(a.bonded) !== Boolean(b.bonded)) {
        return a.bonded ? -1 : 1;
      }
      return (b.rssi ?? -999) - (a.rssi ?? -999);
    });
    this.notifyState();
  }

  private stopScanTimers() {
    if (this.scanPollTimer !== null) {
      window.clearInterval(this.scanPollTimer);
      this.scanPollTimer = null;
    }
    if (this.scanAutoStopTimer !== null) {
      window.clearTimeout(this.scanAutoStopTimer);
      this.scanAutoStopTimer = null;
    }
  }

  private handleDisconnected = () => {
    this.characteristic = null;
    this.writeQueue = [];
    this.isFlushing = false;
    this.nativeConnected = false;
    this.nativeDeviceName = '';
    this.nativeDeviceId = '';
    this.activeSource = null;
    this.notifyState();
  };

  public isSupported(): boolean {
    try {
      if (this.isNativeEnvironment()) {
        return true;
      }
      if (typeof navigator === 'undefined') return false;
      const nav = navigator as Navigator & { bluetooth?: NavigatorBluetoothLike };
      return Boolean(
        'bluetooth' in nav &&
          nav.bluetooth &&
          typeof nav.bluetooth.requestDevice === 'function'
      );
    } catch {
      return false;
    }
  }

  public isConnected(): boolean {
    if (this.nativeConnected) return true;
    try {
      const androidBridge = this.getAndroidBridge();
      if (androidBridge?.isBleConnected && androidBridge.isBleConnected()) {
        this.nativeConnected = true;
        this.nativeDeviceName = androidBridge.getConnectedBleDeviceName?.() || this.nativeDeviceName || 'BLE MIDI';
        this.activeSource = 'android_bridge';
        return true;
      }
      return Boolean(this.device?.gatt?.connected && this.characteristic);
    } catch {
      return false;
    }
  }

  public isConnecting(): boolean {
    return this.connecting;
  }

  public isScanning(): boolean {
    return this.scanning;
  }

  public getScanError(): string | null {
    return this.scanError;
  }

  public getDiscoveredDevices(): BleDiscoveredDevice[] {
    return this.discoveredDevices;
  }

  public getDeviceName(): string {
    if (this.nativeConnected) {
      return this.nativeDeviceName || 'BLE MIDI';
    }
    return this.device?.name || (this.isConnected() ? 'Bluetooth MIDI' : '');
  }

  public hasPendingAutoPrompt(): boolean {
    return false;
  }

  public subscribeState(cb: StateCallback): () => void {
    this.stateCallbacks.add(cb);
    return () => this.stateCallbacks.delete(cb);
  }

  public subscribeAutoEvents(cb: AutoEventCallback): () => void {
    this.autoEventCallbacks.add(cb);
    return () => this.autoEventCallbacks.delete(cb);
  }

  private notifyState() {
    this.stateCallbacks.forEach((cb) => {
      try {
        cb();
      } catch (err) {
        console.error(err);
      }
    });
  }

  private emitAutoEvent(event: BleAutoEvent) {
    this.autoEventCallbacks.forEach((cb) => {
      try {
        cb(event);
      } catch (err) {
        console.error(err);
      }
    });
  }

  private async attachAndConnectDevice(selectedDevice: BleDeviceLike): Promise<BleConnectResult> {
    if (this.device && this.device !== selectedDevice) {
      try {
        this.device.removeEventListener('gattserverdisconnected', this.handleDisconnected);
        if (this.device.gatt?.connected) {
          this.device.gatt.disconnect();
        }
      } catch {
        // ignore cleanup error
      }
    }

    this.device = selectedDevice;
    selectedDevice.removeEventListener('gattserverdisconnected', this.handleDisconnected);
    selectedDevice.addEventListener('gattserverdisconnected', this.handleDisconnected);

    if (!selectedDevice.gatt) {
      throw new Error('Selected Bluetooth device does not expose GATT server');
    }

    const server = selectedDevice.gatt.connected
      ? selectedDevice.gatt
      : await selectedDevice.gatt.connect();
    const service = await server.getPrimaryService(BLE_MIDI_SERVICE_UUID);
    const char = await service.getCharacteristic(BLE_MIDI_CHARACTERISTIC_UUID);
    this.characteristic = char;
    this.activeSource = 'web';

    if (char.properties?.notify && typeof char.startNotifications === 'function') {
      try {
        await char.startNotifications();
      } catch {
        // Non-fatal: TX works even if notifications are unavailable
      }
    }

    const resolvedName = selectedDevice.name || 'Bluetooth MIDI';
    try {
      if (selectedDevice.id) {
        localStorage.setItem(BLE_STORAGE_KEYS.DEVICE_ID, selectedDevice.id);
      }
      localStorage.setItem(BLE_STORAGE_KEYS.DEVICE_NAME, resolvedName);
    } catch {
      // ignore storage errors
    }

    this.notifyState();
    this.emitAutoEvent({ type: 'connected', deviceName: resolvedName });

    return {
      success: true,
      deviceName: resolvedName,
    };
  }

  public async autoCheckPermissionsAndBluetoothOnLaunch(): Promise<void> {
    try {
      const androidBridge = this.getAndroidBridge();
      if (androidBridge) {
        const hasPerms = androidBridge.hasBlePermissions ? androidBridge.hasBlePermissions() : true;
        if (!hasPerms && androidBridge.requestBlePermissions) {
          androidBridge.requestBlePermissions();
        }
        const btEnabled = androidBridge.isBluetoothEnabled ? androidBridge.isBluetoothEnabled() : true;
        if (!btEnabled && androidBridge.promptEnableBluetooth) {
          androidBridge.promptEnableBluetooth();
        }
        return;
      }
      const muse = this.getMuseTrainerPlugin();
      if (muse && typeof muse.requestPermissions === 'function') {
        await muse.requestPermissions().catch(() => {});
      }
    } catch (_) {}
  }

  public async handleUsbMidiPlugged(): Promise<void> {
    try {
      const androidBridge = this.getAndroidBridge();
      if (androidBridge) {
        const hasPerms = androidBridge.hasBlePermissions ? androidBridge.hasBlePermissions() : true;
        if (!hasPerms && androidBridge.requestBlePermissions) {
          androidBridge.requestBlePermissions();
        }
        const btEnabled = androidBridge.isBluetoothEnabled ? androidBridge.isBluetoothEnabled() : true;
        if (!btEnabled && androidBridge.promptEnableBluetooth) {
          androidBridge.promptEnableBluetooth();
        }
        if (androidBridge.startBleScan) {
          androidBridge.startBleScan();
        }
        return;
      }
      if (this.isNativeEnvironment()) {
        await this.startNativePermissionsAndScan().catch(() => {});
      }
    } catch (_) {}
  }

  public async tryAutoReconnectPaired(): Promise<BleConnectResult> {
    if (this.isConnected()) {
      return { success: true, deviceName: this.getDeviceName() };
    }
    return { success: false, code: 'cancelled', error: 'Manual BLE connection only' };
  }

  public async onMidiHardwareStateChange(): Promise<void> {
    return;
  }

  public async handleFirstScreenTouch(): Promise<void> {
    return;
  }

  private async requestAndroidBridgePermissions(bridge: NativeAndroidBleBridge): Promise<boolean> {
    if (bridge.hasBlePermissions?.()) {
      return true;
    }
    if (!bridge.requestBlePermissions) {
      return true;
    }
    return new Promise<boolean>((resolve) => {
      const timeout = window.setTimeout(() => {
        if (this.pendingPermissionResolver) {
          this.pendingPermissionResolver = null;
          resolve(Boolean(bridge.hasBlePermissions?.()));
        }
      }, 20000);
      this.pendingPermissionResolver = (granted: boolean) => {
        window.clearTimeout(timeout);
        resolve(granted);
      };
      try {
        bridge.requestBlePermissions?.();
      } catch {
        window.clearTimeout(timeout);
        this.pendingPermissionResolver = null;
        resolve(false);
      }
    });
  }

  private async requestAndroidEnableBluetooth(bridge: NativeAndroidBleBridge): Promise<boolean> {
    if (!bridge.isBluetoothEnabled || bridge.isBluetoothEnabled()) {
      return true;
    }
    if (!bridge.promptEnableBluetooth) {
      return false;
    }
    return new Promise<boolean>((resolve) => {
      const timeout = window.setTimeout(() => {
        if (this.pendingBtEnableResolver) {
          this.pendingBtEnableResolver = null;
          resolve(Boolean(bridge.isBluetoothEnabled?.()));
        }
      }, 15000);
      this.pendingBtEnableResolver = (enabled: boolean) => {
        window.clearTimeout(timeout);
        resolve(enabled || Boolean(bridge.isBluetoothEnabled?.()));
      };
      try {
        const prompted = bridge.promptEnableBluetooth?.();
        if (!prompted) {
          window.clearTimeout(timeout);
          this.pendingBtEnableResolver = null;
          resolve(Boolean(bridge.isBluetoothEnabled?.()));
        }
      } catch {
        window.clearTimeout(timeout);
        this.pendingBtEnableResolver = null;
        resolve(false);
      }
    });
  }

  private bindPluginListeners(plugin: NativePluginGeneric, source: BleBridgeSource) {
    if (this.pluginListenersBound || typeof plugin.addListener !== 'function') return;
    this.pluginListenersBound = true;
    try {
      void plugin.addListener('deviceFound', (payload: unknown) => {
        const list = this.normalizeDeviceList(Array.isArray(payload) ? payload : [payload], source);
        this.mergeDiscoveredDevices(list);
      });
      void plugin.addListener('devicesUpdated', (payload: unknown) => {
        const list = this.normalizeDeviceList(payload, source);
        this.mergeDiscoveredDevices(list);
      });
      void plugin.addListener('midiReceived', (payload: unknown) => {
        const win = this.getWin();
        const bytes = (payload as { bytes?: number[]; data?: number[] })?.bytes || (payload as { data?: number[] })?.data;
        if (win?.__onNativeMidiIn && Array.isArray(bytes) && bytes.length > 0) {
          win.__onNativeMidiIn(bytes);
        }
      });
    } catch {
      // ignore listener errors
    }
  }

  public async stopNativeScan(): Promise<void> {
    this.stopScanTimers();
    this.scanning = false;

    const androidBridge = this.getAndroidBridge();
    if (androidBridge?.stopBleScan) {
      try {
        androidBridge.stopBleScan();
      } catch {
        // ignore
      }
    }

    const muse = this.getMuseTrainerPlugin();
    if (muse?.stopScan) {
      try {
        await muse.stopScan();
      } catch {
        // ignore
      }
    }

    const capBle = this.getCapacitorBlePlugin();
    if (capBle?.stopLEScan) {
      try {
        await capBle.stopLEScan();
      } catch {
        // ignore
      }
    }

    this.notifyState();
  }

  public async connectNativeDevice(device: BleDiscoveredDevice): Promise<BleConnectResult> {
    await this.stopNativeScan();
    this.connecting = true;
    this.scanError = null;
    this.notifyState();

    try {
      if (device.source === 'android_bridge') {
        const bridge = this.getAndroidBridge();
        if (!bridge?.connectBleDevice) {
          this.connecting = false;
          this.notifyState();
          return { success: false, code: 'error', error: 'Native Android BLE bridge unavailable' };
        }
        return await new Promise<BleConnectResult>((resolve) => {
          const timeout = window.setTimeout(() => {
            if (this.pendingNativeConnectResolver) {
              this.pendingNativeConnectResolver = null;
              this.connecting = false;
              this.notifyState();
              resolve({ success: false, code: 'error', error: 'BLE MIDI connection timed out' });
            }
          }, 12000);
          this.pendingNativeConnectResolver = (res: BleConnectResult) => {
            window.clearTimeout(timeout);
            resolve(res);
          };
          this.activeSource = 'android_bridge';
          this.nativeDeviceId = device.id;
          this.nativeDeviceName = device.name;
          const initiated = bridge.connectBleDevice?.(device.id);
          if (initiated === false) {
            window.clearTimeout(timeout);
            this.pendingNativeConnectResolver = null;
            this.connecting = false;
            this.notifyState();
            resolve({ success: false, code: 'error', error: 'Could not start GATT connection' });
          }
        });
      }

      if (device.source === 'muse_trainer' || device.source === 'core_midi') {
        const plugin = device.source === 'muse_trainer' ? this.getMuseTrainerPlugin() : this.getCoreMidiPlugin();
        if (!plugin) {
          this.connecting = false;
          this.notifyState();
          return { success: false, code: 'error', error: 'Native MIDI plugin unavailable' };
        }
        const res = plugin.connect
          ? await plugin.connect({ deviceId: device.id, id: device.id, address: device.id })
          : plugin.connectDevice
          ? await plugin.connectDevice({ deviceId: device.id, id: device.id, address: device.id })
          : undefined;
        const resolvedName = (res && (res.deviceName || res.name)) || device.name;
        this.nativeConnected = true;
        this.nativeDeviceId = device.id;
        this.nativeDeviceName = resolvedName;
        this.activeSource = device.source;
        this.connecting = false;
        this.notifyState();
        this.emitAutoEvent({ type: 'connected', deviceName: resolvedName });
        return { success: true, deviceName: resolvedName };
      }

      if (device.source === 'capacitor_ble') {
        const capBle = this.getCapacitorBlePlugin();
        if (!capBle?.connect) {
          this.connecting = false;
          this.notifyState();
          return { success: false, code: 'error', error: 'Capacitor BLE plugin unavailable' };
        }
        await capBle.connect({ deviceId: device.id });
        this.nativeConnected = true;
        this.nativeDeviceId = device.id;
        this.nativeDeviceName = device.name;
        this.activeSource = 'capacitor_ble';
        this.connecting = false;
        this.notifyState();
        this.emitAutoEvent({ type: 'connected', deviceName: device.name });
        return { success: true, deviceName: device.name };
      }

      this.connecting = false;
      this.notifyState();
      return { success: false, code: 'error', error: 'Unsupported native device source' };
    } catch (err: unknown) {
      this.connecting = false;
      this.nativeConnected = false;
      this.notifyState();
      return {
        success: false,
        code: 'error',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private async startNativePermissionsAndScan(): Promise<BleConnectResult> {
    this.bindNativeCallbacks();
    this.scanError = null;
    this.discoveredDevices = [];
    this.scanning = true;
    this.notifyState();

    // 1. Check MuseTrainerMidi plugin if bundled in native shell
    const muse = this.getMuseTrainerPlugin();
    if (muse) {
      try {
        this.bindPluginListeners(muse, 'muse_trainer');
        if (typeof muse.requestPermissions === 'function') {
          const permRes = await muse.requestPermissions();
          if (permRes && permRes.granted === false) {
            this.scanning = false;
            this.notifyState();
            return { success: false, code: 'permission_denied', error: 'Bluetooth/Location permission denied' };
          }
        }
        const scanPayload =
          (typeof muse.scanBleDevices === 'function' && (await muse.scanBleDevices())) ||
          (typeof muse.scanDevices === 'function' && (await muse.scanDevices())) ||
          (typeof muse.startScan === 'function' && (await muse.startScan())) ||
          (typeof muse.listDevices === 'function' && (await muse.listDevices())) ||
          (typeof muse.getDevices === 'function' && (await muse.getDevices()));

        const found = this.normalizeDeviceList(scanPayload, 'muse_trainer');
        if (found.length > 0) {
          this.mergeDiscoveredDevices(found);
        }
        return {
          success: true,
          code: 'native_scan_started',
          devices: this.discoveredDevices,
        };
      } catch {
        // Fall through to CoreMIDI / AndroidBridge / Capacitor BLE
      }
    }

    // 2. Check CoreMIDI plugin on iOS if present
    const coreMidi = this.getCoreMidiPlugin();
    if (coreMidi) {
      try {
        this.bindPluginListeners(coreMidi, 'core_midi');
        if (typeof coreMidi.requestPermissions === 'function') {
          await coreMidi.requestPermissions();
        }
        if (typeof coreMidi.openBluetoothMidiDialog === 'function') {
          await coreMidi.openBluetoothMidiDialog();
          const listPayload =
            (typeof coreMidi.getDevices === 'function' && (await coreMidi.getDevices().catch(() => null))) ||
            (typeof coreMidi.listDevices === 'function' && (await coreMidi.listDevices().catch(() => null)));
          if (listPayload) {
            const found = this.normalizeDeviceList(listPayload, 'core_midi');
            this.mergeDiscoveredDevices(found);
          }
          this.scanning = false;
          this.notifyState();
          return {
            success: true,
            deviceName: this.discoveredDevices[0]?.name || 'Bluetooth MIDI',
          };
        }
        if (typeof coreMidi.showBluetoothPicker === 'function') {
          const pickerRes = await coreMidi.showBluetoothPicker();
          if (pickerRes && pickerRes.connected) {
            this.scanning = false;
            this.nativeConnected = true;
            this.nativeDeviceName = pickerRes.deviceName || 'CoreMIDI BLE';
            this.activeSource = 'core_midi';
            this.notifyState();
            return { success: true, deviceName: this.nativeDeviceName };
          }
        } else if (typeof coreMidi.openBluetoothCentral === 'function') {
          await coreMidi.openBluetoothCentral();
        }
        const listPayload =
          (typeof coreMidi.getDevices === 'function' && (await coreMidi.getDevices())) ||
          (typeof coreMidi.scanDevices === 'function' && (await coreMidi.scanDevices())) ||
          (typeof coreMidi.listDevices === 'function' && (await coreMidi.listDevices()));
        const found = this.normalizeDeviceList(listPayload, 'core_midi');
        this.mergeDiscoveredDevices(found);
        return {
          success: true,
          code: 'native_scan_started',
          devices: this.discoveredDevices,
        };
      } catch {
        // Fall through
      }
    }

    // 3. Built-in AndroidBridge / KorgAndroidAudio (Native Android BLE MIDI Scanner + GATT)
    const androidBridge = this.getAndroidBridge();
    if (androidBridge) {
      const granted = await this.requestAndroidBridgePermissions(androidBridge);
      if (!granted) {
        this.scanning = false;
        this.notifyState();
        return {
          success: false,
          code: 'permission_denied',
          error: 'Native Bluetooth or Location permission denied',
        };
      }

      if (androidBridge.isBluetoothEnabled && !androidBridge.isBluetoothEnabled()) {
        const btEnabled = await this.requestAndroidEnableBluetooth(androidBridge);
        if (!btEnabled) {
          this.scanning = false;
          this.notifyState();
          return {
            success: false,
            code: 'bluetooth_disabled',
            error: 'Bluetooth is turned off',
          };
        }
      }

      androidBridge.startBleScan?.();

      const readCurrent = () => {
        const raw = androidBridge.getDiscoveredBleDevices?.();
        if (raw) {
          const parsed = this.normalizeDeviceList(raw, 'android_bridge');
          this.mergeDiscoveredDevices(parsed);
        }
      };
      readCurrent();

      this.stopScanTimers();
      this.scanPollTimer = window.setInterval(readCurrent, 600);
      this.scanAutoStopTimer = window.setTimeout(() => {
        this.stopScanTimers();
        this.scanning = false;
        this.notifyState();
      }, 15000);

      return {
        success: true,
        code: 'native_scan_started',
        devices: this.discoveredDevices,
      };
    }

    // 4. Community @capacitor-community/bluetooth-le plugin (BleClient) fallback
    try {
      return await this.connectWithBleClient();
    } catch {
      // fall through
    }

    // Native WKWebView / iOS messageHandler fallback
    const win = this.getWin();
    const iosHandler =
      win?.webkit?.messageHandlers?.MuseTrainerMidi ||
      win?.webkit?.messageHandlers?.CoreMIDI ||
      win?.webkit?.messageHandlers?.bleMidi;
    if (iosHandler && typeof iosHandler.postMessage === 'function') {
      try {
        iosHandler.postMessage({ action: 'requestPermissionsAndScan', serviceUuid: BLE_MIDI_SERVICE_UUID });
        return {
          success: true,
          code: 'native_scan_started',
          devices: this.discoveredDevices,
        };
      } catch {
        // fall through
      }
    }

    this.scanning = false;
    this.notifyState();
    return {
      success: false,
      code: 'error',
      error: 'Native BLE MIDI service unavailable on this platform',
    };
  }

  public async connectWithBleClient(): Promise<BleConnectResult> {
    this.connecting = true;
    this.scanError = null;
    this.notifyState();

    try {
      await BleClient.initialize({ androidNeverForLocation: false });
      const enabled = await BleClient.isEnabled().catch(() => true);
      if (!enabled) {
        await BleClient.requestEnable().catch(() => {});
      }

      const device = await BleClient.requestDevice({
        services: [BLE_MIDI_SERVICE_UUID],
      });

      if (!device || !device.deviceId) {
        this.connecting = false;
        this.notifyState();
        return { success: false, code: 'cancelled', error: 'No BLE MIDI device selected' };
      }

      await BleClient.connect(device.deviceId, () => {
        this.handleDisconnected();
      });

      await BleClient.startNotifications(
        device.deviceId,
        BLE_MIDI_SERVICE_UUID,
        BLE_MIDI_CHARACTERISTIC_UUID,
        (value) => {
          const bytes = dataViewToNumbers(value);
          const win = this.getWin();
          if (win?.__onNativeMidiIn && Array.isArray(bytes) && bytes.length > 0) {
            win.__onNativeMidiIn(bytes);
          }
        }
      );

      this.nativeConnected = true;
      this.nativeDeviceId = device.deviceId;
      this.nativeDeviceName = device.name || 'BLE MIDI';
      this.activeSource = 'capacitor_ble';
      this.connecting = false;
      this.scanning = false;
      this.notifyState();
      this.emitAutoEvent({ type: 'connected', deviceName: this.nativeDeviceName });

      try {
        localStorage.setItem(BLE_STORAGE_KEYS.DEVICE_ID, device.deviceId);
        localStorage.setItem(BLE_STORAGE_KEYS.DEVICE_NAME, this.nativeDeviceName);
      } catch {}

      return { success: true, deviceName: this.nativeDeviceName };
    } catch (err: unknown) {
      this.connecting = false;
      this.scanning = false;
      this.nativeConnected = false;
      this.notifyState();
      const msg = err instanceof Error ? err.message : String(err);
      if (/cancel|user/i.test(msg)) {
        return { success: false, code: 'cancelled', error: msg };
      }
      return { success: false, code: 'error', error: msg };
    }
  }

  public async connect(): Promise<BleConnectResult> {
    // Inside installed Android APK / iOS IPA: ALWAYS use Native BLE MIDI bridge, NEVER Web Bluetooth
    try {
      if (this.isNativeEnvironment()) {
        return await this.startNativePermissionsAndScan();
      }
    } catch (err: unknown) {
      return {
        success: false,
        code: 'error',
        error: err instanceof Error ? err.message : String(err),
      };
    }

    if (!this.isSupported()) {
      return {
        success: false,
        code: 'unsupported',
        error: 'Web Bluetooth API is not supported in this browser',
      };
    }
    if (this.connecting) {
      return {
        success: false,
        code: 'cancelled',
        error: 'Bluetooth scan already in progress',
      };
    }

    let bluetoothApi: NavigatorBluetoothLike | undefined;
    try {
      if (typeof navigator !== 'undefined' && 'bluetooth' in navigator) {
        bluetoothApi = (navigator as Navigator & { bluetooth?: NavigatorBluetoothLike }).bluetooth;
      }
    } catch {
      bluetoothApi = undefined;
    }

    if (!bluetoothApi || typeof bluetoothApi.requestDevice !== 'function') {
      return {
        success: false,
        code: 'unsupported',
        error: 'Web Bluetooth API is not available in this WebView',
      };
    }

    this.connecting = true;
    this.notifyState();

    try {
      const selectedDevice = await bluetoothApi.requestDevice({
        filters: [{ services: [BLE_MIDI_SERVICE_UUID] }],
        optionalServices: [BLE_MIDI_SERVICE_UUID],
      });

      const res = await this.attachAndConnectDevice(selectedDevice);
      this.connecting = false;
      this.notifyState();
      return res;
    } catch (err: unknown) {
      this.connecting = false;
      this.characteristic = null;
      this.notifyState();

      const msg = err instanceof Error ? err.message : String(err);
      const errName = err instanceof Error ? err.name : '';
      if (errName === 'NotFoundError' || /cancel/i.test(msg)) {
        return {
          success: false,
          code: 'cancelled',
          error: msg,
        };
      }
      return {
        success: false,
        code: 'error',
        error: msg,
      };
    }
  }

  public disconnect() {
    void this.stopNativeScan();
    this.writeQueue = [];
    this.isFlushing = false;

    const androidBridge = this.getAndroidBridge();
    if (this.activeSource === 'android_bridge' || androidBridge?.isBleConnected?.()) {
      try {
        androidBridge?.disconnectBleDevice?.();
      } catch {
        // ignore
      }
    }

    if (this.activeSource === 'muse_trainer') {
      void this.getMuseTrainerPlugin()?.disconnect?.({ deviceId: this.nativeDeviceId }).catch(() => {});
    }
    if (this.activeSource === 'core_midi') {
      void this.getCoreMidiPlugin()?.disconnect?.({ deviceId: this.nativeDeviceId }).catch(() => {});
    }
    if (this.activeSource === 'capacitor_ble' && this.nativeDeviceId) {
      void BleClient.disconnect(this.nativeDeviceId).catch(() => {});
    }

    if (this.device) {
      try {
        this.device.removeEventListener('gattserverdisconnected', this.handleDisconnected);
        if (this.device.gatt?.connected) {
          this.device.gatt.disconnect();
        }
      } catch {
        // ignore disconnect errors
      }
    }
    this.device = null;
    this.characteristic = null;
    this.connecting = false;
    this.nativeConnected = false;
    this.nativeDeviceName = '';
    this.nativeDeviceId = '';
    this.activeSource = null;
    this.notifyState();
  }

  /**
   * Encodes standard MIDI 1.0 channel/realtime/SysEx bytes into BLE-MIDI 1.0 packet(s).
   */
  public encodeBleMidiPackets(midiBytes: number[]): Uint8Array[] {
    if (!midiBytes || midiBytes.length === 0) return [];
    const ts = Date.now() & 0x1fff;
    const header = 0x80 | ((ts >> 7) & 0x3f);
    const tsLow = 0x80 | (ts & 0x7f);

    const isSysEx = midiBytes[0] === 0xf0 && midiBytes[midiBytes.length - 1] === 0xf7;
    if (!isSysEx) {
      const packetBytes: number[] = [header];
      for (let i = 0; i < midiBytes.length; i++) {
        const b = midiBytes[i] & 0xff;
        if (b >= 0x80) {
          packetBytes.push(tsLow);
        }
        packetBytes.push(b);
      }
      return [new Uint8Array(packetBytes)];
    }

    // Per BLE-MIDI 1.0: [header, tsLow, 0xF0, ...data, tsLow, 0xF7]
    const payload = midiBytes.slice(1, midiBytes.length - 1);
    const maxChunkBytes = 20;
    const fullStream = [0xf0, ...payload];

    if (fullStream.length + 4 <= maxChunkBytes) {
      return [new Uint8Array([header, tsLow, ...fullStream, tsLow, 0xf7])];
    }

    const packets: Uint8Array[] = [];
    let offset = 0;

    const firstSliceLen = Math.min(fullStream.length, maxChunkBytes - 2);
    packets.push(new Uint8Array([header, tsLow, ...fullStream.slice(0, firstSliceLen)]));
    offset += firstSliceLen;

    while (offset < fullStream.length) {
      const remaining = fullStream.length - offset;
      if (remaining + 3 <= maxChunkBytes) {
        packets.push(new Uint8Array([header, ...fullStream.slice(offset), tsLow, 0xf7]));
        return packets;
      }
      const chunkLen = Math.min(remaining, maxChunkBytes - 1);
      packets.push(new Uint8Array([header, ...fullStream.slice(offset, offset + chunkLen)]));
      offset += chunkLen;
    }

    packets.push(new Uint8Array([header, tsLow, 0xf7]));
    return packets;
  }

  public sendMidi(midiBytes: number[]): boolean {
    if (!this.isConnected()) return false;

    if (this.activeSource === 'android_bridge') {
      const bridge = this.getAndroidBridge();
      if (!bridge?.sendBleMidiPacket) return false;
      const packets = this.encodeBleMidiPackets(midiBytes);
      for (const pkt of packets) {
        bridge.sendBleMidiPacket(uint8ToBase64(pkt));
      }
      return packets.length > 0;
    }

    if (this.activeSource === 'muse_trainer') {
      const muse = this.getMuseTrainerPlugin();
      if (muse?.sendMidi) {
        void muse.sendMidi({ bytes: midiBytes, deviceId: this.nativeDeviceId }).catch(() => {});
        return true;
      }
      if (muse?.send) {
        void muse.send({ data: midiBytes, bytes: midiBytes }).catch(() => {});
        return true;
      }
    }

    if (this.activeSource === 'core_midi') {
      const coreMidi = this.getCoreMidiPlugin();
      if (coreMidi?.sendMidi) {
        void coreMidi.sendMidi({ bytes: midiBytes, deviceId: this.nativeDeviceId }).catch(() => {});
        return true;
      }
      if (coreMidi?.send) {
        void coreMidi.send({ data: midiBytes, bytes: midiBytes }).catch(() => {});
        return true;
      }
    }

    if (this.activeSource === 'capacitor_ble') {
      if (!this.nativeDeviceId) return false;
      const packets = this.encodeBleMidiPackets(midiBytes);
      for (const pkt of packets) {
        void BleClient.writeWithoutResponse(
          this.nativeDeviceId,
          BLE_MIDI_SERVICE_UUID,
          BLE_MIDI_CHARACTERISTIC_UUID,
          numbersToDataView(Array.from(pkt))
        ).catch(() => {});
      }
      return packets.length > 0;
    }

    const packets = this.encodeBleMidiPackets(midiBytes);
    if (packets.length === 0) return false;

    for (const pkt of packets) {
      if (this.writeQueue.length >= 48) {
        this.writeQueue.shift();
      }
      this.writeQueue.push(pkt);
    }

    if (!this.isFlushing) {
      void this.flushQueue();
    }
    return true;
  }

  private async flushQueue() {
    if (this.isFlushing) return;
    this.isFlushing = true;
    try {
      while (this.writeQueue.length > 0 && this.device?.gatt?.connected && this.characteristic) {
        const nextPacket = this.writeQueue.shift();
        if (!nextPacket) continue;
        const bufferCopy = new Uint8Array(nextPacket);
        if (typeof this.characteristic.writeValueWithoutResponse === 'function') {
          await this.characteristic.writeValueWithoutResponse(bufferCopy);
        } else if (typeof this.characteristic.writeValue === 'function') {
          await this.characteristic.writeValue(bufferCopy);
        } else {
          break;
        }
      }
    } catch {
      if (!this.device?.gatt?.connected) {
        this.handleDisconnected();
      }
    } finally {
      this.isFlushing = false;
      if (this.writeQueue.length > 0 && this.device?.gatt?.connected) {
        void this.flushQueue();
      }
    }
  }
}

export const bleMidiService = new BleMidiService();
