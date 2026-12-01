#!/bin/bash
# MOVIE MAX cloud broadcaster: opens the /output page in a hidden browser and
# sends picture + graphics + sound to the HostHerb RTMPS server, 24/7.
# If the browser crashes or freezes, or FFmpeg stops, it is started again automatically.
set -uo pipefail

# Built in on purpose: Railway variables are ignored, so nothing needs configuring
# and an old saved variable can never point the broadcaster at a dead channel.
OUTPUT_URL="https://moviemaxtv.luofilm.site/output"
RTMP_URL="rtmps://source.hostherb.com:1936"
STREAM_KEY="hhv_618ac55d3de796a5276687e3d372c0a9891308698a25eb9f"
TARGET="${RTMP_URL%/}/${STREAM_KEY}"

WIDTH="${SCREEN_WIDTH:-1280}"
HEIGHT="${SCREEN_HEIGHT:-720}"
FPS="${FPS:-25}"
VB="${VIDEO_BITRATE:-2500k}"
AB="${AUDIO_BITRATE:-128k}"
STATUS=/tmp/broadcast-status
say() { echo "$(date -u +%FT%TZ) $*"; }

# Clear anything left over from a previous run. Without this, a crash left the old
# virtual screen and sound running, and every restart failed with
# "server already running" / "Daemon startup failed" forever.
clean_leftovers() {
  pkill -9 -f "ffmpeg .*x11grab" 2>/dev/null || true
  pkill -9 -f chrome-profile 2>/dev/null || true
  pkill -9 -f /app/watchdog.js 2>/dev/null || true
  pulseaudio --kill 2>/dev/null || true
  pkill -9 -x pulseaudio 2>/dev/null || true
  pkill -9 -x Xvfb 2>/dev/null || true
  sleep 1
  rm -rf /tmp/.X99-lock /tmp/.X11-unix/X99 /tmp/pulse /tmp/runtime-app/pulse /home/app/.config/pulse 2>/dev/null || true
  mkdir -p /tmp/pulse /tmp/runtime-app /tmp/.X11-unix 2>/dev/null || true
  chmod 700 /tmp/pulse /tmp/runtime-app 2>/dev/null || true
}
clean_leftovers

say "Starting virtual screen ${WIDTH}x${HEIGHT}"
Xvfb :99 -screen 0 "${WIDTH}x${HEIGHT}x24" -ac +extension GLX +render -noreset >/tmp/xvfb.log 2>&1 &
XVFB_PID=$!
for i in $(seq 1 20); do [ -e /tmp/.X11-unix/X99 ] && break; sleep 0.5; done
if ! kill -0 "$XVFB_PID" 2>/dev/null; then
  say "ERROR: virtual screen could not start"; tail -n 5 /tmp/xvfb.log; exit 1
fi

say "Starting sound"
pulseaudio --daemonize=yes --exit-idle-time=-1 --log-target=stderr \
  --load="module-native-protocol-unix socket=/tmp/pulse/native auth-anonymous=1" \
  --load="module-null-sink sink_name=tv_sink" \
  --load="module-always-sink" || { say "ERROR: sound could not start"; exit 1; }
export OUTPUT_URL
export PULSE_SERVER=unix:/tmp/pulse/native
for i in $(seq 1 20); do pactl info >/dev/null 2>&1 && break; sleep 1; done
pactl set-default-sink tv_sink

start_browser() {
  say "Opening ${OUTPUT_URL}"
  rm -rf /tmp/chrome-profile
  chromium \
    --no-sandbox --disable-dev-shm-usage --disable-gpu \
    --disable-background-timer-throttling --disable-renderer-backgrounding \
    --disable-backgrounding-occluded-windows \
    --autoplay-policy=no-user-gesture-required \
    --no-first-run --no-default-browser-check --disable-session-crashed-bubble \
    --disable-features=Translate,MediaRouter,OptimizationHints --disable-infobars \
    --disable-extensions --disable-component-update --disable-sync --disable-background-networking \
    --renderer-process-limit=1 --js-flags="--max-old-space-size=${JS_MEMORY_MB:-512}" \
    --remote-debugging-address=127.0.0.1 --remote-debugging-port=9222 \
    --user-data-dir=/tmp/chrome-profile \
    --window-position=0,0 --window-size="${WIDTH},${HEIGHT}" --kiosk \
    "${OUTPUT_URL}" >/tmp/chrome.log 2>&1 &
  CHROME_PID=$!
  echo "$CHROME_PID" > /tmp/chrome.pid
}

# Keeps the browser open forever: if it closes, or the watchdog closes it
# after a crash, it opens again within 3 seconds.
keep_browser() {
  while true; do
    start_browser
    wait "$CHROME_PID"
    say "Browser stopped - opening it again"
    sleep 3
  done
}

cleanup() {
  trap - INT TERM EXIT
  echo "stopped" > "$STATUS"
  kill "${FFMPEG_PID:-}" "${KEEPER_PID:-}" "${WATCHDOG_PID:-}" "${XVFB_PID:-}" 2>/dev/null || true
  clean_leftovers
  exit 0
}
trap cleanup INT TERM EXIT

keep_browser &
KEEPER_PID=$!
# Watchdog: reloads the page if it crashes ("Aw, Snap!"), freezes or fails to load.
node /app/watchdog.js &
WATCHDOG_PID=$!
say "Waiting for the page to load"
sleep 20

while true; do
  # If the virtual screen or sound died, start everything fresh instead of
  # retrying FFmpeg forever against a dead screen.
  if ! kill -0 "$XVFB_PID" 2>/dev/null; then say "Virtual screen stopped - full restart"; exit 1; fi
  if ! pactl info >/dev/null 2>&1; then say "Sound stopped - full restart"; exit 1; fi
  say "Sending to ${RTMP_URL%/}/****"
  echo "sending" > "$STATUS"
  ffmpeg -hide_banner -loglevel warning \
    -thread_queue_size 1024 \
    -f x11grab -draw_mouse 0 -framerate "$FPS" -video_size "${WIDTH}x${HEIGHT}" -i :99.0 \
    -thread_queue_size 1024 \
    -f pulse -i tv_sink.monitor \
    -map 0:v:0 -map 1:a:0 \
    -c:v libx264 -preset "${X264_PRESET:-veryfast}" -threads "${ENCODER_THREADS:-2}" -tune zerolatency -profile:v high \
    -pix_fmt yuv420p -r "$FPS" -g "$((FPS * 2))" -keyint_min "$((FPS * 2))" -sc_threshold 0 \
    -b:v "$VB" -maxrate "$VB" -bufsize "$(( ${VB%k} * 2 ))k" \
    -c:a aac -b:a "$AB" -ar 44100 -ac 2 \
    -fflags +bitexact -metadata encoder="obs-output module (libobs version 30.2.3)" \
    -rtmp_flashver "FMLE/3.0 (compatible; FMSc/1.0)" \
    -f flv -flvflags no_duration_filesize "$TARGET" &
  FFMPEG_PID=$!
  wait "$FFMPEG_PID"
  say "Sending stopped (code $?) - trying again in 5 seconds"
  echo "retrying" > "$STATUS"
  sleep 5
done
