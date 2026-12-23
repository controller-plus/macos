import AppKit
import WebKit

@main @MainActor final class DesktopApp: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    private var window: NSWindow!
    private var web: WKWebView!
    private var service: Process?
    private var buffer = Data()
    private var stopping = false
    private var studioURL: URL?
    private var joinAttentionRequest: Int?
    private var normalTitle = "Controller+"
    private var joinTitle = "{0} wants to join"
    private var stoppedMessage = "The companion stopped. Reopen the app, or check whether another copy is already running."
    // Integration harness only: keep the real core/quit lifecycle without opening a window.
    private static var updateTestHeadless: Bool {
        let env = ProcessInfo.processInfo.environment
        guard CommandLine.arguments.contains("--update-test-headless"), env["CONTROLLER_PLUS_UPDATE_TEST"] == "1",
              let text = env["CONTROLLER_PLUS_UPDATE_TEST_URL"], let url = URL(string: text),
              url.scheme == "http", ["127.0.0.1", "[::1]"].contains(url.host ?? ""),
              let port = url.port, (47000...47999).contains(port), !(47800...47830).contains(port),
              url.path == "/downloads.json", url.user == nil, url.password == nil, url.query == nil, url.fragment == nil else { return false }
        return true
    }
    static func main() {
        if CommandLine.arguments.contains("--input-helper") {
            Task.detached { await InputHelper.run(); exit(0) }
            dispatchMain()
        }
        let app = NSApplication.shared
        let delegate = DesktopApp()
        app.delegate = delegate
        app.setActivationPolicy(updateTestHeadless ? .prohibited : .regular)
        withExtendedLifetime(delegate) {
            app.finishLaunching()
            if updateTestHeadless { delegate.startCore() } else { delegate.startWindow() }
            if ProcessInfo.processInfo.arguments.contains("--smoke-test") {
                DispatchQueue.main.asyncAfter(deadline: .now() + 4) {
                    print("{\"windowVisible\":\(delegate.window?.isVisible == true),\"localPageLoaded\":\(delegate.web?.url?.host == "localhost")}")
                    NSApp.terminate(nil)
                }
            }
            app.run()
        }
    }
    private func startWindow() {
        let name = Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String ?? "Controller+"
        // The studio: phones on the left, the selected phone's look and keys on the right.
        let screen = NSScreen.main?.visibleFrame.size ?? NSSize(width:1440,height:900)
        window = NSWindow(contentRect: NSRect(x:0,y:0,width:min(1320,screen.width - 40),height:min(880,screen.height - 40)),styleMask:[.titled,.closable,.miniaturizable,.resizable,.fullSizeContentView],backing:.buffered,defer:false)
        window.title = name
        normalTitle = window.title
        // A native dark app: the studio runs under a clear title bar and the window buttons float
        // over it (the page leaves them room); a thin strip along the top drags the window.
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.backgroundColor = NSColor(red:0.07,green:0.06,blue:0.10,alpha:1)
        window.minSize = NSSize(width:900,height:640)
        window.center()
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.userContentController.addUserScript(WKUserScript(source:"document.documentElement.classList.add('mac-window')",injectionTime:.atDocumentStart,forMainFrameOnly:true))
        let container = NSView(frame:window.contentView!.bounds)
        container.autoresizingMask = [.width,.height]
        web = WKWebView(frame:container.bounds,configuration:configuration)
        web.autoresizingMask = [.width,.height]
        web.allowsMagnification = false
        web.allowsLinkPreview = false
        web.navigationDelegate = self
        web.uiDelegate = self
        container.addSubview(web)
        let strip = WindowDragStrip(frame:NSRect(x:0,y:container.bounds.height - 30,width:container.bounds.width,height:30))
        strip.autoresizingMask = [.width,.minYMargin]
        container.addSubview(strip)
        window.contentView = container
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps:true)
        web.loadHTMLString("<body style='background:#20202a;color:#e8dfcd;font:18px system-ui;padding:45px'>Controller+</body>",baseURL:nil)
        startCore()
    }
    private func startCore() {
        guard let core = Bundle.main.url(forResource:"controller-plus-core",withExtension:nil) else { showError("The companion executable is missing from this app bundle.");return }
        let process = Process(),output = Pipe(),errors = Pipe()
        process.executableURL = core
        process.arguments = ["--headless","--json"]
        // This executable doubles as the input helper (--input-helper), so the virtual-gamepad
        // entitlement granted to the bundle applies to it.
        var environment = ProcessInfo.processInfo.environment
        environment["CONTROLLER_PLUS_PREFERRED_LANGUAGES"] = Locale.preferredLanguages.prefix(16).joined(separator: ":")
        if Bundle.main.object(forInfoDictionaryKey: "ControllerPlusLocalPreview") as? Bool == true,
           let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first {
            environment["CONTROLLER_PLUS_STATE_DIR"] = environment["CONTROLLER_PLUS_STATE_DIR"]
                ?? support.appendingPathComponent("Controller+ Preview").path
            environment["CONTROLLER_PLUS_PORT"] = environment["CONTROLLER_PLUS_PORT"] ?? "0"
        }
        if let executable = Bundle.main.executableURL { environment["CONTROLLER_PLUS_INPUT_HELPER"] = executable.path; environment["CONTROLLER_PLUS_INPUT_HELPER_ARGS"] = "--input-helper" }
        environment["CONTROLLER_PLUS_APP_PID"] = String(ProcessInfo.processInfo.processIdentifier)
        process.environment = environment
        process.standardOutput = output
        process.standardError = errors
        output.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            if data.isEmpty { handle.readabilityHandler = nil; return }
            Task { @MainActor in self?.received(data) }
        }
        errors.fileHandleForReading.readabilityHandler = { handle in if handle.availableData.isEmpty { handle.readabilityHandler = nil } }
        process.terminationHandler = { [weak self] _ in Task { @MainActor in guard let self, !self.stopping else { return };self.showError(self.stoppedMessage) } }
        service = process
        do { try process.run() } catch { showError("The companion could not start: " + error.localizedDescription) }
    }
    private func received(_ data: Data) {
        guard !data.isEmpty,buffer.count+data.count<65536 else{return}
        buffer.append(data)
        while let newline = buffer.firstIndex(of:10) {
            let line = buffer.prefix(upTo:newline)
            buffer.removeSubrange(...newline)
            guard let frame = try? JSONSerialization.jsonObject(with:Data(line)) as? [String:Any] else {continue}
            if let labels = frame["labels"] as? [String:String] {
                normalTitle = labels["title"] ?? "Controller+"
                joinTitle = labels["join"] ?? "{0} wants to join"
                stoppedMessage = labels["stopped"] ?? "The companion stopped. Reopen the app, or check whether another copy is already running."
                if window?.titleVisibility == .hidden { window?.title = normalTitle }
            }
            if frame["type"] as? String == "update-quit" { stopping = true; NSApp.terminate(nil); return }
            if frame["type"] as? String == "attention", frame["reason"] as? String == "join" { joinAttention(); continue }
            if frame["type"] as? String == "join-requests", let phones = frame["phones"] as? [[String:Any]] {
                if let name = phones.first?["name"] as? String { window?.title = "● " + joinTitle.replacingOccurrences(of: "{0}", with: name) }
                else { window?.title = normalTitle }
                window?.titleVisibility = phones.isEmpty ? .hidden : .visible
                if phones.isEmpty { cancelJoinAttention() }
                continue
            }
            guard frame["type"] as? String == "ready",let text = frame["ownerURL"] as? String,let url = URL(string:text),url.scheme == "http",url.host == "localhost" else {continue}
            studioURL = url
            web?.load(URLRequest(url:url))
        }
    }
    // macOS can end the page's own process, for example when memory runs short, and the window would
    // stay blank. The phones are not affected: they talk to the companion, not to this page.
    func webViewWebContentProcessDidTerminate(_ webView:WKWebView) {
        Task { @MainActor in
            try? await Task.sleep(for:.seconds(1))
            guard let studioURL, !stopping else { return }
            webView.load(URLRequest(url:studioURL))
        }
    }
    private func joinAttention() {
        // A game keeps focus. A critical request bounces until this app is opened.
        guard !Self.updateTestHeadless, !NSApp.isActive, joinAttentionRequest == nil else { return }
        joinAttentionRequest = NSApp.requestUserAttention(.criticalRequest)
    }
    private func cancelJoinAttention() {
        if let request = joinAttentionRequest { NSApp.cancelUserAttentionRequest(request) }
        joinAttentionRequest = nil
    }
    func applicationDidBecomeActive(_ notification: Notification) { cancelJoinAttention() }
    private func showError(_ text:String) {
        if Self.updateTestHeadless { fputs(text + "\n", stderr); NSApp.terminate(nil); return }
        let label = NSTextField(wrappingLabelWithString:text)
        label.textColor = .labelColor
        label.font = .systemFont(ofSize:18)
        label.frame = NSRect(x:35,y:window.contentView!.bounds.height-130,width:window.contentView!.bounds.width-70,height:100)
        label.autoresizingMask = [.width,.minYMargin]
        window.contentView = NSView(frame:window.contentView!.bounds)
        window.contentView?.addSubview(label)
    }
    func webView(_ webView:WKWebView,decidePolicyFor navigationAction:WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = navigationAction.request.url else{return .cancel}
        // A link with `download` (exporting a deck or a preset) saves a file where the owner picks,
        // and only a file the local page made: a blob from localhost, or localhost itself.
        if navigationAction.shouldPerformDownload {
            let local = url.host == "localhost" || (url.scheme == "blob" && url.absoluteString.hasPrefix("blob:http://localhost:"))
            return local ? .download : .cancel
        }
        if url.scheme == "about" || url.host == "localhost" {return .allow}
        if navigationAction.navigationType == .linkActivated && ["http","https"].contains(url.scheme ?? "") {NSWorkspace.shared.open(url)}
        // Report a problem: a draft to the support address, in the person's own mail app. Nothing
        // is sent until they send it there.
        if navigationAction.navigationType == .linkActivated && url.scheme == "mailto",
           URLComponents(url:url,resolvingAgainstBaseURL:false)?.path.lowercased() == "hello@controller.plus" {NSWorkspace.shared.open(url)}
        return .cancel
    }
    func webView(_ webView:WKWebView,navigationAction:WKNavigationAction,didBecome download:WKDownload) {download.delegate = self}
    func webView(_ webView:WKWebView,navigationResponse:WKNavigationResponse,didBecome download:WKDownload) {download.delegate = self}
    func download(_ download:WKDownload,decideDestinationUsing response:URLResponse,suggestedFilename:String) async -> URL? {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = suggestedFilename
        panel.canCreateDirectories = true
        return await panel.beginSheetModal(for:window) == .OK ? panel.url : nil
    }
    // File inputs: a sound for a deck key, or a deck or preset to import.
    func webView(_ webView:WKWebView,runOpenPanelWith parameters:WKOpenPanelParameters,initiatedByFrame frame:WKFrameInfo) async -> [URL]? {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = false
        panel.canChooseFiles = true
        return await panel.beginSheetModal(for:window) == .OK ? panel.urls : nil
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender:NSApplication)->Bool {true}
    func applicationWillTerminate(_ notification:Notification) {stopping = true;if service?.isRunning == true{service?.terminate()}}
}

/// The top of the window, over the studio: drags the window like a title bar, and a double click
/// zooms it (the title bar itself is clear and the studio shows through).
final class WindowDragStrip: NSView {
    override var mouseDownCanMoveWindow: Bool { true }
    override func mouseDown(with event: NSEvent) {
        if event.clickCount == 2 { window?.performZoom(nil) } else { window?.performDrag(with: event) }
    }
}
