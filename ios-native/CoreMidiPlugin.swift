import Foundation
import CoreMIDI
import CoreBluetooth
import WebKit
import Capacitor
#if canImport(CoreAudioKit)
import CoreAudioKit
#endif

/**
 * CoreMidiPlugin
 * High-performance Native CoreMIDI & Bluetooth MIDI Bridge for iOS.
 * Connects directly to CoreMIDI hardware (USB-C / Lightning adapters, keyboards, synth arrangers)
 * and Apple CoreBluetooth MIDI peripherals with zero npm dependency and zero latency.
 */
@objc(CoreMidiPlugin)
public class CoreMidiPlugin: CAPPlugin, CAPBridgedPlugin, WKScriptMessageHandler {
    public let identifier = "CoreMidiPlugin"
    public let jsName = "CoreMidiPlugin"
    public let pluginMethods: [CAPPluginMethod] = [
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

            // Register 'coreMidi' script message handler
            let userContentController = webView.configuration.userContentController
            userContentController.removeScriptMessageHandler(forName: "coreMidi")
            userContentController.add(self, name: "coreMidi")
        }
    }

    private func setupCoreMidi() {
        guard !isMidiSetup else { return }

        var status = MIDIClientCreateWithBlock("KorgYamahaProMidiClient" as CFString, &midiClient) { [weak self] notifyRef in
            self?.handleMidiNotification(notifyRef)
        }

        guard status == noErr else {
            print("[CoreMIDI] Failed to create MIDIClient: \(status)")
            return
        }

        status = MIDIOutputPortCreate(midiClient, "KorgYamahaProOut" as CFString, &outputPort)
        if status != noErr {
            print("[CoreMIDI] Failed to create OutputPort: \(status)")
        }

        status = MIDIInputPortCreateWithBlock(midiClient, "KorgYamahaProIn" as CFString, &inputPort) { [weak self] pktList, _ in
            self?.handleIncomingPacketList(pktList)
        }

        if status != noErr {
            print("[CoreMIDI] Failed to create InputPort: \(status)")
        } else {
            connectAllSources()
        }

        isMidiSetup = true
    }

    private func connectAllSources() {
        guard inputPort != 0 else { return }
        let sourceCount = MIDIGetNumberOfSources()
        for i in 0..<sourceCount {
            let src = MIDIGetSource(i)
            MIDIPortConnectSource(inputPort, src, nil)
        }
        notifyDeviceList()
    }

    private func handleMidiNotification(_ notifyRef: UnsafePointer<MIDINotification>) {
        let msgId = notifyRef.pointee.messageID
        switch msgId {
        case .msgSetupChanged, .msgObjectAdded, .msgObjectRemoved:
            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                self?.connectAllSources()
            }
        default:
            break
        }
    }

    private func handleIncomingPacketList(_ pktList: UnsafePointer<MIDIPacketList>) {
        let packetList = pktList.pointee
        var packet = packetList.packet

        for _ in 0..<packetList.numPackets {
            var bytes = [UInt8]()
            let len = Int(packet.length)
            if len > 0 {
                withUnsafePointer(to: &packet.data) { ptr in
                    let rawPtr = UnsafeRawPointer(ptr).assumingMemoryBound(to: UInt8.self)
                    for k in 0..<len {
                        bytes.append(rawPtr[k])
                    }
                }
            }

            if !bytes.isEmpty {
                dispatchBytesToJavaScript(bytes)
            }

            packet = MIDIPacketNext(&packet).pointee
        }
    }

    private func dispatchBytesToJavaScript(_ bytes: [UInt8]) {
        let jsonArray = "[" + bytes.map { String($0) }.joined(separator: ",") + "]"

        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }

            // 1. Notify Capacitor Listeners
            self.notifyListeners("commandReceive", data: [
                "command": bytes.map { Int($0) },
                "bytes": bytes.map { Int($0) }
            ])

            // 2. Direct JavaScript Fast-Path to WebKit
            guard let webView = self.bridge?.webView ?? self.observedWebView else { return }
            let js = """
            (function() {
                var b = \(jsonArray);
                if (typeof window.__onCoreMidiIn === 'function') {
                    window.__onCoreMidiIn(b);
                } else if (typeof window.__onNativeMidiIn === 'function') {
                    window.__onNativeMidiIn(b);
                }
                window.dispatchEvent(new CustomEvent('coremidi-in', { detail: b }));
            })();
            """
            webView.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    private func getConnectedDeviceNames() -> [String] {
        var names: [String] = []
        let srcCount = MIDIGetNumberOfSources()
        for i in 0..<srcCount {
            let endpoint = MIDIGetSource(i)
            if let name = getEndpointName(endpoint) {
                names.append(name)
            }
        }
        let dstCount = MIDIGetNumberOfDestinations()
        for i in 0..<dstCount {
            let endpoint = MIDIGetDestination(i)
            if let name = getEndpointName(endpoint) {
                if !names.contains(name) {
                    names.append(name)
                }
            }
        }
        return names
    }

    private func getEndpointName(_ endpoint: MIDIEndpointRef) -> String? {
        var unmanagedName: Unmanaged<CFString>?
        let status = MIDIObjectGetStringProperty(endpoint, kMIDIPropertyDisplayName, &unmanagedName)
        if status == noErr, let cfStr = unmanagedName?.takeRetainedValue() {
            return cfStr as String
        }
        var unmanagedFallback: Unmanaged<CFString>?
        let status2 = MIDIObjectGetStringProperty(endpoint, kMIDIPropertyName, &unmanagedFallback)
        if status2 == noErr, let cfStr2 = unmanagedFallback?.takeRetainedValue() {
            return cfStr2 as String
        }
        return nil
    }

    private func notifyDeviceList() {
        let devs = getConnectedDeviceNames()
        notifyListeners("deviceChange", data: ["devices": devs])
    }

    public func sendMidiBytes(_ bytes: [UInt8]) {
        guard !bytes.isEmpty, outputPort != 0 else { return }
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
            MIDISend(outputPort, dest, packetList)
        }
    }

    // MARK: - Capacitor Plugin Methods

    @objc public func listDevices(_ call: CAPPluginCall) {
        let devs = getConnectedDeviceNames()
        call.resolve(["devices": devs])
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
        if let cmd = call.getArray("command", Int.self) {
            let bytes = cmd.map { UInt8($0 & 0xFF) }
            sendMidiBytes(bytes)
            call.resolve(["status": "sent", "count": bytes.count])
            return
        }
        if let raw = call.getArray("bytes", Int.self) {
            let bytes = raw.map { UInt8($0 & 0xFF) }
            sendMidiBytes(bytes)
            call.resolve(["status": "sent", "count": bytes.count])
            return
        }
        call.reject("Missing command or bytes array")
    }

    @objc public func sendMidi(_ call: CAPPluginCall) {
        if let cmd = call.getArray("data", Int.self) ?? call.getArray("command", Int.self) {
            let bytes = cmd.map { UInt8($0 & 0xFF) }
            sendMidiBytes(bytes)
            call.resolve(["status": "sent", "count": bytes.count])
            return
        }
        call.reject("Missing data or command parameter")
    }

    @objc public func openBluetoothMidiDialog(_ call: CAPPluginCall) {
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
            self?.connectAllSources()
        }
    }
    #endif

    // MARK: - WKScriptMessageHandler (Fast Path WebKit Message Handler)

    public func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "coreMidi" else { return }

        if let dict = message.body as? [String: Any] {
            if let arr = dict["command"] as? [Int] {
                sendMidiBytes(arr.map { UInt8($0 & 0xFF) })
                return
            }
            if let arr = dict["bytes"] as? [Int] {
                sendMidiBytes(arr.map { UInt8($0 & 0xFF) })
                return
            }
        } else if let arr = message.body as? [Int] {
            sendMidiBytes(arr.map { UInt8($0 & 0xFF) })
        }
    }
}
