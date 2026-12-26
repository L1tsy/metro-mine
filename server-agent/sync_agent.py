#!/usr/bin/env python3
"""
Metro Mine — Local Server Sync & Telegram Whitelist Agent
Zero external dependencies (Python 3.10+ stdlib only).

What it does:
1. Pings local Minecraft server (127.0.0.1:25565) for live online status & players.
2. Fetches MTR 4.0.3 map API (http://127.0.0.1:8888/mtr/api/map/stations-and-routes).
3. Scans world/region/*.mca headers (0 RAM overhead on MC server!) for generated chunks.
4. Pushes snapshots to Supabase `server_state` so GitHub Pages works live + offline.
5. (Optional) Polls `whitelist_requests`, notifies admin in Telegram with Approve/Reject
   inline buttons, and runs `whitelist add <nick>` via RCON when approved.
"""

import base64
import json
import os
import re
import socket
import struct
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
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
SUPABASE_SERVICE_KEY = os.environ.get("SUPABASE_SERVICE_KEY", "")
MC_HOST = os.environ.get("MC_HOST", "127.0.0.1")
MC_PORT = int(os.environ.get("MC_PORT", "25565"))
MTR_API_URL = os.environ.get("MTR_API_URL", "http://127.0.0.1:8888/mtr/api/map/stations-and-routes")
WORLD_DIR = os.environ.get("WORLD_DIR", "")
RCON_PORT = int(os.environ.get("RCON_PORT", "25575"))
RCON_PASSWORD = os.environ.get("RCON_PASSWORD", "")
TG_BOT_TOKEN = os.environ.get("TG_BOT_TOKEN", "")
TG_ADMIN_CHAT_IDS = [
    x.strip()
    for x in os.environ.get("TG_ADMIN_CHAT_IDS", os.environ.get("TG_ADMIN_CHAT_ID", "")).split(",")
    if x.strip()
]
SYNC_INTERVAL = int(os.environ.get("SYNC_INTERVAL", "30"))


# ---------------- Supabase REST Helper ----------------
def sb_request(method: str, path: str, body=None, extra_headers=None):
    if not SUPABASE_SERVICE_KEY:
        raise RuntimeError("SUPABASE_SERVICE_KEY is not set in server-agent/.env")
    url = f"{SUPABASE_URL}/rest/v1/{path.lstrip('/')}"
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {
        "apikey": SUPABASE_SERVICE_KEY,
        "Authorization": f"Bearer {SUPABASE_SERVICE_KEY}",
        "Content-Type": "application/json",
    }
    if extra_headers:
        headers.update(extra_headers)
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=12) as resp:
        raw = resp.read().decode("utf-8")
        return json.loads(raw) if raw else None


def upsert_state(key: str, payload: dict):
    sb_request(
        "POST",
        "server_state?on_conflict=key",
        body={
            "key": key,
            "payload": payload,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        },
        extra_headers={"Prefer": "resolution=merge-duplicates"},
    )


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

            _read_varint(s)  # packet length
            _read_varint(s)  # packet id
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


# ---------------- MTR 4 API Normalizer ----------------
def int_to_hex_color(val) -> str:
    if isinstance(val, str) and val.startswith("#"):
        return val
    try:
        return f"#{int(val) & 0xFFFFFF:06X}"
    except Exception:
        return "#E42313"


def fetch_mtr_map() -> dict | None:
    try:
        req = urllib.request.Request(MTR_API_URL, headers={"User-Agent": "MetroMineSync/1.0"})
        with urllib.request.urlopen(req, timeout=5) as resp:
            raw = json.loads(resp.read().decode("utf-8"))
    except Exception:
        return None

    # MTR 4 returns { data: { dimensions: [...], stations: [...], routes: [...] } } or flat
    root = raw.get("data", raw)
    raw_stations = root.get("stations", [])
    raw_routes = root.get("routes", [])

    stations = []
    for st in raw_stations:
        sid = str(st.get("id", ""))
        if not sid:
            continue
        name = str(st.get("name", sid)).split("|")[0].strip()
        stations.append({
            "id": sid,
            "name": name,
            "x": float(st.get("x", 0)),
            "z": float(st.get("z", 0)),
            "color": int_to_hex_color(st.get("color", 0xE42313)),
        })

    # Deduplicate routes by name + color (merge bidirectional variants)
    routes = []
    seen_route_keys = set()
    for rt in raw_routes:
        if rt.get("hidden"):
            continue
        rname = str(rt.get("name", "Линия")).split("|")[0].strip()
        color = int_to_hex_color(rt.get("color", 0xE42313))
        st_ids = [str(s.get("id") if isinstance(s, dict) else s) for s in rt.get("stations", [])]
        st_ids = [x for x in st_ids if x]
        if len(st_ids) < 2:
            continue
        key = (rname, color, tuple(sorted(set(st_ids))))
        if key in seen_route_keys:
            continue
        seen_route_keys.add(key)
        routes.append({
            "id": str(rt.get("id", f"r_{len(routes)}")),
            "name": rname,
            "color": color,
            "circular": bool(rt.get("circularState") and str(rt.get("circularState")) != "NONE") or (st_ids[0] == st_ids[-1]),
            "stationIds": st_ids,
        })

    if not stations:
        return None
    return {"stations": stations, "routes": routes}


# ---------------- World Region (.mca) Chunk Scanner ----------------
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
    if not SUPABASE_SERVICE_KEY:
        return

    # 1. Sync approved requests to MC server via RCON
    if RCON_PASSWORD:
        try:
            approved = sb_request("GET", "whitelist_requests?status=eq.approved&synced_to_server=eq.false")
            for row in approved or []:
                nick = row["mc_username"]
                try:
                    resp = run_rcon(f"whitelist add {nick}")
                    print(f"[RCON] whitelist add {nick} -> {resp.strip()}")
                    sb_request("PATCH", f"whitelist_requests?id=eq.{row['id']}", body={"synced_to_server": True})
                except Exception as e:
                    print(f"[RCON] failed for {nick}: {e}")
        except Exception as e:
            print(f"[WL] sync check error: {e}")

    if not TG_BOT_TOKEN or not TG_ADMIN_CHAT_IDS:
        return

    # 2. Notify all Telegram admins about new pending requests
    try:
        pending = sb_request("GET", "whitelist_requests?status=eq.pending&order=created_at.asc")
        for row in pending or []:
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
        print(f"[TG] notify error: {e}")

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
                sb_request("PATCH", f"whitelist_requests?id=eq.{rid}", body={
                    "status": new_status,
                    "reviewed_at": datetime.now(timezone.utc).isoformat(),
                })
                actor = cb["from"].get("username") or cb["from"].get("first_name") or "Admin"
                label = f"✅ Одобрено (@{actor})" if new_status == "approved" else f"❌ Отклонено (@{actor})"
                tg_call("answerCallbackQuery", {"callback_query_id": cb["id"], "text": label})
                tg_call("editMessageReplyMarkup", {
                    "chat_id": cb["message"]["chat"]["id"],
                    "message_id": cb["message"]["message_id"],
                    "reply_markup": {"inline_keyboard": [[{"text": label, "callback_data": "noop"}]]},
                })
    except Exception as e:
        print(f"[TG] poll error: {e}")


def main():
    print("Metro Mine Sync Agent started.")
    last_chunks_sync = 0
    while True:
        try:
            status = ping_minecraft(MC_HOST, MC_PORT)
            upsert_state("status", status)
            print(f"[STATUS] online={status['online']} players={status['players_online']}/{status['players_max']}")

            mtr = fetch_mtr_map()
            if mtr:
                upsert_state("mtr_map", mtr)
                print(f"[MTR] synced {len(mtr['stations'])} stations, {len(mtr['routes'])} routes")

            now = time.time()
            if WORLD_DIR and (now - last_chunks_sync >= 300):
                chunks = scan_world_chunks(WORLD_DIR)
                if chunks:
                    upsert_state("world_chunks", chunks)
                    last_chunks_sync = now
                    print(f"[CHUNKS] synced {len(chunks['chunks'])} chunks across {chunks['regions_count']} regions")

            process_whitelist_and_tg()
        except Exception as e:
            print(f"[ERR] {e}")

        time.sleep(SYNC_INTERVAL)


if __name__ == "__main__":
    main()
