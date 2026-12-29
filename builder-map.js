/**
 * Metro Mine — Interactive 2D Construction Planner Canvas (Admin & Builder)
 * Renders world chunks, real MTR 4 rails & stations, and draggable/clickable building footprints at exact (X, Z) block coords.
 */

export const BUILD_KINDS = {
  house:   { label: 'Жилой дом',      color: '#3B82F6' },
  station: { label: 'Станция метро',  color: '#E42313' },
  depot:   { label: 'Депо / ССВ',     color: '#F59E0B' },
  road:    { label: 'Дорога / Мост',  color: '#64748B' },
  infra:   { label: 'Инфраструктура', color: '#8B5CF6' },
  zone:    { label: 'Район / Зона',   color: '#10B981' },
  other:   { label: 'Другое',         color: '#EC4899' }
};

export const BUILD_STATUSES = {
  planned:     { label: 'Запланировано', color: '#3B82F6' },
  in_progress: { label: 'В работе',      color: '#F59E0B' },
  review:      { label: 'На проверке',   color: '#8B5CF6' },
  done:        { label: 'Построено',     color: '#10B981' }
};

export class BuilderMapRenderer {
  constructor(canvas, viewport, callbacks = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.viewport = viewport;
    this.onCursorMove = callbacks.onCursorMove || null;
    this.onSelectPlan = callbacks.onSelectPlan || null;
    this.onDrawRect = callbacks.onDrawRect || null;

    this.chunks = [];
    this.metroData = null;
    this.plans = [];
    this.selectedPlanId = null;

    this.layer = 'surface'; // 'surface' (2D Squaremap top-down) | 'underground' (Metro & rails)
    this.squaremapUrl = '';
    this.tileCache = new Map();

    this.mode = 'pan'; // 'pan' | 'draw'
    this.draftRect = null; // { x1, z1, x2, z2 } while drawing or previewing

    this.cam = { x: -300, z: 200, scale: 0.42 };
    this.dragging = false;
    this.drawing = false;
    this.pointerMoved = false;
    this.dragStart = { x: 0, y: 0, camX: 0, camZ: 0 };
    this.drawStartWorld = null;

    this._initEvents();
    this.resize();
  }

  setSquaremapUrl(url) {
    const clean = String(url || '').replace(/\/+$/, '');
    if (clean !== this.squaremapUrl) {
      this.squaremapUrl = clean;
      this.tileCache.clear();
      this.render();
    }
  }

  setLayer(layer) {
    this.layer = layer === 'underground' ? 'underground' : 'surface';
    this.render();
  }

  setMode(mode) {
    this.mode = mode === 'draw' ? 'draw' : 'pan';
    this.canvas.style.cursor = this.mode === 'draw' ? 'crosshair' : 'grab';
    if (this.mode !== 'draw') {
      this.drawing = false;
    }
    this.render();
  }

  setDraftRect(rect) {
    this.draftRect = rect;
    this.render();
  }

  setChunks(chunksArray) {
    this.chunks = Array.isArray(chunksArray) ? chunksArray : [];
    this.render();
  }

  setMetroData(metroData) {
    this.metroData = metroData;
    this.render();
  }

  setPlans(plans) {
    this.plans = Array.isArray(plans) ? plans : [];
    this.render();
  }

  selectPlan(id) {
    this.selectedPlanId = id || null;
    this.render();
  }

  focusPlan(plan, forceLayer = null) {
    if (!plan) return;
    const useLayer = forceLayer || (plan.is_underground ? 'surface' : 'surface');
    this.layer = useLayer;
    const useSurfaceCoords = plan.is_underground && useLayer === 'surface' && plan.surface_x1 != null && plan.surface_x2 != null;
    const x1 = useSurfaceCoords ? plan.surface_x1 : plan.x1;
    const x2 = useSurfaceCoords ? plan.surface_x2 : plan.x2;
    const z1 = useSurfaceCoords ? plan.surface_z1 : plan.z1;
    const z2 = useSurfaceCoords ? plan.surface_z2 : plan.z2;
    const cx = (x1 + x2) / 2;
    const cz = (z1 + z2) / 2;
    const span = Math.max(Math.abs(x2 - x1), Math.abs(z2 - z1), 60);
    this.cam.x = cx;
    this.cam.z = cz;
    const minSide = Math.min(this.width || 600, this.height || 400);
    this.cam.scale = Math.max(0.35, Math.min(4.5, (minSide * 0.42) / span));
    this.selectedPlanId = plan.id;
    this.render();
  }

  resize() {
    if (!this.viewport) return;
    const rect = this.viewport.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.width = Math.max(1, rect.width);
    this.height = Math.max(1, rect.height);
    this.canvas.width = Math.floor(this.width * dpr);
    this.canvas.height = Math.floor(this.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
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

  zoomBy(factor) {
    this.cam.scale = Math.max(0.05, Math.min(8.0, this.cam.scale * factor));
    this.render();
  }

  resetView() {
    this.cam = { x: -300, z: 200, scale: 0.42 };
    this.render();
  }

  _hitTestPlan(wx, wz) {
    // Prefer smallest area plan if overlapping
    let best = null;
    let bestArea = Infinity;
    const pad = Math.max(6, Math.round(10 / Math.max(0.1, this.cam.scale)));
    for (const p of this.plans) {
      const x1 = Math.min(p.x1, p.x2) - pad;
      const x2 = Math.max(p.x1, p.x2) + pad;
      const z1 = Math.min(p.z1, p.z2) - pad;
      const z2 = Math.max(p.z1, p.z2) + pad;
      if (wx >= x1 && wx <= x2 && wz >= z1 && wz <= z2) {
        const area = (x2 - x1) * (z2 - z1);
        if (area < bestArea) {
          bestArea = area;
          best = p;
        }
      }
    }
    return best;
  }

  render() {
    if (!this.width || !this.height) return;
    const ctx = this.ctx;
    const styles = getComputedStyle(document.documentElement);
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    const bg = styles.getPropertyValue('--map-bg').trim() || '#fafbfc';
    const gridColor = styles.getPropertyValue('--grid-line').trim() || 'rgba(15,23,42,0.12)';
    const chunkFill = styles.getPropertyValue('--chunk-fill').trim() || 'rgba(71,126,202,0.14)';
    const textColor = styles.getPropertyValue('--text').trim() || '#191b1e';
    const haloColor = styles.getPropertyValue('--label-halo').trim() || bg;

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, this.width, this.height);

    // 1. Adaptive block / chunk grid
    const topLeft = this.screenToWorld(0, 0);
    const botRight = this.screenToWorld(this.width, this.height);
    const step = this.cam.scale >= 2.2 ? 16 : (this.cam.scale >= 0.45 ? 64 : 256);
    ctx.strokeStyle = gridColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = Math.floor(topLeft.x / step) * step; x <= botRight.x; x += step) {
      const sx = this.worldToScreen(x, 0).x;
      ctx.moveTo(sx, 0); ctx.lineTo(sx, this.height);
    }
    for (let z = Math.floor(topLeft.z / step) * step; z <= botRight.z; z += step) {
      const sy = this.worldToScreen(0, z).y;
      ctx.moveTo(0, sy); ctx.lineTo(this.width, sy);
    }
    ctx.stroke();

    // 2. Generated Chunks (fallback under Squaremap tiles, or base for underground)
    const size = 16 * this.cam.scale;
    ctx.fillStyle = this.layer === 'underground'
      ? (isDark ? 'rgba(30,41,59,0.45)' : 'rgba(15,23,42,0.08)')
      : chunkFill;
    for (const [cx, cz] of this.chunks) {
      const p = this.worldToScreen(cx * 16, cz * 16);
      if (p.x + size < 0 || p.x > this.width || p.y + size < 0 || p.y > this.height) continue;
      ctx.fillRect(p.x, p.y, Math.max(1.4, size), Math.max(1.4, size));
    }

    // 2B. Real 2D Top-Down Squaremap Surface Tiles (when on "Поверхность 2D" layer)
    if (this.layer === 'surface' && this.squaremapUrl) {
      const zoom = this.cam.scale >= 0.65 ? 3 : (this.cam.scale >= 0.30 ? 2 : (this.cam.scale >= 0.14 ? 1 : 0));
      const tileBlocks = 512 * Math.pow(2, 3 - zoom); // z=3 -> 512, z=2 -> 1024, z=1 -> 2048, z=0 -> 4096
      const minTx = Math.floor(topLeft.x / tileBlocks);
      const maxTx = Math.floor(botRight.x / tileBlocks);
      const minTz = Math.floor(topLeft.z / tileBlocks);
      const maxTz = Math.floor(botRight.z / tileBlocks);
      ctx.save();
      ctx.imageSmoothingEnabled = this.cam.scale < 1.2;
      for (let tx = minTx; tx <= maxTx; tx++) {
        for (let tz = minTz; tz <= maxTz; tz++) {
          const key = `${zoom}/${tx}_${tz}`;
          let entry = this.tileCache.get(key);
          if (!entry) {
            const img = new Image();
            entry = { img, status: 'loading' };
            this.tileCache.set(key, entry);
            img.onload = () => { entry.status = 'ok'; this.render(); };
            img.onerror = () => { entry.status = 'err'; };
            img.src = `${this.squaremapUrl}/tiles/minecraft_overworld/${zoom}/${tx}_${tz}.png`;
          }
          if (entry.status === 'ok') {
            const p0 = this.worldToScreen(tx * tileBlocks, tz * tileBlocks);
            const p1 = this.worldToScreen((tx + 1) * tileBlocks, (tz + 1) * tileBlocks);
            ctx.drawImage(entry.img, p0.x, p0.y, p1.x - p0.x + 0.6, p1.y - p0.y + 0.6);
          }
        }
      }
      ctx.restore();
    }

    // 3. Neutral MTR 4 Rails + Stations (subtle on surface, bold & highlighted underground!)
    if (this.metroData) {
      const railStroke = this.layer === 'underground'
        ? (isDark ? 'rgba(248, 250, 252, 0.78)' : 'rgba(15, 23, 42, 0.75)')
        : (isDark ? 'rgba(226, 232, 240, 0.34)' : 'rgba(30, 41, 59, 0.30)');
      if (Array.isArray(this.metroData.railCurves) && this.metroData.railCurves.length > 0) {
        ctx.strokeStyle = railStroke;
        ctx.lineWidth = Math.max(1.4, Math.min(2.8, this.cam.scale * 3.4));
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        for (const rc of this.metroData.railCurves) {
          const flat = rc.p;
          if (!flat || flat.length < 4) continue;
          for (let i = 0; i < flat.length; i += 2) {
            const p = this.worldToScreen(flat[i], flat[i + 1]);
            if (i === 0) ctx.moveTo(p.x, p.y);
            else ctx.lineTo(p.x, p.y);
          }
        }
        ctx.stroke();
      }

      ctx.font = "600 10.5px 'Onest', sans-serif";
      for (const st of this.metroData.stations || []) {
        const p = this.worldToScreen(st.x, st.z);
        if (p.x < -40 || p.x > this.width + 40 || p.y < -40 || p.y > this.height + 40) continue;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
        ctx.fillStyle = bg;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = st.color || '#E42313';
        ctx.stroke();
        if (this.cam.scale >= 0.16) {
          ctx.lineWidth = 3;
          ctx.strokeStyle = haloColor;
          ctx.strokeText(st.name, p.x + 7, p.y + 3);
          ctx.fillStyle = textColor;
          ctx.fillText(st.name, p.x + 7, p.y + 3);
        }
      }
    }

    // 4. Planned & Active Building Footprints (surface vs underground aware)
    for (const plan of this.plans) {
      const isUg = Boolean(plan.is_underground);
      const isSurfaceView = this.layer === 'surface';
      // On underground layer, dim surface-only buildings; on surface layer, show underground's surface entrance if present
      const useSurfaceRect = isUg && isSurfaceView && plan.surface_x1 != null && plan.surface_x2 != null;
      const x1 = Math.min(useSurfaceRect ? plan.surface_x1 : plan.x1, useSurfaceRect ? plan.surface_x2 : plan.x2);
      const x2 = Math.max(useSurfaceRect ? plan.surface_x1 : plan.x1, useSurfaceRect ? plan.surface_x2 : plan.x2);
      const z1 = Math.min(useSurfaceRect ? plan.surface_z1 : plan.z1, useSurfaceRect ? plan.surface_z2 : plan.z2);
      const z2 = Math.max(useSurfaceRect ? plan.surface_z1 : plan.z1, useSurfaceRect ? plan.surface_z2 : plan.z2);
      const p1 = this.worldToScreen(x1, z1);
      const p2 = this.worldToScreen(x2, z2);
      const rw = Math.max(10, p2.x - p1.x);
      const rh = Math.max(10, p2.y - p1.y);
      const rx = p1.x - (rw - (p2.x - p1.x)) / 2;
      const ry = p1.y - (rh - (p2.y - p1.y)) / 2;

      const isSel = plan.id === this.selectedPlanId;
      const dimmed = (!isSurfaceView && !isUg);
      const kindInfo = BUILD_KINDS[plan.kind] || BUILD_KINDS.house;
      const baseCol = plan.status === 'done' ? '#10B981' : (plan.status === 'in_progress' ? '#F59E0B' : (plan.color || kindInfo.color));

      ctx.save();
      if (dimmed) ctx.globalAlpha = 0.25;
      ctx.fillStyle = baseCol + (isSel ? '55' : '30');
      ctx.strokeStyle = isSel ? '#ffffff' : baseCol;
      ctx.lineWidth = isSel ? 3 : 2;
      if (plan.status === 'planned' || (isUg && isSurfaceView)) ctx.setLineDash([6, 4]);
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeRect(rx, ry, rw, rh);
      if (isSel) {
        ctx.setLineDash([]);
        ctx.strokeStyle = baseCol;
        ctx.lineWidth = 2;
        ctx.strokeRect(rx - 2, ry - 2, rw + 4, rh + 4);
      }
      ctx.restore();

      if (dimmed && !isSel) continue;

      // Label above footprint
      const bw = Math.max(1, Math.abs(x2 - x1));
      const bd = Math.max(1, Math.abs(z2 - z1));
      const prefix = plan.status === 'done' ? '✓ ' : (isUg ? (isSurfaceView ? '⬇ [Сверху] ' : `🚇 [Y=${plan.depth_y ?? 42}] `) : '');
      const tag = `${prefix}${plan.title}`;
      const cx = rx + rw / 2;
      const ly = ry - 6;
      ctx.font = `650 ${isSel ? 12 : 11}px 'Onest', sans-serif`;
      const tw = ctx.measureText(tag).width;
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = haloColor;
      ctx.strokeText(tag, cx - tw / 2, ly);
      ctx.fillStyle = textColor;
      ctx.fillText(tag, cx - tw / 2, ly);

      if (rw > 46 && rh > 24) {
        const dimTxt = `${bw}×${bd} бл.`;
        ctx.font = "500 10px 'Onest', sans-serif";
        const dw = ctx.measureText(dimTxt).width;
        ctx.fillStyle = isDark ? 'rgba(255,255,255,0.85)' : 'rgba(15,23,42,0.75)';
        ctx.fillText(dimTxt, cx - dw / 2, ry + rh / 2 + 3);
      }
    }

    // 5. Draft rectangle while Admin is drawing
    if (this.draftRect) {
      const x1 = Math.min(this.draftRect.x1, this.draftRect.x2);
      const x2 = Math.max(this.draftRect.x1, this.draftRect.x2);
      const z1 = Math.min(this.draftRect.z1, this.draftRect.z2);
      const z2 = Math.max(this.draftRect.z1, this.draftRect.z2);
      const p1 = this.worldToScreen(x1, z1);
      const p2 = this.worldToScreen(x2, z2);
      const rw = Math.max(6, p2.x - p1.x);
      const rh = Math.max(6, p2.y - p1.y);
      ctx.save();
      ctx.fillStyle = 'rgba(228, 35, 19, 0.22)';
      ctx.strokeStyle = '#E42313';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([5, 4]);
      ctx.fillRect(p1.x, p1.y, rw, rh);
      ctx.strokeRect(p1.x, p1.y, rw, rh);
      ctx.restore();

      const bw = Math.max(1, Math.abs(x2 - x1));
      const bd = Math.max(1, Math.abs(z2 - z1));
      const lbl = `Новый объект · ${bw}×${bd} бл. (${x1}, ${z1})`;
      ctx.font = "650 11.5px 'Onest', sans-serif";
      const tw = ctx.measureText(lbl).width;
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = haloColor;
      ctx.strokeText(lbl, p1.x + rw / 2 - tw / 2, p1.y - 7);
      ctx.fillStyle = '#E42313';
      ctx.fillText(lbl, p1.x + rw / 2 - tw / 2, p1.y - 7);
    }
  }

  _initEvents() {
    this.viewport.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoomBy(e.deltaY < 0 ? 1.2 : 0.84);
    }, { passive: false });

    this.viewport.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.map-controls')) return;
      const rect = this.viewport.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      this.pointerMoved = false;

      if (this.mode === 'draw') {
        this.drawing = true;
        this.drawStartWorld = this.screenToWorld(sx, sy);
        this.draftRect = {
          x1: this.drawStartWorld.x,
          z1: this.drawStartWorld.z,
          x2: this.drawStartWorld.x + 12,
          z2: this.drawStartWorld.z + 12
        };
        this.viewport.setPointerCapture(e.pointerId);
        this.render();
      } else {
        this.dragging = true;
        this.dragStart = { x: e.clientX, y: e.clientY, camX: this.cam.x, camZ: this.cam.z };
        this.viewport.setPointerCapture(e.pointerId);
      }
    });

    this.viewport.addEventListener('pointermove', (e) => {
      const rect = this.viewport.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const w = this.screenToWorld(sx, sy);
      this.onCursorMove?.(w.x, w.z);

      if (this.drawing && this.drawStartWorld) {
        this.pointerMoved = true;
        this.draftRect = {
          x1: this.drawStartWorld.x,
          z1: this.drawStartWorld.z,
          x2: w.x,
          z2: w.z
        };
        this.render();
        return;
      }

      if (!this.dragging) return;
      const dx = e.clientX - this.dragStart.x;
      const dy = e.clientY - this.dragStart.y;
      if (Math.hypot(dx, dy) > 4) this.pointerMoved = true;
      this.cam.x = this.dragStart.camX - dx / this.cam.scale;
      this.cam.z = this.dragStart.camZ - dy / this.cam.scale;
      this.render();
    });

    const endPointer = (e) => {
      if (this.drawing) {
        this.drawing = false;
        if (this.draftRect) {
          const r = {
            x1: Math.min(this.draftRect.x1, this.draftRect.x2),
            z1: Math.min(this.draftRect.z1, this.draftRect.z2),
            x2: Math.max(this.draftRect.x1, this.draftRect.x2),
            z2: Math.max(this.draftRect.z1, this.draftRect.z2)
          };
          if (r.x2 - r.x1 < 4) r.x2 = r.x1 + 12;
          if (r.z2 - r.z1 < 4) r.z2 = r.z1 + 12;
          this.draftRect = r;
          this.onDrawRect?.(r);
          this.render();
        }
        return;
      }

      if (this.dragging) {
        this.dragging = false;
        if (!this.pointerMoved) {
          const rect = this.viewport.getBoundingClientRect();
          const w = this.screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
          const hit = this._hitTestPlan(w.x, w.z);
          if (hit) {
            this.selectedPlanId = hit.id;
            this.render();
            this.onSelectPlan?.(hit);
          }
        }
      }
    };

    this.viewport.addEventListener('pointerup', endPointer);
    this.viewport.addEventListener('pointercancel', endPointer);
    window.addEventListener('resize', () => this.resize());
  }
}
