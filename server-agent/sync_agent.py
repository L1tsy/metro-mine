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
PORTAL_URL = os.environ.get("PORTAL_URL", "https://l1tsy.github.io/metro-mine/")
RADMIN_IP = os.environ.get("RADMIN_IP", "26.88.179.150:25565")
MC_HOST = os.environ.get("MC_HOST", "127.0.0.1")
MC_PORT = int(os.environ.get("MC_PORT", "25565"))
SQUAREMAP_PORT = int(os.environ.get("SQUAREMAP_PORT", "8081"))
BLUEMAP_PORT = int(os.environ.get("BLUEMAP_PORT", "8082"))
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
def agent_call(payload: dict):
    if not AGENT_SECRET:
        raise RuntimeError("AGENT_SECRET is not set in server-agent/.env")
    url = f"{SUPABASE_URL}/functions/v1/agent-sync"
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        headers={
            "Content-Type": "application/json",
            "x-agent-secret": AGENT_SECRET,
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        raw = resp.read().decode("utf-8")
        return json.loads(raw) if raw else {}


def upsert_state(key: str, payload: dict, merge: bool = False):
    return agent_call({"action": "upsert_state", "key": key, "payload": payload, "merge": merge})


# ---------------- Cloudflare Quick Tunnels Manager ----------------
TUNNEL_URL_RE = re.compile(r"https://[a-z0-9-]+\.trycloudflare\.com")
tunnel_urls = {"squaremap_url": "", "bluemap_url": ""}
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
    keys = ["squaremap_url", "bluemap_url"] if which == "all" else [which]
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
    names = ["Squaremap (2D)" if k == "squaremap_url" else "BlueMap (3D)" for k in restarted]
    return f"🔗 Перезапущены туннели: <b>{', '.join(names)}</b>.\nНовые HTTPS-ссылки автоматически опубликуются на сайт через ~5–8 сек!"


def start_tunnels():
    for name, key, port in [
        ("Squaremap", "squaremap_url", SQUAREMAP_PORT),
        ("BlueMap", "bluemap_url", BLUEMAP_PORT),
    ]:
        threading.Thread(target=_run_tunnel_loop, args=(name, key, port), daemon=True).start()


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
def run_rcon(command: str) -> str:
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
            # Fast 3-second poll for new website whitelist requests!
            now = time.time()
            if now - last_wl_check >= 3:
                last_wl_check = now
                sync_whitelist_background()
        except Exception as e:
            print(f"[TG] poll err: {e}", flush=True)
            time.sleep(3)


def sync_whitelist_background():
    # 1. Sync approved requests to MC server via RCON and report exact result to admins!
    if RCON_PASSWORD:
        try:
            res = agent_call({"action": "list_whitelist", "status": "approved", "unsynced_only": True})
            for row in res.get("data") or []:
                nick = row["mc_username"]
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


def main():
    global last_status
    print("Metro Mine Sync + Tunnels + Interactive Telegram Bot started.", flush=True)
    start_tunnels()
    threading.Thread(target=telegram_bot_loop, daemon=True).start()
    threading.Thread(target=server_log_watcher_loop, daemon=True).start()

    last_chunks_sync = 0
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

            sync_whitelist_background()
        except Exception as e:
            print(f"[ERR] {e}", flush=True)

        time.sleep(5)


if __name__ == "__main__":
    main()
