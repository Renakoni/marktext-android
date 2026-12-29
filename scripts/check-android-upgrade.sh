#!/usr/bin/env bash
# Install and seed only a clean ephemeral CI emulator and the isolated debug package.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true ]]
serial=$(adb -e get-serialno)
[[ "$serial" =~ ^emulator-[0-9]+$ ]]
export ANDROID_SERIAL="$serial"
[[ $(adb shell getprop ro.kernel.qemu) == 1 ]]
pkg=io.github.renakoni.marktextandroid.debug
[[ -z $(adb shell pm list packages "$pkg") ]]
apk=android/app/build/outputs/apk/debug/app-debug.apk
previous=refs/previous/$apk
runner=android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
[[ $(apkanalyzer manifest application-id "$apk") == "$pkg" ]]
[[ $(apkanalyzer manifest application-id "$previous") == "$pkg" ]]
[[ $(apkanalyzer manifest application-id "$runner") == "$pkg.test" ]]
[[ $(apkanalyzer manifest version-code "$apk") -gt $(apkanalyzer manifest version-code "$previous") ]]

phase() {
  echo "Checking $1"
  result=$(adb shell am instrument -w \
    -e class io.github.renakoni.marktextandroid.WebViewUpgradeInstrumentationTest \
    -e upgradePhase "$1" "$pkg.test/androidx.test.runner.AndroidJUnitRunner")
  printf '%s\n' "$result"
  grep -Fq 'OK (1 test)' <<< "$result"
}

adb install "$previous"
adb install -t "$runner"
phase seed
phase reopen
phase takeGrant
adb install -r "$apk"
phase verify
phase readGrant
if [[ $(adb shell getprop ro.build.version.sdk) -ge 28 ]]; then
  phase noWebView
fi
