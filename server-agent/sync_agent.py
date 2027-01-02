#!/usr/bin/env python3
"""
Metro Mine — All-in-One Local Server Sync, HTTPS Map Tunnels & Interactive Telegram Bot
Zero external dependencies (Python 3.10+ stdlib only).

User features in @metromine_server_bot:
  - Interactive Reply Keyboard: Онлайн / Карта и Схема / Подключение / Подать заявку
  - /start, /status, /map, /connect, /apply <MinecraftNick>

Admin features (Litsy + Xander):
  - Instant whitelist cards with [✅ Одобрить] / [❌ Отклонить] buttons -> auto RCON `whitelist add`
  - /requests — list pending whitelist applications
  - /wl add <nick> | /wl remove <nick> | /wl list
  - /say <message> — broadcast announcement in Minecraft server chat
  - /cmd <command> — execute any server console command via RCON
  - /admin — live tunnel URLs, server status, admin command cheatsheet
"""

import base64
from datetime import datetime, timezone
import gzip
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import re
import socket
import struct
import subprocess
import threading
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent


def load_env(path: Path):
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


load_env(BASE_DIR / ".env")

SUPABASE_URL = os.environ.get("SUPABASE_URL", "https://efiwcnouyiejzqvcbvop.supabase.co").rstrip("/")
AGENT_SECRET = os.environ.get("AGENT_SECRET", "")
PORTAL_URL = os.environ.get("PORTAL_URL", "https://metromine.ru/")
RADMIN_IP = os.environ.get("RADMIN_IP", "26.88.179.150:25565")
MC_HOST = os.environ.get("MC_HOST", "127.0.0.1")
MC_PORT = int(os.environ.get("MC_PORT", "25565"))
SQUAREMAP_PORT = int(os.environ.get("SQUAREMAP_PORT", "8081"))
BLUEMAP_PORT = int(os.environ.get("BLUEMAP_PORT", "8082"))
MTR_MAP_PORT = int(os.environ.get("MTR_MAP_PORT", "8888"))
PACK_HTTP_PORT = int(os.environ.get("PACK_HTTP_PORT", "8089"))
PACK_PUBLIC_HOST = os.environ.get("PACK_PUBLIC_HOST", "127.0.0.1")
PACK_BUILD_VERSION = os.environ.get("PACK_BUILD_VERSION", "2027.01.02")
PACK_FILE = Path(os.environ.get("PACK_FILE", str(BASE_DIR.parent / "packs" / "MetroMine-Server-Pack.zip")))
CLOUDFLARED_EXE = os.environ.get("CLOUDFLARED_EXE", r"D:\metro-mine-server\tools\cloudflared.exe")
WORLD_DIR = os.environ.get("WORLD_DIR", r"D:\metro-mine-server\world")
SERVER_DIR = os.environ.get("SERVER_DIR", r"D:\metro-mine-server")
JAVA_EXE = os.environ.get(
    "JAVA_EXE",
    r"C:\Program Files\Eclipse Adoptium\jre-21.0.13.10002-hotspot\bin\java.exe",
)
RCON_PORT = int(os.environ.get("RCON_PORT", "25575"))
RCON_PASSWORD = os.environ.get("RCON_PASSWORD", "")
TG_BOT_TOKEN = os.environ.get("TG_BOT_TOKEN", "")
TG_ADMIN_CHAT_IDS = [
    x.strip()
    for x in os.environ.get("TG_ADMIN_CHAT_IDS", os.environ.get("TG_ADMIN_CHAT_ID", "")).split(",")
    if x.strip()
]
SYNC_INTERVAL = int(os.environ.get("SYNC_INTERVAL", "20"))


# ---------------- Supabase Edge Function Helper ----------------
def agent_call(payload: dict, retries: int = 3):
    if not AGENT_SECRET:
        raise RuntimeError("AGENT_SECRET is not set in server-agent/.env")
    url = f"{SUPABASE_URL}/functions/v1/agent-sync"
    data = json.dumps(payload).encode("utf-8")
    last_err = None
    for attempt in range(retries):
        req = urllib.request.Request(
            url,
            data=data,
            headers={
                "Content-Type": "application/json",
                "x-agent-secret": AGENT_SECRET,
                "Connection": "close",
                "User-Agent": "MetroMine-Agent/2.0",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                raw = resp.read().decode("utf-8")
                return json.loads(raw) if raw else {}
        except Exception as e:
            last_err = e
            if attempt < retries - 1:
                time.sleep(0.8 * (attempt + 1))
                continue
            raise last_err


def upsert_state(key: str, payload: dict, merge: bool = False):
    return agent_call({"action": "upsert_state", "key": key, "payload": payload, "merge": merge})


# ---------------- Cloudflare Quick Tunnels Manager ----------------
TUNNEL_URL_RE = re.compile(r"https://(?!api\.)[a-z0-9-]+\.trycloudflare\.com")
tunnel_urls = {"squaremap_url": "", "bluemap_url": "", "mtr_map_url": ""}
tunnel_procs = {}
tunnel_lock = threading.Lock()
last_status = {"online": False, "players_online": 0, "players_max": 20, "player_list": [], "version": "1.20.1 Fabric + MTR 4.0.5"}


def _run_tunnel_loop(name: str, config_key: str, local_port: int):
    exe = Path(CLOUDFLARED_EXE)
    if not exe.exists():
        print(f"[TUNNEL:{name}] cloudflared not found at {exe}", flush=True)
        return
    while True:
        try:
            proc = subprocess.Popen(
                [str(exe), "tunnel", "--url", f"http://127.0.0.1:{local_port}", "--no-autoupdate"],
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                encoding="utf-8",
                errors="replace",
            )
            with tunnel_lock:
                tunnel_procs[config_key] = proc
            for line in proc.stdout:
                m = TUNNEL_URL_RE.search(line)
                if m:
                    url = m.group(0)
                    with tunnel_lock:
                        prev_url = tunnel_urls.get(config_key)
                        if prev_url != url:
                            tunnel_urls[config_key] = url
                            print(f"[TUNNEL:{name}] LIVE -> {url}", flush=True)
                            try:
                                upsert_state("config", {config_key: url}, merge=True)
                                print(f"[TUNNEL:{name}] Published {config_key} to Supabase!", flush=True)
                                if prev_url:
                                    send_admin_log(f"🔗 <b>Обновился туннель {esc_html(name)}:</b>\n{url}")
                            except Exception as e:
                                print(f"[TUNNEL:{name}] Supabase publish error: {e}", flush=True)
            proc.wait()
            print(f"[TUNNEL:{name}] exited (code {proc.returncode}), restarting in 3s...", flush=True)
        except Exception as e:
            print(f"[TUNNEL:{name}] error: {e}", flush=True)
        time.sleep(3)


def restart_tunnels(which: str = "all") -> str:
    """Terminate active cloudflared process(es) so their supervisor threads cleanly respawn fresh HTTPS URLs."""
    keys = ["squaremap_url", "bluemap_url", "mtr_map_url"] if which == "all" else [which]
    restarted = []
    with tunnel_lock:
        for k in keys:
            proc = tunnel_procs.get(k)
            if proc is not None and proc.poll() is None:
                try:
                    proc.terminate()
                    restarted.append(k)
                except Exception:
                    pass
    if not restarted:
        return "⚠️ Активные процессы туннелей не найдены (возможно, уже перезапускаются)."
    labels = {"squaremap_url": "Squaremap (2D)", "bluemap_url": "BlueMap (3D)", "mtr_map_url": "MTR Live Trains"}
    names = [labels.get(k, k) for k in restarted]
    return f"🔗 Перезапущены туннели: <b>{', '.join(names)}</b>.\nНовые HTTPS-ссылки автоматически опубликуются на сайт через ~5–8 сек!"


def start_tunnels():
    for name, key, port in [
        ("Squaremap", "squaremap_url", SQUAREMAP_PORT),
        ("BlueMap", "bluemap_url", BLUEMAP_PORT),
        ("MTR Live Trains", "mtr_map_url", MTR_MAP_PORT),
    ]:
        threading.Thread(target=_run_tunnel_loop, args=(name, key, port), daemon=True).start()


# ---------------- Localhost Resourcepack & Build Version HTTP Server ----------------
_pack_meta_cache = {"mtime": -1.0, "size": -1, "sha1": ""}
_pack_meta_lock = threading.Lock()


def get_pack_meta() -> dict:
    """Return cached SHA-1, size, and URL metadata for MetroMine-Server-Pack.zip."""
    p = PACK_FILE
    if not p.exists():
        return {
            "available": False,
            "build_version": PACK_BUILD_VERSION,
            "pack_sha1": "",
            "pack_size": 0,
            "pack_url": f"http://{PACK_PUBLIC_HOST}:{PACK_HTTP_PORT}/MetroMine-Server-Pack.zip",
            "portal_url": PORTAL_URL,
        }
    st = p.stat()
    with _pack_meta_lock:
        if _pack_meta_cache["mtime"] != st.st_mtime or _pack_meta_cache["size"] != st.st_size:
            h = hashlib.sha1()
            with p.open("rb") as f:
                while True:
                    chunk = f.read(1024 * 1024)
                    if not chunk:
                        break
                    h.update(chunk)
            _pack_meta_cache["mtime"] = st.st_mtime
            _pack_meta_cache["size"] = st.st_size
            _pack_meta_cache["sha1"] = h.hexdigest().lower()
            _sync_server_properties_pack(_pack_meta_cache["sha1"])
        sha1_hex = _pack_meta_cache["sha1"]
    return {
        "available": True,
        "build_version": PACK_BUILD_VERSION,
        "pack_sha1": sha1_hex,
        "pack_size": st.st_size,
        "updated_at": datetime.fromtimestamp(st.st_mtime, tz=timezone.utc).isoformat(),
        "pack_url": f"http://{PACK_PUBLIC_HOST}:{PACK_HTTP_PORT}/MetroMine-Server-Pack.zip",
        "portal_url": PORTAL_URL,
    }


def _sync_server_properties_pack(sha1_hex: str):
    """Keep D:\\Metro-Mine-Server\\server.properties resource-pack URL and SHA-1 in sync."""
    props_path = Path(SERVER_DIR) / "server.properties"
    if not props_path.exists() or not sha1_hex:
        return
    try:
        escaped_url = f"http\\://{PACK_PUBLIC_HOST}\\:{PACK_HTTP_PORT}/MetroMine-Server-Pack.zip"
        prompt_text = "Metro Mine — фирменный ресурспак поездов и экранов (metromine.ru)"
        lines = props_path.read_text(encoding="utf-8", errors="ignore").splitlines()
        updates = {
            "resource-pack": escaped_url,
            "resource-pack-sha1": sha1_hex,
            "resource-pack-prompt": prompt_text,
        }
        seen = set()
        new_lines = []
        changed = False
        for ln in lines:
            if "=" in ln and not ln.lstrip().startswith("#"):
                k = ln.split("=", 1)[0].strip()
                if k in updates:
                    seen.add(k)
                    want = f"{k}={updates[k]}"
                    if ln != want:
                        changed = True
                    new_lines.append(want)
                    continue
            new_lines.append(ln)
        for k, v in updates.items():
            if k not in seen:
                new_lines.append(f"{k}={v}")
                changed = True
        if changed:
            props_path.write_text("\n".join(new_lines) + "\n", encoding="utf-8")
            print(f"[PACK-HTTP] Synced server.properties resource-pack SHA-1 -> {sha1_hex[:12]}...", flush=True)
    except Exception as e:
        print(f"[PACK-HTTP] server.properties sync err: {e}", flush=True)


class _PackHTTPHandler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass  # Keep console clean

    def _send_pack(self, send_body: bool):
        meta = get_pack_meta()
        if not meta["available"]:
            self.send_error(404, "MetroMine-Server-Pack.zip not found")
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/zip")
        self.send_header("Content-Length", str(meta["pack_size"]))
        self.send_header("ETag", f'"{meta["pack_sha1"]}"')
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        if send_body:
            try:
                with PACK_FILE.open("rb") as f:
                    while True:
                        buf = f.read(262144)
                        if not buf:
                            break
                        self.wfile.write(buf)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def do_HEAD(self):
        if self.path.split("?", 1)[0] == "/MetroMine-Server-Pack.zip":
            self._send_pack(send_body=False)
        else:
            self.send_error(404)

    def do_GET(self):
        clean_path = self.path.split("?", 1)[0]
        if clean_path == "/MetroMine-Server-Pack.zip":
            self._send_pack(send_body=True)
        elif clean_path in ("/pack-meta.json", "/pack_version.json", "/"):
            meta = get_pack_meta()
            body = json.dumps(meta, ensure_ascii=False).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            self.wfile.write(body)
        else:
            self.send_error(404)


def start_pack_http_server():
    def _serve():
        try:
            meta = get_pack_meta()
            srv = ThreadingHTTPServer(("0.0.0.0", PACK_HTTP_PORT), _PackHTTPHandler)
            print(
                f"[PACK-HTTP] Serving {PACK_FILE.name} on http://{PACK_PUBLIC_HOST}:{PACK_HTTP_PORT}/MetroMine-Server-Pack.zip "
                f"(SHA-1: {meta['pack_sha1'][:12]}..., ver={PACK_BUILD_VERSION})",
                flush=True,
            )
            srv.serve_forever()
        except Exception as e:
            print(f"[PACK-HTTP] Failed to bind port {PACK_HTTP_PORT}: {e}", flush=True)

    threading.Thread(target=_serve, daemon=True).start()


# ---------------- Minecraft SLP Ping ----------------
def _pack_varint(val: int) -> bytes:
    out = bytearray()
    while True:
        b = val & 0x7F
        val >>= 7
        if val:
            b |= 0x80
        out.append(b)
        if not val:
            break
    return bytes(out)


def _read_varint(sock: socket.socket) -> int:
    num = 0
    for i in range(5):
        b = sock.recv(1)
        if not b:
            raise EOFError("Socket closed")
        val = b[0]
        num |= (val & 0x7F) << (7 * i)
        if not (val & 0x80):
            return num
    raise ValueError("VarInt too big")


def ping_minecraft(host: str, port: int) -> dict:
    try:
        with socket.create_connection((host, port), timeout=3) as s:
            host_b = host.encode("utf-8")
            handshake = b"\x00" + _pack_varint(763) + _pack_varint(len(host_b)) + host_b + struct.pack(">H", port) + b"\x01"
            s.sendall(_pack_varint(len(handshake)) + handshake)
            s.sendall(b"\x01\x00")
            _read_varint(s)
            _read_varint(s)
            json_len = _read_varint(s)
            buf = bytearray()
            while len(buf) < json_len:
                chunk = s.recv(json_len - len(buf))
                if not chunk:
                    break
                buf.extend(chunk)
            info = json.loads(buf.decode("utf-8"))
            players = info.get("players", {})
            return {
                "online": True,
                "players_online": players.get("online", 0),
                "players_max": players.get("max", 20),
                "player_list": [p.get("name", "") for p in players.get("sample", []) if p.get("name")],
                "version": info.get("version", {}).get("name", "1.20.1 Fabric"),
            }
    except Exception:
        return {
            "online": False,
            "players_online": 0,
            "players_max": 20,
            "player_list": [],
            "version": "1.20.1 Fabric + MTR 4.0.5",
        }


# ---------------- Minecraft RCON Client ----------------
def _mc_offline_uuid(nick: str) -> str:
    raw = bytearray(hashlib.md5(("OfflinePlayer:" + nick).encode("utf-8")).digest())
    raw[6] = (raw[6] & 0x0F) | 0x30  # version 3
    raw[8] = (raw[8] & 0x3F) | 0x80  # IETF variant
    return str(uuid.UUID(bytes=bytes(raw)))


def _run_rcon_raw(command: str) -> str:
    if not RCON_PASSWORD:
        return "RCON не настроен"
    with socket.create_connection((MC_HOST, RCON_PORT), timeout=4) as s:
        def send_pkt(req_id, ptype, body):
            payload = struct.pack("<ii", req_id, ptype) + body.encode("utf-8") + b"\x00\x00"
            s.sendall(struct.pack("<i", len(payload)) + payload)

        def recv_pkt():
            raw_len = s.recv(4)
            if len(raw_len) < 4:
                return None, None, ""
            length = struct.unpack("<i", raw_len)[0]
            data = bytearray()
            while len(data) < length:
                part = s.recv(length - len(data))
                if not part:
                    break
                data.extend(part)
            req_id, ptype = struct.unpack("<ii", data[:8])
            return req_id, ptype, data[8:-2].decode("utf-8", errors="ignore")

        send_pkt(1, 3, RCON_PASSWORD)
        rid, _, _ = recv_pkt()
        if rid == -1:
            raise RuntimeError("RCON authentication failed")
        send_pkt(2, 2, command)
        _, _, resp = recv_pkt()
        return resp.strip()


def run_rcon(command: str) -> str:
    """Execute RCON command, with case-sensitive offline-UUID handling for `whitelist add/remove`."""
    cmd_clean = command.strip().lstrip("/")
    m_add = re.match(r"^whitelist\s+add\s+([A-Za-z0-9_]{2,32})$", cmd_clean, flags=re.IGNORECASE)
    if m_add and SERVER_DIR:
        nick = m_add.group(1)
        wl_path = Path(SERVER_DIR) / "whitelist.json"
        exact_uuid = _mc_offline_uuid(nick)
        try:
            wl = json.loads(wl_path.read_text(encoding="utf-8")) if wl_path.exists() else []
            if not isinstance(wl, list):
                wl = []
            wl = [e for e in wl if str(e.get("name", "")).lower() != nick.lower()]
            wl.append({"uuid": exact_uuid, "name": nick})
            wl_path.write_text(json.dumps(wl, ensure_ascii=False, indent=2), encoding="utf-8")
            rel = _run_rcon_raw("whitelist reload") if RCON_PASSWORD else "saved"
            return f"Added {nick} to the whitelist (offline UUID: {exact_uuid}; {rel})"
        except Exception as e:
            print(f"[WL] offline add fallback to RCON for {nick}: {e}", flush=True)

    m_rem = re.match(r"^whitelist\s+remove\s+([A-Za-z0-9_]{2,32})$", cmd_clean, flags=re.IGNORECASE)
    if m_rem and SERVER_DIR:
        nick = m_rem.group(1)
        wl_path = Path(SERVER_DIR) / "whitelist.json"
        try:
            if wl_path.exists():
                wl = json.loads(wl_path.read_text(encoding="utf-8"))
                before = len(wl)
                wl = [e for e in wl if str(e.get("name", "")).lower() != nick.lower()]
                if len(wl) != before:
                    wl_path.write_text(json.dumps(wl, ensure_ascii=False, indent=2), encoding="utf-8")
                    rel = _run_rcon_raw("whitelist reload") if RCON_PASSWORD else "saved"
                    return f"Removed {nick} from the whitelist ({rel})"
                return f"{nick} is not in the whitelist"
        except Exception as e:
            print(f"[WL] offline remove fallback to RCON for {nick}: {e}", flush=True)

    return _run_rcon_raw(command)


# ---------------- World Region (.mca) Compact Chunk Scanner ----------------
def scan_world_chunks(world_dir: str) -> dict | None:
    if not world_dir:
        return None
    region_dir = Path(world_dir) / "region"
    if not region_dir.is_dir():
        return None

    regions = []
    total_chunks = 0
    mca_re = re.compile(r"^r\.(-?\d+)\.(-?\d+)\.mca$")

    for f in region_dir.iterdir():
        m = mca_re.match(f.name)
        if not m:
            continue
        rx, rz = int(m.group(1)), int(m.group(2))
        try:
            with f.open("rb") as fp:
                header = fp.read(4096)
            if len(header) < 4096:
                continue
            bits = bytearray(128)
            cnt = 0
            for idx in range(1024):
                if header[idx * 4 : idx * 4 + 4] != b"\x00\x00\x00\x00":
                    bits[idx >> 3] |= 1 << (idx & 7)
                    cnt += 1
            if cnt > 0:
                total_chunks += cnt
                regions.append([rx, rz, base64.b64encode(bytes(bits)).decode("ascii")])
        except Exception:
            continue

    return {"regions": regions, "regions_count": len(regions), "chunks_count": total_chunks}


# ---------------- Server Process Control (Java 21 + Aikar G1GC) ----------------
server_action_lock = threading.Lock()
MC_JVM_FLAGS = [
    "-Xms4G", "-Xmx8G",
    "-XX:+UseG1GC",
    "-XX:+ParallelRefProcEnabled",
    "-XX:MaxGCPauseMillis=200",
    "-XX:+UnlockExperimentalVMOptions",
    "-XX:+DisableExplicitGC",
    "-XX:+AlwaysPreTouch",
    "-XX:G1NewSizePercent=30",
    "-XX:G1MaxNewSizePercent=40",
    "-XX:G1HeapRegionSize=8M",
    "-XX:G1ReservePercent=20",
    "-XX:G1HeapWastePercent=5",
    "-XX:G1MixedGCCountTarget=4",
    "-XX:InitiatingHeapOccupancyPercent=15",
    "-XX:G1MixedGCLiveThresholdPercent=90",
    "-XX:G1RSetUpdatingPauseTimePercent=5",
    "-XX:SurvivorRatio=32",
    "-XX:+PerfDisableSharedMem",
    "-XX:MaxTenuringThreshold=1",
    "-jar", "server.jar", "nogui",
]


def is_mc_process_running() -> bool:
    if ping_minecraft(MC_HOST, MC_PORT).get("online"):
        return True
    try:
        out = subprocess.check_output(
            [
                "powershell", "-NoProfile", "-Command",
                "(Get-CimInstance Win32_Process -Filter \"Name like 'java%'\") | "
                "Where-Object { $_.CommandLine -like '*server.jar*' } | "
                "Select-Object -ExpandProperty ProcessId",
            ],
            text=True,
            timeout=6,
        ).strip()
        return bool(out)
    except Exception:
        return False


def notify_other_admins(actor_chat_id, text: str):
    for cid in TG_ADMIN_CHAT_IDS:
        if str(cid) == str(actor_chat_id):
            continue
        try:
            send_msg(cid, text)
        except Exception:
            pass


def _do_start_server(chat_id, actor: str):
    if not server_action_lock.acquire(blocking=False):
        send_msg(chat_id, "⏳ Уже выполняется запуск или перезапуск сервера, подожди пару секунд.")
        return
    try:
        if is_mc_process_running():
            send_msg(chat_id, "✅ Сервер уже запущен (или прямо сейчас грузится)!")
            return
        java_path = Path(JAVA_EXE)
        srv_dir = Path(SERVER_DIR)
        if not java_path.exists() or not (srv_dir / "server.jar").exists():
            send_msg(chat_id, f"❌ Не найден Java 21 или server.jar в <code>{esc_html(str(srv_dir))}</code>.")
            return

        send_msg(chat_id, "▶️ <b>Запускаю сервер Metro Mine на Java 21 + Aikar G1GC...</b>\nНапишу, как только поднимется (~15 сек).")
        notify_other_admins(chat_id, f"▶️ Админ <b>{esc_html(actor)}</b> запустил сервер Metro Mine.")

        creation_flags = 0
        if os.name == "nt":
            creation_flags = subprocess.CREATE_NEW_CONSOLE | subprocess.CREATE_NEW_PROCESS_GROUP
        subprocess.Popen(
            [str(java_path)] + MC_JVM_FLAGS,
            cwd=str(srv_dir),
            creationflags=creation_flags,
        )

        t0 = time.time()
        for _ in range(50):
            time.sleep(1)
            if ping_minecraft(MC_HOST, MC_PORT).get("online"):
                elapsed = int(time.time() - t0)
                send_msg(chat_id, f"🟢 <b>Сервер Metro Mine ЗАПУЩЕН за {elapsed} сек!</b>\nМожно заходить 🎮 (BlueMap догрузится ещё через ~30 сек).")
                return
        send_msg(chat_id, "⚠️ Сервер не ответил за 50 сек — проверь консоль или <code>latest.log</code>.")
    except Exception as e:
        send_msg(chat_id, f"❌ Ошибка запуска сервера: <code>{esc_html(str(e))}</code>")
    finally:
        server_action_lock.release()


def _do_stop_or_restart_server(chat_id, actor: str, restart: bool = False):
    if not server_action_lock.acquire(blocking=False):
        send_msg(chat_id, "⏳ Уже выполняется операция с сервером, подожди.")
        return
    try:
        action_word = "Перезагружаю" if restart else "Останавливаю"
        if is_mc_process_running():
            send_msg(chat_id, f"{'🔄' if restart else '🛑'} <b>{action_word} сервер...</b> Сохраняю мир.")
            notify_other_admins(
                chat_id,
                f"{'🔄' if restart else '🛑'} Админ <b>{esc_html(actor)}</b> {'перезагружает' if restart else 'останавливает'} сервер Metro Mine.",
            )
            try:
                run_rcon(f"say [Metro Mine] {'Перезапуск' if restart else 'Остановка'} сервера через 3 сек...")
                time.sleep(2)
                run_rcon("save-all flush")
                time.sleep(2)
                run_rcon("stop")
            except Exception as e:
                send_msg(chat_id, f"❌ Не удалось отправить RCON stop: <code>{esc_html(str(e))}</code>")
                return

            for _ in range(30):
                time.sleep(1)
                if not is_mc_process_running():
                    break
            else:
                send_msg(chat_id, "⚠️ Сервер слишком долго останавливается — проверь консоль.")
                return
        elif not restart:
            send_msg(chat_id, "ℹ️ Сервер и так уже остановлен.")
            return

        if not restart:
            send_msg(chat_id, "🛑 <b>Сервер Metro Mine безопасно остановлен.</b>\nЧтобы включить снова — жми <code>/server_start</code> или кнопку в <b>⚙️ Админка</b>.")
            return

        # Restart: launch cleanly right after shutdown
        java_path = Path(JAVA_EXE)
        srv_dir = Path(SERVER_DIR)
        creation_flags = 0
        if os.name == "nt":
            creation_flags = subprocess.CREATE_NEW_CONSOLE | subprocess.CREATE_NEW_PROCESS_GROUP
        subprocess.Popen(
            [str(java_path)] + MC_JVM_FLAGS,
            cwd=str(srv_dir),
            creationflags=creation_flags,
        )
        t0 = time.time()
        for _ in range(50):
            time.sleep(1)
            if ping_minecraft(MC_HOST, MC_PORT).get("online"):
                elapsed = int(time.time() - t0)
                send_msg(chat_id, f"🟢 <b>Сервер перезагружен и снова ОНЛАЙН за {elapsed} сек!</b>")
                return
        send_msg(chat_id, "⚠️ Сервер запущен, но не ответил за 50 сек — проверь <code>latest.log</code>.")
    except Exception as e:
        send_msg(chat_id, f"❌ Ошибка операции: <code>{esc_html(str(e))}</code>")
    finally:
        server_action_lock.release()


def fetch_live_tps_report() -> str:
    sc = ""
    try:
        sc = run_rcon("servercore status")
    except Exception as e:
        return f"❌ Сервер недоступен по RCON: <code>{esc_html(str(e))}</code>"
    tps_lines = []
    try:
        log_path = Path(SERVER_DIR) / "logs" / "latest.log"
        start_size = log_path.stat().st_size if log_path.exists() else 0
        run_rcon("spark tps")
        time.sleep(0.8)
        if log_path.exists():
            with log_path.open("r", encoding="utf-8", errors="replace") as f:
                f.seek(start_size)
                chunk = f.read()
            for ln in chunk.splitlines():
                if "[⚡]" in ln:
                    clean = ln.split("[⚡]", 1)[1].strip()
                    if clean:
                        tps_lines.append(clean)
    except Exception:
        pass
    parts = ["📊 <b>Статус и TPS Metro Mine</b>"]
    if tps_lines:
        parts.append("<b>Spark:</b>\n<code>" + esc_html("\n".join(tps_lines)) + "</code>")
    if sc:
        parts.append("<b>ServerCore:</b>\n<code>" + esc_html(sc) + "</code>")
    return "\n\n".join(parts)


# ---------------- Live Admin Event Logging ----------------
PREFS_FILE = BASE_DIR / "bot_prefs.json"
prefs_lock = threading.Lock()


def _load_prefs() -> dict:
    try:
        if PREFS_FILE.exists():
            return json.loads(PREFS_FILE.read_text(encoding="utf-8"))
    except Exception:
        pass
    return {"logs_muted": []}


def _save_prefs(data: dict):
    try:
        PREFS_FILE.write_text(json.dumps(data, indent=2), encoding="utf-8")
    except Exception:
        pass


def is_logs_enabled(chat_id) -> bool:
    with prefs_lock:
        muted = set(str(x) for x in _load_prefs().get("logs_muted", []))
    return str(chat_id) not in muted


def toggle_logs(chat_id) -> bool:
    with prefs_lock:
        data = _load_prefs()
        muted = set(str(x) for x in data.get("logs_muted", []))
        scid = str(chat_id)
        if scid in muted:
            muted.remove(scid)
            enabled = True
        else:
            muted.add(scid)
            enabled = False
        data["logs_muted"] = sorted(muted)
        _save_prefs(data)
    return enabled


def send_admin_log(message_html: str):
    if not TG_BOT_TOKEN or not TG_ADMIN_CHAT_IDS:
        return
    ts = time.strftime("%H:%M:%S")
    full_text = f"<code>[{ts}]</code> {message_html}"
    for cid in TG_ADMIN_CHAT_IDS:
        if not is_logs_enabled(cid):
            continue
        try:
            send_msg(cid, full_text)
        except Exception as e:
            print(f"[LOG] send to {cid} err: {e}", flush=True)


JOIN_RE = re.compile(r"\[Server thread/INFO\]: ([A-Za-z0-9_]{2,32}) joined the game")
LOST_CONN_RE = re.compile(r"\[Server thread/INFO\]: (?:com\.mojang\.authlib\.GameProfile@[^\[]+\[id=[^,]+,name=([A-Za-z0-9_]{2,32})[^\]]*\] \([^)]+\)|([A-Za-z0-9_]{2,32})) lost connection: (.+)")
LAG_RE = re.compile(r"Can't keep up!.*Running (\d+)ms or (\d+) ticks behind")
CHAT_LINK_RE = re.compile(r"\[Server thread/INFO\]: (?:<([A-Za-z0-9_]{2,32})>|\[Not Secure\] <([A-Za-z0-9_]{2,32})>)\s+!link\s+(?:MM-)?([A-Za-z0-9]{4,12})\b", re.IGNORECASE)


# ---------------- Minimal Stdlib NBT Reader & Player Stats Collector ----------------
def _read_nbt_tag(buf: bytes, pos: int, tag_type=None):
    if tag_type is None:
        tag_type = buf[pos]
        pos += 1
        if tag_type == 0:
            return None, None, pos
        nlen = struct.unpack_from(">H", buf, pos)[0]
        pos += 2
        name = buf[pos:pos + nlen].decode("utf-8", "replace")
        pos += nlen
    else:
        name = None
    if tag_type == 1:
        val = struct.unpack_from(">b", buf, pos)[0]; pos += 1
    elif tag_type == 2:
        val = struct.unpack_from(">h", buf, pos)[0]; pos += 2
    elif tag_type == 3:
        val = struct.unpack_from(">i", buf, pos)[0]; pos += 4
    elif tag_type == 4:
        val = struct.unpack_from(">q", buf, pos)[0]; pos += 8
    elif tag_type == 5:
        val = struct.unpack_from(">f", buf, pos)[0]; pos += 4
    elif tag_type == 6:
        val = struct.unpack_from(">d", buf, pos)[0]; pos += 8
    elif tag_type == 7:
        l = struct.unpack_from(">i", buf, pos)[0]; pos += 4
        val = buf[pos:pos + l]; pos += l
    elif tag_type == 8:
        l = struct.unpack_from(">H", buf, pos)[0]; pos += 2
        val = buf[pos:pos + l].decode("utf-8", "replace"); pos += l
    elif tag_type == 9:
        et = buf[pos]; pos += 1
        l = struct.unpack_from(">i", buf, pos)[0]; pos += 4
        val = []
        for _ in range(l):
            _, item, pos = _read_nbt_tag(buf, pos, et)
            val.append(item)
    elif tag_type == 10:
        val = {}
        while True:
            k, v, pos = _read_nbt_tag(buf, pos)
            if k is None:
                break
            val[k] = v
    elif tag_type == 11:
        l = struct.unpack_from(">i", buf, pos)[0]; pos += 4
        val = list(struct.unpack_from(f">{l}i", buf, pos)); pos += 4 * l
    elif tag_type == 12:
        l = struct.unpack_from(">i", buf, pos)[0]; pos += 4
        val = list(struct.unpack_from(f">{l}q", buf, pos)); pos += 8 * l
    else:
        raise ValueError(f"Unknown NBT tag {tag_type}")
    return name, val, pos


def _load_nbt(path: Path) -> dict:
    with gzip.open(path, "rb") as f:
        raw = f.read()
    _, root, _ = _read_nbt_tag(raw, 0)
    return root if isinstance(root, dict) else {}


def _ts_to_iso(ts: float):
    if not ts:
        return None
    return datetime.fromtimestamp(ts, tz=timezone.utc).isoformat()


def collect_mc_players(world_dir: str, server_dir: str, online_nicks=None) -> list:
    wpath = Path(world_dir)
    spath = Path(server_dir)
    online_set = {str(n).lower() for n in (online_nicks or []) if n}

    # 1. Read MTR balances from scoreboard.dat
    balances = {}
    sb_path = wpath / "data" / "scoreboard.dat"
    if sb_path.exists():
        try:
            sb = _load_nbt(sb_path).get("data", {})
            for sc in sb.get("PlayerScores", []):
                if sc.get("Objective") == "mtr_balance" and sc.get("Name"):
                    balances[str(sc["Name"]).lower()] = int(sc.get("Score", 0))
        except Exception as e:
            print(f"[PLAYERS] scoreboard read err: {e}", flush=True)

    # 2. Map usernames -> candidate UUIDs from usercache.json
    nick_uuids = {}
    nick_cased = {}
    uc_path = spath / "usercache.json"
    if uc_path.exists():
        try:
            for entry in json.loads(uc_path.read_text(encoding="utf-8")):
                name = str(entry.get("name", "")).strip()
                uid = str(entry.get("uuid", "")).strip()
                if not name or not uid:
                    continue
                low = name.lower()
                nick_cased.setdefault(low, name)
                nick_uuids.setdefault(low, [])
                if uid not in nick_uuids[low]:
                    nick_uuids[low].append(uid)
        except Exception as e:
            print(f"[PLAYERS] usercache read err: {e}", flush=True)

    # Include any players who have a balance even if expired from usercache
    for low in balances:
        nick_cased.setdefault(low, low)
        nick_uuids.setdefault(low, [])

    out = []
    for low, name in nick_cased.items():
        best_uid = None
        best_play_ticks = -1
        best_stats = {}
        best_pd = {}
        first_ts = None
        last_ts = None

        for uid in nick_uuids.get(low, []):
            st_file = wpath / "stats" / f"{uid}.json"
            pd_file = wpath / "playerdata" / f"{uid}.dat"
            play_ticks = 0
            cust = {}
            if st_file.exists():
                try:
                    cust = json.loads(st_file.read_text(encoding="utf-8")).get("stats", {}).get("minecraft:custom", {})
                    play_ticks = int(cust.get("minecraft:play_time", 0))
                except Exception:
                    pass
                st_stat = st_file.stat()
                if first_ts is None or st_stat.st_ctime < first_ts:
                    first_ts = st_stat.st_ctime
                if last_ts is None or st_stat.st_mtime > last_ts:
                    last_ts = st_stat.st_mtime

            pd_data = {}
            if pd_file.exists():
                try:
                    pd_data = _load_nbt(pd_file)
                except Exception:
                    pass
                pd_stat = pd_file.stat()
                if first_ts is None or pd_stat.st_ctime < first_ts:
                    first_ts = pd_stat.st_ctime
                if last_ts is None or pd_stat.st_mtime > last_ts:
                    last_ts = pd_stat.st_mtime

            if play_ticks > best_play_ticks or (best_uid is None and (st_file.exists() or pd_file.exists())):
                best_play_ticks = play_ticks
                best_uid = uid
                best_stats = cust
                best_pd = pd_data

        pos = best_pd.get("Pos")
        lx = float(pos[0]) if isinstance(pos, list) and len(pos) >= 3 else None
        ly = float(pos[1]) if isinstance(pos, list) and len(pos) >= 3 else None
        lz = float(pos[2]) if isinstance(pos, list) and len(pos) >= 3 else None
        dim = str(best_pd.get("Dimension") or "minecraft:overworld")
        walk_cm = int(best_stats.get("minecraft:walk_one_cm", 0)) + int(best_stats.get("minecraft:sprint_one_cm", 0))

        out.append({
            "mc_username": name,
            "mc_uuid": best_uid,
            "play_time_sec": max(0, best_play_ticks) // 20,
            "metro_balance": balances.get(low, 0),
            "last_x": round(lx, 1) if lx is not None else None,
            "last_y": round(ly, 1) if ly is not None else None,
            "last_z": round(lz, 1) if lz is not None else None,
            "last_dim": dim,
            "first_seen": _ts_to_iso(first_ts),
            "last_seen": _ts_to_iso(last_ts),
            "sessions_count": int(best_stats.get("minecraft:leave_game", 0)),
            "walk_meters": walk_cm // 100,
            "is_online": low in online_set,
        })
    return out


def server_log_watcher_loop():
    """Tail latest.log every 2s to report player joins/leaves/timeouts/crashes in Telegram."""
    log_path = Path(SERVER_DIR) / "logs" / "latest.log"
    pos = log_path.stat().st_size if log_path.exists() else 0
    last_lag_alert = 0.0
    boot_ts = time.time()

    while True:
        try:
            if not log_path.exists():
                pos = 0
                time.sleep(2)
                continue
            size = log_path.stat().st_size
            if size < pos:
                # Log rotated on server restart!
                pos = 0
                boot_ts = time.time()
            if size > pos:
                with log_path.open("r", encoding="utf-8", errors="replace") as f:
                    f.seek(pos)
                    chunk = f.read()
                    pos = f.tell()
                for line in chunk.splitlines():
                    m_link = CHAT_LINK_RE.search(line)
                    if m_link:
                        nick = m_link.group(1) or m_link.group(2)
                        code = m_link.group(3).upper()
                        try:
                            res = agent_call({"action": "confirm_link", "mc_username": nick, "code": code})
                            if res.get("ok"):
                                print(f"[LINK] Verified {nick} with code {code}", flush=True)
                                run_rcon(f'tellraw {nick} {{"text":"[Metro Mine] ✅ Никнейм {nick} успешно привязан к профилю на сайте!","color":"green"}}')
                                send_admin_log(f"🔗 <b>{esc_html(nick)}</b> привязал свой никнейм к профилю на сайте")
                            else:
                                err = res.get("error", "unknown")
                                msg = "Код не найден или истёк." if err == "code_not_found_or_expired" else (
                                    "Код выдан для другого никнейма!" if err == "nick_mismatch" else (
                                    "Этот никнейм уже привязан к другому аккаунту." if err == "nick_already_claimed" else f"Ошибка: {err}"
                                ))
                                run_rcon(f'tellraw {nick} {{"text":"[Metro Mine] ❌ {msg}","color":"red"}}')
                        except Exception as e:
                            print(f"[LINK] confirm error for {nick}: {e}", flush=True)
                        continue

                    m_join = JOIN_RE.search(line)
                    if m_join:
                        nick = m_join.group(1)
                        st = ping_minecraft(MC_HOST, MC_PORT)
                        cnt = f" (онлайн: <b>{st['players_online']}/{st['players_max']}</b>)" if st.get("online") else ""
                        send_admin_log(f"➕ <b>{esc_html(nick)}</b> зашёл на сервер{cnt}")
                        continue

                    m_lost = LOST_CONN_RE.search(line)
                    if m_lost:
                        nick = m_lost.group(1) or m_lost.group(2)
                        reason = m_lost.group(3).strip()
                        rlow = reason.lower()
                        if "white-listed" in rlow or "whitelisted" in rlow:
                            send_admin_log(f"🚫 <b>{esc_html(nick)}</b> пытался зайти (нет в вайтлисте)")
                        elif reason == "Disconnected":
                            st = ping_minecraft(MC_HOST, MC_PORT)
                            cnt = f" (онлайн: <b>{st['players_online']}/{st['players_max']}</b>)" if st.get("online") else ""
                            send_admin_log(f"➖ <b>{esc_html(nick)}</b> вышел с сервера{cnt}")
                        else:
                            send_admin_log(f"⚠️ <b>{esc_html(nick)}</b> отключён: <code>{esc_html(reason)}</code>")
                        continue

                    if "This crash report has been saved" in line:
                        send_admin_log("💥 <b>КРАШ СЕРВЕРА!</b> Сохранён crash-report — проверь консоль или перезапусти через <code>/server_start</code>.")
                        continue

                    m_lag = LAG_RE.search(line)
                    if m_lag and (time.time() - boot_ts > 40):
                        ms = int(m_lag.group(1))
                        ticks = int(m_lag.group(2))
                        if ms >= 4000 and (time.time() - last_lag_alert >= 300):
                            last_lag_alert = time.time()
                            send_admin_log(f"⚠️ <b>Просадка TPS:</b> сервер отстал на <b>{ms} мс</b> ({ticks} тиков)")
        except Exception as e:
            print(f"[LOGWATCH] err: {e}", flush=True)
        time.sleep(2)


def build_admin_panel(chat_id=None, page: str = "main", banner: str = ""):
    st = ping_minecraft(MC_HOST, MC_PORT)
    online = st.get("online", False)
    logs_on = is_logs_enabled(chat_id) if chat_id is not None else True
    with tunnel_lock:
        sq = tunnel_urls.get("squaremap_url") or "не запущен"
        bm = tunnel_urls.get("bluemap_url") or "не запущен"
    state_line = f"🟢 <b>ОНЛАЙН</b> ({st['players_online']}/{st['players_max']})" if online else "🔴 <b>ОФФЛАЙН</b>"
    logs_line = "📜 Логи: <b>ВКЛ</b>" if logs_on else "🔇 Логи: <b>ВЫКЛ</b>"
    logs_btn_text = "📜 Логи: ВКЛ" if logs_on else "🔇 Логи: ВЫКЛ"
    banner_block = f"\n\n💬 <i>{banner}</i>" if banner else ""

    if page == "maps":
        text = (
            "🗺 <b>Управление картами и 3D-изометрией</b>\n"
            f"Сервер: {state_line}\n\n"
            f"🗺 <b>Squaremap (2D):</b> {sq}\n"
            f"🧊 <b>BlueMap (3D):</b> {bm}\n"
            f"🚇 <b>Портал:</b> {PORTAL_URL}"
            f"{banner_block}"
        )
        markup = {
            "inline_keyboard": [
                [
                    {"text": "🗺 Перезапуск 2D-карты", "callback_data": "map:sq_reload"},
                    {"text": "🧊 Перезапуск 3D-карты", "callback_data": "map:bm_reload"},
                ],
                [
                    {"text": "🖌 Фулл-рендер 2D", "callback_data": "map:sq_full"},
                    {"text": "🧊 Апдейт 3D BlueMap", "callback_data": "map:bm_update"},
                ],
                [
                    {"text": "⏸ Пауза/Старт 2D", "callback_data": "map:sq_pause"},
                    {"text": "📊 Статус 3D-рендера", "callback_data": "map:bm_status"},
                ],
                [
                    {"text": "🛑 Стоп 3D-рендера", "callback_data": "map:bm_stop"},
                    {"text": "▶️ Старт 3D-рендера", "callback_data": "map:bm_start"},
                ],
                [
                    {"text": "🔗 Перезапустить туннели", "callback_data": "map:tunnels"},
                    {"text": "🧩 Чанки на сайт", "callback_data": "map:chunks"},
                ],
                [
                    {"text": "⬅️ Назад в Админку", "callback_data": "adm:main"},
                ],
            ]
        }
        return text, markup

    if page == "tools":
        text = (
            "⚡ <b>Быстрые команды сервера</b>\n"
            f"Сервер: {state_line}\n\n"
            "Нажимай любую кнопку — команда сразу уйдёт на сервер через RCON."
            f"{banner_block}"
        )
        markup = {
            "inline_keyboard": [
                [
                    {"text": "💾 Сохранить мир", "callback_data": "tool:save"},
                    {"text": "☀️ День + ясно", "callback_data": "tool:day"},
                ],
                [
                    {"text": "👥 Кто в игре", "callback_data": "tool:list"},
                    {"text": "📜 Список вайтлиста", "callback_data": "tool:wl_list"},
                ],
                [
                    {"text": "➕ Добавить в WL", "callback_data": "tool:wl_add"},
                    {"text": "➖ Убрать из WL", "callback_data": "tool:wl_remove"},
                ],
                [
                    {"text": "📣 Объявление в чат", "callback_data": "tool:say"},
                    {"text": "🔄 Перезагр. WL", "callback_data": "tool:wl_reload"},
                ],
                [
                    {"text": "⬅️ Назад в Админку", "callback_data": "adm:main"},
                ],
            ]
        }
        return text, markup

    if page == "help":
        text = (
            "📖 <b>Все команды бота Metro Mine</b>\n\n"
            "👤 <b>Обычный игрок:</b>\n"
            "• <code>/start</code> — главное меню с кнопками\n"
            "• <code>/status</code> — онлайн и кто в игре\n"
            "• <code>/map</code> — портал, схема метро, 2D и 3D-карты\n"
            "• <code>/connect</code> — IP Radmin VPN, сборка, инструкция\n"
            "• <code>/apply Ник</code> — заявка в вайтлист\n\n"
            "👑 <b>Администратор (Litsy, Xander):</b>\n"
            "• <code>/admin</code> — это интерактивное окно с кнопками\n"
            "• <code>/maps</code> — сразу открыть пульт карт и 3D-изометрии\n"
            "• <code>/tools</code> — пульт быстрых команд (сейв, день, WL)\n"
            "• <code>/requests</code> — заявки в вайтлист с кнопками ✅/❌\n"
            "• <code>/wl add|remove|list</code> — управление вайтлистом\n"
            "• <code>/say Текст</code> — объявление в чат сервера\n"
            "• <code>/cmd Команда</code> — любая RCON-команда (кроме stop)\n"
            "• <code>/tps</code> — замер Spark TPS и ServerCore\n"
            "• <code>/logs</code> — вкл/выкл авто-логи входов/крашей\n"
            "• <code>/server_start</code> · <code>/server_restart</code> · <code>/server_stop</code>"
        )
        markup = {
            "inline_keyboard": [
                [
                    {"text": "🗺 Карты и 3D", "callback_data": "adm:maps"},
                    {"text": "⚡ Быстрые команды", "callback_data": "adm:tools"},
                ],
                [{"text": "⬅️ Назад в Админку", "callback_data": "adm:main"}],
            ]
        }
        return text, markup

    # Default: main dashboard
    text = (
        "👑 <b>Пульт администратора Metro Mine</b>\n"
        f"{state_line}  |  {logs_line}\n\n"
        f"🗺 <b>2D Squaremap:</b> {sq}\n"
        f"🧊 <b>3D BlueMap:</b> {bm}\n\n"
        "<i>Выбери действие кнопками ниже 👇</i>"
        f"{banner_block}"
    )
    top_row = (
        [
            {"text": "🔄 Перезагрузить", "callback_data": "srv:restart"},
            {"text": "🛑 Остановить", "callback_data": "srv:stop_ask"},
        ]
        if online else
        [{"text": "▶️ Запустить сервер (Java 21)", "callback_data": "srv:start"}]
    )
    markup = {
        "inline_keyboard": [
            top_row,
            [
                {"text": "🗺 Карты и изометрия", "callback_data": "adm:maps"},
                {"text": "⚡ Быстрые команды", "callback_data": "adm:tools"},
            ],
            [
                {"text": "📊 TPS и нагрузка", "callback_data": "srv:tps"},
                {"text": logs_btn_text, "callback_data": "srv:toggle_logs"},
            ],
            [
                {"text": "📋 Заявки в WL", "callback_data": "adm:requests"},
                {"text": "📖 Все команды", "callback_data": "adm:help"},
            ],
            [
                {"text": "🔄 Обновить статус", "callback_data": "adm:main"},
            ],
        ]
    }
    return text, markup


# ---------------- Interactive Telegram Bot (Users + Admins) ----------------
notified_requests = set()
awaiting_nick_chats = set()
admin_input_mode = {}  # chat_id -> "wl_add" | "wl_remove" | "say"
tg_update_offset = 0


def esc_html(s: str) -> str:
    return str(s or "").replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def tg_call(method: str, payload: dict):
    url = f"https://api.telegram.org/bot{TG_BOT_TOKEN}/{method}"
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=15) as resp:
        return json.loads(resp.read().decode("utf-8"))


def is_admin(chat_id) -> bool:
    return str(chat_id) in TG_ADMIN_CHAT_IDS


def build_menu_keyboard(admin: bool) -> dict:
    rows = [
        [{"text": "🟢 Онлайн"}, {"text": "🗺 Карта и Схема"}],
        [{"text": "🔌 Подключение"}, {"text": "📝 Заявка в вайтлист"}],
    ]
    if admin:
        rows.append([{"text": "📋 Заявки"}, {"text": "⚙️ Админка"}])
    return {"keyboard": rows, "resize_keyboard": True}


def send_msg(chat_id, text: str, reply_markup=None):
    payload = {"chat_id": chat_id, "text": text, "parse_mode": "HTML", "disable_web_page_preview": True}
    if reply_markup:
        payload["reply_markup"] = reply_markup
    tg_call("sendMessage", payload)


def format_status_text() -> str:
    st = ping_minecraft(MC_HOST, MC_PORT)
    if not st["online"]:
        return (
            "🔴 <b>Сервер Metro Mine сейчас оффлайн</b>\n\n"
            f"Схема метро и карта чанков всё равно доступны 24/7:\n{PORTAL_URL}"
        )
    plist = st.get("player_list") or []
    # Also try RCON `list` for exact full player list if ping sample is truncated
    if not plist and st["players_online"] > 0 and RCON_PASSWORD:
        try:
            r = run_rcon("list")
            if ":" in r:
                plist = [x.strip() for x in r.split(":", 1)[1].split(",") if x.strip()]
        except Exception:
            pass
    players_str = ", ".join(f"<code>{esc_html(p)}</code>" for p in plist) if plist else "пока никого нет — заходи первым!"
    return (
        f"🟢 <b>Metro Mine — ОНЛАЙН!</b>\n"
        f"👥 Игроков: <b>{st['players_online']} / {st['players_max']}</b>\n"
        f"🎮 Сейчас в игре: {players_str}\n"
        f"🧩 Версия: <code>1.20.1 Fabric + MTR 4.0.5</code>"
    )


def format_map_text() -> str:
    with tunnel_lock:
        sq = tunnel_urls.get("squaremap_url", "")
        bm = tunnel_urls.get("bluemap_url", "")
    lines = [
        "🗺 <b>Карты и схема Metro Mine</b>",
        f"🚇 <b>Портал и схема метро (2003 / 2015 / 2020):</b>\n{PORTAL_URL}",
    ]
    if sq:
        lines.append(f"🗺 <b>Живая 2D-карта сверху (Squaremap):</b>\n{sq}")
    if bm:
        lines.append(f"🧊 <b>Живая 3D-изометрия (BlueMap):</b>\n{bm}")
    if not sq and not bm:
        lines.append("⏳ Живые карты поднимаются — откройте портал, там доступна оффлайн-схема.")
    return "\n\n".join(lines)


def format_connect_text() -> str:
    return (
        "🔌 <b>Как подключиться к Metro Mine</b>\n\n"
        "1️⃣ Установи <b>Minecraft 1.20.1 + Fabric</b> (выдели 6–8 ГБ ОЗУ).\n"
        "2️⃣ Скачай готовую сборку (моды + ресурспаки + инструкция):\n"
        "   https://drive.google.com/drive/folders/1ahrshhA-Wl6IS-vrV8gSVprgVbEJnM_G\n"
        "3️⃣ Зайди в <b>Radmin VPN</b>:\n"
        "   • Сеть: <code>MetroMine MTR</code>\n"
        "   • Пароль: <code>123123</code>\n"
        f"4️⃣ Адрес сервера: <code>{RADMIN_IP}</code>\n"
        "5️⃣ Подай заявку в вайтлист через кнопку <b>«📝 Заявка в вайтлист»</b> или на сайте:\n"
        f"{PORTAL_URL}"
    )


def notify_admins_new_request(row: dict):
    rid = row["id"]
    if rid in notified_requests:
        return
    notified_requests.add(rid)
    text = (
        f"🚇 <b>Новая заявка в Metro Mine</b>\n"
        f"Ник: <code>{esc_html(row['mc_username'])}</code>\n"
        f"Контакт: {esc_html(row.get('contact') or '—')}\n"
        f"Комментарий: {esc_html(row.get('note') or '—')}"
    )
    markup = {
        "inline_keyboard": [[
            {"text": "✅ Одобрить", "callback_data": f"wl:approved:{rid}"},
            {"text": "❌ Отклонить", "callback_data": f"wl:rejected:{rid}"},
        ]]
    }
    for cid in TG_ADMIN_CHAT_IDS:
        try:
            send_msg(cid, text, reply_markup=markup)
        except Exception as e:
            print(f"[TG] notify {cid} err: {e}", flush=True)


def handle_user_message(msg: dict):
    chat_id = msg["chat"]["id"]
    frm = msg.get("from", {})
    username = f"@{frm['username']}" if frm.get("username") else frm.get("first_name", "User")
    text = (msg.get("text") or "").strip()
    admin = is_admin(chat_id)
    kb = build_menu_keyboard(admin)

    if not text:
        return

    menu_labels = {"🟢 Онлайн", "🗺 Карта и Схема", "🔌 Подключение", "📝 Заявка в вайтлист", "📋 Заявки", "⚙️ Админка"}

    # Handle interactive admin text prompts (add/remove WL, broadcast say)
    if admin and chat_id in admin_input_mode and text not in menu_labels:
        mode = admin_input_mode.pop(chat_id)
        if text.lower() in ("/cancel", "отмена"):
            send_msg(chat_id, "❌ Действие отменено.", reply_markup=kb)
            return
        if not text.startswith("/"):
            if mode == "wl_add":
                text = f"/wl add {text.split()[0]}"
            elif mode == "wl_remove":
                text = f"/wl remove {text.split()[0]}"
            elif mode == "say":
                text = f"/say {text}"

    # If user previously tapped "📝 Заявка в вайтлист" and just typed their Minecraft nick
    if chat_id in awaiting_nick_chats and not text.startswith("/") and text not in menu_labels:
        awaiting_nick_chats.discard(chat_id)
        text = f"/apply {text}"

    if text in ("/start", "/help"):
        awaiting_nick_chats.discard(chat_id)
        admin_input_mode.pop(chat_id, None)
        role_line = "👑 <i>У тебя права администратора — открывай «⚙️ Админка» для пульта управления.</i>\n\n" if admin else ""
        send_msg(
            chat_id,
            f"🚇 <b>Добро пожаловать в бот Metro Mine!</b>\n"
            f"{role_line}"
            "<b>Что доступно:</b>\n"
            "• 🟢 <b>Онлайн</b> (<code>/status</code>) — кто сейчас на сервере\n"
            "• 🗺 <b>Карта и Схема</b> (<code>/map</code>) — схема метро, 2D и 3D-карта\n"
            "• 🔌 <b>Подключение</b> (<code>/connect</code>) — IP Radmin VPN, сборка и инструкция\n"
            "• 📝 <b>Заявка в вайтлист</b> (<code>/apply Ник</code>) — подать заявку админам",
            reply_markup=kb,
        )
        return

    if text in ("🟢 Онлайн", "/status", "/online"):
        send_msg(chat_id, format_status_text(), reply_markup=kb)
        return

    if text in ("🗺 Карта и Схема", "/map"):
        send_msg(chat_id, format_map_text(), reply_markup=kb)
        return

    if text in ("🔌 Подключение", "/connect"):
        send_msg(chat_id, format_connect_text(), reply_markup=kb)
        return

    if text == "📝 Заявка в вайтлист" or text == "/apply":
        awaiting_nick_chats.add(chat_id)
        send_msg(
            chat_id,
            "📝 Напиши свой <b>точный ник в Minecraft</b> (латиница, цифры, <code>_</code>) следующим сообщением — я сразу отправлю заявку админам!",
            reply_markup=kb,
        )
        return

    if text.startswith("/apply "):
        nick = text.split(None, 1)[1].strip()
        res = agent_call({
            "action": "submit_whitelist",
            "mc_username": nick,
            "contact": username,
            "note": f"Заявка из Telegram от {username}",
        })
        if res.get("ok"):
            send_msg(chat_id, f"✅ Заявка для <code>{esc_html(nick)}</code> отправлена! Как только админ одобрит — тебя автоматически добавит в вайтлист.", reply_markup=kb)
            if res.get("data"):
                notify_admins_new_request(res["data"])
        elif res.get("error") == "invalid_nick":
            send_msg(chat_id, "❌ Некорректный ник. Используй только латиницу, цифры и <code>_</code> (3–32 символа).", reply_markup=kb)
        elif res.get("code") == "23505":
            send_msg(chat_id, f"ℹ️ Ник <code>{esc_html(nick)}</code> уже есть в списке заявок или уже в вайтлисте!", reply_markup=kb)
        else:
            send_msg(chat_id, f"❌ Не удалось отправить заявку: {esc_html(res.get('error', 'ошибка'))}", reply_markup=kb)
        return

    # ---------------- ADMIN ONLY COMMANDS ----------------
    if not admin:
        send_msg(chat_id, "Используй кнопки меню снизу 👇", reply_markup=kb)
        return

    if text in ("📋 Заявки", "/requests"):
        res = agent_call({"action": "list_whitelist", "status": "pending"})
        rows = res.get("data") or []
        if not rows:
            send_msg(chat_id, "✅ Ожидающих заявок в вайтлист сейчас нет.", reply_markup=kb)
            return
        for row in rows[:15]:
            rid = row["id"]
            notified_requests.add(rid)
            send_msg(
                chat_id,
                f"📋 <b>Заявка:</b> <code>{esc_html(row['mc_username'])}</code>\n"
                f"Контакт: {esc_html(row.get('contact') or '—')}\n"
                f"Комментарий: {esc_html(row.get('note') or '—')}",
                reply_markup={
                    "inline_keyboard": [[
                        {"text": "✅ Одобрить", "callback_data": f"wl:approved:{rid}"},
                        {"text": "❌ Отклонить", "callback_data": f"wl:rejected:{rid}"},
                    ]]
                },
            )
        return

    if text in ("⚙️ Админка", "/admin"):
        panel_text, panel_markup = build_admin_panel(chat_id, page="main")
        send_msg(chat_id, panel_text, reply_markup=panel_markup)
        return

    if text == "/maps":
        panel_text, panel_markup = build_admin_panel(chat_id, page="maps")
        send_msg(chat_id, panel_text, reply_markup=panel_markup)
        return

    if text == "/tools":
        panel_text, panel_markup = build_admin_panel(chat_id, page="tools")
        send_msg(chat_id, panel_text, reply_markup=panel_markup)
        return

    if text == "/logs":
        enabled = toggle_logs(chat_id)
        send_msg(
            chat_id,
            "📜 <b>Авто-логирование событий ВКЛЮЧЕНО</b> (онлайн/оффлайн, входы/выходы, вылеты, краши)."
            if enabled else
            "🔇 <b>Авто-логирование событий ВЫКЛЮЧЕНО</b> для тебя. Включить снова: <code>/logs</code>.",
            reply_markup=kb,
        )
        return

    if text in ("/server_start", "/start_server"):
        threading.Thread(target=_do_start_server, args=(chat_id, username), daemon=True).start()
        return

    if text in ("/server_restart", "/restart"):
        threading.Thread(target=_do_stop_or_restart_server, args=(chat_id, username, True), daemon=True).start()
        return

    if text in ("/server_stop", "/stop_server"):
        send_msg(
            chat_id,
            "⚠️ <b>Точно остановить сервер Metro Mine?</b>\nИгроки будут отключены (мир сохранится).",
            reply_markup={
                "inline_keyboard": [[
                    {"text": "✅ Да, остановить", "callback_data": "srv:stop_confirm"},
                    {"text": "❌ Отмена", "callback_data": "srv:cancel"},
                ]]
            },
        )
        return

    if text == "/tps":
        send_msg(chat_id, fetch_live_tps_report(), reply_markup=kb)
        return

    if text.startswith("/wl"):
        parts = text.split()
        if len(parts) == 2 and parts[1] == "list":
            resp = run_rcon("whitelist list")
            send_msg(chat_id, f"📜 <b>Whitelist:</b>\n<code>{esc_html(resp or 'пусто')}</code>", reply_markup=kb)
        elif len(parts) == 3 and parts[1] in ("add", "remove"):
            resp = run_rcon(f"whitelist {parts[1]} {parts[2]}")
            send_msg(chat_id, f"✅ RCON: <code>{esc_html(resp or 'выполнено')}</code>", reply_markup=kb)
        else:
            send_msg(chat_id, "Использование:\n<code>/wl add Ник</code>\n<code>/wl remove Ник</code>\n<code>/wl list</code>", reply_markup=kb)
        return

    if text.startswith("/say "):
        announcement = text.split(None, 1)[1].strip()
        resp = run_rcon(f"say [Metro Mine] {announcement}")
        send_msg(chat_id, f"📢 Отправлено в чат сервера! {esc_html(resp)}", reply_markup=kb)
        return

    if text.startswith("/cmd "):
        cmd = text.split(None, 1)[1].strip().lstrip("/")
        first_word = (cmd.split()[0].lower() if cmd.split() else "")
        if first_word in ("stop", "end", "shutdown"):
            send_msg(
                chat_id,
                "🚫 <b>Команда <code>stop</code> через <code>/cmd</code> запрещена</b>, чтобы случайно не положить сервер.\n\n"
                "Используй безопасные команды или кнопки в <b>⚙️ Админка</b>:\n"
                "• <code>/server_restart</code> — перезапуск\n"
                "• <code>/server_start</code> — запуск\n"
                "• <code>/server_stop</code> — остановка с подтверждением",
                reply_markup=kb,
            )
            return
        try:
            resp = run_rcon(cmd)
            send_msg(chat_id, f"⚡ <code>/{esc_html(cmd)}</code>\nОтвет: <code>{esc_html(resp or 'OK (без вывода)')}</code>", reply_markup=kb)
        except Exception as e:
            send_msg(chat_id, f"❌ Ошибка RCON: <code>{esc_html(str(e))}</code>", reply_markup=kb)
        return

    send_msg(chat_id, "Неизвестная команда. Жми <b>⚙️ Админка</b> для списка команд.", reply_markup=kb)


def _edit_admin_panel(chat_id, msg_id, page: str, banner: str = ""):
    new_text, new_markup = build_admin_panel(chat_id, page=page, banner=banner)
    try:
        tg_call("editMessageText", {
            "chat_id": chat_id,
            "message_id": msg_id,
            "text": new_text,
            "parse_mode": "HTML",
            "disable_web_page_preview": True,
            "reply_markup": new_markup,
        })
    except Exception:
        pass


def _safe_rcon_short(cmd: str) -> str:
    try:
        r = run_rcon(cmd)
        if not r:
            return "выполнено"
        return r if len(r) <= 180 else (r[:177] + "...")
    except Exception as e:
        return f"ошибка RCON: {e}"


def telegram_bot_loop():
    global tg_update_offset
    if not TG_BOT_TOKEN:
        return
    try:
        # 1. Default clean command menu for regular players (NO admin commands shown!)
        user_cmds = [
            {"command": "start", "description": "Главное меню Metro Mine"},
            {"command": "status", "description": "Онлайн и кто сейчас на сервере"},
            {"command": "map", "description": "Схема метро, 2D и 3D-карта"},
            {"command": "connect", "description": "IP Radmin VPN, сборка и инструкция"},
            {"command": "apply", "description": "Подать заявку в вайтлист (/apply Ник)"},
            {"command": "help", "description": "Справка по командам бота"},
        ]
        tg_call("setMyCommands", {"commands": user_cmds, "scope": {"type": "default"}})

        # 2. Full extended command menu exclusively for Admin chats (Litsy + Xander)
        admin_cmds = user_cmds + [
            {"command": "admin", "description": "👑 Интерактивный пульт управления (кнопки)"},
            {"command": "maps", "description": "🗺 Пульт 2D/3D карт, рендера и туннелей"},
            {"command": "tools", "description": "⚡ Быстрые команды (сейв, день, вайтлист)"},
            {"command": "requests", "description": "📋 Ожидающие заявки в вайтлист"},
            {"command": "wl", "description": "📜 Вайтлист (/wl add|remove|list)"},
            {"command": "tps", "description": "📊 Статус TPS и ServerCore"},
            {"command": "say", "description": "📣 Объявление в чат сервера"},
            {"command": "cmd", "description": "💻 Консольная команда через RCON"},
            {"command": "logs", "description": "🔔 Вкл/выкл авто-логи событий"},
            {"command": "server_start", "description": "▶️ Запустить сервер (Java 21)"},
            {"command": "server_restart", "description": "🔄 Перезагрузить сервер"},
            {"command": "server_stop", "description": "🛑 Остановить сервер"},
        ]
        for cid in TG_ADMIN_CHAT_IDS:
            try:
                tg_call("setMyCommands", {
                    "commands": admin_cmds,
                    "scope": {"type": "chat", "chat_id": int(cid)},
                })
            except Exception as e:
                print(f"[TG] setMyCommands admin {cid} err: {e}", flush=True)
    except Exception as e:
        print(f"[TG] setMyCommands err: {e}", flush=True)

    print("[TG] Interactive bot listener started.", flush=True)
    last_wl_check = 0
    while True:
        try:
            res = tg_call("getUpdates", {"offset": tg_update_offset, "timeout": 3})
            for upd in res.get("result", []):
                tg_update_offset = upd["update_id"] + 1
                if "message" in upd:
                    try:
                        handle_user_message(upd["message"])
                    except Exception as e:
                        print(f"[TG] msg handler err: {e}", flush=True)
                elif "callback_query" in upd:
                    cb = upd["callback_query"]
                    if not is_admin(cb["from"]["id"]):
                        tg_call("answerCallbackQuery", {"callback_query_id": cb["id"], "text": "Только для админов!"})
                        continue
                    parts = cb.get("data", "").split(":")
                    actor = f"@{cb['from']['username']}" if cb["from"].get("username") else cb["from"].get("first_name", "Admin")
                    cb_chat_id = cb["message"]["chat"]["id"]
                    cb_msg_id = cb["message"]["message_id"]
                    if len(parts) == 3 and parts[0] == "wl":
                        _, new_status, rid = parts
                        agent_call({"action": "update_whitelist", "id": rid, "patch": {"status": new_status}})
                        label = f"✅ Одобрено ({actor})" if new_status == "approved" else f"❌ Отклонено ({actor})"
                        tg_call("answerCallbackQuery", {"callback_query_id": cb["id"], "text": label})
                        tg_call("editMessageReplyMarkup", {
                            "chat_id": cb_chat_id,
                            "message_id": cb_msg_id,
                            "reply_markup": {"inline_keyboard": [[{"text": label, "callback_data": "noop"}]]},
                        })
                        if new_status == "approved":
                            sync_whitelist_background()
                    elif len(parts) == 2 and parts[0] == "srv":
                        act = parts[1]
                        if act == "start":
                            tg_call("answerCallbackQuery", {"callback_query_id": cb["id"], "text": "Запускаю сервер..."})
                            threading.Thread(target=_do_start_server, args=(cb_chat_id, actor), daemon=True).start()
                        elif act == "restart":
                            tg_call("answerCallbackQuery", {"callback_query_id": cb["id"], "text": "Перезагружаю сервер..."})
                            threading.Thread(target=_do_stop_or_restart_server, args=(cb_chat_id, actor, True), daemon=True).start()
                        elif act == "stop_ask":
                            tg_call("answerCallbackQuery", {"callback_query_id": cb["id"], "text": "Подтверди остановку"})
                            send_msg(
                                cb_chat_id,
                                "⚠️ <b>Точно остановить сервер Metro Mine?</b>",
                                reply_markup={
                                    "inline_keyboard": [[
                                        {"text": "✅ Да, остановить", "callback_data": "srv:stop_confirm"},
                                        {"text": "❌ Отмена", "callback_data": "srv:cancel"},
                                    ]]
                                },
                            )
                        elif act == "stop_confirm":
                            tg_call("answerCallbackQuery", {"callback_query_id": cb["id"], "text": "Останавливаю..."})
                            tg_call("editMessageReplyMarkup", {
                                "chat_id": cb_chat_id,
                                "message_id": cb_msg_id,
                                "reply_markup": {"inline_keyboard": [[{"text": f"🛑 Остановка ({actor})", "callback_data": "noop"}]]},
                            })
                            threading.Thread(target=_do_stop_or_restart_server, args=(cb_chat_id, actor, False), daemon=True).start()
                        elif act == "cancel":
                            tg_call("answerCallbackQuery", {"callback_query_id": cb["id"], "text": "Отменено"})
                            tg_call("editMessageReplyMarkup", {
                                "chat_id": cb_chat_id,
                                "message_id": cb_msg_id,
                                "reply_markup": {"inline_keyboard": [[{"text": "❌ Отменено", "callback_data": "noop"}]]},
                            })
                        elif act == "tps":
                            tg_call("answerCallbackQuery", {"callback_query_id": cb["id"], "text": "Замеряю TPS..."})
                            send_msg(cb_chat_id, fetch_live_tps_report())
                        elif act == "toggle_logs":
                            enabled = toggle_logs(cb_chat_id)
                            tg_call("answerCallbackQuery", {"callback_query_id": cb["id"], "text": "Логи ВКЛ" if enabled else "Логи ВЫКЛ"})
                            _edit_admin_panel(cb_chat_id, cb_msg_id, "main", "Авто-логи включены" if enabled else "Авто-логи выключены")
                    elif len(parts) == 2 and parts[0] == "adm":
                        page = parts[1]
                        if page == "requests":
                            tg_call("answerCallbackQuery", {"callback_query_id": cb["id"], "text": "Загружаю заявки..."})
                            res_wl = agent_call({"action": "list_whitelist", "status": "pending"})
                            rows_wl = res_wl.get("data") or []
                            if not rows_wl:
                                _edit_admin_panel(cb_chat_id, cb_msg_id, "main", "Ожидающих заявок в вайтлист сейчас нет ✅")
                            else:
                                for row in rows_wl[:10]:
                                    rid = row["id"]
                                    notified_requests.add(rid)
                                    send_msg(
                                        cb_chat_id,
                                        f"📋 <b>Заявка:</b> <code>{esc_html(row['mc_username'])}</code>\n"
                                        f"Контакт: {esc_html(row.get('contact') or '—')}\n"
                                        f"Комментарий: {esc_html(row.get('note') or '—')}",
                                        reply_markup={
                                            "inline_keyboard": [[
                                                {"text": "✅ Одобрить", "callback_data": f"wl:approved:{rid}"},
                                                {"text": "❌ Отклонить", "callback_data": f"wl:rejected:{rid}"},
                                            ]]
                                        },
                                    )
                        elif page in ("main", "maps", "tools", "help"):
                            tg_call("answerCallbackQuery", {"callback_query_id": cb["id"], "text": ""})
                            _edit_admin_panel(cb_chat_id, cb_msg_id, page)
                    elif len(parts) == 2 and parts[0] == "map":
                        act = parts[1]
                        if act == "sq_reload":
                            tg_call("answerCallbackQuery", {"callback_query_id": cb["id"], "text": "Перезагружаю Squaremap 2D..."})
                            r = _safe_rcon_short("squaremap reload")
                            _edit_admin_panel(cb_chat_id, cb_msg_id, "maps", f"2D Squaremap reload → {esc_html(r)}")
                        elif act == "bm_reload":
                            tg_call("answerCallbackQuery", {"callback_query_id": cb["id"], "text": "Перезагружаю BlueMap 3D..."})
                            r = _safe_rcon_short("bluemap reload")
                            _edit_admin_panel(cb_chat_id, cb_msg_id, "maps", f"3D BlueMap reload → {esc_html(r)}")
                        elif act == "sq_full":
                            tg_call("answerCallbackQuery", {"callback_query_id": cb["id"], "text": "Запускаю фулл-рендер 2D..."})
                            r = _safe_rcon_short("squaremap fullrender minecraft:overworld")
                            _edit_admin_panel(cb_chat_id, cb_msg_id, "maps", f"2D Fullrender → {esc_html(r)}")
                        elif act == "sq_pause":
                            tg_call("answerCallbackQuery", {"callback_query_id": cb["id"], "text": "Переключаю паузу 2D..."})
                            r = _safe_rcon_short("squaremap pauserender minecraft:overworld")
                            _edit_admin_panel(cb_chat_id, cb_msg_id, "maps", f"2D Pauserender → {esc_html(r)}")
                        elif act == "bm_update":
                            tg_call("answerCallbackQuery", {"callback_query_id": cb["id"], "text": "Обновляю 3D-карту..."})
                            r = _safe_rcon_short("bluemap update world")
                            _edit_admin_panel(cb_chat_id, cb_msg_id, "maps", f"3D Update → {esc_html(r)}")
                        elif act == "bm_status":
                            tg_call("answerCallbackQuery", {"callback_query_id": cb["id"], "text": "Запрашиваю статус BlueMap..."})
                            r = _safe_rcon_short("bluemap")
                            send_msg(cb_chat_id, f"🧊 <b>Статус рендера BlueMap 3D:</b>\n<code>{esc_html(r)}</code>")
                        elif act == "bm_stop":
                            tg_call("answerCallbackQuery", {"callback_query_id": cb["id"], "text": "Останавливаю рендер BlueMap..."})
                            r = _safe_rcon_short("bluemap stop")
                            _edit_admin_panel(cb_chat_id, cb_msg_id, "maps", f"3D Stop → {esc_html(r)}")
                        elif act == "bm_start":
                            tg_call("answerCallbackQuery", {"callback_query_id": cb["id"], "text": "Запускаю рендер BlueMap..."})
                            r = _safe_rcon_short("bluemap start")
                            _edit_admin_panel(cb_chat_id, cb_msg_id, "maps", f"3D Start → {esc_html(r)}")
                        elif act == "tunnels":
                            tg_call("answerCallbackQuery", {"callback_query_id": cb["id"], "text": "Перезапускаю туннели карт..."})
                            msg_t = restart_tunnels("all")
                            send_msg(cb_chat_id, msg_t)
                            _edit_admin_panel(cb_chat_id, cb_msg_id, "maps", "Туннели перезапускаются (~5 сек)...")
                        elif act == "chunks":
                            tg_call("answerCallbackQuery", {"callback_query_id": cb["id"], "text": "Сканирую чанки мира..."})
                            chunks = scan_world_chunks(WORLD_DIR)
                            if chunks:
                                upsert_state("world_chunks", chunks)
                                _edit_admin_panel(cb_chat_id, cb_msg_id, "maps", f"Синхронизировано {chunks['chunks_count']} чанков ({chunks['regions_count']} рег.) ✅")
                            else:
                                _edit_admin_panel(cb_chat_id, cb_msg_id, "maps", "Не удалось прочитать папку region")
                    elif len(parts) == 2 and parts[0] == "tool":
                        act = parts[1]
                        if act == "save":
                            tg_call("answerCallbackQuery", {"callback_query_id": cb["id"], "text": "Сохраняю мир..."})
                            r = _safe_rcon_short("save-all flush")
                            _edit_admin_panel(cb_chat_id, cb_msg_id, "tools", f"Мир сохранён → {esc_html(r)}")
                        elif act == "day":
                            tg_call("answerCallbackQuery", {"callback_query_id": cb["id"], "text": "Ставлю день и ясную погоду..."})
                            _safe_rcon_short("time set day")
                            _safe_rcon_short("weather clear")
                            _edit_admin_panel(cb_chat_id, cb_msg_id, "tools", "Установлен день и ясная погода ☀️")
                        elif act == "list":
                            tg_call("answerCallbackQuery", {"callback_query_id": cb["id"], "text": "Список игроков"})
                            send_msg(cb_chat_id, format_status_text())
                        elif act == "wl_list":
                            tg_call("answerCallbackQuery", {"callback_query_id": cb["id"], "text": "Читаю вайтлист..."})
                            r = _safe_rcon_short("whitelist list")
                            send_msg(cb_chat_id, f"📜 <b>Whitelist сервера:</b>\n<code>{esc_html(r)}</code>")
                        elif act == "wl_reload":
                            tg_call("answerCallbackQuery", {"callback_query_id": cb["id"], "text": "Перезагружаю вайтлист..."})
                            r = _safe_rcon_short("whitelist reload")
                            _edit_admin_panel(cb_chat_id, cb_msg_id, "tools", f"Whitelist reload → {esc_html(r)}")
                        elif act == "wl_add":
                            admin_input_mode[cb_chat_id] = "wl_add"
                            tg_call("answerCallbackQuery", {"callback_query_id": cb["id"], "text": "Введи ник"})
                            send_msg(cb_chat_id, "➕ Напиши <b>ник игрока</b> для добавления в вайтлист (или <code>/cancel</code> для отмены):")
                        elif act == "wl_remove":
                            admin_input_mode[cb_chat_id] = "wl_remove"
                            tg_call("answerCallbackQuery", {"callback_query_id": cb["id"], "text": "Введи ник"})
                            send_msg(cb_chat_id, "➖ Напиши <b>ник игрока</b> для удаления из вайтлиста (или <code>/cancel</code> для отмены):")
                        elif act == "say":
                            admin_input_mode[cb_chat_id] = "say"
                            tg_call("answerCallbackQuery", {"callback_query_id": cb["id"], "text": "Введи текст"})
                            send_msg(cb_chat_id, "📣 Напиши <b>текст объявления</b> — он сразу уйдёт в чат сервера от имени <code>[Metro Mine]</code> (или <code>/cancel</code>):")
                    else:
                        tg_call("answerCallbackQuery", {"callback_query_id": cb["id"], "text": ""})
            # Main loop handles whitelist/reward/link sync cleanly without thread contention
            now = time.time()
            if now - last_wl_check >= 15:
                last_wl_check = now
        except Exception as e:
            print(f"[TG] poll err: {e}", flush=True)
            time.sleep(3)


def _detect_train_model(vehicle_id: str) -> str:
    vid = str(vehicle_id or "").lower()
    if "retro_702" in vid or "702" in vid: return "Тип «Д» (81-702)"
    if "retro_701" in vid or "701" in vid: return "Тип «Г» (81-701)"
    if "vityaz" in vid or "931" in vid: return "71-931М «Витязь-М»"
    if "775_2" in vid or "2026" in vid: return "81-775.2 «Москва 2026»"
    if "775" in vid or "2024" in vid: return "81-775 «Москва 2024»"
    if "2020" in vid: return "81-775 «Москва-2020»"
    if "765_4" in vid or "2019" in vid: return "81-765.4 «Москва-2019»"
    if "765_5" in vid: return "81-765.5 «Москва»"
    if "765" in vid: return "81-765 «Москва»"
    if "760" in vid or "oka" in vid: return "81-760 «Ока»"
    if "740_4" in vid or "741_4" in vid or "rusich" in vid: return "81-740.4 «Русич»"
    if "720_1" in vid: return "81-720.1 «Яуза»"
    if "720" in vid or "yauza" in vid: return "81-720 «Яуза»"
    if "ks75" in vid or "strela" in vid or "red_arrow" in vid: return "81-717.5М «Красная Стрела 75»"
    if "717" in vid or "714" in vid or "nomer" in vid: return "81-717 «Номерной»"
    if "715" in vid or "716" in vid: return "81-715/716 «И»"
    if "ezh" in vid or "710" in vid: return "Еж3 (81-710)"
    if "balt" in vid or "725" in vid: return "81-725 «Балтиец»"
    if "911" in vid or "lion" in vid or "tram" in vid or "lvenok" in vid: return "71-911ЕМ «Львёнок»"
    return vehicle_id or "Состав MTR"


def _guess_line_meta(route_name: str, color_int: int):
    rn = str(route_name or "").lower()
    if "красн" in rn: return "1", "Красная линия", "#E42313"
    if "зелен" in rn or "зелён" in rn: return "2", "Зелёная линия", "#199F49"
    if "син" in rn: return "3", "Синяя линия", "#0078BF"
    if "оранж" in rn: return "4", "Оранжевая линия", "#FF8700"
    if "тм" in rn or "трамв" in rn or "сельск" in rn or "вишн" in rn: return "Т1", "Трамвай №1", "#F5B800"
    return "", route_name or "Линия метро", f"#{int(color_int or 0) & 0xFFFFFF:06X}"


def collect_live_trains() -> dict:
    """Query real-time MTR 4 webserver on localhost:MTR_MAP_PORT for active trains & schedules."""
    base = f"http://{MC_HOST}:{MTR_MAP_PORT}"
    sr_raw = urllib.request.urlopen(f"{base}/mtr/api/map/stations-and-routes?dimension=0", timeout=4).read().decode("utf-8")
    sr = json.loads(sr_raw).get("data", {})
    stations = sr.get("stations", [])
    routes = sr.get("routes", [])
    if not stations or not routes:
        return {"serverTime": int(time.time() * 1000), "trains": []}

    st_name_by_id = {str(s["id"]).upper(): s.get("name", "") for s in stations}
    route_by_hex = {}
    for r in routes:
        if r.get("hidden") or len(r.get("stations", [])) < 2:
            continue
        route_by_hex[str(r["id"]).upper()] = r

    cur_ms = int(time.time() * 1000)
    trains_map = {}

    # Query arrivals per station so we know exact stationId for every arrival (27 local calls ~40ms total)
    for st_obj in stations:
        sid = str(st_obj["id"]).upper()
        req = urllib.request.Request(
            f"{base}/mtr/api/map/arrivals",
            data=json.dumps({
                "stationIdsHex": [st_obj["id"]],
                "maxCountPerPlatform": 4,
                "dimension": 0,
            }).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            arr_resp = json.loads(urllib.request.urlopen(req, timeout=3).read().decode("utf-8"))
        except Exception:
            continue
        arr_data = arr_resp.get("data", {})
        if arr_data.get("currentTime"):
            cur_ms = int(arr_data["currentTime"])

        for a in arr_data.get("arrivals", []):
            rid_int = a.get("routeId")
            if rid_int is None:
                continue
            rhex = f"{int(rid_int) & 0xFFFFFFFFFFFFFFFF:016X}"
            r = route_by_hex.get(rhex)
            if not r:
                continue
            r_stations = r.get("stations", [])
            r_durs = r.get("durations", [])
            match_idx = -1
            for i, rs in enumerate(r_stations):
                if str(rs.get("id", "")).upper() == sid:
                    match_idx = i
                    break
            if match_idx < 0:
                continue

            arr_ms = int(a.get("arrival") or 0)
            dep_ms = int(a.get("departure") or arr_ms)
            if arr_ms <= 0:
                continue
            if dep_ms < arr_ms:
                dep_ms = arr_ms + int(r_stations[match_idx].get("dwellTime") or 15000)

            # Exact MTR 4 math (verified to 1ms): arrival[i+1] = departure[i] + durations[i]
            # So arrival[match_idx] - arrival[0] == sum(dwell[j] + durations[j] for j in 0..match_idx-1)
            cum_ms = 0
            for j in range(match_idx):
                j_dwell = int(r_stations[j].get("dwellTime") or 20000)
                j_dur = int(r_durs[j]) if j < len(r_durs) else 30000
                cum_ms += j_dwell + j_dur
            origin_arr_ms = arr_ms - cum_ms
            origin_bucket = round(origin_arr_ms / 15000)
            key = f"{rhex}:{origin_bucket}"

            # Collect ALL real station observations for this train (no drift!)
            if key not in trains_map:
                cars = a.get("cars") or []
                first_vid = cars[0].get("vehicleId", "") if cars else ""
                occ_vals = [float(c.get("occupancy", 0) or 0) for c in cars]
                occ_pct = round((sum(occ_vals) / len(occ_vals)) * 100) if occ_vals else 0
                line_num, line_name, col_hex = _guess_line_meta(r.get("name", ""), r.get("color", 0))
                trains_map[key] = {
                    "id": key,
                    "route": r,
                    "routeName": r.get("name", ""),
                    "lineNumber": line_num,
                    "lineName": line_name,
                    "color": col_hex,
                    "destination": a.get("destination") or "",
                    "model": _detect_train_model(first_vid),
                    "vehicleId": first_vid,
                    "cars": len(cars) or 1,
                    "occupancy": occ_pct,
                    "realtime": bool(a.get("realtime")),
                    "deviationMs": int(a.get("deviation") or 0),
                    "obs": {},
                }
            entry = trains_map[key]
            if a.get("realtime"):
                entry["realtime"] = True
            # Keep exact observed (arr_ms, dep_ms) for this station index
            if match_idx not in entry["obs"] or a.get("realtime"):
                entry["obs"][match_idx] = (arr_ms, dep_ms)

    final_trains = []
    for entry in trains_map.values():
        r = entry["route"]
        r_stations = r.get("stations", [])
        r_durs = r.get("durations", [])
        obs = entry["obs"]
        if not obs:
            continue
        stops = [None] * len(r_stations)
        for idx, val in obs.items():
            stops[idx] = val
        anchor = min(obs.keys())
        # Fill missing forward stops using EXACT MTR 4 math: arrival[i] = departure[i-1] + durations[i-1]
        for i in range(anchor + 1, len(r_stations)):
            if stops[i] is not None:
                continue
            prev_dep = stops[i - 1][1]
            dwell = int(r_stations[i].get("dwellTime") or 20000)
            dur = int(r_durs[i - 1]) if (i - 1) < len(r_durs) else 30000
            s_arr = prev_dep + max(1000, dur)
            stops[i] = (s_arr, s_arr + dwell)
        # Fill missing backward stops (already passed stations): departure[i] = arrival[i+1] - durations[i]
        for i in range(anchor - 1, -1, -1):
            if stops[i] is not None:
                continue
            next_arr = stops[i + 1][0]
            dwell = int(r_stations[i].get("dwellTime") or 20000)
            dur = int(r_durs[i]) if i < len(r_durs) else 30000
            s_dep = next_arr - max(1000, dur)
            stops[i] = (s_dep - dwell, s_dep)

        if cur_ms < stops[0][0] - 30000 or cur_ms > stops[-1][1] + 35000:
            continue

        compact_stops = []
        for rs, (sa_t, sd_t) in zip(r_stations, stops):
            st_label = st_name_by_id.get(str(rs.get("id", "")).upper(), rs.get("name", ""))
            compact_stops.append({
                "n": st_label,
                "x": int(rs.get("x", 0)),
                "z": int(rs.get("z", 0)),
                "a": sa_t,
                "d": max(sa_t, sd_t),
            })

        final_trains.append({
            "id": entry["id"],
            "routeName": entry["routeName"],
            "lineNumber": entry["lineNumber"],
            "lineName": entry["lineName"],
            "color": entry["color"],
            "destination": entry["destination"] or compact_stops[-1]["n"],
            "model": entry["model"],
            "vehicleId": entry["vehicleId"],
            "cars": entry["cars"],
            "occupancy": entry["occupancy"],
            "realtime": entry["realtime"],
            "deviationMs": entry["deviationMs"],
            "stops": compact_stops,
            "_obs_cnt": len(obs),
        })

    # Deduplicate same physical train on the same route using line-aware headway threshold
    # (Metro lines have >=120s headway -> anything within 85s is the same train; Tram T1 has 67s -> 48s)
    final_trains.sort(key=lambda x: (-int(x["realtime"]), -x["_obs_cnt"], x["stops"][0]["a"]))
    deduped = []
    for tr in final_trains:
        t0 = tr["stops"][0]["a"]
        min_gap_ms = 48000 if tr["lineNumber"] == "Т1" else 85000
        dup = False
        for kept in deduped:
            if kept["routeName"] == tr["routeName"] and abs(kept["stops"][0]["a"] - t0) < min_gap_ms:
                dup = True
                break
        if not dup:
            # Stable physical ID based on route + quantized start slot (so ID never flickers between polls)
            slot = round(t0 / min_gap_ms)
            tr["id"] = f"{tr['routeName']}#{slot}"
            tr.pop("_obs_cnt", None)
            deduped.append(tr)

    return {
        "serverTime": cur_ms,
        "trains": deduped,
    }


CHAT_LINE_RE = re.compile(r"^\[(\d{2}:\d{2}:\d{2})\] \[Server thread/INFO\]: (?:\[Not Secure\] )?<([A-Za-z0-9_]{2,32})> (.+)$")
JOIN_TS_RE = re.compile(r"^\[(\d{2}:\d{2}:\d{2})\] \[Server thread/INFO\]: ([A-Za-z0-9_]{2,32}) joined the game")
LEAVE_TS_RE = re.compile(r"^\[(\d{2}:\d{2}:\d{2})\] \[Server thread/INFO\]: ([A-Za-z0-9_]{2,32}) left the game")
_last_chat_sig = ""


def sync_chat_log_background():
    """Parse recent player chat / join / leave lines from latest.log and push to admin-only server_chat_log."""
    global _last_chat_sig
    log_path = Path(SERVER_DIR) / "logs" / "latest.log"
    if not log_path.exists():
        return
    try:
        lines = log_path.read_text(encoding="utf-8", errors="replace").splitlines()[-800:]
        entries = []
        for line in lines:
            m = CHAT_LINE_RE.match(line)
            if m:
                entries.append({"ts": m.group(1), "kind": "chat", "author": m.group(2), "message": m.group(3).strip()})
                continue
            mj = JOIN_TS_RE.match(line)
            if mj:
                entries.append({"ts": mj.group(1), "kind": "join", "author": mj.group(2), "message": "зашёл на сервер"})
                continue
            ml = LEAVE_TS_RE.match(line)
            if ml:
                entries.append({"ts": ml.group(1), "kind": "leave", "author": ml.group(2), "message": "вышел с сервера"})
        entries = entries[-50:]
        sig = json.dumps(entries, ensure_ascii=False)
        if sig == _last_chat_sig:
            return
        agent_call({"action": "sync_chat_log", "entries": entries})
        _last_chat_sig = sig
    except Exception as e:
        print(f"[CHATLOG] sync err: {e}", flush=True)


def process_server_commands_background():
    """Execute admin panel server commands (power, map re-renders, RCON, whitelist, tunnels) & alert TG on builder restart requests."""
    try:
        res = agent_call({"action": "list_server_commands"})
        cmds = res.get("data") or []
    except Exception as e:
        print(f"[CMD] poll err: {e}", flush=True)
        return

    admin_cid = TG_ADMIN_CHAT_IDS[0] if TG_ADMIN_CHAT_IDS else None

    for row in cmds:
        cid = row.get("id")
        act = row.get("action")
        status = row.get("status")
        payload = row.get("payload") or {}
        actor = row.get("actor_email") or "admin"

        # Builder restart request -> notify admins in Telegram once, wait for admin approval
        if status == "approval_needed" and act == "request_restart":
            if not row.get("notified_tg"):
                reason = str(payload.get("reason") or "Без причины")
                send_admin_log(
                    f"🔄 <b>Запрос строителя на перезапуск сервера!</b>\n"
                    f"От: <code>{esc_html(actor)}</code>\n"
                    f"Причина: <i>{esc_html(reason)}</i>\n"
                    f"Одобрить можно в Админ-панели сайта → вкладка «Сервер»."
                )
                try:
                    agent_call({"action": "update_server_command", "id": cid, "patch": {"notified_tg": True}})
                except Exception:
                    pass
            continue

        if status != "pending":
            continue

        # Mark as running immediately
        try:
            agent_call({"action": "update_server_command", "id": cid, "patch": {"status": "running"}})
        except Exception:
            continue

        result_text = ""
        final_status = "done"
        try:
            if act == "server_start":
                threading.Thread(target=_do_start_server, args=(admin_cid, f"{actor} (сайт)"), daemon=True).start()
                result_text = "Запуск сервера инициирован (~15–30 сек)."
            elif act == "server_stop":
                threading.Thread(target=_do_stop_or_restart_server, args=(admin_cid, f"{actor} (сайт)", False), daemon=True).start()
                result_text = "Остановка сервера инициирована (сохранение мира и выключение)."
            elif act in ("server_restart", "request_restart"):
                threading.Thread(target=_do_stop_or_restart_server, args=(admin_cid, f"{actor} (сайт)", True), daemon=True).start()
                result_text = "Перезапуск сервера инициирован (~25–40 сек)."
            elif act == "tunnels_restart":
                which = str(payload.get("which") or "all")
                result_text = re.sub(r"<[^>]+>", "", restart_tunnels(which))
            elif act == "say":
                msg = str(payload.get("message") or "").strip()
                if not msg:
                    raise ValueError("Пустое сообщение")
                resp = run_rcon(f'tellraw @a {{"text":"[Metro Mine] {msg.replace(chr(34), chr(39))}","color":"gold"}}')
                result_text = f"Объявление отправлено в чат игры. ({resp or 'OK'})"
            elif act == "rcon":
                cmd = str(payload.get("command") or "").strip().lstrip("/")
                if not cmd:
                    raise ValueError("Пустая команда")
                resp = run_rcon(cmd)
                result_text = resp or "Команда выполнена (пустой ответ)."
            elif act == "wl_add":
                nick = str(payload.get("nick") or "").strip()
                result_text = run_rcon(f"whitelist add {nick}") or f"whitelist add {nick}: OK"
            elif act == "wl_remove":
                nick = str(payload.get("nick") or "").strip()
                result_text = run_rcon(f"whitelist remove {nick}") or f"whitelist remove {nick}: OK"
            elif act == "wl_list":
                result_text = run_rcon("whitelist list") or "Список пуст"
            elif act == "render_squaremap":
                r1 = run_rcon("save-all flush")
                r2 = run_rcon("squaremap reload")
                r3 = run_rcon("squaremap fullrender minecraft:overworld")
                result_text = f"2D-карта (Squaremap) отправлена на перерисовку.\n{r2}\n{r3}".strip()
            elif act == "render_bluemap":
                r1 = run_rcon("save-all flush")
                r2 = run_rcon("bluemap reload")
                r3 = run_rcon("bluemap update world")
                result_text = f"3D-изометрия (BlueMap) отправлена на обновление.\n{r2}\n{r3}".strip()
            elif act == "sync_chunks":
                chunks = scan_world_chunks(WORLD_DIR) if WORLD_DIR else None
                if chunks:
                    upsert_state("world_chunks", chunks)
                    result_text = f"Карта «Чанки и рельсы» обновлена ({chunks['chunks_count']} чанков)."
                else:
                    result_text = "Папка мира не найдена."
            elif act == "render_all_maps":
                run_rcon("save-all flush")
                r_sq = run_rcon("squaremap reload")
                r_sq2 = run_rcon("squaremap fullrender minecraft:overworld")
                r_bm = run_rcon("bluemap reload")
                r_bm2 = run_rcon("bluemap update world")
                chunks = scan_world_chunks(WORLD_DIR) if WORLD_DIR else None
                ch_txt = ""
                if chunks:
                    upsert_state("world_chunks", chunks)
                    ch_txt = f"\nЧанки обновлены: {chunks['chunks_count']}."
                result_text = f"Запущено полное обновление всех карт (2D + 3D + чанки).\nSquaremap: {r_sq2 or r_sq}\nBlueMap: {r_bm2 or r_bm}{ch_txt}"
            else:
                final_status = "error"
                result_text = f"Неизвестное действие: {act}"
        except Exception as e:
            final_status = "error"
            result_text = f"Ошибка: {e}"

        try:
            agent_call({
                "action": "update_server_command",
                "id": cid,
                "patch": {"status": final_status, "result_text": result_text, "completed": True},
            })
            print(f"[CMD] {act} by {actor} -> {final_status}", flush=True)
        except Exception as e:
            print(f"[CMD] update err: {e}", flush=True)


def check_pending_links_in_log():
    """Actively query pending link codes from Supabase and verify against recent Minecraft server chat log."""
    log_path = Path(SERVER_DIR) / "logs" / "latest.log"
    if not log_path.exists():
        return
    try:
        res = agent_call({"action": "list_pending_links"})
        pending = res.get("data") or []
        if not pending:
            return
        # Read last ~600 lines of latest.log
        lines = log_path.read_text(encoding="utf-8", errors="replace").splitlines()[-600:]
        chat_entries = []
        for line in lines:
            m = CHAT_LINK_RE.search(line)
            if m:
                nick = (m.group(1) or m.group(2) or "").strip()
                code = f"MM-{m.group(3).upper()}"
                if nick:
                    chat_entries.append((nick, nick.lower(), code))
        if not chat_entries:
            return
        for row in pending:
            want_nick_low = str(row.get("mc_username_lower") or "").lower()
            want_code = str(row.get("code") or "").upper()
            for nick, nick_low, code in reversed(chat_entries):
                if nick_low == want_nick_low and code == want_code:
                    cres = agent_call({"action": "confirm_link", "mc_username": nick, "code": want_code})
                    if cres.get("ok"):
                        print(f"[LINK-SCAN] Verified {nick} via latest.log ({want_code})", flush=True)
                        try:
                            run_rcon(f'tellraw {nick} {{"text":"[Metro Mine] ✅ Профиль на сайте успешно подтверждён для {nick}!","color":"green"}}')
                        except Exception:
                            pass
                        send_admin_log(f"🔗 <b>{esc_html(nick)}</b> подтвердил свой профиль на сайте")
                    break
    except Exception as e:
        print(f"[LINK-SCAN] err: {e}", flush=True)


def sync_player_rewards_background():
    """Pay out pending MTR fare rewards (daily bonus / quiz) via RCON scoreboard players add."""
    if not RCON_PASSWORD:
        return
    try:
        res = agent_call({"action": "list_pending_rewards"})
        for row in res.get("data") or []:
            nick = row.get("mc_username")
            amount = int(row.get("amount") or 0)
            rid = row.get("id")
            if not nick or amount <= 0 or not rid:
                continue
            try:
                resp = run_rcon(f"scoreboard players add {nick} mtr_balance {amount}")
                print(f"[REWARD] +{amount} mtr_balance -> {nick}: {resp}", flush=True)
                kind_ru = "Ежедневный проездной" if row.get("kind") == "daily" else "Викторина метро"
                run_rcon(f'tellraw {nick} {{"text":"[Metro Mine] 💳 {kind_ru}: +{amount} ₽ начислено на ваш баланс метро!","color":"gold"}}')
                agent_call({"action": "mark_reward_paid", "id": rid})
            except Exception as e:
                print(f"[REWARD] RCON err for {nick}: {e}", flush=True)
    except Exception as e:
        print(f"[REWARD] poll err: {e}", flush=True)


def sync_whitelist_background():
    # 1. Sync approved requests to MC server via RCON and report exact result to admins!
    if RCON_PASSWORD:
        try:
            res = agent_call({"action": "list_whitelist", "status": "approved", "unsynced_only": True})
            for row in res.get("data") or []:
                nick = row["mc_username"]
                req_type = row.get("request_type") or "whitelist"
                if req_type != "whitelist":
                    agent_call({"action": "update_whitelist", "id": row["id"], "patch": {"synced_to_server": True}})
                    continue
                try:
                    resp = run_rcon(f"whitelist add {nick}")
                    print(f"[RCON] whitelist add {nick} -> {resp}", flush=True)
                    agent_call({"action": "update_whitelist", "id": row["id"], "patch": {"synced_to_server": True}})
                    if TG_BOT_TOKEN and TG_ADMIN_CHAT_IDS:
                        ok_icon = "⚠️" if "does not exist" in resp.lower() else "✅"
                        hint = "\n<i>(На сервере включён online-mode=true — принимаются только лицензионные ники Mojang!)</i>" if "does not exist" in resp.lower() else ""
                        for cid in TG_ADMIN_CHAT_IDS:
                            try:
                                send_msg(cid, f"{ok_icon} <b>RCON:</b> <code>whitelist add {esc_html(nick)}</code>\nОтвет сервера: <code>{esc_html(resp or 'OK')}</code>{hint}")
                            except Exception:
                                pass
                except Exception as e:
                    print(f"[RCON] failed for {nick}: {e}", flush=True)
        except Exception as e:
            print(f"[WL] rcon sync err: {e}", flush=True)

    # 2. Notify admins about any new pending requests submitted via the website
    if TG_BOT_TOKEN and TG_ADMIN_CHAT_IDS:
        try:
            res = agent_call({"action": "list_whitelist", "status": "pending"})
            for row in res.get("data") or []:
                notify_admins_new_request(row)
        except Exception as e:
            print(f"[WL] pending check err: {e}", flush=True)


_last_mtr_map_sig = ""


def sync_mtr_map_from_live():
    """Auto-sync stations and routes from live MTR 4 API (port 8888) into mtr_data.json & Supabase mtr_map."""
    global _last_mtr_map_sig
    base = f"http://{MC_HOST}:{MTR_MAP_PORT}"
    sr_raw = urllib.request.urlopen(f"{base}/mtr/api/map/stations-and-routes?dimension=0", timeout=5).read().decode("utf-8")
    sr = json.loads(sr_raw).get("data", {})
    raw_stations = sr.get("stations") or []
    raw_routes = sr.get("routes") or []
    if not raw_stations or not raw_routes:
        return

    st_by_id = {str(s["id"]).upper(): s for s in raw_stations}
    skip_words = ("оборот", "депо", "выезд", "об.")

    # Known canonical line metadata (any new line is added automatically!)
    known_lines = [
        (("красная",),        "1",  "Красная линия",   "#E42313", 120),
        (("зелёная", "зеленая"), "2", "Зелёная линия", "#199F49", 120),
        (("синяя",),          "3",  "Синяя линия",     "#0078BF", 120),
        (("оранжевая",),      "4",  "Оранжевая линия", "#FF8700", 135),
        (("№1 тм", "трамвай"),"Т1", "Трамвай №1",      "#F5B800", 67),
    ]

    picked_routes = {}  # line_key -> (priority, route_dict, meta)
    next_auto_num = 5
    for r in raw_routes:
        rname = (r.get("name") or "").strip()
        low = rname.lower()
        if any(w in low for w in skip_words):
            continue
        r_stops = r.get("stations") or []
        if len(r_stops) < 2:
            continue

        matched_meta = None
        for keys, num, label, col, iv in known_lines:
            if any(k in low for k in keys):
                matched_meta = (num, label, col, iv)
                break
        if not matched_meta:
            clean_name = re.sub(r"\s*путь\s*\d+\s*$", "", rname, flags=re.IGNORECASE).strip() or rname
            c_int = int(r.get("color") or 0x64748B)
            c_hex = f"#{c_int:06X}"
            matched_meta = (clean_name.lower(), clean_name, c_hex, 120)

        lkey = matched_meta[0]
        # Prefer "Путь 1" (or longest route) as canonical direction
        prio = (1 if "путь 1" in low else 0, len(r_stops))
        if lkey not in picked_routes or prio > picked_routes[lkey][0]:
            picked_routes[lkey] = (prio, r, matched_meta)

    if not picked_routes:
        return

    # Build clean stations & routes list
    order_keys = ["1", "2", "3", "4", "Т1"]
    sorted_keys = [k for k in order_keys if k in picked_routes] + [k for k in picked_routes if k not in order_keys]

    out_stations = {}
    out_routes = []
    for k in sorted_keys:
        _, r, meta = picked_routes[k]
        num, label, col, iv = meta
        if num not in order_keys:
            num = str(next_auto_num)
            next_auto_num += 1
        sids = []
        for stop in r.get("stations") or []:
            raw_sid = stop.get("id", "") if isinstance(stop, dict) else str(stop)
            sid = str(raw_sid).split("_")[0].upper()
            st_meta = st_by_id.get(sid, {})
            sname = (st_meta.get("name") or (stop.get("name") if isinstance(stop, dict) else "") or "").strip()
            if not sname or sname.lower().startswith("об."):
                continue
            sx = float(stop.get("x", 0)) if isinstance(stop, dict) else 0.0
            sz = float(stop.get("z", 0)) if isinstance(stop, dict) else 0.0
            if sid not in out_stations:
                out_stations[sid] = {"id": sid, "name": sname, "x": sx, "z": sz, "color": col}
            if sid not in sids:
                sids.append(sid)
        if len(sids) >= 2:
            out_routes.append({
                "id": str(r.get("id", num)),
                "number": num,
                "name": label,
                "color": col,
                "circular": False,
                "stationIds": sids,
                "intervalSec": iv,
            })

    stations_list = list(out_stations.values())
    sig = json.dumps({"s": stations_list, "r": out_routes}, ensure_ascii=False, sort_keys=True)
    if sig == _last_mtr_map_sig:
        return

    # Preserve rails/railCurves from local mtr_data.json
    mtr_file = Path(__file__).resolve().parent.parent / "mtr_data.json"
    base_data = {}
    if mtr_file.exists():
        try:
            base_data = json.loads(mtr_file.read_text(encoding="utf-8"))
        except Exception:
            base_data = {}

    merged = {
        "isDemo": False,
        "stations": stations_list,
        "routes": out_routes,
        "rails": base_data.get("rails", []),
        "railCurves": base_data.get("railCurves", []),
    }
    try:
        mtr_file.write_text(json.dumps(merged, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    except Exception:
        pass
    upsert_state("mtr_map", merged)
    _last_mtr_map_sig = sig
    print(f"[MTR_MAP] auto-synced {len(stations_list)} stations & {len(out_routes)} lines to Supabase!", flush=True)


def _live_trains_sync_loop():
    """Dedicated fast 5-second loop syncing real MTR 4 trains from localhost:8888 to Supabase."""
    while True:
        try:
            if last_status.get("online"):
                lt = collect_live_trains()
                upsert_state("live_trains", lt)
        except Exception as e:
            print(f"[TRAINS] sync err: {e}", flush=True)
        time.sleep(5)


def main():
    global last_status
    print("Metro Mine Sync + Tunnels + Pack Server + Interactive Telegram Bot started.", flush=True)
    start_pack_http_server()
    start_tunnels()
    threading.Thread(target=telegram_bot_loop, daemon=True).start()
    threading.Thread(target=server_log_watcher_loop, daemon=True).start()
    threading.Thread(target=_live_trains_sync_loop, daemon=True).start()

    last_chunks_sync = 0
    last_players_sync = 0
    last_mtr_map_sync = 0
    last_trains_sync = 0
    last_status_push = 0
    prev_online = None
    prev_players_cnt = None
    offline_streak = 0

    while True:
        try:
            st = ping_minecraft(MC_HOST, MC_PORT)
            last_status = st
            now = time.time()

            # Track server online/offline state transitions with 2-check debounce on offline
            if st["online"]:
                offline_streak = 0
                if prev_online is None:
                    prev_online = True
                    send_admin_log(
                        f"🤖 <b>Мониторинг Metro Mine активен</b> — сервер 🟢 <b>ОНЛАЙН</b> "
                        f"({st['players_online']}/{st['players_max']})"
                    )
                elif prev_online is False:
                    prev_online = True
                    send_admin_log(
                        f"🟢 <b>Сервер Metro Mine стал ОНЛАЙН!</b> "
                        f"(игроков: {st['players_online']}/{st['players_max']})"
                    )
            else:
                offline_streak += 1
                if prev_online is None:
                    prev_online = False
                    send_admin_log("🤖 <b>Мониторинг Metro Mine активен</b> — сервер сейчас 🔴 <b>ОФФЛАЙН</b>")
                elif prev_online is True and offline_streak >= 2:
                    prev_online = False
                    send_admin_log("🔴 <b>Сервер Metro Mine ушёл в ОФФЛАЙН!</b>\nЗапустить снова: <code>/server_start</code>")

            # Push to Supabase immediately on state/player change or every SYNC_INTERVAL
            if (now - last_status_push >= SYNC_INTERVAL) or (st["players_online"] != prev_players_cnt):
                upsert_state("status", st)
                last_status_push = now
                prev_players_cnt = st["players_online"]
                print(f"[STATUS] online={st['online']} players={st['players_online']}/{st['players_max']}", flush=True)

            if WORLD_DIR and (now - last_chunks_sync >= 300):
                chunks = scan_world_chunks(WORLD_DIR)
                if chunks:
                    upsert_state("world_chunks", chunks)
                    last_chunks_sync = now
                    print(f"[CHUNKS] synced {chunks['chunks_count']} chunks", flush=True)

            if WORLD_DIR and (now - last_players_sync >= 60):
                try:
                    players = collect_mc_players(WORLD_DIR, SERVER_DIR, st.get("player_list"))
                    if players:
                        agent_call({"action": "sync_players", "players": players})
                        last_players_sync = now
                        print(f"[PLAYERS] synced {len(players)} player profiles", flush=True)
                except Exception as e:
                    print(f"[PLAYERS] sync err: {e}", flush=True)

            if st["online"] and (now - last_mtr_map_sync >= 60):
                try:
                    sync_mtr_map_from_live()
                    last_mtr_map_sync = now
                except Exception as e:
                    print(f"[MTR_MAP] sync err: {e}", flush=True)

            sync_whitelist_background()
            sync_player_rewards_background()
            check_pending_links_in_log()
            process_server_commands_background()
            sync_chat_log_background()
        except Exception as e:
            print(f"[ERR] {e}", flush=True)

        time.sleep(5)


if __name__ == "__main__":
    main()
