#!/usr/bin/env bash
# Generate the Flutter platform folders (android/ios) around mobile/lib and patch them for the test VPS.
# Usage: scripts/setup_mobile.sh [API_BASE]     e.g. scripts/setup_mobile.sh http://203.0.113.10:8088
set -euo pipefail
cd "$(dirname "$0")/../mobile"
API_BASE="${1:-http://10.0.2.2:8088}"
if [ ! -d android ]; then
  flutter create --org et.delalaye --project-name destabet_mobile --platforms android,ios . >/dev/null
  rm -f test/widget_test.dart   # template test for the counter app, not ours
fi
flutter pub get
python3 - <<'PY'
import pathlib, re
m = pathlib.Path("android/app/src/main/AndroidManifest.xml")
s = m.read_text()
if "android.permission.INTERNET" not in s:
    s = s.replace("<application", '<uses-permission android:name="android.permission.INTERNET"/>\n    <application', 1)
if "usesCleartextTraffic" not in s:   # http:// test VPS; remove once the server has HTTPS (docker compose --profile https)
    s = s.replace("<application", '<application\n        android:usesCleartextTraffic="true"', 1)
m.write_text(s)
g = pathlib.Path("android/app/build.gradle.kts")
if g.exists():
    t = g.read_text()
    t = re.sub(r"minSdk = flutter\.minSdkVersion", "minSdk = 24", t)   # webview_flutter needs API 24+
    g.write_text(t)
p = pathlib.Path("ios/Runner/Info.plist")
if p.exists() and "NSAppTransportSecurity" not in p.read_text():
    p.write_text(p.read_text().replace("<dict>", "<dict>\n\t<key>NSAppTransportSecurity</key>\n\t<dict><key>NSAllowsArbitraryLoads</key><true/></dict>", 1))
print("patched AndroidManifest.xml / build.gradle.kts / Info.plist")
PY
flutter analyze --no-fatal-infos
flutter test
echo "Run on a device/emulator:  cd mobile && flutter run --dart-define=API_BASE=$API_BASE"
echo "Release APK:               cd mobile && flutter build apk --release --dart-define=API_BASE=$API_BASE"
