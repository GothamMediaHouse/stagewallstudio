# Selene Voice 0.1.0

Announcer for shows, part of the Selene audio family (Gotham Media House). Not on the Hub; built unlocked (license tier to decide).

- **God mic**: hold TALK (or hold Space) or LATCH it on. Low cut, presence and compressor on the mic, a safety limiter on the output,
  optional chime before the mic opens, and anything playing is ducked under the mic.
- **Announcements**: typed text (text to speech), recorded with the mic (saved as WAV in Documents/Selene Voice/Recordings), or imported files.
  Each has a chime before/after, level, play once/2x/3x, a key (1-9, 0, Q...), group and colour.
- **Text to speech**: on Mac it renders with macOS voices (`say`), on Windows with Windows voices (System.Speech), to a cached WAV,
  so speech goes to the chosen output, through ducking and the limiter. "Say now" bar speaks anything typed, instantly.
  Browser/iPhone/iPad use the device's own voices.
- **Show calls**: one dialog makes the usual audience calls (house open, 15, 5, take your seats, phones) or company calls
  (half hour, quarter, five, beginners) from the start time, and schedules them by time of day.
- **Schedule** (per day of week, hold switch) and **as-run log** (what went out, when, triggered by what; CSV export).
- **Control**: OSC in on UDP 53200 (`/voice/play/3`, `/voice/stop`, `/voice/talk/on|off|toggle`, `/voice/say "text"`, `/voice/chime`,
  `/voice/schedule/on|off`). HTTP for Companion: `GET http://host:53210/api/play/3?k=PIN`. Phone remote at `http://host:53210/?k=PIN` (QR in Settings).
  OSC out on mic open/close and announcement start/end (duck music in Selene Cue, mute a stage mic on a desk).
- Show files `.selenevoice`; web/iPad export `.selenevoicepack` (show + sounds).

## Layout
- `app/` Electron app (Mac + Windows). `npm install && npm start`. appId `com.gothammediahouse.selenevoice`.
  `build/entitlements.mac.plist` includes audio-input (needed for the mic with hardened runtime); NSMicrophoneUsageDescription is in package.json.
- `app/renderer/` the whole UI; `web-shim.js` makes it run in a browser / iPhone / iPad (IndexedDB storage).
- `ios/` SwiftUI + WKWebView wrapper like Selene Cue's (copy `app/renderer` into `ios/SeleneVoice/web`). See `ios/Info-additions.plist.txt`.
  Needs a device test: the God mic in WKWebView uses getUserMedia from the selene:// scheme.

## In this repo
- `public/selene/voice/` is the app's UI (renderer). It is also the web / iPhone / iPad version at showcallerstudio.com/selene/voice/.
- `apps/selene-voice/` holds the desktop (Electron) and iOS wrapper files. To build: copy `public/selene/voice/` to `renderer/` next to
  `main.js`, then `npm install` and electron-builder (see the Install scripts on the Mac).
