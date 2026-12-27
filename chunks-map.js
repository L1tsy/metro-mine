/**
 * Metro Mine — Interactive World Chunks & Metro Overlay Canvas Renderer
 * Draws generated chunks from world/region/*.mca snapshot + MTR stations at exact (X, Z) coords.
 */

export class ChunksMapRenderer {
  constructor(canvas, viewport, onCursorMove) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.viewport = viewport;
    this.onCursorMove = onCursorMove;

    this.chunks = []; // Array of [cx, cz]
    this.regionsCount = 0;
    this.metroData = null;
    this.showMetro = true;
    this.showGrid = true;

    // Camera in Minecraft block coordinates
    this.cam = { x: 0, z: 0, scale: 0.45 }; // pixels per block
    this.dragging = false;
    this.dragStart = { x: 0, y: 0, camX: 0, camZ: 0 };

    this._initEvents();
    this.resize();
  }

  setChunksData(payload) {
    if (payload && Array.isArray(payload.regions) && payload.regions.length > 0) {
      // Compact region bitmap format: [[rx, rz, base64_128bytes], ...]
      this.chunks = [];
      this.regionsCount = payload.regions.length;
      for (const [rx, rz, b64] of payload.regions) {
        const bin = atob(b64);
        for (let i = 0; i < 1024; i++) {
          const byte = bin.charCodeAt(i >> 3);
          if (byte & (1 << (i & 7))) {
            const lx = i & 31;
            const lz = i >> 5;
            this.chunks.push([rx * 32 + lx, rz * 32 + lz]);
          }
        }
      }
    } else if (payload && Array.isArray(payload.chunks) && payload.chunks.length > 0) {
      this.chunks = payload.chunks;
      this.regionsCount = payload.regions_count || new Set(this.chunks.map(([cx, cz]) => `${cx >> 5},${cz >> 5}`)).size;
    } else {
      // Demo generated spawn cluster until first server sync
      this.chunks = [];
      for (let cx = -12; cx <= 12; cx++) {
        for (let cz = -12; cz <= 12; cz++) {
          if (cx * cx + cz * cz <= 130) this.chunks.push([cx, cz]);
        }
      }
      this.regionsCount = 4;
    }
    this.render();
  }

  setMetroData(metroData) {
    this.metroData = metroData;
    this.render();
  }

  resize() {
    const rect = this.viewport.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.width = rect.width;
    this.height = rect.height;
    this.render();
  }

  worldToScreen(wx, wz) {
    return {
      x: this.width / 2 + (wx - this.cam.x) * this.cam.scale,
      y: this.height / 2 + (wz - this.cam.z) * this.cam.scale
    };
  }

  screenToWorld(sx, sy) {
    return {
      x: Math.round(this.cam.x + (sx - this.width / 2) / this.cam.scale),
      z: Math.round(this.cam.z + (sy - this.height / 2) / this.cam.scale)
    };
  }

  resetView() {
    this.cam = { x: 0, z: 0, scale: 0.45 };
    this.render();
  }

  fitToChunks() {
    if (!this.chunks.length || !this.width || !this.height) return this.resetView();
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [cx, cz] of this.chunks) {
      if (cx * 16 < minX) minX = cx * 16;
      if ((cx + 1) * 16 > maxX) maxX = (cx + 1) * 16;
      if (cz * 16 < minZ) minZ = cz * 16;
      if ((cz + 1) * 16 > maxZ) maxZ = (cz + 1) * 16;
    }
    this.cam.x = (minX + maxX) / 2;
    this.cam.z = (minZ + maxZ) / 2;
    const span = Math.max(maxX - minX, maxZ - minZ, 256);
    this.cam.scale = Math.max(0.05, Math.min(2.5, (Math.min(this.width, this.height) * 0.8) / span));
    this.render();
  }

  zoomBy(factor) {
    this.cam.scale = Math.max(0.03, Math.min(4.0, this.cam.scale * factor));
    this.render();
  }

  render() {
    if (!this.width || !this.height) return;
    const ctx = this.ctx;
    const styles = getComputedStyle(document.documentElement);
    const bg = styles.getPropertyValue('--map-bg').trim() || '#ffffff';
    const gridColor = styles.getPropertyValue('--grid-line').trim() || 'rgba(0,0,0,0.08)';
    const chunkFill = styles.getPropertyValue('--chunk-fill').trim() || 'rgba(228,35,19,0.22)';
    const chunkStroke = styles.getPropertyValue('--chunk-stroke').trim() || 'rgba(228,35,19,0.45)';
    const textColor = styles.getPropertyValue('--text').trim() || '#151821';
    const haloColor = styles.getPropertyValue('--label-halo').trim() || '#ffffff';

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, this.width, this.height);

    // 1. Region Grid (512x512 blocks)
    if (this.showGrid) {
      const step = this.cam.scale > 0.2 ? 512 : 1024;
      const topLeft = this.screenToWorld(0, 0);
      const botRight = this.screenToWorld(this.width, this.height);

      ctx.strokeStyle = gridColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      const startX = Math.floor(topLeft.x / step) * step;
      for (let x = startX; x <= botRight.x; x += step) {
        const sx = this.worldToScreen(x, 0).x;
        ctx.moveTo(sx, 0);
        ctx.lineTo(sx, this.height);
      }
      const startZ = Math.floor(topLeft.z / step) * step;
      for (let z = startZ; z <= botRight.z; z += step) {
        const sy = this.worldToScreen(0, z).y;
        ctx.moveTo(0, sy);
        ctx.lineTo(this.width, sy);
      }
      ctx.stroke();

      // Region labels (r.X.Z) on 512x512 grid
      if (this.cam.scale >= 0.08) {
        ctx.font = "500 10px 'Onest', sans-serif";
        ctx.fillStyle = gridColor;
        const rStartX = Math.floor(topLeft.x / 512) * 512;
        const rStartZ = Math.floor(topLeft.z / 512) * 512;
        for (let rx = rStartX; rx <= botRight.x; rx += 512) {
          for (let rz = rStartZ; rz <= botRight.z; rz += 512) {
            const rp = this.worldToScreen(rx + 12, rz + 18);
            ctx.fillText(`r.${rx >> 9}.${rz >> 9}`, rp.x, rp.y);
          }
        }
      }

      // Origin crosshair (0, 0)
      const origin = this.worldToScreen(0, 0);
      ctx.strokeStyle = 'rgba(228, 35, 19, 0.35)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(origin.x, 0);
      ctx.lineTo(origin.x, this.height);
      ctx.moveTo(0, origin.y);
      ctx.lineTo(this.width, origin.y);
      ctx.stroke();
    }

    // 2. Generated Chunks (16x16 blocks)
    const size = 16 * this.cam.scale;
    ctx.fillStyle = chunkFill;
    ctx.strokeStyle = chunkStroke;
    ctx.lineWidth = 0.7;

    for (const [cx, cz] of this.chunks) {
      const p = this.worldToScreen(cx * 16, cz * 16);
      if (p.x + size < 0 || p.x > this.width || p.y + size < 0 || p.y > this.height) continue;
      ctx.fillRect(p.x, p.y, Math.max(1.5, size), Math.max(1.5, size));
      if (size >= 5) {
        ctx.strokeRect(p.x, p.y, size, size);
      }
    }

    // 3. Metro Overlay (exact world coordinates: real curved MTR 4 rails + stations)
    if (this.showMetro && this.metroData) {
      if (Array.isArray(this.metroData.railCurves) && this.metroData.railCurves.length > 0) {
        // Draw real curved MTR 4 rail paths (exact curves, switches, turnbacks, depots!)
        const byColor = new Map();
        for (const rc of this.metroData.railCurves) {
          const c = rc.c || '#94A3B8';
          if (!byColor.has(c)) byColor.set(c, []);
          byColor.get(c).push(rc.p);
        }
        const lw = Math.max(2.0, Math.min(4.2, this.cam.scale * 5.2));
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        // Draw depot/service rails first underneath passenger lines
        const order = ['#94A3B8', ...[...byColor.keys()].filter(k => k !== '#94A3B8')];
        for (const col of order) {
          const list = byColor.get(col);
          if (!list) continue;
          ctx.strokeStyle = col;
          ctx.lineWidth = col === '#94A3B8' ? Math.max(1.2, lw * 0.65) : lw;
          ctx.beginPath();
          for (const flat of list) {
            for (let i = 0; i < flat.length; i += 2) {
              const p = this.worldToScreen(flat[i], flat[i + 1]);
              if (i === 0) ctx.moveTo(p.x, p.y);
              else ctx.lineTo(p.x, p.y);
            }
          }
          ctx.stroke();
        }
      } else {
        // Fallback: straight chords if railCurves not present
        if (Array.isArray(this.metroData.rails) && this.metroData.rails.length > 0) {
          ctx.strokeStyle = document.documentElement.getAttribute('data-theme') === 'dark'
            ? 'rgba(255, 255, 255, 0.45)' : 'rgba(20, 24, 33, 0.35)';
          ctx.lineWidth = Math.max(1.2, Math.min(2.6, this.cam.scale * 4));
          ctx.beginPath();
          for (const [x1, z1, x2, z2] of this.metroData.rails) {
            const p1 = this.worldToScreen(x1, z1);
            const p2 = this.worldToScreen(x2, z2);
            ctx.moveTo(p1.x, p1.y);
            ctx.lineTo(p2.x, p2.y);
          }
          ctx.stroke();
        }
        const stById = new Map((this.metroData.stations || []).map(s => [s.id, s]));
        for (const route of this.metroData.routes || []) {
          const pts = (route.stationIds || []).map(id => stById.get(id)).filter(Boolean);
          if (pts.length < 2) continue;
          ctx.strokeStyle = route.color || '#E42313';
          ctx.lineWidth = 3.2;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.beginPath();
          pts.forEach((st, idx) => {
            const p = this.worldToScreen(st.x, st.z);
            if (idx === 0) ctx.moveTo(p.x, p.y);
            else ctx.lineTo(p.x, p.y);
          });
          ctx.stroke();
        }
      }

      ctx.font = "600 11px 'Onest', sans-serif";
      for (const st of this.metroData.stations || []) {
        const p = this.worldToScreen(st.x, st.z);
        if (p.x < -50 || p.x > this.width + 50 || p.y < -50 || p.y > this.height + 50) continue;

        ctx.beginPath();
        ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = bg;
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = st.color || '#E42313';
        ctx.stroke();

        if (this.cam.scale >= 0.14) {
          ctx.lineWidth = 3;
          ctx.strokeStyle = haloColor;
          ctx.strokeText(st.name, p.x + 8, p.y + 4);
          ctx.fillStyle = textColor;
          ctx.fillText(st.name, p.x + 8, p.y + 4);
        }
      }
    }
  }

  _initEvents() {
    this.viewport.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoomBy(e.deltaY < 0 ? 1.18 : 0.85);
    }, { passive: false });

    this.viewport.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.map-controls')) return;
      this.dragging = true;
      this.dragStart = { x: e.clientX, y: e.clientY, camX: this.cam.x, camZ: this.cam.z };
      this.viewport.setPointerCapture(e.pointerId);
    });

    this.viewport.addEventListener('pointermove', (e) => {
      const rect = this.viewport.getBoundingClientRect();
      const w = this.screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
      this.onCursorMove?.(w.x, w.z);

      if (!this.dragging) return;
      this.cam.x = this.dragStart.camX - (e.clientX - this.dragStart.x) / this.cam.scale;
      this.cam.z = this.dragStart.camZ - (e.clientY - this.dragStart.y) / this.cam.scale;
      this.render();
    });

    const endDrag = () => { this.dragging = false; };
    this.viewport.addEventListener('pointerup', endDrag);
    this.viewport.addEventListener('pointercancel', endDrag);
    window.addEventListener('resize', () => this.resize());
  }
}
