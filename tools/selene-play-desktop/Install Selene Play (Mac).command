#!/bin/bash
# Builds Selene Play from this folder and installs it in Applications (replacing an older copy).
# Also builds the PC (Windows) installer and portable app alongside.
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
echo
echo "Installing Selene Play. This takes a few minutes the first time."
command -v node >/dev/null || { echo "Node.js is needed: https://nodejs.org (install the LTS version, then run this again)"; open "https://nodejs.org/en/download"; read -r -p "Press Return to close"; exit 1; }
set -e
osascript -e 'quit app "Selene Play"' >/dev/null 2>&1 || true
sleep 1
npm install --no-audit --no-fund
ARCH=$( [ "$(uname -m)" = "arm64" ] && echo --arm64 || echo --x64 )
# Signed with the Developer ID certificate when this Mac has it (Releases/apple-signing.sh), otherwise for this Mac only.
if [ -f ../Releases/apple-signing.sh ]; then
  source ../Releases/apple-signing.sh
else
  SIGN_ARGS=(-c.mac.identity=- -c.mac.hardenedRuntime=false)
  sc_notarize() { :; }
fi
npx electron-builder --mac dir $ARCH "${SIGN_ARGS[@]}" --publish never
APP=$(ls -dt dist/mac*/"Selene Play.app" | head -1)
sc_notarize "$APP" || true
ZARCH=${ARCH#--}; ZVER=$(node -p "require('./package.json').version")
ditto -c -k --sequesterRsrc --keepParent "$APP" "dist/Selene-Play-$ZVER-mac-$ZARCH.zip" && echo "Saved dist/Selene-Play-$ZVER-mac-$ZARCH.zip"
rm -rf "/Applications/Selene Play.app"
cp -R "$APP" /Applications/
xattr -dr com.apple.quarantine "/Applications/Selene Play.app" 2>/dev/null || true
echo
echo "Installed. Opening Selene Play…"
open "/Applications/Selene Play.app"
