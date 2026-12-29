#!/usr/bin/env bash
# This test owns a fresh CI emulator and only exercises the isolated debug identity.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true ]]
serial=$(adb -e get-serialno)
[[ "$serial" =~ ^emulator-[0-9]+$ ]]
export ANDROID_SERIAL="$serial"
[[ $(adb shell getprop ro.kernel.qemu) == 1 ]]
pkg=io.github.renakoni.marktextandroid.debug
apk=android/app/build/outputs/apk/debug/app-debug.apk
runner=android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
[[ $(apkanalyzer manifest application-id "$apk") == "$pkg" ]]
[[ $(apkanalyzer manifest application-id "$runner") == "$pkg.test" ]]
[[ -z $(adb shell pm list packages "$pkg") ]]

phase() {
  echo "Checking native session $1"
  result=$(adb shell am instrument -w \
    -e class io.github.renakoni.marktextandroid.NativeRoundTripTest \
    -e sessionPhase "$1" "$pkg.test/androidx.test.runner.AndroidJUnitRunner")
  printf '%s\n' "$result"
  grep -Fq 'OK (1 test)' <<< "$result"
}

adb install "$apk"
adb install -t "$runner"
phase edit
adb shell am force-stop "$pkg"
phase coldOpen
if [[ $(adb shell getprop ro.build.version.sdk) -ge 28 ]]; then
  adb shell am force-stop "$pkg"
  phase fallback
fi
