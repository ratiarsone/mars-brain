# MARS Brain bridge: the only process that talks to llama-server for the view.
# - Serves www/ (fixed file list) and /state on 127.0.0.1 only. /state and /quit need the per-start token.
# - Polls llama-server /slots every 250 ms and /metrics every 2 s (one poller, however many pages are open).
# - Keeps NUMBERS ONLY from a fixed list. Prompt and answer text are never stored, logged or sent.
#   If /slots ever carries text fields (LLAMA_SERVER_SLOTS_DEBUG set), the bridge stops reading /slots.
# - GPU: one long-running nvidia-smi (1 sample/s): temperature, power, limit, utilization per GPU.
# Standard library only. usage: python3 -I bridge.py [--port 7880]
import json, os, re, secrets, subprocess, sys, threading, time, urllib.request
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler

HERE = os.path.dirname(os.path.abspath(__file__))
WWW = os.path.join(HERE, "www")
LLAMA = "http://127.0.0.1:8090"
PORT = int(sys.argv[sys.argv.index("--port") + 1]) if "--port" in sys.argv else 7880
SLOTS_EVERY, METRICS_EVERY = 0.25, 2.0          # hard limits from the brief: never faster than 250 ms
TOKEN = secrets.token_hex(16)
FILES = {"/": ("index.html", "text/html; charset=utf-8"),
         "/brain.js": ("brain.js", "text/javascript"),
         "/journey.js": ("journey.js", "text/javascript"),
         "/entrance.js": ("entrance.js", "text/javascript"),
         "/balls.js": ("balls.js", "text/javascript"),
         "/stream.js": ("stream.js", "text/javascript"),
         "/road.js": ("road.js", "text/javascript"),
         "/flow.js": ("flow.js", "text/javascript"),
         "/walkthrough.js": ("walkthrough.js", "text/javascript"),
         "/wordjourney.js": ("wordjourney.js", "text/javascript"),
         "/wordsprites.js": ("wordsprites.js", "text/javascript"),
         "/framing.js": ("framing.js", "text/javascript"),
         "/tourcaption.js": ("tourcaption.js", "text/javascript"),
         "/brain.json": ("brain.json", "application/json"),
         "/vendor/three.module.js": ("vendor/three.module.js", "text/javascript"),
         "/vendor/three.core.js": ("vendor/three.core.js", "text/javascript"),
         "/fonts/libre-baskerville-italic.woff2": ("fonts/libre-baskerville-italic.woff2", "font/woff2"),
         "/fonts/open-sans-light.woff2": ("fonts/open-sans-light.woff2", "font/woff2")}
SLOT_NUMS = ("id", "id_task", "is_processing", "n_prompt_tokens", "n_prompt_tokens_processed", "n_prompt_tokens_cache")
METRIC_RE = re.compile(rb"^llamacpp:([a-z_]+) ([0-9.eE+-]+)$")   # unlabeled numeric series only
TEXT_KEYS = ("prompt", "generated")

state = {"slots": [], "metrics": {}, "gpu": {}, "llama_ok": False, "slots_refused": False,
         "polls": {"slots": 0, "metrics": 0}, "page_fps": None, "started": time.time()}
lock = threading.Lock()
quit_ev = threading.Event()


def get(path, timeout=1.0):
    with urllib.request.urlopen(LLAMA + path, timeout=timeout) as r:
        return r.read()


def poll_slots():
    nxt = time.monotonic()
    while not quit_ev.is_set():
        nxt += SLOTS_EVERY
        try:
            if not state["slots_refused"]:
                raw = json.loads(get("/slots"))
                out, refused = [], False
                for s in raw if isinstance(raw, list) else []:
                    if any(k in s for k in TEXT_KEYS):
                        refused = True
                        break
                    d = {k: s[k] for k in SLOT_NUMS if isinstance(s.get(k), (int, float, bool))}
                    nt = (s.get("next_token") or [{}])[0]
                    d["n_decoded"] = nt.get("n_decoded") if isinstance(nt.get("n_decoded"), int) else 0
                    d["has_next_token"] = bool(nt.get("has_next_token"))
                    out.append(d)
                del raw
                with lock:
                    if refused:
                        state["slots_refused"], state["slots"] = True, []
                        print("slots carry text fields: /slots polling stopped", flush=True)
                    else:
                        state["slots"] = out
                    state["llama_ok"] = True
                    state["polls"]["slots"] += 1
        except Exception:
            with lock:
                state["llama_ok"] = False
        quit_ev.wait(max(0.0, nxt - time.monotonic()))
        if nxt < time.monotonic() - 1:   # fell behind (sleep/suspend): do not burst
            nxt = time.monotonic()


def poll_metrics():
    while not quit_ev.is_set():
        try:
            m = {}
            for line in get("/metrics").splitlines():
                g = METRIC_RE.match(line)
                if g:
                    m[g.group(1).decode()] = float(g.group(2))
            with lock:
                state["metrics"] = m
                state["polls"]["metrics"] += 1
        except Exception:
            pass
        quit_ev.wait(METRICS_EVERY)


def poll_gpu():
    q = "index,temperature.gpu,power.draw,power.limit,utilization.gpu"
    while not quit_ev.is_set():
        p = subprocess.Popen(["nvidia-smi", f"--query-gpu={q}", "--format=csv,noheader,nounits", "-lms", "1000"],
                             stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
        try:
            for line in p.stdout:
                if quit_ev.is_set():
                    break
                try:
                    i, t, pw, lim, u = [x.strip() for x in line.split(",")]
                    with lock:
                        state["gpu"][i] = {"temp": float(t), "power": float(pw), "limit": float(lim), "util": float(u)}
                except ValueError:
                    pass
        finally:
            p.terminate()
        quit_ev.wait(5)


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):  # no request log
        pass

    def send(self, code, body, ctype="application/json"):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def authed(self):
        return secrets.compare_digest(self.headers.get("x-mars-brain-token", ""), TOKEN)

    def do_GET(self):
        path, _, query = self.path.partition("?")
        if path in FILES:
            name, ctype = FILES[path]
            with open(os.path.join(WWW, name), "rb") as f:
                return self.send(200, f.read(), ctype)
        if path == "/state" and self.authed():
            m = re.search(r"(?:^|&)fps=([0-9.]{1,5})(?:&|$)", query)
            with lock:
                if m:
                    state["page_fps"] = float(m.group(1))
                body = json.dumps({**state, "t": time.time()}).encode()
            return self.send(200, body)
        self.send(404 if path not in ("/state",) else 403, b"{}")

    def do_POST(self):
        if self.path == "/quit" and self.authed():
            self.send(200, b"{}")
            quit_ev.set()
            return
        self.send(403, b"{}")


def main():
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), H)
    srv.daemon_threads = True
    for fn in (poll_slots, poll_metrics, poll_gpu):
        threading.Thread(target=fn, daemon=True).start()
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    print(f"MARS Brain: http://127.0.0.1:{PORT}/?token={TOKEN}", flush=True)
    try:
        quit_ev.wait()
    except KeyboardInterrupt:
        pass
    quit_ev.set()
    srv.shutdown()
    print("MARS Brain bridge stopped", flush=True)


if __name__ == "__main__":
    main()
