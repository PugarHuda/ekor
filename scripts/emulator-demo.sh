#!/usr/bin/env bash
# Drives Ekor on an Android emulator with Solana Mobile's fakewallet: screenshots + screen recording in out/.
set -u
OUT=out; mkdir -p $OUT
PKG=fun.ekor.app
n=0

shot() { dump >/dev/null; n=$((n+1)); echo "$(( $(date +%s) - ${T0:-$(date +%s)} )) $1" >> "$OUT/marks.txt"; adb exec-out screencap -p > "$OUT/$(printf %02d $n)-$1.png"; adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; adb pull /sdcard/ui.xml "$OUT/$(printf %02d $n)-$1.xml" >/dev/null 2>&1; }
# A slow CI emulator pops "isn't responding" dialogs over the app: answer "Wait" and dump again.
dump() {
  for i in 1 2 3; do
    adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; x=$(adb shell cat /sdcard/ui.xml)
    case "$x" in *"isn't responding"*)
      adb shell input tap $(echo "$x" | tr '>' '\n' | grep 'text="Wait"' | sed -nE 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' | awk '{print int(($1+$3)/2), int(($2+$4)/2)}'); sleep 2;;
    *) break;; esac
  done
  echo "$x"
}
# Center of the first node whose whole text or content-desc matches the regex (case-insensitive).
find_xy() {
  dump | tr '>' '\n' | grep -iE "(text|content-desc)=\"($1)\"" | head -1 \
    | sed -nE 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' \
    | awk '{print int(($1+$3)/2), int(($2+$4)/2)}'
}
tap() { # tap <regex> [tries]
  for i in $(seq 1 "${2:-15}"); do
    xy=$(find_xy "$1"); if [ -n "$xy" ]; then adb shell input tap $xy; echo "tapped '$1' at $xy"; return 0; fi; sleep 2
  done; echo "NOT FOUND: $1"; return 1
}
scroll_to() { for i in $(seq 1 12); do [ -n "$(find_xy "$1")" ] && return 0; adb shell input swipe 540 1700 540 700 300; sleep 1; done; return 1; }
wallet_ok() { sleep 6; shot "wallet-$1"; tap 'AUTHORIZE|APPROVE|ALLOW|CONNECT|SIGN|OK' 10; }

adb shell settings put global hide_error_dialogs 1
adb shell settings put global anr_show_background 0
adb shell settings put system show_touches 1  # taps visible in the recording
sleep 30  # let the launcher settle after boot
adb install -r fakewallet.apk; adb install -r ekor.apk
adb shell pm grant $PKG android.permission.POST_NOTIFICATIONS 2>/dev/null
# screenrecord stops at 180 s, so further segments pick up where the previous one ends.
adb shell settings put system show_touches 1 # the recording shows every tap
adb shell 'screenrecord --bit-rate 6000000 /sdcard/demo1.mp4; screenrecord --bit-rate 6000000 /sdcard/demo2.mp4; screenrecord --bit-rate 6000000 /sdcard/demo3.mp4' & REC=$!
T0=$(date +%s)  # marks.txt: seconds into demo.mp4 for each screenshot

adb shell monkey -p $PKG -c android.intent.category.LAUNCHER 1 >/dev/null; sleep 12; shot how
tap 'Let.s play' 5; sleep 3; shot home
tap 'Connect wallet|Connect.*' && wallet_ok connect; sleep 5; shot connected
tap 'Weekly League.*' ; sleep 6; shot league
tap 'Check token safety' && sleep 6 && shot token-card
tap 'Hide details'; sleep 1
# The pinned draft bar hides the 3rd row, so take at most 2 visible rows per tier: 2 Fresh, 2 Mid, 1 Established.
pick() { # pick <filter> <count>
  tap "$1"; sleep 2
  for i in $(seq 1 "$2"); do
    xy=$(dump | tr '>' '\n' | grep -E 'text="Liquidity ' | sed -n "${i}p" | sed -nE 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' | awk '{print int(($1+$3)/2), int(($2+$4)/2)}')
    [ -n "$xy" ] && adb shell input tap $xy && sleep 1
  done
}
pick 'Fresh' 2; pick 'Mid' 2; pick 'Established' 1
# Over the salary cap in this week's pool: drop the Established pick, and the second Mid, for the cheapest tokens left.
for swap in 'Established' 'Mid'; do
  dump | grep -q 'over the salary cap' || break
  tap "$swap" 3; sleep 1; xy=$(dump | tr '>' '\n' | grep -E 'text="Liquidity ' | sed -n 1p | sed -nE 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' | awk '{print int(($1+$3)/2), int(($2+$4)/2)}')
  [ -n "$xy" ] && adb shell input tap $xy && sleep 1
  tap 'Fresh' 3; sleep 1; xy=$(dump | tr '>' '\n' | grep -E 'text="Liquidity ' | sed -n 3p | sed -nE 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' | awk '{print int(($1+$3)/2), int(($2+$4)/2)}')
  [ -n "$xy" ] && adb shell input tap $xy && sleep 1
done
# Bench: with five picked, a token with salary 12 or less goes on the bench (its salary sits in the right column).
tap 'All' 3; sleep 2
for i in 1 2 3 4 5 6; do
  xy=$(dump | tr '>' '\n' | grep -E 'text="(8|9|10|11|12)"' | sed -nE 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' | awk '$1>800 && $2>950 && $4<1700 {print int(($1+$3)/2), int(($2+$4)/2); exit}')
  [ -n "$xy" ] && { adb shell input tap $xy; echo "bench at $xy"; break; }
  adb shell input swipe 540 1500 540 1000 300; sleep 1
done
sleep 2
adb shell input swipe 540 700 540 1900 300; sleep 1; shot team
scroll_to 'Lock team.*|.*over the salary cap|Pick .* more|Pick at least.*|At most.*'; shot draft-bottom
tap 'Lock team.*' && wallet_ok sign; sleep 20; shot entered
# Late swap: tap the captain's chip in Your five, then the first replacement offered, and sign.
tap '.*\(C\)' 5 && sleep 2 && tap 'Salary .*' 5 && wallet_ok swap; sleep 12; shot swapped
adb shell input swipe 540 800 540 1800 300; sleep 8; shot board
# League chat: every message is signed by the wallet.
scroll_to 'Talk your picks up' && tap 'Talk your picks up' 3 && adb shell input text 'My%sfive%swill%soutlast%syours' && adb shell input keyevent KEYCODE_BACK && sleep 1 && tap 'Send' 3 && wallet_ok chat; sleep 8; shot chat
adb shell input swipe 540 600 540 2000 300; sleep 1; for i in 1 2 3 4; do adb shell input swipe 540 700 540 1900 200; done; sleep 1; tap 'Invite via QR' && sleep 3 && shot qr
# What a scanned token QR opens (the camera can't see a QR in CI, so open the same route by deep link).
adb shell am start -a android.intent.action.VIEW -d "ekor://token/DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263" $PKG >/dev/null; sleep 10; shot token-scan
adb shell am start -a android.intent.action.VIEW -d "ekor://radar" $PKG >/dev/null; sleep 8; shot radar
adb shell am start -a android.intent.action.VIEW -d "ekor://create" $PKG >/dev/null; sleep 4; shot create
# A private head-to-head league for a friend: created on devnet, opens on its invite QR.
tap 'Friday long shots' 3 && adb shell input text 'Demo%sduel' && adb shell input keyevent KEYCODE_BACK; sleep 1
tap 'Head-to-head' 3; tap '10 SKR' 3; scroll_to 'Create league' && tap 'Create league' 3 && wallet_ok create; sleep 18; shot league-created
# The entry fee is paid in devnet SKR: the faucet tops the wallet up.
scroll_to 'Get 100 SKR' && tap 'Get 100 SKR' 3 && wallet_ok faucet; sleep 10; shot faucet
# A league that has locked: live scores, the race and the Ekor Index (LIVE_LEAGUE defaults to Weekly League #1).
adb shell am start -a android.intent.action.VIEW -d "ekor://league/${LIVE_LEAGUE:-2}" $PKG >/dev/null; sleep 9; shot live-league
adb shell input swipe 540 1800 540 900 900; sleep 4; shot live-board
# An NFC invite tag: the emulator has no NFC radio, so send the intent Android would raise for the tag.
adb shell am force-stop $PKG; adb shell am start -a android.nfc.action.NDEF_DISCOVERED -d "ekor://league/2" $PKG >/dev/null; sleep 12; shot nfc-tag
# Bahasa Indonesia: switch the language on the home screen, then back to English.
adb shell am start -a android.intent.action.VIEW -d "ekor:///" $PKG >/dev/null; sleep 5
scroll_to 'Bahasa Indonesia' && tap 'Bahasa Indonesia' 3 && sleep 2 && adb shell input swipe 540 600 540 1800 300 && sleep 1 && shot bahasa && scroll_to 'English' && tap 'English' 3
adb shell input keyevent KEYCODE_HOME; sleep 2; shot home-screen

adb shell pkill -INT screenrecord; sleep 3; adb shell pkill -INT screenrecord; sleep 3; adb shell pkill -INT screenrecord; wait $REC 2>/dev/null; sleep 3
adb pull /sdcard/demo1.mp4 $OUT/demo1.mp4; adb pull /sdcard/demo2.mp4 $OUT/demo2.mp4; adb pull /sdcard/demo3.mp4 $OUT/demo3.mp4
adb logcat -d -s ReactNativeJS:V > $OUT/react-native.log
ls -la $OUT
