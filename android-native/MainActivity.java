package com.waelchetoui.clavier.oriental;

import android.Manifest;
import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.media.MediaScannerConnection;
import android.media.midi.MidiDevice;
import android.media.midi.MidiDeviceInfo;
import android.media.midi.MidiManager;
import android.media.midi.MidiOutputPort;
import android.media.midi.MidiReceiver;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.annotation.NonNull;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedQueue;
import org.json.JSONArray;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static final UUID BLE_MIDI_SERVICE_UUID = UUID.fromString("03b80e5a-ede8-4b33-a751-6ce34ec4c700");
    private static final UUID BLE_MIDI_CHAR_UUID = UUID.fromString("7772e5db-3868-4112-a1a9-f2669d106bf3");
    private static final UUID CCCD_UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");
    private static final int REQ_BLE_PERMS = 4401;
    private static final int REQ_ENABLE_BT = 4402;
    private static final int REQ_AUDIO_PERMS = 4403;
    private volatile PermissionRequest pendingAudioPermissionRequest;

    private MidiManager midiManager;
    private Handler mainHandler;
    private MidiManager.DeviceCallback deviceCallback;

    private final Map<Integer, MidiDevice> openedDevices = new ConcurrentHashMap<>();
    private final Map<Integer, MidiOutputPort> openedOutputPorts = new ConcurrentHashMap<>();
    private final Map<Integer, MidiReceiver> openedReceivers = new ConcurrentHashMap<>();
    private final Set<Integer> pendingDeviceIds = ConcurrentHashMap.newKeySet();

    // Native Android BLE MIDI State
    private BluetoothManager bluetoothManager;
    private BluetoothAdapter bluetoothAdapter;
    private BluetoothLeScanner bleScanner;
    private boolean isBleScanning = false;
    private final Map<String, BleDeviceEntry> discoveredBleDevices = new ConcurrentHashMap<>();
    private BluetoothGatt activeBleGatt;
    private BluetoothGattCharacteristic activeBleMidiChar;
    private volatile boolean bleGattConnected = false;
    private volatile String connectedBleDeviceName = "";
    private final ConcurrentLinkedQueue<byte[]> bleWriteQueue = new ConcurrentLinkedQueue<>();
    private volatile boolean isBleWriting = false;
    private volatile boolean bleFineLocationAskedOnce = false;
    private volatile int bleConnectRetryCount = 0;
    private volatile String pendingBleConnectAddress = "";
    private final Runnable bleStopScanRunnable = this::stopBleScanInternal;

    private static class BleDeviceEntry {
        final String id;
        final String name;
        int rssi;
        boolean isMidiService;
        boolean bonded;

        BleDeviceEntry(String id, String name, int rssi, boolean isMidiService, boolean bonded) {
            this.id = id;
            this.name = name;
            this.rssi = rssi;
            this.isMidiService = isMidiService;
            this.bonded = bonded;
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        try {
            getWindow().setFlags(
                    WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
                    WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED
            );
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        } catch (Exception ignored) {
        }
        mainHandler = new Handler(Looper.getMainLooper());
        configureWebViewScroll();
        initBluetoothAdapter();
        registerNativeAudioBridge();
        initNativeUsbMidiIn();
        applyOrientationImmersiveMode(getResources().getConfiguration());
    }

    @SuppressWarnings("deprecation")
    private void applyOrientationImmersiveMode(Configuration config) {
        try {
            Window window = getWindow();
            if (window == null) {
                return;
            }
            int orientation = config != null
                    ? config.orientation
                    : getResources().getConfiguration().orientation;
            boolean isLandscape = orientation == Configuration.ORIENTATION_LANDSCAPE;

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                WindowManager.LayoutParams lp = window.getAttributes();
                lp.layoutInDisplayCutoutMode = isLandscape
                        ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                        : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_DEFAULT;
                window.setAttributes(lp);
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                window.setDecorFitsSystemWindows(!isLandscape);
                WindowInsetsController controller = window.getInsetsController();
                if (controller != null) {
                    if (isLandscape) {
                        controller.setSystemBarsBehavior(
                                WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                        );
                        controller.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
                    } else {
                        controller.show(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
                    }
                }
            } else {
                View decorView = window.getDecorView();
                if (decorView != null) {
                    if (isLandscape) {
                        decorView.setSystemUiVisibility(
                                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                                        | View.SYSTEM_UI_FLAG_FULLSCREEN
                        );
                    } else {
                        decorView.setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
                    }
                }
            }
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onConfigurationChanged(@NonNull Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        applyOrientationImmersiveMode(newConfig);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            applyOrientationImmersiveMode(getResources().getConfiguration());
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void configureWebViewScroll() {
        try {
            if (getBridge() != null && getBridge().getWebView() != null) {
                WebView webView = getBridge().getWebView();
                webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
                webView.setVerticalScrollBarEnabled(true);
                webView.setHorizontalScrollBarEnabled(false);
                webView.setScrollContainer(true);
                webView.setFocusable(true);
                webView.setFocusableInTouchMode(true);
                webView.setNestedScrollingEnabled(true);
                webView.setOverScrollMode(View.OVER_SCROLL_ALWAYS);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    webView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
                }
                WebSettings webSettings = webView.getSettings();
                if (webSettings != null) {
                    webSettings.setJavaScriptEnabled(true);
                    webSettings.setDomStorageEnabled(true);
                    webSettings.setDatabaseEnabled(true);
                    webSettings.setUseWideViewPort(true);
                    webSettings.setLoadWithOverviewMode(true);
                    webSettings.setMediaPlaybackRequiresUserGesture(false);
                    webSettings.setCacheMode(WebSettings.LOAD_DEFAULT);
                }
                webView.setWebChromeClient(new BridgeWebChromeClient(getBridge()) {
                    @Override
                    public void onPermissionRequest(final PermissionRequest request) {
                        if (request == null) {
                            return;
                        }
                        final String[] resources = request.getResources();
                        boolean asksAudio = false;
                        boolean asksVideo = false;
                        if (resources != null) {
                            for (String res : resources) {
                                if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res)) {
                                    asksAudio = true;
                                } else if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res)) {
                                    asksVideo = true;
                                }
                            }
                        }
                        if (asksAudio && !asksVideo) {
                            runOnUiThread(() -> handleAudioCapturePermissionRequest(request));
                            return;
                        }
                        super.onPermissionRequest(request);
                    }
                });
            }
        } catch (Exception ignored) {
        }
    }

    private void initBluetoothAdapter() {
        try {
            bluetoothManager = (BluetoothManager) getSystemService(Context.BLUETOOTH_SERVICE);
            if (bluetoothManager != null) {
                bluetoothAdapter = bluetoothManager.getAdapter();
            }
        } catch (Exception ignored) {
        }
    }

    private void registerNativeAudioBridge() {
        try {
            if (getBridge() != null && getBridge().getWebView() != null) {
                KorgAndroidAudioBridge bridgeObj = new KorgAndroidAudioBridge();
                getBridge().getWebView().addJavascriptInterface(bridgeObj, "KorgAndroidAudio");
                getBridge().getWebView().addJavascriptInterface(bridgeObj, "AndroidBridge");
            }
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onStart() {
        super.onStart();
        refreshConnectedMidiDevices();
    }

    @Override
    public void onResume() {
        super.onResume();
        try {
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().onResume();
                getBridge().getWebView().resumeTimers();
            }
        } catch (Exception ignored) {
        }
        refreshConnectedMidiDevices();
        applyOrientationImmersiveMode(getResources().getConfiguration());
    }

    @Override
    public void onPause() {
        // Keep WebView timers and WebAudio/MIDI streams active without freezing background playback
        try {
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().resumeTimers();
            }
        } catch (Exception ignored) {
        }
        super.onPause();
    }

    @Override
    public void onDestroy() {
        stopBleScanInternal();
        disconnectBleInternal(false);
        closeAllMidiPorts();
        if (midiManager != null && deviceCallback != null) {
            try {
                midiManager.unregisterDeviceCallback(deviceCallback);
            } catch (Exception ignored) {
            }
        }
        super.onDestroy();
    }

    private void evalJs(final String js) {
        runOnUiThread(() -> {
            try {
                if (getBridge() != null) {
                    WebView webView = getBridge().getWebView();
                    if (webView != null) {
                        webView.evaluateJavascript(js, null);
                    }
                }
            } catch (Exception ignored) {
            }
        });
    }

    // -------------------------------------------------------------------------
    // Native Android BLE MIDI Permissions, Scanning, GATT Connection & TX/RX
    // -------------------------------------------------------------------------

    private boolean hasMinimumBlePermissions() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            boolean scanOk = ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_SCAN)
                    == PackageManager.PERMISSION_GRANTED;
            boolean connOk = ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_CONNECT)
                    == PackageManager.PERMISSION_GRANTED;
            return scanOk && connOk;
        }
        boolean fineOk = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
        boolean coarseOk = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
        return fineOk || coarseOk;
    }

    private boolean hasAllThreeBlePermissions() {
        boolean fineOk = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            boolean scanOk = ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_SCAN)
                    == PackageManager.PERMISSION_GRANTED;
            boolean connOk = ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_CONNECT)
                    == PackageManager.PERMISSION_GRANTED;
            return scanOk && connOk && fineOk;
        }
        return fineOk;
    }

    private boolean hasBlePermissionsInternal() {
        if (!hasMinimumBlePermissions()) {
            return false;
        }
        return bleFineLocationAskedOnce || hasAllThreeBlePermissions();
    }

    private void requestBlePermissionsInternal() {
        if (hasBlePermissionsInternal()) {
            evalJs("if(window.__onNativeBlePermissionsResult){window.__onNativeBlePermissionsResult(true,'granted');}");
            return;
        }

        List<String> perms = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_SCAN)
                    != PackageManager.PERMISSION_GRANTED) {
                perms.add(Manifest.permission.BLUETOOTH_SCAN);
            }
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_CONNECT)
                    != PackageManager.PERMISSION_GRANTED) {
                perms.add(Manifest.permission.BLUETOOTH_CONNECT);
            }
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION)
                    != PackageManager.PERMISSION_GRANTED) {
                perms.add(Manifest.permission.ACCESS_FINE_LOCATION);
            }
        } else {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION)
                    != PackageManager.PERMISSION_GRANTED) {
                perms.add(Manifest.permission.ACCESS_FINE_LOCATION);
            }
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION)
                    != PackageManager.PERMISSION_GRANTED) {
                perms.add(Manifest.permission.ACCESS_COARSE_LOCATION);
            }
        }

        bleFineLocationAskedOnce = true;

        if (perms.isEmpty()) {
            evalJs("if(window.__onNativeBlePermissionsResult){window.__onNativeBlePermissionsResult(true,'granted');}");
            return;
        }

        ActivityCompat.requestPermissions(this, perms.toArray(new String[0]), REQ_BLE_PERMS);
    }

    private boolean hasAudioPermissionInternal() {
        return ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                == PackageManager.PERMISSION_GRANTED;
    }

    private void requestAudioPermissionInternal() {
        if (hasAudioPermissionInternal()) {
            evalJs("if(window.__onNativeAudioPermissionResult){window.__onNativeAudioPermissionResult(true);}");
            return;
        }
        ActivityCompat.requestPermissions(
                this,
                new String[]{Manifest.permission.RECORD_AUDIO},
                REQ_AUDIO_PERMS
        );
    }

    private void handleAudioCapturePermissionRequest(final PermissionRequest request) {
        if (request == null) {
            return;
        }
        if (hasAudioPermissionInternal()) {
            try {
                request.grant(request.getResources());
            } catch (Exception ignored) {
            }
            return;
        }
        PermissionRequest prev = pendingAudioPermissionRequest;
        if (prev != null && prev != request) {
            try {
                prev.deny();
            } catch (Exception ignored) {
            }
        }
        pendingAudioPermissionRequest = request;
        ActivityCompat.requestPermissions(
                this,
                new String[]{Manifest.permission.RECORD_AUDIO},
                REQ_AUDIO_PERMS
        );
    }

    @Override
    public void onRequestPermissionsResult(
            int requestCode,
            @NonNull String[] permissions,
            @NonNull int[] grantResults
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_BLE_PERMS) {
            boolean granted = hasMinimumBlePermissions();
            String status = granted ? "granted" : "denied";
            evalJs("if(window.__onNativeBlePermissionsResult){window.__onNativeBlePermissionsResult("
                    + granted + ",'" + status + "');}");
        } else if (requestCode == REQ_AUDIO_PERMS) {
            boolean granted = hasAudioPermissionInternal();
            PermissionRequest pending = pendingAudioPermissionRequest;
            pendingAudioPermissionRequest = null;
            if (pending != null) {
                runOnUiThread(() -> {
                    try {
                        if (granted) {
                            pending.grant(pending.getResources());
                        } else {
                            pending.deny();
                        }
                    } catch (Exception ignored) {
                    }
                });
            }
            evalJs("if(window.__onNativeAudioPermissionResult){window.__onNativeAudioPermissionResult(" + granted + ");}");
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_ENABLE_BT) {
            initBluetoothAdapter();
            boolean enabled = (resultCode == RESULT_OK)
                    || (bluetoothAdapter != null && bluetoothAdapter.isEnabled());
            evalJs("if(window.__onNativeBleBluetoothEnabled){window.__onNativeBleBluetoothEnabled(" + enabled + ");}");
        }
    }

    @SuppressLint("MissingPermission")
    private final ScanCallback bleScanCallback = new ScanCallback() {
        @Override
        public void onScanResult(int callbackType, ScanResult result) {
            handleScanResult(result);
        }

        @Override
        public void onBatchScanResults(List<ScanResult> results) {
            if (results == null) return;
            for (ScanResult r : results) {
                handleScanResult(r);
            }
        }

        @Override
        public void onScanFailed(int errorCode) {
            isBleScanning = false;
            emitBleScanList();
        }
    };

    @SuppressLint("MissingPermission")
    private void handleScanResult(ScanResult result) {
        if (result == null || result.getDevice() == null) return;
        BluetoothDevice device = result.getDevice();
        String address = device.getAddress();
        if (address == null || address.isEmpty()) return;

        boolean hasMidiUuid = false;
        String advName = null;
        if (result.getScanRecord() != null) {
            advName = result.getScanRecord().getDeviceName();
            List<ParcelUuid> uuids = result.getScanRecord().getServiceUuids();
            if (uuids != null) {
                for (ParcelUuid pu : uuids) {
                    if (pu != null && BLE_MIDI_SERVICE_UUID.equals(pu.getUuid())) {
                        hasMidiUuid = true;
                        break;
                    }
                }
            }
        }

        String devName = null;
        try {
            devName = device.getName();
        } catch (SecurityException ignored) {
        }

        String finalName = (advName != null && !advName.trim().isEmpty())
                ? advName.trim()
                : (devName != null && !devName.trim().isEmpty() ? devName.trim() : "");

        if (finalName.isEmpty() && !hasMidiUuid) {
            return;
        }
        if (finalName.isEmpty()) {
            finalName = "BLE MIDI (" + address + ")";
        }

        boolean bonded = false;
        try {
            bonded = device.getBondState() == BluetoothDevice.BOND_BONDED;
        } catch (SecurityException ignored) {
        }

        discoveredBleDevices.put(
                address,
                new BleDeviceEntry(address, finalName, result.getRssi(), hasMidiUuid, bonded)
        );
        emitBleScanList();
    }

    private String buildDiscoveredDevicesJson() {
        List<BleDeviceEntry> list = new ArrayList<>(discoveredBleDevices.values());
        Collections.sort(list, new Comparator<BleDeviceEntry>() {
            @Override
            public int compare(BleDeviceEntry a, BleDeviceEntry b) {
                if (a.isMidiService != b.isMidiService) {
                    return a.isMidiService ? -1 : 1;
                }
                if (a.bonded != b.bonded) {
                    return a.bonded ? -1 : 1;
                }
                return Integer.compare(b.rssi, a.rssi);
            }
        });

        JSONArray arr = new JSONArray();
        for (BleDeviceEntry item : list) {
            try {
                JSONObject obj = new JSONObject();
                obj.put("id", item.id);
                obj.put("name", item.name);
                obj.put("rssi", item.rssi);
                obj.put("isMidiService", item.isMidiService);
                obj.put("bonded", item.bonded);
                arr.put(obj);
            } catch (Exception ignored) {
            }
        }
        return arr.toString();
    }

    private void emitBleScanList() {
        final String json = buildDiscoveredDevicesJson();
        evalJs("if(window.__onNativeBleScanUpdate){window.__onNativeBleScanUpdate(" + json + ");}");
    }

    @SuppressLint("MissingPermission")
    private boolean startBleScanInternal() {
        initBluetoothAdapter();
        if (bluetoothAdapter == null || !bluetoothAdapter.isEnabled() || !hasMinimumBlePermissions()) {
            return false;
        }

        mainHandler.removeCallbacks(bleStopScanRunnable);
        stopBleScanInternal();
        discoveredBleDevices.clear();

        // Seed bonded LE / Dual Bluetooth devices first
        try {
            Set<BluetoothDevice> bonded = bluetoothAdapter.getBondedDevices();
            if (bonded != null) {
                for (BluetoothDevice d : bonded) {
                    if (d == null) continue;
                    int type = d.getType();
                    if (type == BluetoothDevice.DEVICE_TYPE_LE || type == BluetoothDevice.DEVICE_TYPE_DUAL) {
                        String addr = d.getAddress();
                        String nm = d.getName();
                        if (addr != null && !addr.isEmpty()) {
                            discoveredBleDevices.put(
                                    addr,
                                    new BleDeviceEntry(
                                            addr,
                                            (nm != null && !nm.trim().isEmpty()) ? nm.trim() : ("BLE MIDI (" + addr + ")"),
                                            -55,
                                            false,
                                            true
                                    )
                            );
                        }
                    }
                }
            }
        } catch (SecurityException ignored) {
        }

        bleScanner = bluetoothAdapter.getBluetoothLeScanner();
        if (bleScanner == null) {
            emitBleScanList();
            return !discoveredBleDevices.isEmpty();
        }

        try {
            ScanSettings settings = new ScanSettings.Builder()
                    .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
                    .build();
            bleScanner.startScan(null, settings, bleScanCallback);
            isBleScanning = true;
            emitBleScanList();
            mainHandler.postDelayed(bleStopScanRunnable, 15000);
            return true;
        } catch (SecurityException se) {
            isBleScanning = false;
            emitBleScanList();
            emitBleState(false, "", "SCAN_PERMISSION_REQUIRED");
            return false;
        } catch (Exception e) {
            isBleScanning = false;
            emitBleScanList();
            return false;
        }
    }

    @SuppressLint("MissingPermission")
    private void stopBleScanInternal() {
        mainHandler.removeCallbacks(bleStopScanRunnable);
        if (isBleScanning && bleScanner != null) {
            try {
                bleScanner.stopScan(bleScanCallback);
            } catch (Exception ignored) {
            }
        }
        isBleScanning = false;
    }

    private final BluetoothGattCallback bleGattCallback = new BluetoothGattCallback() {
        @Override
        @SuppressLint("MissingPermission")
        public void onConnectionStateChange(BluetoothGatt gatt, int status, int newState) {
            if (newState == BluetoothProfile.STATE_CONNECTED) {
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                        gatt.requestConnectionPriority(BluetoothGatt.CONNECTION_PRIORITY_HIGH);
                    }
                    gatt.discoverServices();
                } catch (SecurityException | IllegalStateException e) {
                    pendingBleConnectAddress = "";
                    disconnectBleInternal(true);
                }
            } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                boolean wasConnected = bleGattConnected;
                bleGattConnected = false;
                activeBleMidiChar = null;
                bleWriteQueue.clear();
                isBleWriting = false;
                String prevName = connectedBleDeviceName;
                connectedBleDeviceName = "";
                try {
                    gatt.close();
                } catch (Exception ignored) {
                }
                if (activeBleGatt == gatt) {
                    activeBleGatt = null;
                }
                if (!wasConnected
                        && (status == 133 || status != BluetoothGatt.GATT_SUCCESS)
                        && bleConnectRetryCount < 1
                        && !pendingBleConnectAddress.isEmpty()) {
                    bleConnectRetryCount++;
                    final String retryAddress = pendingBleConnectAddress;
                    mainHandler.postDelayed(() -> connectGattInternal(retryAddress), 250);
                    return;
                }
                pendingBleConnectAddress = "";
                emitBleState(false, prevName, status != BluetoothGatt.GATT_SUCCESS ? "GATT_DISCONNECTED_" + status : "");
            }
        }

        @Override
        @SuppressLint("MissingPermission")
        public void onServicesDiscovered(BluetoothGatt gatt, int status) {
            if (status != BluetoothGatt.GATT_SUCCESS) {
                pendingBleConnectAddress = "";
                disconnectBleInternal(false);
                emitBleState(false, "", "SERVICE_DISCOVERY_FAILED");
                return;
            }

            BluetoothGattService midiSvc = gatt.getService(BLE_MIDI_SERVICE_UUID);
            if (midiSvc == null) {
                List<BluetoothGattService> services = gatt.getServices();
                if (services != null) {
                    for (BluetoothGattService s : services) {
                        if (s != null && BLE_MIDI_SERVICE_UUID.equals(s.getUuid())) {
                            midiSvc = s;
                            break;
                        }
                    }
                }
            }
            BluetoothGattCharacteristic midiChar = midiSvc != null ? midiSvc.getCharacteristic(BLE_MIDI_CHAR_UUID) : null;

            if (midiChar == null) {
                pendingBleConnectAddress = "";
                disconnectBleInternal(false);
                emitBleState(false, "", "NO_BLE_MIDI_SERVICE");
                return;
            }

            pendingBleConnectAddress = "";
            bleConnectRetryCount = 0;
            activeBleMidiChar = midiChar;
            bleGattConnected = true;

            String resolvedName = "BLE MIDI";
            try {
                BluetoothDevice dev = gatt.getDevice();
                if (dev != null && dev.getName() != null && !dev.getName().trim().isEmpty()) {
                    resolvedName = dev.getName().trim();
                } else if (dev != null && discoveredBleDevices.containsKey(dev.getAddress())) {
                    resolvedName = discoveredBleDevices.get(dev.getAddress()).name;
                }
            } catch (SecurityException ignored) {
            }
            connectedBleDeviceName = resolvedName;

            // Enable incoming BLE-MIDI notifications
            try {
                int props = midiChar.getProperties();
                if ((props & BluetoothGattCharacteristic.PROPERTY_NOTIFY) != 0) {
                    gatt.setCharacteristicNotification(midiChar, true);
                    BluetoothGattDescriptor cccd = midiChar.getDescriptor(CCCD_UUID);
                    if (cccd != null) {
                        writeCccdCompat(gatt, cccd, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE);
                    }
                }
            } catch (Exception ignored) {
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                try {
                    gatt.requestMtu(185);
                } catch (Exception ignored) {
                }
            }

            emitBleState(true, resolvedName, "");
        }

        @Override
        public void onCharacteristicWrite(BluetoothGatt gatt, BluetoothGattCharacteristic characteristic, int status) {
            isBleWriting = false;
            flushNextBlePacket();
        }

        @Override
        @SuppressWarnings("deprecation")
        public void onCharacteristicChanged(BluetoothGatt gatt, BluetoothGattCharacteristic characteristic) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU && characteristic != null) {
                byte[] val = characteristic.getValue();
                handleIncomingBleMidiPacket(val);
            }
        }

        @Override
        public void onCharacteristicChanged(
                @NonNull BluetoothGatt gatt,
                @NonNull BluetoothGattCharacteristic characteristic,
                @NonNull byte[] value
        ) {
            handleIncomingBleMidiPacket(value);
        }
    };

    @SuppressLint("MissingPermission")
    @SuppressWarnings("deprecation")
    private void writeCccdCompat(BluetoothGatt gatt, BluetoothGattDescriptor cccd, byte[] value) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            gatt.writeDescriptor(cccd, value);
        } else {
            cccd.setValue(value);
            gatt.writeDescriptor(cccd);
        }
    }

    private void handleIncomingBleMidiPacket(byte[] pkt) {
        if (pkt == null || pkt.length < 3) return;
        JSONArray arr = new JSONArray();
        // BLE-MIDI 1.0 packet: [header >=0x80, tsLow >=0x80, ...midiBytes]
        for (int i = 2; i < pkt.length; i++) {
            int b = pkt[i] & 0xFF;
            if ((b & 0x80) != 0) {
                // Skip interleaved BLE-MIDI timestampLow bytes that immediately precede a status byte
                if (i + 1 < pkt.length && (pkt[i + 1] & 0x80) != 0 && b != 0xF7) {
                    continue;
                }
            }
            if (b == 0xF8 || b == 0xFE) {
                continue;
            }
            arr.put(b);
        }
        if (arr.length() == 0) return;
        final String js = "if(window.__onNativeMidiIn){window.__onNativeMidiIn(" + arr.toString() + ");}";
        evalJs(js);
    }

    private void emitBleState(boolean connected, String deviceName, String error) {
        String safeName = JSONObject.quote(deviceName != null ? deviceName : "");
        String safeErr = JSONObject.quote(error != null ? error : "");
        evalJs("if(window.__onNativeBleStateChanged){window.__onNativeBleStateChanged("
                + connected + "," + safeName + "," + safeErr + ");}");
    }

    @SuppressLint("MissingPermission")
    private boolean connectBleDeviceInternal(String address) {
        initBluetoothAdapter();
        if (bluetoothAdapter == null || address == null || address.trim().isEmpty() || !hasMinimumBlePermissions()) {
            return false;
        }
        stopBleScanInternal();
        disconnectBleInternal(false);

        pendingBleConnectAddress = address.trim();
        bleConnectRetryCount = 0;

        mainHandler.postDelayed(() -> {
            if (!pendingBleConnectAddress.isEmpty()) {
                connectGattInternal(pendingBleConnectAddress);
            }
        }, 180);
        return true;
    }

    @SuppressLint("MissingPermission")
    private void connectGattInternal(String address) {
        initBluetoothAdapter();
        if (bluetoothAdapter == null || address == null || address.trim().isEmpty() || !hasMinimumBlePermissions()) {
            emitBleState(false, "", "BLUETOOTH_OR_PERMISSION_UNAVAILABLE");
            return;
        }
        try {
            BluetoothDevice device = bluetoothAdapter.getRemoteDevice(address.trim());
            if (device == null) {
                pendingBleConnectAddress = "";
                emitBleState(false, "", "DEVICE_NOT_FOUND");
                return;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                activeBleGatt = device.connectGatt(this, false, bleGattCallback, BluetoothDevice.TRANSPORT_LE);
            } else {
                activeBleGatt = device.connectGatt(this, false, bleGattCallback);
            }
            if (activeBleGatt == null) {
                pendingBleConnectAddress = "";
                emitBleState(false, "", "CONNECT_GATT_NULL");
            }
        } catch (Exception e) {
            pendingBleConnectAddress = "";
            emitBleState(false, "", e.getMessage() != null ? e.getMessage() : "CONNECT_ERROR");
        }
    }

    @SuppressLint("MissingPermission")
    private void disconnectBleInternal(boolean notifyJs) {
        if (notifyJs) {
            pendingBleConnectAddress = "";
            bleConnectRetryCount = 0;
        }
        bleGattConnected = false;
        activeBleMidiChar = null;
        bleWriteQueue.clear();
        isBleWriting = false;
        String prevName = connectedBleDeviceName;
        connectedBleDeviceName = "";
        if (activeBleGatt != null) {
            try {
                activeBleGatt.disconnect();
            } catch (Exception ignored) {
            }
            try {
                activeBleGatt.close();
            } catch (Exception ignored) {
            }
            activeBleGatt = null;
        }
        if (notifyJs) {
            emitBleState(false, prevName, "disconnected");
        }
    }

    private void enqueueBlePacket(byte[] packet) {
        if (!bleGattConnected || activeBleGatt == null || activeBleMidiChar == null || packet == null || packet.length == 0) {
            return;
        }
        while (bleWriteQueue.size() >= 48) {
            bleWriteQueue.poll();
        }
        bleWriteQueue.offer(packet);
        if (!isBleWriting) {
            flushNextBlePacket();
        }
    }

    @SuppressLint("MissingPermission")
    @SuppressWarnings("deprecation")
    private synchronized void flushNextBlePacket() {
        if (isBleWriting || !bleGattConnected || activeBleGatt == null || activeBleMidiChar == null) {
            return;
        }
        byte[] next = bleWriteQueue.poll();
        if (next == null) {
            return;
        }
        isBleWriting = true;
        try {
            int props = activeBleMidiChar.getProperties();
            int writeType = (props & BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE) != 0
                    ? BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE
                    : BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                int res = activeBleGatt.writeCharacteristic(activeBleMidiChar, next, writeType);
                if (res != BluetoothGatt.GATT_SUCCESS) {
                    isBleWriting = false;
                }
            } else {
                activeBleMidiChar.setWriteType(writeType);
                activeBleMidiChar.setValue(next);
                boolean ok = activeBleGatt.writeCharacteristic(activeBleMidiChar);
                if (!ok) {
                    isBleWriting = false;
                }
            }
        } catch (Exception e) {
            isBleWriting = false;
        }
    }

    // -------------------------------------------------------------------------
    // Native USB MIDI IN Bridge
    // -------------------------------------------------------------------------

    private void initNativeUsbMidiIn() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            return;
        }
        if (!getPackageManager().hasSystemFeature(PackageManager.FEATURE_MIDI)) {
            return;
        }
        midiManager = (MidiManager) getSystemService(Context.MIDI_SERVICE);
        if (midiManager == null) {
            return;
        }

        deviceCallback = new MidiManager.DeviceCallback() {
            @Override
            public void onDeviceAdded(MidiDeviceInfo device) {
                openMidiInputSourceDevice(device);
            }

            @Override
            public void onDeviceRemoved(MidiDeviceInfo device) {
                if (device != null) {
                    closeMidiDeviceById(device.getId());
                }
            }
        };

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                midiManager.registerDeviceCallback(
                        MidiManager.TRANSPORT_MIDI_BYTE_STREAM,
                        command -> mainHandler.post(command),
                        deviceCallback
                );
            } else {
                registerLegacyDeviceCallback();
            }
        } catch (Exception e) {
            registerLegacyDeviceCallback();
        }
        refreshConnectedMidiDevices();
    }

    @SuppressWarnings("deprecation")
    private void registerLegacyDeviceCallback() {
        if (midiManager == null || deviceCallback == null) return;
        try {
            midiManager.registerDeviceCallback(deviceCallback, mainHandler);
        } catch (Exception ignored) {
        }
    }

    private void refreshConnectedMidiDevices() {
        if (midiManager == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            return;
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                Set<MidiDeviceInfo> byteStreamDevices =
                        midiManager.getDevicesForTransport(MidiManager.TRANSPORT_MIDI_BYTE_STREAM);
                if (byteStreamDevices != null) {
                    for (MidiDeviceInfo info : byteStreamDevices) {
                        openMidiInputSourceDevice(info);
                    }
                }
            } else {
                refreshLegacyDevices();
            }
        } catch (Exception e) {
            refreshLegacyDevices();
        }
    }

    @SuppressWarnings("deprecation")
    private void refreshLegacyDevices() {
        if (midiManager == null) return;
        try {
            MidiDeviceInfo[] infos = midiManager.getDevices();
            if (infos != null) {
                for (MidiDeviceInfo info : infos) {
                    openMidiInputSourceDevice(info);
                }
            }
        } catch (Exception ignored) {
        }
    }

    private void openMidiInputSourceDevice(final MidiDeviceInfo info) {
        if (midiManager == null || info == null) {
            return;
        }
        if (info.getOutputPortCount() <= 0) {
            return;
        }
        final int deviceId = info.getId();
        if (openedDevices.containsKey(deviceId) || !pendingDeviceIds.add(deviceId)) {
            return;
        }

        midiManager.openDevice(info, new MidiManager.OnDeviceOpenedListener() {
            @Override
            public void onDeviceOpened(MidiDevice device) {
                pendingDeviceIds.remove(deviceId);
                if (device == null) {
                    return;
                }
                MidiDeviceInfo openedInfo = device.getInfo() != null ? device.getInfo() : info;
                int count = openedInfo.getOutputPortCount();
                if (count <= 0) {
                    try {
                        device.close();
                    } catch (IOException ignored) {
                    }
                    return;
                }

                openedDevices.put(deviceId, device);
                for (int i = 0; i < count; i++) {
                    final int portKey = (deviceId * 100) + i;
                    if (openedOutputPorts.containsKey(portKey)) {
                        continue;
                    }
                    MidiOutputPort outputPort = device.openOutputPort(i);
                    if (outputPort != null) {
                        UsbMidiInReceiver receiver = new UsbMidiInReceiver();
                        outputPort.connect(receiver);
                        openedOutputPorts.put(portKey, outputPort);
                        openedReceivers.put(portKey, receiver);
                    }
                }
            }
        }, mainHandler);
    }

    private void closeMidiDeviceById(int deviceId) {
        pendingDeviceIds.remove(deviceId);
        for (Integer portKey : openedOutputPorts.keySet()) {
            if (portKey / 100 == deviceId) {
                MidiOutputPort port = openedOutputPorts.remove(portKey);
                MidiReceiver receiver = openedReceivers.remove(portKey);
                if (port != null) {
                    try {
                        if (receiver != null) {
                            port.disconnect(receiver);
                        }
                    } catch (Exception ignored) {
                    }
                    try {
                        port.close();
                    } catch (IOException ignored) {
                    }
                }
            }
        }
        MidiDevice dev = openedDevices.remove(deviceId);
        if (dev != null) {
            try {
                dev.close();
            } catch (IOException ignored) {
            }
        }
    }

    private void closeAllMidiPorts() {
        pendingDeviceIds.clear();
        for (Map.Entry<Integer, MidiOutputPort> entry : openedOutputPorts.entrySet()) {
            MidiOutputPort port = entry.getValue();
            MidiReceiver receiver = openedReceivers.get(entry.getKey());
            if (port != null) {
                try {
                    if (receiver != null) {
                        port.disconnect(receiver);
                    }
                } catch (Exception ignored) {
                }
                try {
                    port.close();
                } catch (IOException ignored) {
                }
            }
        }
        openedOutputPorts.clear();
        openedReceivers.clear();

        for (MidiDevice dev : openedDevices.values()) {
            if (dev != null) {
                try {
                    dev.close();
                } catch (IOException ignored) {
                }
            }
        }
        openedDevices.clear();
    }

    private class UsbMidiInReceiver extends MidiReceiver {
        @Override
        public void onSend(byte[] msg, int offset, int count, long timestamp) throws IOException {
            if (msg == null || count <= 0 || offset < 0 || offset + count > msg.length) {
                return;
            }

            byte[] rawBytes = Arrays.copyOfRange(msg, offset, offset + count);
            JSONArray arr = new JSONArray();
            for (byte raw : rawBytes) {
                int b = raw & 0xFF;
                if (b == 0xF8 || b == 0xFE) {
                    continue;
                }
                arr.put(b);
            }

            if (arr.length() == 0) {
                return;
            }

            final String jsonArray = arr.toString();
            final String js = "if(window.__onNativeMidiIn){window.__onNativeMidiIn(" + jsonArray + ");}";
            evalJs(js);
        }
    }

    private static byte[] decodeBase64Audio(String base64Data) {
        if (base64Data == null || base64Data.isEmpty()) {
            return new byte[0];
        }
        int commaIdx = base64Data.indexOf(',');
        String clean = (commaIdx >= 0 && commaIdx < 64) ? base64Data.substring(commaIdx + 1) : base64Data;
        return Base64.decode(clean, Base64.DEFAULT);
    }

    private static String sanitizeFilename(String filename) {
        String name = (filename == null || filename.trim().isEmpty())
                ? ("Korg_Karaoke_" + System.currentTimeMillis() + ".m4a")
                : filename.trim();
        return name.replaceAll("[\\\\/:*?\"<>|]", "_");
    }

    public class KorgAndroidAudioBridge {
        @JavascriptInterface
        public boolean isAvailable() {
            return true;
        }

        @JavascriptInterface
        public void refreshMidiIn() {
            mainHandler.post(() -> refreshConnectedMidiDevices());
        }

        @JavascriptInterface
        public boolean hasBlePermissions() {
            return hasBlePermissionsInternal();
        }

        @JavascriptInterface
        public void requestBlePermissions() {
            mainHandler.post(() -> requestBlePermissionsInternal());
        }

        @JavascriptInterface
        public boolean hasAudioPermission() {
            return hasAudioPermissionInternal();
        }

        @JavascriptInterface
        public void requestAudioPermission() {
            mainHandler.post(() -> requestAudioPermissionInternal());
        }

        @JavascriptInterface
        public boolean isBluetoothEnabled() {
            initBluetoothAdapter();
            return bluetoothAdapter != null && bluetoothAdapter.isEnabled();
        }

        @JavascriptInterface
        @SuppressLint("MissingPermission")
        public boolean promptEnableBluetooth() {
            initBluetoothAdapter();
            if (bluetoothAdapter == null || bluetoothAdapter.isEnabled()) {
                return false;
            }
            mainHandler.post(() -> {
                try {
                    Intent enableIntent = new Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE);
                    startActivityForResult(enableIntent, REQ_ENABLE_BT);
                } catch (Exception ignored) {
                }
            });
            return true;
        }

        @JavascriptInterface
        public boolean startBleScan() {
            mainHandler.post(() -> startBleScanInternal());
            return true;
        }

        @JavascriptInterface
        public void stopBleScan() {
            mainHandler.post(() -> stopBleScanInternal());
        }

        @JavascriptInterface
        public String getDiscoveredBleDevices() {
            return buildDiscoveredDevicesJson();
        }

        @JavascriptInterface
        public boolean connectBleDevice(String address) {
            mainHandler.post(() -> connectBleDeviceInternal(address));
            return true;
        }

        @JavascriptInterface
        public void disconnectBleDevice() {
            mainHandler.post(() -> disconnectBleInternal(true));
        }

        @JavascriptInterface
        public boolean isBleConnected() {
            return bleGattConnected;
        }

        @JavascriptInterface
        public String getConnectedBleDeviceName() {
            return connectedBleDeviceName != null ? connectedBleDeviceName : "";
        }

        @JavascriptInterface
        public boolean sendBleMidiPacket(String base64Packet) {
            if (!bleGattConnected || base64Packet == null || base64Packet.isEmpty()) {
                return false;
            }
            try {
                byte[] pkt = Base64.decode(base64Packet, Base64.NO_WRAP);
                enqueueBlePacket(pkt);
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public String saveAudioToDownloads(String base64Data, String filename, String mimeType) {
            JSONObject res = new JSONObject();
            try {
                byte[] audioBytes = decodeBase64Audio(base64Data);
                if (audioBytes.length == 0) {
                    res.put("ok", false);
                    res.put("error", "Empty audio payload");
                    return res.toString();
                }

                String safeName = sanitizeFilename(filename);
                String safeMime = (mimeType == null || mimeType.trim().isEmpty()) ? "audio/mp4" : mimeType.trim();

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentResolver resolver = getContentResolver();
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                    values.put(MediaStore.Downloads.MIME_TYPE, safeMime);
                    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/KorgKaraoke");
                    values.put(MediaStore.Downloads.IS_PENDING, 1);

                    Uri itemUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    String folderLabel = "Downloads/KorgKaraoke";

                    if (itemUri == null) {
                        ContentValues musicValues = new ContentValues();
                        musicValues.put(MediaStore.Audio.Media.DISPLAY_NAME, safeName);
                        musicValues.put(MediaStore.Audio.Media.MIME_TYPE, safeMime);
                        musicValues.put(MediaStore.Audio.Media.RELATIVE_PATH, Environment.DIRECTORY_MUSIC + "/KorgKaraoke");
                        musicValues.put(MediaStore.Audio.Media.IS_PENDING, 1);
                        itemUri = resolver.insert(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, musicValues);
                        folderLabel = "Music/KorgKaraoke";
                    }

                    if (itemUri == null) {
                        res.put("ok", false);
                        res.put("error", "Could not create MediaStore entry");
                        return res.toString();
                    }

                    try (OutputStream out = resolver.openOutputStream(itemUri)) {
                        if (out == null) {
                            throw new IOException("Null output stream");
                        }
                        out.write(audioBytes);
                        out.flush();
                    }

                    ContentValues clearPending = new ContentValues();
                    clearPending.put(MediaStore.MediaColumns.IS_PENDING, 0);
                    resolver.update(itemUri, clearPending, null, null);

                    res.put("ok", true);
                    res.put("folder", folderLabel);
                    res.put("filename", safeName);
                    res.put("uri", itemUri.toString());
                    return res.toString();
                } else {
                    File publicDir = new File(
                            Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
                            "KorgKaraoke"
                    );
                    if (!publicDir.exists() && !publicDir.mkdirs()) {
                        File fallbackDir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                        publicDir = new File(fallbackDir != null ? fallbackDir : getFilesDir(), "KorgKaraoke");
                        publicDir.mkdirs();
                    }
                    File outFile = new File(publicDir, safeName);
                    try (FileOutputStream fos = new FileOutputStream(outFile)) {
                        fos.write(audioBytes);
                        fos.flush();
                    }
                    MediaScannerConnection.scanFile(
                            MainActivity.this,
                            new String[]{outFile.getAbsolutePath()},
                            new String[]{safeMime},
                            null
                    );

                    res.put("ok", true);
                    res.put("folder", "Downloads/KorgKaraoke");
                    res.put("filename", safeName);
                    res.put("path", outFile.getAbsolutePath());
                    return res.toString();
                }
            } catch (Throwable t) {
                try {
                    res.put("ok", false);
                    res.put("error", t.getMessage() != null ? t.getMessage() : "Save failed");
                } catch (Exception ignored) {
                }
                return res.toString();
            }
        }

        @JavascriptInterface
        public String shareAudioFile(String base64Data, String filename, String mimeType) {
            JSONObject res = new JSONObject();
            try {
                byte[] audioBytes = decodeBase64Audio(base64Data);
                if (audioBytes.length == 0) {
                    res.put("ok", false);
                    res.put("error", "Empty audio payload");
                    return res.toString();
                }

                String safeName = sanitizeFilename(filename);
                String safeMime = (mimeType == null || mimeType.trim().isEmpty()) ? "audio/*" : mimeType.trim();

                File shareDir = new File(getCacheDir(), "shared_audio");
                if (!shareDir.exists()) {
                    shareDir.mkdirs();
                }
                File outFile = new File(shareDir, safeName);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    fos.write(audioBytes);
                    fos.flush();
                }

                final Uri contentUri = FileProvider.getUriForFile(
                        MainActivity.this,
                        getPackageName() + ".fileprovider",
                        outFile
                );

                mainHandler.post(() -> {
                    try {
                        Intent shareIntent = new Intent(Intent.ACTION_SEND);
                        shareIntent.setType(safeMime);
                        shareIntent.putExtra(Intent.EXTRA_STREAM, contentUri);
                        shareIntent.putExtra(Intent.EXTRA_SUBJECT, safeName);
                        shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        Intent chooser = Intent.createChooser(shareIntent, safeName);
                        chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(chooser);
                    } catch (Exception ignored) {
                    }
                });

                res.put("ok", true);
                res.put("filename", safeName);
                return res.toString();
            } catch (Throwable t) {
                try {
                    res.put("ok", false);
                    res.put("error", t.getMessage() != null ? t.getMessage() : "Share failed");
                } catch (Exception ignored) {
                }
                return res.toString();
            }
        }
    }
}
