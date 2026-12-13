# Selene Play (Mac, Windows, iPhone/iPad)

Walk-in and background music for venues and house staff: playlists, automatic crossfades, mic ducking,
a daily start / fade-out schedule, phone remote (port 53410) and OSC for Companion (port 53400).
Part of the Selene audio family (with Selene Cue). Not on the Hub; built unlocked (license tier not decided).

    npm install && npm start
    Install Selene Play (Mac).command   builds, signs (Releases/apple-signing.sh), installs; PC version alongside

renderer/ is also the iPhone/iPad app and public/selene/play/ on the website (web-shim.js keeps music and playlists in IndexedDB).
The library is saved automatically: ~/Library/Application Support/Selene Play/library.json on the Mac.
