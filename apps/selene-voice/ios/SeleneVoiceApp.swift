// Selene Voice for iPhone and iPad.
// The app is the same announcer (God mic, announcements, speech, timed calls) as the Mac/Windows app: its web files are bundled in "web" and shown in a
// WKWebView served from selene://localhost/ (a real origin, so the sounds and shows it keeps in IndexedDB persist).
import SwiftUI
import AVFoundation

@main
struct SeleneVoiceApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate
    var body: some Scene {
        WindowGroup {
            WebAppView()
                .ignoresSafeArea()
                .preferredColorScheme(.dark)
                .statusBarHidden(false)
        }
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        // A PA app: play and record at once, out of the speaker (not the earpiece), to Bluetooth/AirPlay, through the silent switch
        let s = AVAudioSession.sharedInstance()
        try? s.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetoothA2DP, .allowAirPlay, .mixWithOthers])
        try? s.setActive(true)
        // A show must not go to sleep
        UIApplication.shared.isIdleTimerDisabled = true
        // after a phone call or Siri, take the audio back
        NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { n in
            guard let v = n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt, AVAudioSession.InterruptionType(rawValue: v) == .ended else { return }
            try? AVAudioSession.sharedInstance().setActive(true)
        }
        return true
    }
    func applicationDidEnterBackground(_ application: UIApplication) {
        // keep scheduled announcements and the mic going with the screen locked
        try? AVAudioSession.sharedInstance().setActive(true)
    }
    func applicationDidBecomeActive(_ application: UIApplication) {
        UIApplication.shared.isIdleTimerDisabled = true
        try? AVAudioSession.sharedInstance().setActive(true)
    }
}
