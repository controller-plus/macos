import Foundation
import CoreHID
import CoreGraphics
import AppKit
import Security
import CoreAudio
import AVFoundation
import IOKit

struct Report: Codable {
    var type: String
    var player: Int?
    var axes: [Double]?
    var buttons: [Double]?
    var action: String?
    var x: Double?
    var y: Double?
    var button: Int?
    var down: Bool?
    var `repeat`: Bool?
    var key: String?
    var delete: Int?
    var typingId: Int?
    var text: String?
    var enabled: Bool?
    var keys: [String]?
    var op: String?
    var value: Double?
    var id: String?
    var file: String?
    var mode: String?
    var volume: Double?
    var trackpad: Bool?
    var scrollPhase: Int?
    var momentumPhase: Int?
    var prompt: Bool?
    var count: Int?
}
// Read-only public IOKit properties. Match the acceleration TYPE, since mouse
// services also publish HIDAccelCurves. Prefer the built-in trackpad, otherwise
// a Magic Trackpad; no trackpad means the core uses its built-in curve table.
enum TrackpadHardware {
    static func read() -> [String: Any] {
        let matching: [String: Any] = [kIOProviderClassKey:"IOService", kIOPropertyMatchKey:["HIDPointerAccelerationType":"HIDTrackpadAcceleration"]]
        var iterator: io_iterator_t = 0
        guard IOServiceGetMatchingServices(kIOMainPortDefault, matching as CFDictionary, &iterator) == KERN_SUCCESS else { return ["curves":[], "resolution":400, "reportRate":120] }
        defer { IOObjectRelease(iterator) }
        var selected: [String: Any] = ["curves":[], "resolution":400, "reportRate":120], best = -1
        while case let service = IOIteratorNext(iterator), service != 0 {
            defer { IOObjectRelease(service) }
            var properties: Unmanaged<CFMutableDictionary>?
            guard IORegistryEntryCreateCFProperties(service, &properties, kCFAllocatorDefault, 0) == KERN_SUCCESS,
                  let values = properties?.takeRetainedValue() as? [String: Any],
                  let curves = values["HIDAccelCurves"] as? [[String: NSNumber]], !curves.isEmpty else { continue }
            let builtIn = (values["Built-In"] as? Bool) == true || (values["MT Built-In"] as? Bool) == true
            let score = (builtIn ? 100 : 0) + (values["HIDPointerReportRate"] == nil ? 0 : 10)
            guard score > best else { continue }
            let keys = ["HIDAccelIndex", "HIDAccelGainLinear", "HIDAccelGainParabolic", "HIDAccelGainCubic", "HIDAccelGainQuartic", "HIDAccelTangentSpeedLinear", "HIDAccelTangentSpeedParabolicRoot"]
            let table = curves.prefix(64).map { row in row.filter { keys.contains($0.key) && $0.value.doubleValue.isFinite } }
            let resolution = (values["HIDPointerResolution"] as? NSNumber)?.doubleValue ?? 26214400
            let rate = (values["HIDPointerReportRate"] as? NSNumber)?.doubleValue ?? 120
            selected = ["curves":table, "resolution":max(1, resolution / 65536), "reportRate":max(1, rate)]
            best = score
        }
        return selected
    }
}
/// Whether macOS granted this process the virtual-HID entitlement (a build signed with a profile that has it).
func hidEntitled() -> Bool {
    guard let task = SecTaskCreateFromSelf(nil) else { return false }
    return (SecTaskCopyValueForEntitlement(task, "com.apple.developer.hid.virtual.device" as CFString, nil) as? Bool) == true
}
/// Offer the native gamepad whenever this process has Apple's virtual-device entitlement.
func nativeGamepadOffered() -> Bool { hidEntitled() }
/// Every event the helper sends to macOS leaves through `send()`. Started with
/// CONTROLLER_PLUS_HELPER_RECORD=1 (the helper's own tests) it prints each event instead of posting
/// it, treats access as granted and opens nothing, so the real code runs end to end without
/// touching the Mac it runs on. The switch can only make the helper do less.
let recordOnly = ProcessInfo.processInfo.environment["CONTROLLER_PLUS_HELPER_RECORD"] == "1"
func accessGranted() -> Bool { recordOnly || AXIsProcessTrusted() }
@discardableResult func askForAccess() -> Bool { recordOnly ? true : AXIsProcessTrustedWithOptions(["AXTrustedCheckOptionPrompt":true] as CFDictionary) }
extension CGEvent {
    func send() {
        guard recordOnly else { post(tap:.cghidEventTap); return }
        var seen: [String: Any] = ["type":"sent", "event":Int(type.rawValue), "flags":Int(flags.rawValue & 0x00FF_0000)]
        switch type {
        case .keyDown, .keyUp:
            seen["key"] = Int(getIntegerValueField(.keyboardEventKeycode))
            var length = 0; var chars = [UniChar](repeating:0,count:32)
            keyboardGetUnicodeString(maxStringLength:32,actualStringLength:&length,unicodeString:&chars)
            if length > 0 { seen["text"] = String(utf16CodeUnits:chars,count:length) }
        case .scrollWheel:
            seen["dy"] = Int(getIntegerValueField(.scrollWheelEventPointDeltaAxis1)); seen["dx"] = Int(getIntegerValueField(.scrollWheelEventPointDeltaAxis2))
            seen["phase"] = Int(getIntegerValueField(.scrollWheelEventScrollPhase)); seen["momentum"] = Int(getIntegerValueField(.scrollWheelEventMomentumPhase))
            seen["continuous"] = Int(getIntegerValueField(.scrollWheelEventIsContinuous))
        default:
            seen["button"] = Int(getIntegerValueField(.mouseEventButtonNumber)); seen["clicks"] = Int(getIntegerValueField(.mouseEventClickState))
            seen["dx"] = Int(getIntegerValueField(.mouseEventDeltaX)); seen["dy"] = Int(getIntegerValueField(.mouseEventDeltaY))
            seen["subtype"] = Int(getIntegerValueField(.mouseEventSubtype))
        }
        reply(seen)
    }
}
func reply(_ value: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys]), let line = String(data: data, encoding: .utf8) else { return }
    print(line); fflush(stdout)
}
// Generic Desktop / Game Pad: ten buttons, four signed axes, two analog triggers and a hat.
let genericDescriptor: [UInt8] = [
 0x05,0x01,0x09,0x05,0xA1,0x01,
 0x05,0x09,0x19,0x01,0x29,0x0A,0x15,0x00,0x25,0x01,0x95,0x0A,0x75,0x01,0x81,0x02,
 0x95,0x06,0x75,0x01,0x81,0x03,
 0x05,0x01,0x09,0x30,0x09,0x31,0x09,0x33,0x09,0x34,0x16,0x01,0x80,0x26,0xFF,0x7F,0x75,0x10,0x95,0x04,0x81,0x02,
 0x09,0x32,0x09,0x35,0x15,0x00,0x26,0xFF,0x00,0x75,0x08,0x95,0x02,0x81,0x02,
 0x09,0x39,0x15,0x00,0x25,0x07,0x75,0x04,0x95,0x01,0x81,0x42,
 0x75,0x04,0x95,0x01,0x81,0x03,0xC0
]
// DS4 USB wire formats are public protocol data. This descriptor is assembled from
// the HID fields/report sizes documented by hid-tools (PS4ControllerUSB), with
// input, calibration and motor layouts from Linux and SDL. No driver code is used.
// https://github.com/bentiss/hid-tools/blob/master/hidtools/device/sony_gamepad.py
// https://github.com/torvalds/linux/blob/master/drivers/hid/hid-playstation.c
// https://github.com/libsdl-org/SDL/blob/SDL2/src/joystick/hidapi/SDL_hidapi_ps4.c
// The CUH-ZCT2 USB identity and descriptor are also documented in this device dump:
// https://gist.github.com/DJm00n/a6bbcb810879daa9354dee4a02a6b34e
func dpadHat(_ buttons: [Double]) -> UInt8 {
    func pressed(_ index: Int) -> Int { index < buttons.count && buttons[index] > 0.5 ? 1 : 0 }
    let dx = pressed(15) - pressed(14), dy = pressed(13) - pressed(12)
    if dx == 0 && dy == 0 { return 8 }
    return UInt8((Int((atan2(Double(dx), Double(-dy)) / (.pi / 4)).rounded()) + 8) % 8)
}
enum DualShock4USB {
    // Report ID, vendor usage page, usage, payload bytes (excluding the ID).
    static let features: [(UInt8, UInt16, UInt8, UInt8)] = [
        (0x04,0xff00,0x23,36), (0x02,0xff00,0x24,36), (0x08,0xff00,0x25,3),
        (0x10,0xff00,0x26,4), (0x11,0xff00,0x27,2), (0x12,0xff02,0x21,15),
        (0x13,0xff02,0x22,22), (0x14,0xff05,0x20,16), (0x15,0xff05,0x21,44),
        (0x80,0xff80,0x20,6), (0x81,0xff80,0x21,6), (0x82,0xff80,0x22,5),
        (0x83,0xff80,0x23,1), (0x84,0xff80,0x24,4), (0x85,0xff80,0x25,6),
        (0x86,0xff80,0x26,6), (0x87,0xff80,0x27,35), (0x88,0xff80,0x28,63),
        (0x89,0xff80,0x29,2), (0x90,0xff80,0x30,5), (0x91,0xff80,0x31,3),
        (0x92,0xff80,0x32,3), (0x93,0xff80,0x33,12), (0x94,0xff80,0x34,63),
        (0xa0,0xff80,0x40,6), (0xa1,0xff80,0x41,1), (0xa2,0xff80,0x42,1),
        (0xa3,0xff80,0x43,48), (0xa4,0xff80,0x44,13), (0xf0,0xff80,0x47,63),
        (0xf1,0xff80,0x48,63), (0xf2,0xff80,0x49,15), (0xa7,0xff80,0x4a,1),
        (0xa8,0xff80,0x4b,1), (0xa9,0xff80,0x4c,8), (0xaa,0xff80,0x4e,1),
        (0xab,0xff80,0x4f,57), (0xac,0xff80,0x50,57), (0xad,0xff80,0x51,11),
        (0xae,0xff80,0x52,1), (0xaf,0xff80,0x53,2), (0xb0,0xff80,0x54,63),
        (0xe0,0xff80,0x57,2), (0xb3,0xff80,0x55,63), (0xb4,0xff80,0x55,63),
        (0xb5,0xff80,0x56,63), (0xd0,0xff80,0x58,63), (0xd4,0xff80,0x59,63)
    ]
    static let descriptor: [UInt8] = {
        var bytes: [UInt8] = [
            0x05,0x01,0x09,0x05,0xa1,0x01,0x85,0x01, // Game Pad, input ID 1
            0x09,0x30,0x09,0x31,0x09,0x32,0x09,0x35, // LX, LY, RX, RY
            0x15,0x00,0x26,0xff,0x00,0x75,0x08,0x95,0x04,0x81,0x02,
            0x09,0x39,0x15,0x00,0x25,0x07,0x35,0x00,0x46,0x3b,0x01,
            0x65,0x14,0x75,0x04,0x95,0x01,0x81,0x42,0x65,0x00, // Hat, null = 8
            0x05,0x09,0x19,0x01,0x29,0x0e,0x15,0x00,0x25,0x01,
            0x75,0x01,0x95,0x0e,0x81,0x02, // Fourteen buttons, Sony order
            0x06,0x00,0xff,0x09,0x20,0x75,0x06,0x95,0x01,0x15,0x00,0x25,0x7f,0x81,0x02,
            0x05,0x01,0x09,0x33,0x09,0x34,0x15,0x00,0x26,0xff,0x00,
            0x75,0x08,0x95,0x02,0x81,0x02, // Analog L2/R2
            0x06,0x00,0xff,0x09,0x21,0x95,0x36,0x81,0x02, // Sensors/status/touch
            0x85,0x05,0x09,0x22,0x95,0x1f,0x91,0x02 // Output ID 5, 32 bytes total
        ]
        var page: UInt16 = 0xff00
        for (id, nextPage, usage, count) in features {
            // The real descriptor changes to FF80 before, rather than after, ID 80.
            if id == 0x80 { bytes += [0x06,0x80,0xff]; page = nextPage }
            bytes += [0x85,id]
            if page != nextPage { bytes += [0x06,UInt8(nextPage & 255),UInt8(nextPage >> 8)]; page = nextPage }
            bytes += [0x09,usage,0x95,count,0xb1,0x02]
        }
        bytes.append(0xc0)
        return bytes
    }()
    static func pack(axes: [Double], buttons: [Double], sequence: UInt8 = 0, timestamp: UInt16 = 0) -> Data {
        var bytes = [UInt8](repeating: 0, count: 64)
        bytes[0] = 0x01
        for i in 0..<4 {
            let value = i < axes.count && axes[i].isFinite ? max(-1, min(1, axes[i])) : 0
            bytes[1 + i] = UInt8(((value + 1) * 127.5).rounded())
        }
        bytes[5] = dpadHat(buttons)
        for (bit, index) in [2,0,1,3].enumerated() where index < buttons.count && buttons[index] > 0.5 {
            bytes[5] |= 1 << (bit + 4)
        }
        for (bit, index) in [4,5,6,7,8,9,10,11].enumerated() where index < buttons.count && buttons[index] > 0.5 {
            bytes[6] |= 1 << bit
        }
        // No Home or touch click in the existing 16-button phone protocol.
        bytes[7] = (sequence & 63) << 2
        for (offset, index) in [6,7].enumerated() {
            let value = index < buttons.count && buttons[index].isFinite ? max(0, min(1, buttons[index])) : 0
            bytes[8 + offset] = UInt8((value * 255).rounded())
        }
        bytes[10] = UInt8(timestamp & 255); bytes[11] = UInt8(timestamp >> 8)
        bytes[24] = 0x20 // At rest: +1 g on Z, 8192 units/g. Gyroscope stays zero.
        bytes[30] = 0x1b // USB connected, battery full.
        bytes[33] = 1 // One touch sample, both contacts inactive (no phantom touches).
        bytes[34] = sequence; bytes[35] = 0x80; bytes[39] = 0x80
        return Data(bytes)
    }
    static func feature(_ id: UInt8, address: [UInt8]) throws -> Data {
        let count: Int
        switch id { case 0x02: count = 37; case 0x12: count = 16; case 0x81: count = 7; case 0xa3: count = 49; default: throw HIDDeviceError.unsupported }
        var bytes = [UInt8](repeating: 0, count: count); bytes[0] = id
        func word(_ offset: Int, _ value: Int16) {
            let bits = UInt16(bitPattern: value)
            bytes[offset] = UInt8(bits & 255); bytes[offset + 1] = UInt8(bits >> 8)
        }
        switch id {
        case 0x02:
            // Synthetic, unbiased sensors: 16 gyro counts/degree/s, 8192 accel counts/g.
            // Every calibration denominator is nonzero. USB stores +/- pairs interleaved.
            for offset in [7,11,15] { word(offset, 8192); word(offset + 2, -8192) }
            word(19, 512); word(21, 512)
            for offset in [23,27,31] { word(offset, 8192); word(offset + 2, -8192) }
        case 0x12, 0x81:
            for i in 0..<6 { bytes[1 + i] = address[5 - i] }
        case 0xa3:
            // Plausible synthetic build information, not a copy of Sony firmware.
            for (i, byte) in "Nov  3 2026".utf8.enumerated() { bytes[1 + i] = byte }
            for (i, byte) in "00:00:00".utf8.enumerated() { bytes[17 + i] = byte }
            word(35, 0x0100); word(41, 0x0100)
        default: break
        }
        return Data(bytes)
    }
    static func rumble(_ data: Data, id: UInt8?) -> (low: Double, high: Double)? {
        // CoreHID/IOHID include the report ID in numbered reports. Ignore LED-only
        // writes: their zero-filled motor bytes must not cancel an active rumble.
        let bytes = [UInt8](data)
        guard (id == nil || id == 0x05), bytes.count == 32, bytes[0] == 0x05, bytes[1] & 1 != 0 else { return nil }
        return (Double(bytes[5]) / 255, Double(bytes[4]) / 255)
    }
}
actor Delegate: HIDVirtualDeviceDelegate {
    let player: Int
    let generic: Bool
    let address: [UInt8]
    let trace = ProcessInfo.processInfo.environment["CONTROLLER_PLUS_MAC_HID_TRACE"] == "1"
    var latestInput: Data
    var sequence: UInt8 = 0
    var rumbling = false
    init(player: Int, generic: Bool, address: [UInt8], initial: Data) {
        self.player = player; self.generic = generic; self.address = address; latestInput = initial
    }
    func input(_ report: Data) -> Data {
        var data = report
        if !generic {
            sequence &+= 1
            data[7] = (sequence & 63) << 2; data[34] = sequence
            let ticks = UInt16(truncatingIfNeeded: (DispatchTime.now().uptimeNanoseconds / 1000) * 3 / 16)
            data[10] = UInt8(ticks & 255); data[11] = UInt8(ticks >> 8)
        }
        latestInput = data
        return data
    }
    func stop() {
        if rumbling { reply(["type":"rumble", "player":player, "low":0, "high":0]); rumbling = false }
    }
    func traceReport(_ operation: String, _ type: HIDReportType, _ id: HIDReportID?, _ data: Data) {
        if trace {
            let line = "HID \(operation) player=\(player) type=\(type) id=\(id?.rawValue ?? 0) bytes=\(data.count) data=\(data.map { String(format: "%02x", $0) }.joined())\n"
            FileHandle.standardError.write(Data(line.utf8))
        }
    }
    func hidVirtualDevice(_ device: HIDVirtualDevice, receivedSetReportRequestOfType type: HIDReportType, id: HIDReportID?, data: Data) async throws {
        traceReport("set", type, id, data)
        guard !generic, type == .output, let motors = DualShock4USB.rumble(data, id: id?.rawValue) else { return }
        rumbling = motors.low > 0 || motors.high > 0
        reply(["type":"rumble", "player":player, "low":motors.low, "high":motors.high])
    }
    func hidVirtualDevice(_ device: HIDVirtualDevice, receivedGetReportRequestOfType type: HIDReportType, id: HIDReportID?, maxSize: Int) async throws -> Data {
        let data: Data
        if generic { data = latestInput }
        else if type == .input && id?.rawValue == 0x01 { data = latestInput }
        else if type == .feature, let reportID = id?.rawValue { data = try DualShock4USB.feature(reportID, address: address) }
        else { throw HIDDeviceError.unsupported }
        let result = Data(data.prefix(max(0, maxSize)))
        traceReport("get", type, id, result)
        return result
    }
}
@MainActor enum FrontApps {
    static var observer: NSObjectProtocol?
    static func current() -> [String: String] {
        let app = NSWorkspace.shared.frontmostApplication
        return ["type":"front-app", "id":app?.bundleIdentifier ?? "", "name":app?.localizedName ?? ""]
    }
    static func start(_ backend: Backend) {
        observer = NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { _ in
            Task { @MainActor in let frame = current(); await backend.frontChanged(frame) }
        }
    }
    static func stop() { if let observer { NSWorkspace.shared.notificationCenter.removeObserver(observer) }; observer = nil }
}
struct AudioControl {
    var restored: [AudioDeviceID: Float32] = [:]
    func device(_ input: Bool) -> AudioDeviceID? {
        var address = AudioObjectPropertyAddress(mSelector: input ? kAudioHardwarePropertyDefaultInputDevice : kAudioHardwarePropertyDefaultOutputDevice, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
        var id = AudioDeviceID(0), size = UInt32(MemoryLayout<AudioDeviceID>.size)
        return AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size, &id) == noErr && id != 0 ? id : nil
    }
    func address(_ selector: AudioObjectPropertySelector, _ input: Bool, _ element: UInt32 = 0) -> AudioObjectPropertyAddress {
        AudioObjectPropertyAddress(mSelector: selector, mScope: input ? kAudioDevicePropertyScopeInput : kAudioDevicePropertyScopeOutput, mElement: element)
    }
    func read<T: BitwiseCopyable>(_ device: AudioDeviceID, _ address: AudioObjectPropertyAddress, _ initial: T) -> T? {
        var a = address, value = initial, size = UInt32(MemoryLayout<T>.size)
        return AudioObjectGetPropertyData(device, &a, 0, nil, &size, &value) == noErr ? value : nil
    }
    func write<T: BitwiseCopyable>(_ device: AudioDeviceID, _ address: AudioObjectPropertyAddress, _ value: T) -> Bool {
        var a = address, data = value, writable = DarwinBoolean(false)
        guard AudioObjectIsPropertySettable(device, &a, &writable) == noErr, writable.boolValue else { return false }
        return AudioObjectSetPropertyData(device, &a, 0, nil, UInt32(MemoryLayout<T>.size), &data) == noErr
    }
    func volume(_ device: AudioDeviceID, _ input: Bool) -> Float32? {
        if let v: Float32 = read(device, address(kAudioDevicePropertyVolumeScalar, input), 0) { return v }
        let channels: [Float32] = [1, 2].compactMap { read(device, address(kAudioDevicePropertyVolumeScalar, input, $0), Float32(0)) }
        return channels.isEmpty ? nil : channels.reduce(0, +) / Float32(channels.count)
    }
    func setVolume(_ device: AudioDeviceID, _ input: Bool, _ value: Float32) -> Bool {
        if write(device, address(kAudioDevicePropertyVolumeScalar, input), value) { return true }
        var changed = false
        for channel: UInt32 in [1, 2] { if write(device, address(kAudioDevicePropertyVolumeScalar, input, channel), value) { changed = true } }
        return changed
    }
    func muted(_ device: AudioDeviceID, _ input: Bool) -> Bool? {
        if let v: UInt32 = read(device, address(kAudioDevicePropertyMute, input), 0) { return v != 0 }
        return volume(device, input).map { $0 == 0 }
    }
    mutating func setMute(_ device: AudioDeviceID, _ input: Bool, _ value: Bool) -> Bool {
        if write(device, address(kAudioDevicePropertyMute, input), UInt32(value ? 1 : 0)) { return true }
        guard let current = volume(device, input) else { return false }
        if value && current > 0 { restored[device] = current }
        return setVolume(device, input, value ? 0 : (restored[device] ?? 0.5))
    }
    mutating func handle(_ op: String, _ value: Double?) {
        if recordOnly && op != "state" {
            var sent: [String: Any] = ["type":"sent", "audio":op]
            if let value { sent["value"] = value }
            reply(sent); return
        }
        var ok = op == "state"
        if op.hasPrefix("volume-"), let output = device(false) {
            if op == "volume-mute", let old = muted(output, false) { ok = setMute(output, false, !old) }
            else if ["volume-up", "volume-down", "volume-set"].contains(op), let old = volume(output, false) {
                if op != "volume-set" || (value?.isFinite == true && value! >= 0 && value! <= 1) {
                    let next = op == "volume-set" ? Float32(value!) : old + (op == "volume-up" ? 0.05 : -0.05)
                    ok = setVolume(output, false, max(0, min(1, next)))
                }
            }
        } else if ["mic-toggle", "mic-mute", "mic-unmute"].contains(op), let input = device(true), let old = muted(input, true) {
            ok = setMute(input, true, op == "mic-toggle" ? !old : op == "mic-mute")
        }
        if !ok { reply(["type":"error", "code":"audio_unavailable"]) }
        var state: [String: Any] = ["type":"audio-state"]
        if let output = device(false) { if let v = volume(output, false) { state["volume"] = Double(v) }; if let m = muted(output, false) { state["muted"] = m } }
        if let input = device(true), let m = muted(input, true) { state["micMuted"] = m }
        reply(state)
    }
}
actor Backend {
    let generic = ProcessInfo.processInfo.environment["CONTROLLER_PLUS_MAC_PAD"] == "generic"
    var devices: [Int: HIDVirtualDevice] = [:]
    var delegates: [Int: Delegate] = [:]
    var lastInput: [Int: ContinuousClock.Instant] = [:]
    var systemEnabled = false
    var systemWanted = false
    var accessibilityPrompted = false
    var systemLast: ContinuousClock.Instant?
    var audio = AudioControl()
    var sounds: [String: [AVAudioPlayer]] = [:]
    var heldKeys = Set<CGKeyCode>()
    var heldMedia = Set<Int>()
    var heldMouse = Set<Int>()
    var trackpadHardware: [String: Any] = [:]
    var trackpadReadAt = -Double.infinity, trackpadHardwareAt = -Double.infinity
    var trackpadConfiguration: Data?
    var postedScrollPhase: Int64 = 0, postedMomentumPhase: Int64 = 0
    var lastClickDown: (button: Int, time: Double, position: CGPoint, count: Int)?
    var mouseClickCounts: [Int: Int] = [:]
    let keyCodes: [String: CGKeyCode] = [
        "KeyA": 0, "KeyB": 11, "KeyC": 8, "KeyD": 2,
        "KeyE": 14, "KeyF": 3, "KeyG": 5, "KeyH": 4,
        "KeyI": 34, "KeyJ": 38, "KeyK": 40, "KeyL": 37,
        "KeyM": 46, "KeyN": 45, "KeyO": 31, "KeyP": 35,
        "KeyQ": 12, "KeyR": 15, "KeyS": 1, "KeyT": 17,
        "KeyU": 32, "KeyV": 9, "KeyW": 13, "KeyX": 7,
        "KeyY": 16, "KeyZ": 6, "Digit0": 29, "Digit1": 18,
        "Digit2": 19, "Digit3": 20, "Digit4": 21, "Digit5": 23,
        "Digit6": 22, "Digit7": 26, "Digit8": 28, "Digit9": 25,
        "F1": 122, "F2": 120, "F3": 99, "F4": 118,
        "F5": 96, "F6": 97, "F7": 98, "F8": 100,
        "F9": 101, "F10": 109, "F11": 103, "F12": 111,
        "F13": 105, "F14": 107, "F15": 113, "F16": 106,
        "F17": 64, "F18": 79, "F19": 80, "F20": 90,
        "Space": 49, "Enter": 36, "Escape": 53, "Tab": 48,
        "Backspace": 51, "ArrowLeft": 123, "ArrowRight": 124, "ArrowUp": 126,
        "ArrowDown": 125, "ShiftLeft": 56, "ShiftRight": 60, "ControlLeft": 59,
        "ControlRight": 62, "AltLeft": 58, "AltRight": 61, "Minus": 27,
        "Equal": 24, "BracketLeft": 33, "BracketRight": 30, "Semicolon": 41,
        "Quote": 39, "Comma": 43, "Period": 47, "Slash": 44,
        "Backquote": 50, "Shift": 56, "Control": 59, "Alt": 58,
        "MetaLeft": 55, "MetaRight": 54, "Delete": 117, "Home": 115, "End": 119,
        "PageUp": 116, "PageDown": 121, "Backslash": 42, "CapsLock": 57,
        "Numpad0": 82, "Numpad1": 83, "Numpad2": 84, "Numpad3": 85,
        "Numpad4": 86, "Numpad5": 87, "Numpad6": 88, "Numpad7": 89,
        "Numpad8": 91, "Numpad9": 92, "NumpadDecimal": 65, "NumpadMultiply": 67,
        "NumpadAdd": 69, "NumpadDivide": 75, "NumpadEnter": 76,
        "NumpadSubtract": 78, "NumpadEqual": 81, "NumLock": 71
    ]
    func pack(axes: [Double], buttons: [Double]) -> Data {
        if !generic { return DualShock4USB.pack(axes: axes, buttons: buttons) }
        var flags: UInt16 = 0
        let mapping=[0,1,2,3,4,5,8,9,10,11]
        for i in mapping.indices where mapping[i]<buttons.count && buttons[mapping[i]]>0.5 { flags |= UInt16(1 << i) }
        var bytes: [UInt8] = [UInt8(flags & 255),UInt8(flags >> 8)]
        for i in 0..<4 {
            let value = i < axes.count && axes[i].isFinite ? max(-1,min(1,axes[i])) : 0
            let n = UInt16(bitPattern:Int16(value * 32767))
            bytes += [UInt8(n & 255),UInt8(n >> 8)]
        }
        for i in [6,7] { let value=i<buttons.count && buttons[i].isFinite ? max(0,min(1,buttons[i])):0;bytes.append(UInt8((value*255).rounded())) }
        bytes.append(dpadHat(buttons))
        return Data(bytes)
    }
    func create(_ player: Int) async -> Bool {
        if recordOnly { reply(["type":"sent", "gamepad":"create", "player":player]); return false }
        if devices[player] != nil { return true }
        // Per-device locally administered address. Different phones must not be merged
        // by SDL's USB/Bluetooth serial-number deduplication.
        var address = (0..<6).map { _ in UInt8.random(in: 0...255) }
        address[0] = (address[0] & 0xfc) | 0x02
        let serial = address.map { String(format: "%02x", $0) }.joined()
        let props = HIDVirtualDevice.Properties(
            descriptor: Data(generic ? genericDescriptor : DualShock4USB.descriptor),
            vendorID: generic ? 0 : 0x054c, productID: generic ? 1 : 0x09cc,
            transport: generic ? .virtual : .usb,
            product: generic ? "Controller+ Gamepad \(player + 1)" : "Wireless Controller",
            manufacturer: generic ? "Controller+" : "Sony Interactive Entertainment",
            versionNumber: generic ? 1 : 0x0100, serialNumber: serial, uniqueID: UUID().uuidString)
        guard let device = HIDVirtualDevice(properties:props) else { reply(["type":"error","code":"hid_unavailable","message":"macOS did not authorize a virtual HID device. A signed build with the virtual-device entitlement may be required."]);return false }
        let delegate = Delegate(player: player, generic: generic, address: address, initial: pack(axes: [], buttons: []))
        await device.activate(delegate:delegate);devices[player]=device;delegates[player]=delegate
        reply(["type":"device","player":player,"backend":"CoreHID","created":true]);return true
    }
    func send(_ player: Int, axes: [Double], buttons: [Double]) async throws {
        guard let device = devices[player], let delegate = delegates[player] else { return }
        let data = await delegate.input(pack(axes: axes, buttons: buttons))
        try await device.dispatchInputReport(data:data,timestamp:SuspendingClock().now)
    }
    func neutral(_ player: Int) async {
        try? await send(player, axes: [0,0,0,0], buttons: [])
    }
    func resetSystem(_ reason: String = "release") {
        if postedScrollPhase != 0 || postedMomentumPhase != 0 {
            postScroll(0, 0, trackpad: true, phase: postedScrollPhase != 0 ? 8 : 0, momentum: postedMomentumPhase != 0 ? 3 : 0)
        }
        lastClickDown = nil; mouseClickCounts.removeAll()
        for key in Array(heldKeys) { postKey(key, false) };heldKeys.removeAll()
        for code in Array(heldMedia) { postMedia(code, false) }
        let position=CGEvent(source:nil)?.location ?? .zero
        for b in heldMouse { let button: CGMouseButton = b == 1 ? .right : b == 2 ? .center : .left;CGEvent(mouseEventSource:nil,mouseType:b == 1 ? .rightMouseUp : b == 2 ? .otherMouseUp : .leftMouseUp,mouseCursorPosition:position,mouseButton:button)?.send() };heldMouse.removeAll()
        reply(["type":"system-reset","enabled":systemEnabled,"reason":reason])
    }
    func frontChanged(_ frame: [String: String]) { reply(frame) }
    /// `repeating`: a held key's repeat, as a keyboard sends it: one more key-down marked as a
    /// repeat while the key stays down. Nothing is pressed for a key that is not held.
    func postKey(_ key: CGKeyCode, _ down: Bool, text: [UniChar]? = nil, repeating: Bool = false) {
        if repeating { guard down, heldKeys.contains(key) else { return } }
        else {
            guard down != heldKeys.contains(key) else { return }
            if down { heldKeys.insert(key) } else { heldKeys.remove(key) }
        }
        var flags: CGEventFlags = []
        for (codes, flag): ([CGKeyCode], CGEventFlags) in [([56,60],.maskShift),([59,62],.maskControl),([58,61],.maskAlternate),([55,54],.maskCommand)] {
            if codes.contains(where: { heldKeys.contains($0) }) { flags.insert(flag) }
        }
        let event = CGEvent(keyboardEventSource:nil,virtualKey:key,keyDown:down)
        event?.flags = flags
        if repeating { event?.setIntegerValueField(.keyboardEventAutorepeat,value:1) }
        if let text { text.withUnsafeBufferPointer { event?.keyboardSetUnicodeString(stringLength:$0.count,unicodeString:$0.baseAddress!) } }
        event?.send()
    }
    func postMedia(_ code: Int, _ down: Bool) {
        guard down != heldMedia.contains(code) else { return }
        if down { heldMedia.insert(code) } else { heldMedia.remove(code) }
        let flags = down ? 0xA00 : 0xB00
        NSEvent.otherEvent(with:.systemDefined,location:.zero,modifierFlags:NSEvent.ModifierFlags(rawValue:UInt(flags)),timestamp:0,windowNumber:0,context:nil,subtype:8,data1:(code<<16)|flags,data2:-1)?.cgEvent?.send()
    }
    // Chords use the owner's names; mapped physical codes are separately allowlisted by the core.
    // An edit is synchronous on the helper actor. Never change heldKeys: other
    // phones' physical holds resume after the exact replacement completes.
    func editText(_ deletes: Int, _ text: String) {
        func post(_ key: CGKeyCode, _ down: Bool) {
            let event = CGEvent(keyboardEventSource:nil,virtualKey:key,keyDown:down)
            event?.flags = []
            event?.setIntegerValueField(.keyboardEventAutorepeat,value:heldKeys.contains(key) && down ? 1 : 0)
            event?.send()
        }
        func tapKey(_ key: CGKeyCode) {
            post(key,true)
            // A held Backspace stays down. Restoring it with an
            // extra keyDown would delete/type once more after the replacement.
            if !heldKeys.contains(key) { post(key,false) }
        }
        for _ in 0..<max(0,min(64,deletes)) { tapKey(51) }
        typeText(text)
    }
    /// Line breaks press Enter and tabs press Tab: chat apps ignore them as characters.
    func typeText(_ text: String) {
        var line = ""
        for character in text.prefix(1024) {
            guard let key: CGKeyCode = character.isNewline ? 36 : character == "\t" ? 48 : nil else { line.append(character); continue }
            typeLine(line); line = ""
            if !heldKeys.contains(key) { postKey(key, true); postKey(key, false) }
        }
        typeLine(line)
    }
    func typeLine(_ text: String) {
        let chars=Array(text.utf16);guard !chars.isEmpty else{return}
        // Unicode packets still carry a virtual code. Use an unheld one so their
        // keyUp cannot lift another phone's held A (the usual Unicode code is 0).
        guard let unicodeKey = (CGKeyCode(0)..<CGKeyCode(128)).first(where: { !heldKeys.contains($0) }) else { return }
        var start=0
        while start<chars.count {
            var end=min(chars.count,start+20)
            if end<chars.count && chars[end-1]>=0xD800 && chars[end-1]<=0xDBFF {end-=1}
            let chunk=Array(chars[start..<end])
            for down in [true,false] {
                if let event=CGEvent(keyboardEventSource:nil,virtualKey:unicodeKey,keyDown:down) {
                    event.flags = []
                    chunk.withUnsafeBufferPointer{event.keyboardSetUnicodeString(stringLength:$0.count,unicodeString:$0.baseAddress!)}
                    event.send()
                }
            }
            start=end
        }
    }
    func hotkey(_ names: [String]) {
        guard !names.isEmpty, names.count <= 8 else { return }
        let modifiers: [String: (CGKeyCode, CGEventFlags)] = ["cmd":(55,.maskCommand), "win":(55,.maskCommand), "ctrl":(59,.maskControl), "alt":(58,.maskAlternate), "shift":(56,.maskShift), "ControlLeft":(59,.maskControl), "ControlRight":(62,.maskControl), "ShiftLeft":(56,.maskShift), "ShiftRight":(60,.maskShift), "AltLeft":(58,.maskAlternate), "AltRight":(61,.maskAlternate)]
        var mods: [(CGKeyCode, CGEventFlags)] = [], normal: [CGKeyCode] = []
        for name in names {
            if let m = modifiers[name] { if !mods.contains(where: {$0.0 == m.0}) { mods.append(m) } }
            else if let key = keyCodes[name] { normal.append(key) } else { return }
        }
        guard normal.count == 1 else { return }
        let keys = mods.map { $0.0 } + normal
        let added = keys.filter { !heldKeys.contains($0) }
        for key in added { postKey(key, true) }
        for key in added.reversed() { postKey(key, false) }
    }
    func sound(_ r: Report) {
        guard let id = r.id, id.range(of: "^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$", options: .regularExpression) != nil,
              let file = r.file, file.hasPrefix("/"), let mode = r.mode, ["play", "toggle", "loop"].contains(mode),
              let volume = r.volume, volume.isFinite, volume >= 0, volume <= 1 else { return }
        if recordOnly { reply(["type":"sent", "sound":id, "file":file, "mode":mode, "volume":volume]); return }
        for key in Array(sounds.keys) { sounds[key] = sounds[key]?.filter { $0.isPlaying }; if sounds[key]?.isEmpty == true { sounds.removeValue(forKey: key) } }
        if mode == "toggle", let active = sounds.removeValue(forKey: id), !active.isEmpty {
            active.forEach { $0.stop() }; reply(["type":"sound-state", "id":id, "playing":false]); return
        }
        // A looping sound plays until its key is pressed again.
        if mode == "loop", let active = sounds.removeValue(forKey: id), !active.isEmpty {
            active.forEach { $0.stop() }; reply(["type":"sound-state", "id":id, "playing":false]); return
        }
        guard sounds.values.reduce(0, { $0 + $1.count }) < 16 else { reply(["type":"error", "code":"sound_limit"]); return }
        do {
            let player = try AVAudioPlayer(contentsOf: URL(fileURLWithPath: file))
            player.volume = Float(volume); player.numberOfLoops = mode == "loop" ? -1 : 0
            guard player.prepareToPlay(), player.play() else { throw CocoaError(.fileReadUnknown) }
            sounds[id, default: []].append(player); reply(["type":"sound-state", "id":id, "playing":true])
        } catch { reply(["type":"error", "code":"sound_unavailable"]) }
    }
    func trackpadSettings() -> [String: Any] {
        let now = ProcessInfo.processInfo.systemUptime
        if now - trackpadHardwareAt >= 5 {
            trackpadHardware = TrackpadHardware.read(); trackpadHardwareAt = now
        }
        // Refresh CFPreferences' cache. This process never sets a preference;
        // synchronization therefore only brings other processes' changes in.
        CFPreferencesSynchronize(kCFPreferencesAnyApplication, kCFPreferencesCurrentUser, kCFPreferencesAnyHost)
        func preference(_ key: String) -> NSNumber? {
            CFPreferencesCopyValue(key as CFString, kCFPreferencesAnyApplication, kCFPreferencesCurrentUser, kCFPreferencesAnyHost) as? NSNumber
        }
        var settings = trackpadHardware
        settings["trackingSpeed"] = preference("com.apple.trackpad.scaling")?.doubleValue ?? 0.6875
        settings["naturalScroll"] = preference("com.apple.swipescrolldirection")?.boolValue ?? true
        return settings
    }
    func capabilities(_ settings: [String: Any]) {
        trackpadConfiguration = try? JSONSerialization.data(withJSONObject: settings, options: [.sortedKeys])
        reply(["type":"capabilities","gamepadBackend":"CoreHID","gamepadAvailable":nativeGamepadOffered(),"gamepadEntitled":hidEntitled(),"gamepadRequires":"virtual-device entitlement / OS permission","systemAvailable":accessGranted(),"textInput":true,"systemEnabled":systemEnabled,"os":"macOS","pointerMode":"position","trackpadFeel":settings,"supportedKeys":keyCodes.keys.sorted()])
    }
    func refreshTrackpadFeel() {
        let now = ProcessInfo.processInfo.systemUptime
        guard now - trackpadReadAt >= 1 else { return }
        trackpadReadAt = now
        let settings = trackpadSettings()
        if (try? JSONSerialization.data(withJSONObject: settings, options: [.sortedKeys])) != trackpadConfiguration { capabilities(settings) }
    }
    func postScroll(_ x: Double, _ y: Double, trackpad: Bool, phase: Int64 = 0, momentum: Int64 = 0) {
        guard x.isFinite, y.isFinite else { return }
        let limit = trackpad ? 8192.0 : 120.0, dx = max(-limit, min(limit, x)), dy = max(-limit, min(limit, y))
        guard let event = CGEvent(scrollWheelEvent2Source:nil, units:.pixel, wheelCount:2, wheel1:Int32(dy), wheel2:Int32(dx), wheel3:0) else { return }
        event.setIntegerValueField(.scrollWheelEventIsContinuous, value:1)
        event.setIntegerValueField(.scrollWheelEventPointDeltaAxis1, value:Int64(dy))
        event.setIntegerValueField(.scrollWheelEventPointDeltaAxis2, value:Int64(dx))
        // Quartz's setter converts the Double to the documented 16.16 field.
        event.setDoubleValueField(.scrollWheelEventFixedPtDeltaAxis1, value:dy)
        event.setDoubleValueField(.scrollWheelEventFixedPtDeltaAxis2, value:dx)
        if trackpad {
            event.setIntegerValueField(.scrollWheelEventScrollPhase, value:phase)
            event.setIntegerValueField(.scrollWheelEventMomentumPhase, value:momentum)
            postedScrollPhase = [1, 2].contains(phase) ? phase : 0
            postedMomentumPhase = [1, 2].contains(momentum) ? momentum : 0
        }
        event.send()
    }
    func handle(_ r: Report) async {
        let player=max(0,min(7,r.player ?? 0))
        switch r.type {
        case "probe": capabilities(trackpadSettings())
        case "accessibility-open":
            if recordOnly { reply(["type":"sent", "opened":"accessibility-settings"]); return }
            _ = await MainActor.run { NSWorkspace.shared.open(URL(string:"x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")!) }
        case "accessibility-fix":
            // Only the local owner API sends this command. Never reset other apps' grants.
            guard let identifier = Bundle.main.bundleIdentifier, !identifier.isEmpty else {
                reply(["type":"error", "code":"accessibility_reset_unavailable", "message":"Remove Controller+ from Accessibility, then switch it on again."]); return
            }
            if recordOnly { reply(["type":"sent", "ran":"accessibility-reset"]); return }
            let reset = Process(); reset.executableURL = URL(fileURLWithPath:"/usr/bin/tccutil")
            reset.arguments = ["reset", "Accessibility", identifier]
            reset.standardOutput = FileHandle.nullDevice; reset.standardError = FileHandle.nullDevice
            do { try reset.run(); reset.waitUntilExit() } catch { reply(["type":"error", "code":"accessibility_reset_failed", "message":"Remove Controller+ from Accessibility, then switch it on again."]); return }
            guard reset.terminationStatus == 0 else { reply(["type":"error", "code":"accessibility_reset_failed", "message":"Remove Controller+ from Accessibility, then switch it on again."]); return }
            accessibilityPrompted = false
            _ = askForAccess()
            accessibilityPrompted = true
            reply(["type":"accessibility-fix", "state":"done", "message":"Permission cleared. Switch Controller+ on in Accessibility."])
        case "front-app": reply(await FrontApps.current())
        case "audio": audio.handle(r.op ?? "", r.value)
        case "sound": sound(r)
        case "sound-stop":
            if recordOnly { reply(["type":"sent", "soundStop":r.id ?? ""]); return }
            // The sound's key or deck was deleted: nothing could stop it any more.
            if let id = r.id { sounds.removeValue(forKey: id)?.forEach { $0.stop() } }
        case "input":
            guard r.axes?.count == 4, r.buttons?.count == 16, (r.axes!+r.buttons!).allSatisfy({$0.isFinite}) else { return }
            if recordOnly { reply(["type":"sent", "gamepad":"input", "player":player, "axes":r.axes!, "buttons":r.buttons!, "report":Array(pack(axes:r.axes!,buttons:r.buttons!))]) }
            if await create(player) { do { try await send(player, axes:r.axes!, buttons:r.buttons!);lastInput[player]=ContinuousClock().now } catch { reply(["type":"error","code":"hid_report_failed","message":error.localizedDescription]) } }
        case "neutral": await neutral(player);lastInput.removeValue(forKey:player)
        case "remove": await neutral(player);await delegates[player]?.stop();devices.removeValue(forKey:player);delegates.removeValue(forKey:player);lastInput.removeValue(forKey:player)
        case "system-permission":
            systemWanted = r.enabled == true
            if systemWanted && !accessGranted() && r.prompt != false && !accessibilityPrompted {
                _ = askForAccess(); accessibilityPrompted = true
            }
            let enabled = systemWanted && accessGranted()
            let wasEnabled = systemEnabled; systemEnabled = enabled
            if wasEnabled && !enabled { resetSystem("permission") }
            systemLast = enabled ? ContinuousClock().now:nil
            reply(["type":"system-permission","enabled":systemEnabled,"granted":accessGranted(),"permissionRequired":systemWanted && !accessGranted()])
        case "system-heartbeat": if systemEnabled { systemLast = ContinuousClock().now }
        case "system":
            defer { if let id = r.typingId { reply(["type":"typing-ack","typingId":id]) } }
            guard systemEnabled, accessGranted() else { systemEnabled=false;resetSystem("permission");reply(["type":"system-permission","enabled":false]);reply(["type":"error","code":"system_not_authorized"]);return };systemLast=ContinuousClock().now
            switch r.action {
            case "move":
                guard let x = r.x, let y = r.y, x.isFinite, y.isFinite else { return }
                let limit = r.trackpad == true ? 8192.0 : 200.0
                let p=CGEvent(source:nil)?.location ?? .zero;let dx=max(-limit,min(limit,x)),dy=max(-limit,min(limit,y));let type: CGEventType=heldMouse.contains(0) ? .leftMouseDragged : heldMouse.contains(1) ? .rightMouseDragged : heldMouse.contains(2) ? .otherMouseDragged : .mouseMoved
                let event = CGEvent(mouseEventSource:nil,mouseType:type,mouseCursorPosition:CGPoint(x:p.x+dx,y:p.y+dy),mouseButton:type == .otherMouseDragged ? .center : type == .rightMouseDragged ? .right : .left)
                event?.setIntegerValueField(.mouseEventDeltaX, value:Int64(dx))
                event?.setIntegerValueField(.mouseEventDeltaY, value:Int64(dy))
                event?.send()
            case "click":
                // 0 left, 1 right, 2 middle (presets); anything else is a left click.
                let b=[1,2].contains(r.button ?? 0) ? (r.button ?? 0):0,down=r.down==true;let p=CGEvent(source:nil)?.location ?? .zero
                guard down != heldMouse.contains(b) else { return }
                if down { heldMouse.insert(b) } else { heldMouse.remove(b) }
                let type: CGEventType=b==1 ? (down ? .rightMouseDown:.rightMouseUp) : b==2 ? (down ? .otherMouseDown:.otherMouseUp) : (down ? .leftMouseDown:.leftMouseUp)
                if down {
                    let now = ProcessInfo.processInfo.systemUptime
                    let repeats = lastClickDown.map { $0.button == b && now - $0.time <= NSEvent.doubleClickInterval && hypot(p.x - $0.position.x, p.y - $0.position.y) <= 4 } ?? false
                    let count = r.count.map { max(1, min(2, $0)) } ?? (repeats ? min(3, (lastClickDown?.count ?? 0) + 1) : 1)
                    mouseClickCounts[b] = count; lastClickDown = (b, now, p, count)
                }
                let event = CGEvent(mouseEventSource:nil,mouseType:type,mouseCursorPosition:p,mouseButton:b==1 ? .right : b==2 ? .center : .left)
                event?.setIntegerValueField(.mouseEventClickState, value:Int64(mouseClickCounts[b] ?? 1))
                event?.send()
                if !down { mouseClickCounts.removeValue(forKey:b) }
            case "scroll":
                let phase = [0, 1, 2, 4, 8].contains(r.scrollPhase ?? 0) ? (r.scrollPhase ?? 0) : 0
                let momentum = [0, 1, 2, 3].contains(r.momentumPhase ?? 0) ? (r.momentumPhase ?? 0) : 0
                postScroll(r.x ?? 0, r.y ?? 0, trackpad:r.trackpad == true, phase:Int64(phase), momentum:Int64(momentum))
            case "key":
                let media=["VolumeUp":0,"VolumeDown":1,"VolumeMute":7,"MediaPlayPause":16,"MediaNext":17,"MediaPrevious":18]
                if let code=media[r.key ?? ""] { postMedia(code, r.down == true) }
                else if let key=keyCodes[r.key ?? ""] {
                    postKey(key, r.down == true, repeating: r.`repeat` == true)
                }
            case "hotkey": hotkey(r.keys ?? [])
            case "edit": editText(r.delete ?? 0,r.text ?? "")
            case "tap":
                if let key = keyCodes[r.key ?? ""], !heldKeys.contains(key) {
                    postKey(key, true)
                    postKey(key, false)
                }
            case "text": typeText(r.text ?? "")
            case "release": resetSystem()
            default: break
            }
        default: break
        }
    }
    func watchdog() async { refreshTrackpadFeel();if let time=systemLast,time.duration(to:ContinuousClock().now) > .seconds(1) { resetSystem("watchdog");systemLast=nil };for (player,time) in lastInput where time.duration(to:ContinuousClock().now) > .seconds(1) { await neutral(player);lastInput.removeValue(forKey:player) } }
    func shutdown() async { sounds.values.flatMap { $0 }.forEach { $0.stop() }; sounds.removeAll(); for player in devices.keys { await neutral(player);await delegates[player]?.stop() };resetSystem("shutdown");devices.removeAll();delegates.removeAll() }
}
enum InputHelper {
    static func run() async {
        // A fresh process can see a TCC change that a long-running helper has cached.
        // This path reads trust only: no prompt, input, front-app observer or device.
        if CommandLine.arguments.contains("--accessibility-probe") {
            reply(["type":"accessibility-probe", "trusted":accessGranted()]); return
        }
        let backend=Backend()
        if CommandLine.arguments.contains("--self-test") {
            let data=await backend.pack(axes:[-1,0,1,0.5],buttons:[1,0,1])
            var pressure=[Double](repeating:0,count:16);pressure[6]=0.5;pressure[7]=1;pressure[12]=1;pressure[15]=1
            let analog=await backend.pack(axes:[0,0,0,0],buttons:pressure)
            if backend.generic {
                guard data.count==13,data[12]==8,data[0]==5,data[2]==1,data[3]==128,data[6]==255,data[7]==127,
                      analog[10]==128,analog[11]==255,analog[12]==1 else {exit(1)}
            } else {
                guard data.count==64,data[0]==1,Array(data[1...4])==[0,128,255,191],data[5]==0x38,
                      analog[8]==128,analog[9]==255,analog[5]==1,analog[6]==8,
                      data[30]==0x1b,data[35]==0x80,data[39]==0x80,DualShock4USB.descriptor.count==507 else {exit(1)}
                let address: [UInt8] = [2,3,4,5,6,7]
                guard let calibration=try? DualShock4USB.feature(2,address:address),calibration.count==37,
                      calibration[8]==32,calibration[10]==224,
                      let serial=try? DualShock4USB.feature(0x12,address:address),serial.count==16,Array(serial[1...6])==address.reversed(),
                      let firmware=try? DualShock4USB.feature(0xa3,address:address),firmware.count==49 else {exit(1)}
                var output=Data(repeating:0,count:32);output[0]=5;output[1]=1;output[4]=128;output[5]=255
                guard let rumble=DualShock4USB.rumble(output,id:5),rumble.low==1,rumble.high==Double(128)/255 else {exit(1)}
                output[1]=2
                guard DualShock4USB.rumble(output,id:5)==nil,DualShock4USB.rumble(output.prefix(5),id:5)==nil else {exit(1)}
            }
            reply(["type":"self-test","ok":true,"reportBytes":data.count]);return
        }
        await backend.resetSystem("startup")
        await backend.handle(Report(type:"probe"))
        await FrontApps.start(backend)
        let watchdog=Task.detached { while !Task.isCancelled { try? await Task.sleep(for:.milliseconds(250));await backend.watchdog() } }
        while let line=readLine() { if line.utf8.count>16384 { continue };if let data=line.data(using:.utf8),let report=try? JSONDecoder().decode(Report.self,from:data) { await backend.handle(report) } }
        watchdog.cancel();await FrontApps.stop();await backend.shutdown()
    }
}
// The standalone helper (zip download) has its own entry point. Inside Controller+.app the main
// executable runs InputHelper.run() when started with --input-helper, so the bundle's provisioning
// profile covers the virtual-gamepad entitlement (macOS checks it for the main executable only).
#if !APP_BUNDLE
@main struct Main { static func main() async { await InputHelper.run() } }
#endif
