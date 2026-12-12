#!/bin/zsh
# Screenshot every screen with headless Chrome. Usage: _build/shots.sh
cd "$(dirname "$0")/.."
CH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
node -e '
const s=require("./_build/screens.json");
for(const x of s) console.log(x.file, x.w, x.h);
' | while read f w h; do
  "$CH" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 --window-size=${w},${h} --virtual-time-budget=1500 --screenshot="$PWD/shots/$f.png" "file://$PWD/screens/$f.html?shot" >/dev/null 2>&1
  "$CH" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 --window-size=${w},${h} --virtual-time-budget=1500 --screenshot="$PWD/shots/$f-notes.png" "file://$PWD/screens/$f.html?notes" >/dev/null 2>&1
done
ls shots
