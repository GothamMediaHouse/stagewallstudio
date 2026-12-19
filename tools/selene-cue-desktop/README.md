# Selene Cue desktop (Electron)

Source for the Mac and Windows app. Not served by the website (only public/ is).
renderer/ matches public/selene/cue/ (the iPhone/iPad build) except the sound library:
copy renderer/library/ from the iOS project web/library/ (real recordings, SOURCES.md) before building.

    npm install && npm start
    npx electron-builder --mac   # or --win
