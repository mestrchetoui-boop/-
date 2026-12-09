import UIKit
import Foundation
import CoreMIDI
import CoreBluetooth
import WebKit
import Capacitor
#if canImport(CoreAudioKit)
import CoreAudioKit
#endif

// MARK: - AppDelegate (Standard Capacitor 6 Entry Point)

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        return true
    }

    func applicationWillResignActive(_ application: UIApplication) {
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
    }

    func applicationWillTerminate(_ application: UIApplication) {
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }
}

// MARK: - AppBridgeViewController (Registers NativeMidiPlugin Directly on Capacitor 6 Bridge)

@objc(AppBridgeViewController)
open class AppBridgeViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(NativeMidiPlugin())
    }
}

// MARK: - NativeMidiPlugin (Embedded CoreMIDI & CoreAudioKit Bridge for iOS .ipa)

@objc(NativeMidiPlugin)
public class NativeMidiPlugin: CAPPlugin, CAPBridgedPlugin, WKScriptMessageHandler {

    public let identifier = "NativeMidiPlugin"
    public let jsName = "NativeMidi"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getDevices", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "listDevices", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sendRaw", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sendCommand", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sendMidi", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openBluetoothMidiDialog", returnType: CAPPluginReturnPromise)
    ]

    private var midiClient: MIDIClientRef = 0
    private var inputPort: MIDIPortRef = 0
    private var outputPort: MIDIPortRef = 0
    private var isMidiSetup = false
    private weak var observedWebView: WKWebView?

    override public func load() {
        super.load()
        setupCoreMidi()
        attachScriptMessageHandler()
    }

    private func attachScriptMessageHandler() {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            guard let webView = self.bridge?.webView else { return }
            self.observedWebView = webView

            let ucc = webView.configuration.userContentController
            ucc.removeScriptMessageHandler(forName: "nativeMidi")
            ucc.add(self, name: "nativeMidi")
            ucc.removeScriptMessageHandler(forName: "coreMidi")
            ucc.add(self, name: "coreMidi")
        }
    }

    private func setupCoreMidi() {
        guard !isMidiSetup else { return }

        var status = MIDIClientCreateWithBlock("MaqamStageProMidiClient" as CFString, &midiClient) { [weak self] notifyRef in
            self?.handleMidiNotification(notifyRef)
        }

        guard status == noErr else {
            print("[NativeMIDI] Failed to create MIDIClient: \(status)")
            return
        }

        status = MIDIOutputPortCreate(midiClient, "MaqamStageProOut" as CFString, &outputPort)
        if status != noErr {
            print("[NativeMIDI] Failed to create OutputPort: \(status)")
        }

        status = MIDIInputPortCreateWithBlock(midiClient, "MaqamStageProIn" as CFString, &inputPort) { [weak self] pktList, _ in
            self?.handleIncomingPacketList(pktList)
        }

        if status != noErr {
            print("[NativeMIDI] Failed to create InputPort: \(status)")
        } else {
            connectAllSources(shouldNotify: true)
        }

        isMidiSetup = true
    }

    private func connectAllSources(shouldNotify: Bool = true) {
        if inputPort != 0 {
            let sourceCount = MIDIGetNumberOfSources()
            for i in 0..<sourceCount {
                let src = MIDIGetSource(i)
                if !isObjectOffline(src) {
                    MIDIPortConnectSource(inputPort, src, nil)
                }
            }
        }
        if shouldNotify {
            notifyDeviceList()
        }
    }

    private func handleMidiNotification(_ notifyRef: UnsafePointer<MIDINotification>) {
        let msgId = notifyRef.pointee.messageID
        switch msgId {
        case .msgSetupChanged, .msgObjectAdded, .msgObjectRemoved, .msgPropertyChanged:
            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                self?.connectAllSources(shouldNotify: true)
            }
        default:
            break
        }
    }

    private func handleIncomingPacketList(_ pktList: UnsafePointer<MIDIPacketList>) {
        let numPackets = pktList.pointee.numPackets
        guard numPackets > 0, let packetOffset = MemoryLayout<MIDIPacketList>.offset(of: \MIDIPacketList.packet) else {
            return
        }

        var currentPtr = UnsafeMutablePointer<MIDIPacket>(
            mutating: UnsafeRawPointer(pktList)
                .advanced(by: packetOffset)
                .assumingMemoryBound(to: MIDIPacket.self)
        )

        for _ in 0..<numPackets {
            let len = Int(currentPtr.pointee.length)
            if len > 0 {
                var bytes = [UInt8]()
                bytes.reserveCapacity(len)
                withUnsafePointer(to: &currentPtr.pointee.data) { ptr in
                    let rawPtr = UnsafeRawPointer(ptr).assumingMemoryBound(to: UInt8.self)
                    for k in 0..<len {
                        bytes.append(rawPtr[k])
                    }
                }
                if !bytes.isEmpty {
                    dispatchBytesToJavaScript(bytes)
                }
            }
            currentPtr = MIDIPacketNext(currentPtr)
        }
    }

    private func dispatchBytesToJavaScript(_ bytes: [UInt8]) {
        let jsonArray = "[" + bytes.map { String($0) }.joined(separator: ",") + "]"

        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }

            self.notifyListeners("midiReceive", data: [
                "bytes": bytes.map { Int($0) },
                "command": bytes.map { Int($0) }
            ])
            self.notifyListeners("commandReceive", data: [
                "command": bytes.map { Int($0) },
                "bytes": bytes.map { Int($0) }
            ])

            guard let webView = self.bridge?.webView ?? self.observedWebView else { return }
            let js = """
            (function() {
                var b = \(jsonArray);
                if (typeof window.__onNativeMidiIn === 'function') {
                    window.__onNativeMidiIn(b);
                }
                if (typeof window.__onCoreMidiIn === 'function') {
                    window.__onCoreMidiIn(b);
                }
                window.dispatchEvent(new CustomEvent('nativemidi-in', { detail: b }));
                window.dispatchEvent(new CustomEvent('coremidi-in', { detail: b }));
            })();
            """
            webView.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    // MARK: - Hardware Device & Endpoint Name Resolution (MIDIGetDevice / MIDIGetSource / MIDIGetDestination)

    private func isObjectOffline(_ obj: MIDIObjectRef) -> Bool {
        guard obj != 0 else { return true }
        var offline: Int32 = 0
        let status = MIDIObjectGetIntegerProperty(obj, kMIDIPropertyOffline, &offline)
        if status == noErr {
            return offline != 0
        }
        return false
    }

    private func getStringProperty(_ obj: MIDIObjectRef, key: CFString) -> String? {
        guard obj != 0 else { return nil }
        var unmanagedVal: Unmanaged<CFString>?
        let status = MIDIObjectGetStringProperty(obj, key, &unmanagedVal)
        if status == noErr, let cfStr = unmanagedVal?.takeRetainedValue() {
            let trimmed = (cfStr as String).trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty {
                return trimmed
            }
        }
        return nil
    }

    private func resolveDeviceDisplayName(_ device: MIDIDeviceRef) -> String? {
        guard device != 0 else { return nil }
        let display = getStringProperty(device, key: kMIDIPropertyDisplayName)
        let name = getStringProperty(device, key: kMIDIPropertyName)
        let model = getStringProperty(device, key: kMIDIPropertyModel)
        let mfg = getStringProperty(device, key: kMIDIPropertyManufacturer)

        var base = display ?? name ?? model
        if let b = base, let mdl = model, !b.localizedCaseInsensitiveContains(mdl) {
            base = "\(b) \(mdl)"
        }
        if let b = base, let mf = mfg, !b.localizedCaseInsensitiveContains(mf), !mf.isEmpty {
            return "\(mf) \(b)"
        }
        return base
    }

    private func resolveEndpointHardwareInfo(_ endpoint: MIDIEndpointRef, fallback: String) -> (name: String, manufacturer: String) {
        let epDisplay = getStringProperty(endpoint, key: kMIDIPropertyDisplayName)
        let epName = getStringProperty(endpoint, key: kMIDIPropertyName)
        var entity: MIDIEntityRef = 0
        var device: MIDIDeviceRef = 0

        if MIDIEndpointGetEntity(endpoint, &entity) == noErr, entity != 0 {
            MIDIEntityGetDevice(entity, &device)
        }

        let devName = device != 0 ? resolveDeviceDisplayName(device) : nil
        let entityName = entity != 0 ? (getStringProperty(entity, key: kMIDIPropertyDisplayName) ?? getStringProperty(entity, key: kMIDIPropertyName)) : nil
        let mfg = getStringProperty(endpoint, key: kMIDIPropertyManufacturer)
            ?? (device != 0 ? getStringProperty(device, key: kMIDIPropertyManufacturer) : nil)
            ?? "CoreMIDI"

        let chosenEndpoint = epDisplay ?? epName
        if let dev = devName, !dev.isEmpty {
            if let ep = chosenEndpoint, !ep.isEmpty, !ep.localizedCaseInsensitiveContains(dev) {
                let lowerEp = ep.lowercased()
                if lowerEp == "midi" || lowerEp == "port 1" || lowerEp == "port" || lowerEp == "midi in" || lowerEp == "midi out" {
                    return (dev, mfg)
                }
                if dev.localizedCaseInsensitiveContains(ep) {
                    return (dev, mfg)
                }
                return ("\(dev) — \(ep)", mfg)
            }
            return (dev, mfg)
        }

        return (chosenEndpoint ?? entityName ?? fallback, mfg)
    }

    private func getObjectUniqueId(_ obj: MIDIObjectRef, fallbackIndex: Int) -> Int32 {
        var uniqueId: Int32 = 0
        let status = MIDIObjectGetIntegerProperty(obj, kMIDIPropertyUniqueID, &uniqueId)
        if status == noErr && uniqueId != 0 {
            return uniqueId
        }
        return Int32(fallbackIndex + 1)
    }

    private func buildDevicePayload() -> [String: Any] {
        var names: [String] = []
        var inputs: [[String: Any]] = []
        var outputs: [[String: Any]] = []

        // 1. Inspect Physical / Virtual MIDI Devices via MIDIGetDevice
        let devCount = MIDIGetNumberOfDevices()
        for i in 0..<devCount {
            let dev = MIDIGetDevice(i)
            if isObjectOffline(dev) { continue }
            if let devTitle = resolveDeviceDisplayName(dev), !names.contains(devTitle) {
                names.append(devTitle)
            }
        }

        // 2. Inspect Active MIDI Sources via MIDIGetSource
        let srcCount = MIDIGetNumberOfSources()
        for i in 0..<srcCount {
            let endpoint = MIDIGetSource(i)
            if isObjectOffline(endpoint) { continue }
            let info = resolveEndpointHardwareInfo(endpoint, fallback: "CoreMIDI Input \(i + 1)")
            let uid = getObjectUniqueId(endpoint, fallbackIndex: i)
            inputs.append([
                "id": "ios_in_\(uid)_\(i)",
                "name": info.name,
                "manufacturer": info.manufacturer,
                "state": "connected"
            ])
            if !names.contains(info.name) {
                names.append(info.name)
            }
        }

        // 3. Inspect Active MIDI Destinations via MIDIGetDestination
        let dstCount = MIDIGetNumberOfDestinations()
        for i in 0..<dstCount {
            let endpoint = MIDIGetDestination(i)
            if isObjectOffline(endpoint) { continue }
            let info = resolveEndpointHardwareInfo(endpoint, fallback: "CoreMIDI Output \(i + 1)")
            let uid = getObjectUniqueId(endpoint, fallbackIndex: i)
            outputs.append([
                "id": "ios_out_\(uid)_\(i)",
                "name": info.name,
                "manufacturer": info.manufacturer,
                "state": "connected"
            ])
            if !names.contains(info.name) {
                names.append(info.name)
            }
        }

        return [
            "devices": names,
            "inputs": inputs,
            "outputs": outputs
        ]
    }

    private func notifyDeviceList() {
        let payload = buildDevicePayload()
        DispatchQueue.main.async { [weak self] in
            self?.notifyListeners("deviceChange", data: payload)
        }
    }

    public func sendMidiBytes(_ bytes: [UInt8]) {
        guard !bytes.isEmpty else { return }
        setupCoreMidi()
        guard outputPort != 0 else { return }
        let destCount = MIDIGetNumberOfDestinations()
        guard destCount > 0 else { return }

        let packetBufferSize = 1024 + bytes.count * 2
        let buffer = UnsafeMutablePointer<UInt8>.allocate(capacity: packetBufferSize)
        defer { buffer.deallocate() }

        let packetList = buffer.withMemoryRebound(to: MIDIPacketList.self, capacity: 1) { $0 }
        var curPacket = MIDIPacketListInit(packetList)
        curPacket = MIDIPacketListAdd(packetList, packetBufferSize, curPacket, 0, bytes.count, bytes)

        for i in 0..<destCount {
            let dest = MIDIGetDestination(i)
            if !isObjectOffline(dest) {
                MIDISend(outputPort, dest, packetList)
            }
        }
    }

    // MARK: - Capacitor Plugin Methods

    @objc public func getDevices(_ call: CAPPluginCall) {
        setupCoreMidi()
        connectAllSources(shouldNotify: false)
        call.resolve(buildDevicePayload())
    }

    @objc public func listDevices(_ call: CAPPluginCall) {
        getDevices(call)
    }

    @objc public func sendRaw(_ call: CAPPluginCall) {
        if let raw = call.getArray("bytes", Int.self) ?? call.getArray("data", Int.self) ?? call.getArray("command", Int.self) {
            let bytes = raw.map { UInt8($0 & 0xFF) }
            sendMidiBytes(bytes)
            call.resolve(["status": "sent", "count": bytes.count])
            return
        }
        call.reject("Missing bytes, data or command array")
    }

    @objc public func sendCommand(_ call: CAPPluginCall) {
        sendRaw(call)
    }

    @objc public func sendMidi(_ call: CAPPluginCall) {
        sendRaw(call)
    }

    @objc public func openBluetoothMidiDialog(_ call: CAPPluginCall) {
        setupCoreMidi()
        #if canImport(CoreAudioKit)
        DispatchQueue.main.async { [weak self] in
            guard let self = self else {
                call.reject("Plugin deallocated")
                return
            }
            guard let rootVc = self.bridge?.viewController else {
                call.reject("Unable to locate root viewController")
                return
            }

            let btVc = CABTMIDICentralViewController()
            let nav = UINavigationController(rootViewController: btVc)
            nav.modalPresentationStyle = .formSheet
            let doneBtn = UIBarButtonItem(barButtonSystemItem: .done, target: self, action: #selector(self.dismissBtDialog(_:)))
            btVc.navigationItem.rightBarButtonItem = doneBtn
            btVc.title = "Bluetooth MIDI"

            rootVc.present(nav, animated: true) {
                call.resolve(["status": "opened"])
            }
        }
        #else
        call.reject("CoreAudioKit not supported on this platform")
        #endif
    }

    #if canImport(CoreAudioKit)
    @objc private func dismissBtDialog(_ sender: Any) {
        bridge?.viewController?.dismiss(animated: true) { [weak self] in
            self?.connectAllSources(shouldNotify: true)
        }
    }
    #endif

    // MARK: - WKScriptMessageHandler (Fast Path WebKit Message Handler)

    public func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "nativeMidi" || message.name == "coreMidi" else { return }

        if let dict = message.body as? [String: Any] {
            if let arr = (dict["bytes"] as? [Int]) ?? (dict["command"] as? [Int]) ?? (dict["data"] as? [Int]) {
                sendMidiBytes(arr.map { UInt8($0 & 0xFF) })
                return
            }
        } else if let arr = message.body as? [Int] {
            sendMidiBytes(arr.map { UInt8($0 & 0xFF) })
        }
    }
}
