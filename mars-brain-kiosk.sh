#!/bin/bash
# MARS Brain on MARS's own monitor (fix notes section 27). Not started at boot.
#   mars-brain-kiosk.sh          start (from the MARS desktop or over SSH); returns at once, runs in the background
#   mars-brain-kiosk.sh stop     stop the view and the bridge
#   mars-brain-kiosk.sh status   is it running, which port, page fps
# Starts bridge.py on 127.0.0.1:7880 (nice 10), opens Firefox in its own kiosk profile on DISPLAY=:1,
# and stops both when either ends: hold Esc for 2 s on the screen, Alt+F4, or "stop". It has no time limit.
set -eu
D=$HOME/llm/mars-brain
PORT=7880
PROFILE=$HOME/snap/firefox/common/mars-brain-kiosk
RUN=${XDG_RUNTIME_DIR:-/run/user/$(id -u)}/mars-brain
mkdir -p -m 700 "$RUN"
PIDF=$RUN/kiosk.pid
export DISPLAY=${DISPLAY:-:1}
export XAUTHORITY=${XAUTHORITY:-/run/user/$(id -u)/gdm/Xauthority}

running() { [ -f "$PIDF" ] && kill -0 "$(cat "$PIDF")" 2>/dev/null; }

case "${1:-start}" in
  stop)
    if running; then kill "$(cat "$PIDF")"; for _ in $(seq 1 20); do running || break; sleep 0.5; done; fi
    running && { echo "still running (pid $(cat "$PIDF"))" >&2; exit 1; }
    rm -f "$PIDF"; echo "MARS Brain stopped"; exit 0 ;;
  status)
    if running; then
      TOK=$(grep -oE "token=[0-9a-f]+" "$RUN/bridge.log" | head -1 | cut -d= -f2)
      FPS=$(curl -s -H "x-mars-brain-token: $TOK" "http://127.0.0.1:$PORT/state" | python3 -I -c 'import json,sys; d=json.load(sys.stdin); print(d.get("page_fps"), "fps; llama ok:", d.get("llama_ok"), "; slots polls:", d["polls"]["slots"])' 2>/dev/null || echo "bridge not answering")
      echo "running (pid $(cat "$PIDF")), 127.0.0.1:$PORT, page $FPS"
    else echo "not running"; fi
    exit 0 ;;
  start) ;;
  run) ;;
  *) echo "usage: $0 [start|stop|status]" >&2; exit 2 ;;
esac

if [ "${1:-start}" = start ]; then
  running && { echo "already running (pid $(cat "$PIDF"))" >&2; exit 1; }
  if ss -ltnH | awk '{print $4}' | grep -q ":$PORT\$"; then echo "port $PORT is busy" >&2; exit 1; fi
  : > "$RUN/kiosk.log"; chmod 600 "$RUN/kiosk.log"
  setsid "$0" run >> "$RUN/kiosk.log" 2>&1 < /dev/null &
  echo $! > "$PIDF"
  for _ in $(seq 1 40); do grep -q "token=" "$RUN/bridge.log" 2>/dev/null && break; sleep 0.25; done
  echo "MARS Brain started (pid $(cat "$PIDF")); runs until you hold Esc for 2 s on the screen, or: $0 stop"
  exit 0
fi

# --- run: the supervisor (pid in $PIDF) ---
L=$RUN/bridge.log; : > "$L"; chmod 600 "$L"
nice -n 10 python3 -I "$D/bridge.py" --port "$PORT" > "$L" 2>&1 &
BR=$!
FF=
cleanup() {
  [ -n "$FF" ] && kill "$FF" 2>/dev/null || true
  kill "$BR" 2>/dev/null || true
  wait 2>/dev/null || true
  rm -f "$PIDF"
}
trap cleanup EXIT
trap 'exit 0' TERM INT
for _ in $(seq 1 40); do grep -q "MARS Brain: http" "$L" && break; sleep 0.25; done
URL=$(grep -oE "http://127\.0\.0\.1:$PORT/\?token=[0-9a-f]+" "$L" | head -1 || true)
[ -n "$URL" ] || { echo "bridge did not start; see $L"; exit 1; }
mkdir -p "$PROFILE"; cp "$D/kiosk-user.js" "$PROFILE/user.js"
firefox --new-instance --profile "$PROFILE" --kiosk "$URL" &
FF=$!
wait -n "$BR" "$FF" || true
echo "$(date '+%F %T') ended"
