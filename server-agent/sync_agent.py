#!/usr/bin/env python3
"""
Metro Mine — All-in-One Local Server Sync, HTTPS Map Tunnels & Telegram Whitelist Agent
Zero external dependencies (Python 3.10+ stdlib only).

What it does automatically while running on the host PC:
1. Launches two free Cloudflare HTTPS quick tunnels for Squaremap (8081) & BlueMap (8082)
   and publishes their live HTTPS URLs into Supabase so friends on GitHub Pages see BOTH maps!
2. Pings local Minecraft server (127.0.0.1:25565) for live online status & player list.
3. Fetches MTR 4.0.3 map API (http://127.0.0.1:8888/mtr/api/map/stations-and-routes).
4. Scans world/region/*.mca headers (0 RAM overhead!) into a 50 KB chunk bitmap.
5. Polls whitelist_requests, sends Telegram cards with Approve/Reject inline buttons
   to all configured admins (Litsy + Xander), and executes `whitelist add <nick>` via RCON.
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
MC_HOST = os.environ.get("MC_HOST", "127.0.0.1")
MC_PORT = int(os.environ.get("MC_PORT", "25565"))
SQUAREMAP_PORT = int(os.environ.get("SQUAREMAP_PORT", "8081"))
BLUEMAP_PORT = int(os.environ.get("BLUEMAP_PORT", "8082"))
CLOUDFLARED_EXE = os.environ.get("CLOUDFLARED_EXE", r"D:\metro-mine-server\tools\cloudflared.exe")
MTR_API_URL = os.environ.get("MTR_API_URL", "http://127.0.0.1:8888/mtr/api/map/stations-and-routes")
WORLD_DIR = os.environ.get("WORLD_DIR", r"D:\metro-mine-server\world")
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
tunnel_lock = threading.Lock()


def _run_tunnel_loop(name: str, config_key: str, local_port: int):
    exe = Path(CLOUDFLARED_EXE)
    if not exe.exists():
        print(f"[TUNNEL:{name}] cloudflared not found at {exe}")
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
            for line in proc.stdout:
                m = TUNNEL_URL_RE.search(line)
                if m:
                    url = m.group(0)
                    with tunnel_lock:
                        if tunnel_urls.get(config_key) != url:
                            tunnel_urls[config_key] = url
                            print(f"[TUNNEL:{name}] LIVE -> {url}", flush=True)
                            try:
                                upsert_state("config", {config_key: url}, merge=True)
                                print(f"[TUNNEL:{name}] Published {config_key} to Supabase!", flush=True)
                            except Exception as e:
                                print(f"[TUNNEL:{name}] Supabase publish error: {e}", flush=True)
            proc.wait()
            print(f"[TUNNEL:{name}] exited (code {proc.returncode}), restarting in 5s...", flush=True)
        except Exception as e:
            print(f"[TUNNEL:{name}] error: {e}", flush=True)
        time.sleep(5)


def start_tunnels():
    for name, key, port in [
        ("Squaremap", "squaremap_url", SQUAREMAP_PORT),
        ("BlueMap", "bluemap_url", BLUEMAP_PORT),
    ]:
        t = threading.Thread(target=_run_tunnel_loop, args=(name, key, port), daemon=True)
        t.start()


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
            "version": "1.20.1 Fabric + MTR 4.0.3",
        }


# ---------------- Minecraft RCON Client ----------------
def run_rcon(command: str) -> str:
    if not RCON_PASSWORD:
        return ""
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
        return resp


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


# ---------------- Telegram Bot (Whitelist Approval) ----------------
notified_requests = set()
tg_update_offset = 0


def tg_call(method: str, payload: dict):
    url = f"https://api.telegram.org/bot{TG_BOT_TOKEN}/{method}"
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=10) as resp:
        return json.loads(resp.read().decode("utf-8"))


def process_whitelist_and_tg():
    global tg_update_offset

    # 1. Auto-sync approved requests to MC server via RCON
    if RCON_PASSWORD:
        try:
            res = agent_call({"action": "list_whitelist", "status": "approved", "unsynced_only": True})
            for row in res.get("data") or []:
                nick = row["mc_username"]
                try:
                    resp = run_rcon(f"whitelist add {nick}")
                    print(f"[RCON] whitelist add {nick} -> {resp.strip()}", flush=True)
                    agent_call({"action": "update_whitelist", "id": row["id"], "patch": {"synced_to_server": True}})
                except Exception as e:
                    print(f"[RCON] failed for {nick}: {e}", flush=True)
        except Exception as e:
            print(f"[WL] sync check error: {e}", flush=True)

    if not TG_BOT_TOKEN or not TG_ADMIN_CHAT_IDS:
        return

    # 2. Notify all Telegram admins about new pending requests
    try:
        res = agent_call({"action": "list_whitelist", "status": "pending"})
        for row in res.get("data") or []:
            rid = row["id"]
            if rid in notified_requests:
                continue
            notified_requests.add(rid)
            text = (
                f"🚇 <b>Новая заявка в Metro Mine</b>\n"
                f"Ник: <code>{row['mc_username']}</code>\n"
                f"Контакт: {row.get('contact') or '—'}\n"
                f"Комментарий: {row.get('note') or '—'}"
            )
            for chat_id in TG_ADMIN_CHAT_IDS:
                tg_call("sendMessage", {
                    "chat_id": chat_id,
                    "text": text,
                    "parse_mode": "HTML",
                    "reply_markup": {
                        "inline_keyboard": [[
                            {"text": "✅ Одобрить", "callback_data": f"wl:approved:{rid}"},
                            {"text": "❌ Отклонить", "callback_data": f"wl:rejected:{rid}"},
                        ]]
                    },
                })
    except Exception as e:
        print(f"[TG] notify error: {e}", flush=True)

    # 3. Poll button clicks from any Telegram admin
    try:
        res = tg_call("getUpdates", {"offset": tg_update_offset, "timeout": 0})
        for upd in res.get("result", []):
            tg_update_offset = upd["update_id"] + 1
            cb = upd.get("callback_query")
            if not cb:
                continue
            if str(cb["from"]["id"]) not in TG_ADMIN_CHAT_IDS:
                continue
            parts = cb.get("data", "").split(":")
            if len(parts) == 3 and parts[0] == "wl":
                _, new_status, rid = parts
                agent_call({"action": "update_whitelist", "id": rid, "patch": {"status": new_status}})
                actor = cb["from"].get("username") or cb["from"].get("first_name") or "Admin"
                label = f"✅ Одобрено (@{actor})" if new_status == "approved" else f"❌ Отклонено (@{actor})"
                tg_call("answerCallbackQuery", {"callback_query_id": cb["id"], "text": label})
                tg_call("editMessageReplyMarkup", {
                    "chat_id": cb["message"]["chat"]["id"],
                    "message_id": cb["message"]["message_id"],
                    "reply_markup": {"inline_keyboard": [[{"text": label, "callback_data": "noop"}]]},
                })
    except Exception as e:
        print(f"[TG] poll error: {e}", flush=True)


def main():
    print("Metro Mine Sync + Tunnels + Telegram Agent started.", flush=True)
    start_tunnels()
    last_chunks_sync = 0
    while True:
        try:
            status = ping_minecraft(MC_HOST, MC_PORT)
            upsert_state("status", status)
            print(f"[STATUS] online={status['online']} players={status['players_online']}/{status['players_max']}", flush=True)

            now = time.time()
            if WORLD_DIR and (now - last_chunks_sync >= 300):
                chunks = scan_world_chunks(WORLD_DIR)
                if chunks:
                    upsert_state("world_chunks", chunks)
                    last_chunks_sync = now
                    print(f"[CHUNKS] synced {chunks['chunks_count']} chunks", flush=True)

            process_whitelist_and_tg()
        except Exception as e:
            print(f"[ERR] {e}", flush=True)

        time.sleep(SYNC_INTERVAL)


if __name__ == "__main__":
    main()
