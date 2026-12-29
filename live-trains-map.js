/**
 * Metro Mine — Real-Time Live Trains Map ("Поезда онлайн")
 * Renders 100% REAL active MTR 4 trains synced from localhost:8888 -> Supabase server_state.live_trains.
 * Smooth 60 FPS interpolation between real arrival/departure timestamps; clickable 1-car train icons
 * show real train model (vehicleId), car count, occupancy %, speed, next station, and live ETA.
 */

export class LiveTrainsMapRenderer {
  constructor(canvas, container, callbacks = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.container = container;
    this.onSelectTrain = callbacks.onSelectTrain || (() => {});
    this.onStatusUpdate = callbacks.onStatusUpdate || (() => {});

    this.mtrData = null;
    this.lineTracks = [];
    this.liveSnapshot = null;     // { serverTime, trains: [...] }
    this.snapshotReceivedMs = 0;
    this.snapshotUpdatedAt = null;
    this.clockOffsetMs = null;    // Smoothed serverTime - Date.now()
    this.trainPool = new Map();   // Persistent train records with 20s grace buffer (prevents flickering!)
    this.visualState = new Map(); // Per-train smoothed { x, z, angle, speedKmh } (zero jitter!)
    this.activeTrains = [];
    this.selectedTrainId = null;
    this.followSelected = false;
    this.filterLine = 'all';

    // Camera (world X, Z -> screen)
    this.cx = 0;
    this.cz = 0;
    this.zoom = 0.25;
    this.isDragging = false;
    this.dragMoved = false;
    this.dragStart = { x: 0, y: 0, cx: 0, cz: 0 };

    this.rafId = null;
    this.running = false;
    this._lastCardPush = 0;

    this._bindEvents();
  }

  _bindEvents() {
    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.18 : 0.85;
      const rect = this.canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const [wx, wz] = this.screenToWorld(mx, my);
      this.zoom = Math.max(0.06, Math.min(2.5, this.zoom * factor));
      const [nwx, nwz] = this.screenToWorld(mx, my);
      this.cx += wx - nwx;
      this.cz += wz - nwz;
      this.followSelected = false;
    }, { passive: false });

    this.canvas.addEventListener('mousedown', (e) => {
      this.isDragging = true;
      this.dragMoved = false;
      this.dragStart = { x: e.clientX, y: e.clientY, cx: this.cx, cz: this.cz };
      this.canvas.style.cursor = 'grabbing';
    });

    window.addEventListener('mousemove', (e) => {
      if (!this.isDragging) return;
      const dx = e.clientX - this.dragStart.x;
      const dy = e.clientY - this.dragStart.y;
      if (Math.hypot(dx, dy) > 4) this.dragMoved = true;
      this.cx = this.dragStart.cx - dx / this.zoom;
      this.cz = this.dragStart.cz - dy / this.zoom;
      this.followSelected = false;
    });

    window.addEventListener('mouseup', () => {
      if (!this.isDragging) return;
      this.isDragging = false;
      this.canvas.style.cursor = 'grab';
    });

    this.canvas.addEventListener('click', (e) => {
      if (this.dragMoved) return;
      const rect = this.canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const hit = this._hitTestTrain(mx, my);
      if (hit) {
        this.selectedTrainId = hit.id;
        this.onSelectTrain(hit);
      } else {
        this.selectedTrainId = null;
        this.followSelected = false;
        this.onSelectTrain(null);
      }
    });
  }

  setMetroData(mtrData) {
    this.mtrData = mtrData;
    this._buildTracks();
    this.fitToNetwork();
  }

  setLiveSnapshot(payload, updatedAtIso) {
    if (!payload || !Array.isArray(payload.trains)) return;
    const now = Date.now();
    this.liveSnapshot = payload;
    this.snapshotReceivedMs = now;
    this.snapshotUpdatedAt = updatedAtIso || new Date().toISOString();

    // Smoothly align server clock offset without sudden time jumps
    if (payload.serverTime) {
      const sampleOffset = payload.serverTime - now;
      if (this.clockOffsetMs === null || Math.abs(sampleOffset - this.clockOffsetMs) > 12000) {
        this.clockOffsetMs = sampleOffset;
      } else {
        this.clockOffsetMs += (sampleOffset - this.clockOffsetMs) * 0.18;
      }
    }

    // Merge incoming real trains into persistent pool with 65s grace TTL so trains never blink out
    for (const raw of payload.trains) {
      this.trainPool.set(raw.id, { raw, seenAt: now });
    }
    for (const [id, entry] of this.trainPool.entries()) {
      if (now - entry.seenAt > 65000) {
        this.trainPool.delete(id);
        this.visualState.delete(id);
      }
    }
    this._updateTrains();
  }

  setFilterLine(lineNum) {
    this.filterLine = lineNum || 'all';
  }

  setFollowSelected(enabled) {
    this.followSelected = Boolean(enabled);
  }

  selectTrainById(id) {
    this.selectedTrainId = id;
    if (!id) this.followSelected = false;
  }

  zoomBy(factor) {
    this.zoom = Math.max(0.06, Math.min(2.5, this.zoom * factor));
  }

  resize() {
    if (!this.container) return;
    const rect = this.container.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(rect.width * dpr);
    this.canvas.height = Math.round(rect.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.resize();
    const tick = () => {
      if (!this.running) return;
      this._updateTrains();
      this.render();
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  stop() {
    this.running = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  fitToNetwork() {
    const stations = this.mtrData?.stations || [];
    if (!stations.length) return;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const st of stations) {
      if (typeof st.x !== 'number' || typeof st.z !== 'number') continue;
      if (st.x < minX) minX = st.x;
      if (st.x > maxX) maxX = st.x;
      if (st.z < minZ) minZ = st.z;
      if (st.z > maxZ) maxZ = st.z;
    }
    if (!Number.isFinite(minX)) return;
    const rect = this.container.getBoundingClientRect();
    const w = rect.width || 900;
    const h = rect.height || 600;
    this.cx = (minX + maxX) / 2;
    this.cz = (minZ + maxZ) / 2;
    const spanX = Math.max(400, (maxX - minX) * 1.25);
    const spanZ = Math.max(400, (maxZ - minZ) * 1.25);
    this.zoom = Math.max(0.08, Math.min(1.2, Math.min(w / spanX, h / spanZ)));
  }

  worldToScreen(wx, wz) {
    const w = this.container.clientWidth || 900;
    const h = this.container.clientHeight || 600;
    return [
      w / 2 + (wx - this.cx) * this.zoom,
      h / 2 + (wz - this.cz) * this.zoom
    ];
  }

  screenToWorld(sx, sy) {
    const w = this.container.clientWidth || 900;
    const h = this.container.clientHeight || 600;
    return [
      this.cx + (sx - w / 2) / this.zoom,
      this.cz + (sy - h / 2) / this.zoom
    ];
  }

  _buildTracks() {
    this.lineTracks = [];
    if (!this.mtrData?.routes?.length) return;
    const stById = new Map((this.mtrData.stations || []).map(s => [s.id, s]));
    for (const rt of this.mtrData.routes) {
      const pts = (rt.stationIds || [])
        .map(id => stById.get(id))
        .filter(s => s && typeof s.x === 'number' && typeof s.z === 'number');
      if (pts.length < 2) continue;
      this.lineTracks.push({
        route: rt,
        number: String(rt.number || '').trim(),
        color: rt.color || '#E42313',
        pts
      });
    }
  }

  _evalRealTrain(t, nowMs) {
    const rawStops = t.stops || [];
    if (rawStops.length < 2) return null;

    // Snap each stop cleanly onto the exact rendered station circle coordinates so trains land dead-center on stations!
    const stations = this.mtrData?.stations || [];
    const norm = (s) => String(s || '').toLowerCase().replace(/ё/g, 'е').trim();
    const stops = rawStops.map((rs) => {
      const targetName = norm(rs.n);
      let best = null;
      let bestD = Infinity;
      for (const st of stations) {
        if (typeof st.x !== 'number' || typeof st.z !== 'number') continue;
        if (norm(st.name) === targetName) {
          const d = Math.hypot(st.x - rs.x, st.z - rs.z);
          if (d < bestD) { bestD = d; best = st; }
        }
      }
      return best ? { ...rs, x: best.x, z: best.z } : rs;
    });

    // Subtle 4px screen-space lateral offset only while moving so opposite trains never overlap,
    // and 0px offset when stopped at a station so the train sits right on the station circle!
    const moveLateralBlocks = Math.min(10, 4.5 / Math.max(0.08, this.zoom));

    // Before first station arrival (keep visible at origin station up to 35s before departure)
    if (nowMs < stops[0].a) {
      if (stops[0].a - nowMs > 35000) return null;
      const ang = Math.atan2(stops[1].z - stops[0].z, stops[1].x - stops[0].x);
      return {
        x: stops[0].x,
        z: stops[0].z,
        angle: ang,
        status: 'boarding',
        speedKmh: 0,
        currentStation: stops[0].n,
        nextStation: stops[1].n,
        etaSec: Math.max(1, Math.round((stops[0].d - nowMs) / 1000))
      };
    }

    // Walk through real stops without ANY millisecond gap
    for (let i = 0; i < stops.length; i++) {
      const cur = stops[i];
      const next = stops[i + 1];
      const depTime = Math.max(cur.a, cur.d);

      // Boarding at station i -> dead-center on station marker!
      if (nowMs >= cur.a && nowMs <= depTime) {
        const refA = next ? cur : stops[i - 1];
        const refB = next ? next : cur;
        const ang = Math.atan2(refB.z - refA.z, refB.x - refA.x);
        return {
          x: cur.x,
          z: cur.z,
          angle: ang,
          status: next ? 'boarding' : 'turnaround',
          speedKmh: 0,
          currentStation: cur.n,
          nextStation: next ? next.n : cur.n,
          etaSec: Math.max(1, Math.round((depTime - nowMs) / 1000))
        };
      }

      // Moving between station i and i+1 with realistic trapezoidal acceleration/braking speed profile
      if (next && nowMs > depTime && nowMs < next.a) {
        const durSec = Math.max(2, (next.a - depTime) / 1000);
        const tSec = Math.max(0, Math.min(durSec, (nowMs - depTime) / 1000));
        const p = tSec / durSec;
        const ramp = 0.18;
        let smooth;
        if (p < ramp) {
          smooth = 0.5 * (p * p) / (ramp * (1 - ramp));
        } else if (p > 1 - ramp) {
          const q = 1 - p;
          smooth = 1 - 0.5 * (q * q) / (ramp * (1 - ramp));
        } else {
          smooth = (p - 0.5 * ramp) / (1 - ramp);
        }
        smooth = Math.max(0, Math.min(1, smooth));

        // Smoothly taper lateral offset to 0 at both stations so train glides right into the station circle!
        const latFactor = Math.sin(smooth * Math.PI);
        const ang = Math.atan2(next.z - cur.z, next.x - cur.x);
        const straightDist = Math.hypot(next.x - cur.x, next.z - cur.z);
        const trackDist = straightDist * 1.16;
        const avgMs = trackDist / durSec;
        const cruiseMs = avgMs / (1 - ramp);
        let instMs;
        if (p < ramp) instMs = cruiseMs * (p / ramp);
        else if (p > 1 - ramp) instMs = cruiseMs * ((1 - p) / ramp);
        else instMs = cruiseMs;
        const speedKmh = Math.min(82, Math.max(0, Math.round(instMs * 3.6)));

        return {
          x: cur.x + (next.x - cur.x) * smooth - Math.sin(ang) * moveLateralBlocks * latFactor,
          z: cur.z + (next.z - cur.z) * smooth + Math.cos(ang) * moveLateralBlocks * latFactor,
          angle: ang,
          status: 'moving',
          speedKmh,
          currentStation: cur.n,
          nextStation: next.n,
          etaSec: Math.max(1, Math.round((next.a - nowMs) / 1000))
        };
      }
    }

    // Hold train at terminal station for up to 35s during turnaround until next snapshot arrives
    const last = stops[stops.length - 1];
    const prev = stops[stops.length - 2];
    if (nowMs > last.d && nowMs - last.d <= 35000) {
      const ang = Math.atan2(last.z - prev.z, last.x - prev.x);
      return {
        x: last.x,
        z: last.z,
        angle: ang,
        status: 'turnaround',
        speedKmh: 0,
        currentStation: last.n,
        nextStation: prev.n,
        etaSec: 0
      };
    }
    return null;
  }

  _updateTrains() {
    if (!this.liveSnapshot || !Array.isArray(this.liveSnapshot.trains)) {
      this.activeTrains = [];
      this.onStatusUpdate({ live: false, count: 0, text: 'Ожидание данных с сервера…' });
      return;
    }

    const updatedAgeMs = this.snapshotUpdatedAt ? (Date.now() - new Date(this.snapshotUpdatedAt).getTime()) : 0;
    const isFresh = updatedAgeMs < 3 * 60 * 1000;
    if (!isFresh) {
      this.activeTrains = [];
      this.onStatusUpdate({ live: false, count: 0, text: 'Сервер офлайн — поезда в депо' });
      return;
    }

    const nowMs = Date.now() + (this.clockOffsetMs || 0);

    const trains = [];
    for (const { raw } of this.trainPool.values()) {
      if (this.filterLine !== 'all' && raw.lineNumber !== this.filterLine) continue;
      const target = this._evalRealTrain(raw, nowMs);
      if (!target) continue;

      // Smooth visual interpolation (eliminates any snap/jitter when new 10s snapshot arrives!)
      let vis = this.visualState.get(raw.id);
      if (!vis || Math.hypot(target.x - vis.x, target.z - vis.z) > 220) {
        vis = { x: target.x, z: target.z, angle: target.angle, speedKmh: target.speedKmh };
        this.visualState.set(raw.id, vis);
      } else {
        vis.x += (target.x - vis.x) * 0.16;
        vis.z += (target.z - vis.z) * 0.16;
        let da = target.angle - vis.angle;
        while (da > Math.PI) da -= Math.PI * 2;
        while (da < -Math.PI) da += Math.PI * 2;
        vis.angle += da * 0.18;
        vis.speedKmh += (target.speedKmh - vis.speedKmh) * 0.2;
      }

      trains.push({
        id: raw.id,
        routeCode: raw.routeName,
        lineNumber: raw.lineNumber || 'М',
        lineName: raw.lineName || raw.routeName,
        color: raw.color || '#E42313',
        model: raw.model || 'Состав MTR',
        vehicleId: raw.vehicleId || '',
        cars: raw.cars || 1,
        occupancy: raw.occupancy || 0,
        realtime: Boolean(raw.realtime),
        destination: raw.destination,
        ...target,
        x: vis.x,
        z: vis.z,
        angle: vis.angle,
        speedKmh: Math.round(vis.speedKmh)
      });
    }
    this.activeTrains = trains;
    this.onStatusUpdate({
      live: true,
      count: trains.length,
      text: trains.length > 0 ? `● LIVE с сервера · ${trains.length} составов на линии` : '● Сервер онлайн · составы в депо'
    });

    if (this.selectedTrainId) {
      const sel = trains.find(t => t.id === this.selectedTrainId);
      if (sel) {
        if (this.followSelected) {
          this.cx += (sel.x - this.cx) * 0.14;
          this.cz += (sel.z - this.cz) * 0.14;
        }
        const now = performance.now();
        if (now - this._lastCardPush > 450) {
          this._lastCardPush = now;
          this.onSelectTrain(sel);
        }
      }
    }
  }

  _hitTestTrain(mx, my) {
    let best = null;
    let bestDist = 26;
    for (const tr of this.activeTrains) {
      const [sx, sy] = this.worldToScreen(tr.x, tr.z);
      const d = Math.hypot(sx - mx, sy - my);
      if (d < bestDist) {
        bestDist = d;
        best = tr;
      }
    }
    return best;
  }

  render() {
    const ctx = this.ctx;
    const w = this.container.clientWidth || 900;
    const h = this.container.clientHeight || 600;
    const dark = document.documentElement.getAttribute('data-theme') === 'dark';

    ctx.fillStyle = dark ? '#0f131a' : '#f4f6fb';
    ctx.fillRect(0, 0, w, h);

    // Grid
    ctx.strokeStyle = dark ? 'rgba(255,255,255,0.04)' : 'rgba(15,23,42,0.05)';
    ctx.lineWidth = 1;
    const gridWorld = this.zoom < 0.15 ? 500 : (this.zoom < 0.4 ? 250 : 100);
    const [wx0, wz0] = this.screenToWorld(0, 0);
    const [wx1, wz1] = this.screenToWorld(w, h);
    ctx.beginPath();
    for (let gx = Math.floor(wx0 / gridWorld) * gridWorld; gx <= wx1; gx += gridWorld) {
      const [sx] = this.worldToScreen(gx, 0);
      ctx.moveTo(sx, 0); ctx.lineTo(sx, h);
    }
    for (let gz = Math.floor(wz0 / gridWorld) * gridWorld; gz <= wz1; gz += gridWorld) {
      const [, sy] = this.worldToScreen(0, gz);
      ctx.moveTo(0, sy); ctx.lineTo(w, sy);
    }
    ctx.stroke();

    // Clean schematic lines (no distracting raw background rails)

    // Colored metro lines
    for (const track of this.lineTracks) {
      const dimmed = this.filterLine !== 'all' && track.number !== this.filterLine;
      ctx.save();
      ctx.globalAlpha = dimmed ? 0.16 : 0.88;
      ctx.strokeStyle = track.color;
      ctx.lineWidth = Math.max(3, Math.min(8, this.zoom * 18));
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      track.pts.forEach((pt, idx) => {
        const [sx, sy] = this.worldToScreen(pt.x, pt.z);
        if (idx === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      });
      ctx.stroke();
      ctx.restore();
    }

    // Stations
    const stations = this.mtrData?.stations || [];
    const routeById = Object.fromEntries((this.mtrData?.routes || []).map(r => [r.id, r]));
    ctx.font = '600 11.5px Onest, system-ui, sans-serif';
    for (const st of stations) {
      if (typeof st.x !== 'number' || typeof st.z !== 'number') continue;
      const [sx, sy] = this.worldToScreen(st.x, st.z);
      if (sx < -60 || sx > w + 60 || sy < -40 || sy > h + 40) continue;
      const r0 = st.routes?.[0] ? routeById[st.routes[0]] : null;
      const col = r0?.color || '#E42313';
      ctx.beginPath();
      ctx.arc(sx, sy, 5.2, 0, Math.PI * 2);
      ctx.fillStyle = dark ? '#0f131a' : '#ffffff';
      ctx.fill();
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = col;
      ctx.stroke();

      if (this.zoom >= 0.12) {
        ctx.fillStyle = dark ? 'rgba(229,231,235,0.88)' : 'rgba(15,23,42,0.86)';
        ctx.textAlign = 'left';
        ctx.fillText(st.name || '', sx + 9, sy + 4);
      }
    }

    // Real active 1-car train icons
    for (const tr of this.activeTrains) {
      const [sx, sy] = this.worldToScreen(tr.x, tr.z);
      if (sx < -40 || sx > w + 40 || sy < -40 || sy > h + 40) continue;
      const isSelected = tr.id === this.selectedTrainId;

      ctx.save();
      ctx.translate(sx, sy);

      if (isSelected) {
        ctx.beginPath();
        ctx.arc(0, 0, 18, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = tr.color;
        ctx.stroke();
      }

      ctx.rotate(tr.angle);

      const len = isSelected ? 26 : 22;
      const wid = isSelected ? 11.5 : 10;
      ctx.shadowColor = 'rgba(0,0,0,0.35)';
      ctx.shadowBlur = 6;
      ctx.fillStyle = tr.color;
      ctx.beginPath();
      ctx.roundRect(-len / 2, -wid / 2, len, wid, 4.5);
      ctx.fill();

      ctx.shadowBlur = 0;
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.roundRect(len / 2 - 5.5, -wid / 2 + 2, 3.2, wid - 4, 1.4);
      ctx.fill();

      if (tr.status === 'moving') {
        ctx.fillStyle = 'rgba(255, 248, 200, 0.55)';
        ctx.beginPath();
        ctx.moveTo(len / 2, -2.5);
        ctx.lineTo(len / 2 + 10, -6.5);
        ctx.lineTo(len / 2 + 10, 6.5);
        ctx.lineTo(len / 2, 2.5);
        ctx.closePath();
        ctx.fill();
      }

      ctx.restore();
    }
  }
}
