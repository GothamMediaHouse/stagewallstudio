import SwiftUI
import WebKit
import AVFoundation

struct WebAppView: UIViewRepresentable {
    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let cfg = WKWebViewConfiguration()
        cfg.setURLSchemeHandler(BundleSchemeHandler(), forURLScheme: BundleSchemeHandler.scheme)
        cfg.websiteDataStore = .default() // keeps sounds and shows between launches
        cfg.allowsInlineMediaPlayback = true
        cfg.mediaTypesRequiringUserActionForPlayback = []
        cfg.allowsAirPlayForMediaPlayback = true
        // Tell the page it is inside the native app
        let flag = WKUserScript(source: "window.__seleneNative = true;", injectionTime: .atDocumentStart, forMainFrameOnly: true)
        cfg.userContentController.addUserScript(flag)
        cfg.userContentController.add(context.coordinator, name: "selene")

        let web = WKWebView(frame: .zero, configuration: cfg)
        web.isOpaque = false
        web.backgroundColor = UIColor(red: 13/255, green: 14/255, blue: 16/255, alpha: 1)
        web.scrollView.backgroundColor = web.backgroundColor
        web.scrollView.bounces = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.uiDelegate = context.coordinator
        web.navigationDelegate = context.coordinator
        if #available(iOS 16.4, *) { web.isInspectable = true }
        context.coordinator.web = web
        web.load(URLRequest(url: URL(string: "\(BundleSchemeHandler.scheme)://localhost/index.html")!))
        return web
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKUIDelegate, WKNavigationDelegate, WKScriptMessageHandler {
        weak var web: WKWebView?

        // Messages from the page: "haptic", "back" (return from a Mac remote page)
        func userContentController(_ uc: WKUserContentController, didReceive message: WKScriptMessage) {
            guard let body = message.body as? [String: Any], let kind = body["kind"] as? String else { return }
            if kind == "haptic" { UIImpactFeedbackGenerator(style: .medium).impactOccurred() }
            if kind == "duck" { Ducking.set((body["on"] as? Bool) ?? false) }
            if kind == "export", let name = body["name"] as? String, let data = body["data"] as? String {
                // share a .selenevoicepack (AirDrop to another iPad, Files, Mail)
                let url = FileManager.default.temporaryDirectory.appendingPathComponent(name)
                try? data.data(using: .utf8)?.write(to: url)
                let vc = UIActivityViewController(activityItems: [url], applicationActivities: nil)
                if let v = web { vc.popoverPresentationController?.sourceView = v; vc.popoverPresentationController?.sourceRect = CGRect(x: v.bounds.midX, y: 60, width: 1, height: 1) }
                _ = present(vc)
            }
        }

        // The God mic and recording: the user already allowed the microphone for the app, so don't ask again per page
        @available(iOS 15.0, *)
        func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
            decisionHandler(type == .microphone ? .grant : .deny)
        }

        // window.alert / confirm / prompt as native alerts
        func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
            let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
            present(a) ?? completionHandler()
        }
        func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
            let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
            a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
            present(a) ?? completionHandler(false)
        }
        func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
            let a = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
            a.addTextField { $0.text = defaultText; $0.clearButtonMode = .whileEditing }
            a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) })
            a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(a.textFields?.first?.text) })
            present(a) ?? completionHandler(nil)
        }
        private func present(_ vc: UIViewController) -> Void? {
            guard let root = UIApplication.shared.connectedScenes.compactMap({ ($0 as? UIWindowScene)?.keyWindow }).first?.rootViewController else { return nil }
            var top = root; while let p = top.presentedViewController { top = p }
            top.present(vc, animated: true)
            return ()
        }

        // Links to other websites open in Safari; the app's own pages and a Mac's remote page (local network) stay in the app
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let url = action.request.url else { return decisionHandler(.allow) }
            if url.scheme == BundleSchemeHandler.scheme || url.scheme == "about" || url.scheme == "blob" || url.scheme == "data" { return decisionHandler(.allow) }
            if url.scheme == "http", let host = url.host, Self.isLocal(host) { return decisionHandler(.allow) }
            if action.navigationType == .linkActivated || url.scheme == "https" || url.scheme == "http" {
                UIApplication.shared.open(url); return decisionHandler(.cancel)
            }
            decisionHandler(.allow)
        }
        static func isLocal(_ h: String) -> Bool {
            h.hasSuffix(".local") || h.hasPrefix("192.168.") || h.hasPrefix("10.") || h.hasPrefix("172.") || h.hasPrefix("100.") || h == "localhost"
        }
        // When the Mac's remote page can't be reached, go back to the app
        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            let a = UIAlertController(title: "Couldn't reach the computer", message: "Check it's on the same Wi-Fi and its phone remote is on.\n\n\(error.localizedDescription)", preferredStyle: .alert)
            a.addAction(UIAlertAction(title: "OK", style: .default) { _ in
                webView.load(URLRequest(url: URL(string: "\(BundleSchemeHandler.scheme)://localhost/index.html")!))
            })
            _ = present(a)
        }
    }
}

/// Ducks other apps (Selene Play, Spotify, ...) while the mic is open or an announcement plays, using iOS's own ducking.
/// Other apps must use .mixWithOthers (Selene Play does) to keep playing quietly underneath.
enum Ducking {
    private static var on = false
    static func set(_ want: Bool) {
        guard want != on else { return }
        on = want
        let s = AVAudioSession.sharedInstance()
        var opts: AVAudioSession.CategoryOptions = [.defaultToSpeaker, .allowBluetoothA2DP, .allowAirPlay, .mixWithOthers]
        if want { opts.insert(.duckOthers) }
        do {
            if want {
                try s.setCategory(.playAndRecord, mode: .default, options: opts)
                try s.setActive(true)
            } else {
                // deactivating tells the other apps to come back up; then carry on playing ourselves
                try s.setActive(false, options: .notifyOthersOnDeactivation)
                try s.setCategory(.playAndRecord, mode: .default, options: opts)
                try s.setActive(true)
            }
        } catch { print("duck:", error) }
    }
}
