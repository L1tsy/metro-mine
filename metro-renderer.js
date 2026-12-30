/**
 * Metro Mine — Designer-Grade Multi-Era Schematic Renderer
 * Hand-tuned razor-straight topological layouts for the real Metro Mine network
 * (zero staircases, zero label-line collisions!) + automatic fallback for future MTR stations.
 */

export const DEMO_METRO_DATA = {
  isDemo: true,
  updatedAt: null,
  stations: [],
  routes: [],
  rails: []
};

const TRANSLIT_MAP = {
  'а':'a','б':'b','в':'v','г':'g','д':'d','е':'e','ё':'e','ж':'zh','з':'z','и':'i','й':'y',
  'к':'k','л':'l','м':'m','н':'n','о':'o','п':'p','р':'r','с':'s','т':'t','у':'u','ф':'f',
  'х':'kh','ц':'ts','ч':'ch','ш':'sh','щ':'shch','ъ':'','ы':'y','ь':'\'','э':'e','ю':'yu','я':'ya'
};

function translitRu(text) {
  return String(text || '')
    .toLowerCase()
    .split('')
    .map(ch => TRANSLIT_MAP[ch] ?? ch)
    .join('')
    .toUpperCase();
}

function normName(name) {
  return String(name || '').toLowerCase().replace(/ё/g, 'е').trim();
}

function wrapStationName(name) {
  const words = String(name || '').trim().split(/\s+/);
  if (words.length <= 1 || name.length <= 13) return [name];
  if (words.length === 2) return [words[0], words[1]];
  const mid = Math.ceil(words.length / 2);
  return [words.slice(0, mid).join(' '), words.slice(mid).join(' ')];
}

/**
 * Hand-crafted designer coordinates & label directions for the real Metro Mine stations
 * across all 3 eras (2015 Birman, 2003 Classic, 2020 Modern).
 * Every line is strictly straight (vertical, horizontal, or exact 45° diagonal) with zero zig-zags!
 *
 * Label anchor codes: 'R' (right), 'L' (left), 'T' (top), 'B' (bottom), 'TL', 'TR', 'BL', 'BR'
 */
const ERA_LAYOUTS = {
  // 2015 Бирман
  '2015': {
    'кировская':                 { x: -315, y:  220, dir: 'L' },
    'красное поле':              { x: -315, y:  145, dir: 'L' },
    'коминтерновская':           { x: -315, y:   70, dir: 'TL' },
    'проспект независимости':    { x: -232, y:  -13, dir: 'TL' },
    'полянка':                   { x: -149, y:  -96, dir: 'TL' },
    'речная':                    { x:  -86, y: -159, dir: 'TL' },
    'горняк':                    { x:  -23, y: -222, dir: 'TL' },
    'островная':                 { x:   40, y: -285, dir: 'TL' },
    'проспект дружбы':           { x:  103, y: -348, dir: 'TL' },
    'приморская':                { x:  166, y: -411, dir: 'R' },
    'дачная':                    { x:  -10, y:  -96, dir: 'T' },
    'вишневая':                  { x:  112, y:  -50, dir: 'BL' },
    'спавн':                     { x:  112, y:   12, dir: 'R' },
    'морская':                   { x:  112, y:   76, dir: 'R' },
    'монумент':                  { x:  112, y:  140, dir: 'R' },
    'высотово':                  { x:  154, y:  240, dir: 'B' },
    'александровская':           { x:  310, y:  240, dir: 'T' },
    'горный сити':               { x:  478, y:  240, dir: 'T' },
    'коммуна':                   { x: -475, y:   70, dir: 'B' },
    'ленинский парк':            { x: -195, y:  190, dir: 'TR' },
    'гвардейская':               { x:  -86, y:  240, dir: 'BL' },
    'высотово towers':           { x:  -86, y:   40, dir: 'R' },
    'сталинская':                 { x:  -86, y:  385, dir: 'R' },
    'сельская':                  { x:  355, y: -105, dir: 'T' }
  },

  // 2003 КЛАССИКА: компактная схема с ровным столбцом на севере и аккуратными 45° поворотами
  '2003': {
    // Зелёная линия (2)
    'кировская':               { x: -320, y:  280, dir: 'L' },
    'красное поле':            { x: -320, y:  210, dir: 'L' },
    'коминтерновская':         { x: -320, y:  120, dir: 'TL' },
    'проспект независимости':  { x: -220, y:   20, dir: 'TL' },
    'полянка':                 { x: -120, y:  -80, dir: 'TL' },
    'речная':                  { x:  -30, y: -170, dir: 'TL' },
    'горняк':                  { x:   20, y: -250, dir: 'L' },
    'островная':               { x:   20, y: -302, dir: 'L' },
    'проспект дружбы':         { x:   20, y: -354, dir: 'L' },
    'приморская':              { x:   20, y: -406, dir: 'L' },

    // Красная линия (1): аккуратные 45° повороты у Вишнёвой и Высотово
    'дачная':                  { x:  -10, y:  -80, dir: 'T' },
    'вишневая':                { x:  120, y:  -30, dir: 'BL' },
    'спавн':                   { x:  120, y:   40, dir: 'R' },
    'морская':                 { x:  120, y:  110, dir: 'R' },
    'монумент':                { x:  120, y:  180, dir: 'R' },
    'высотово':                { x:  160, y:  260, dir: 'B' },
    'александровская':         { x:  295, y:  260, dir: 'T' },
    'горный сити':             { x:  455, y:  260, dir: 'T' },

    // Синяя линия (3)
    'коммуна':                 { x: -450, y:  120, dir: 'B' },
    'ленинский парк':          { x: -220, y:  220, dir: 'TR' },
    'гвардейская':             { x:  -30, y:  260, dir: 'BL' },
    'высотово towers':         { x:  -30, y:   45, dir: 'R' },
    'сталинская':               { x:  -30, y:  405, dir: 'R' },

    // Трамвай №1: плавный 45° отвод к Сельской
    'сельская':                { x:  270, y:  -80, dir: 'T' }
  },

  // 2020 МОДЕРН: вытянутая широкоформатная схема с плавными диагональными поворотами
  '2020': {
    // Зелёная линия (2)
    'кировская':               { x: -480, y:  250, dir: 'R' },
    'красное поле':            { x: -410, y:  180, dir: 'R' },
    'коминтерновская':         { x: -330, y:  100, dir: 'TL' },
    'проспект независимости':  { x: -230, y:    0, dir: 'TL' },
    'полянка':                 { x: -130, y: -100, dir: 'TL' },
    'речная':                  { x:  -40, y: -190, dir: 'TL' },
    'горняк':                  { x:   95, y: -245, dir: 'T' },
    'островная':               { x:  210, y: -245, dir: 'T' },
    'проспект дружбы':         { x:  325, y: -245, dir: 'B' },
    'приморская':              { x:  440, y: -245, dir: 'T' },

    // Красная линия (1): мягкие 45° повороты в Вишнёвую и Высотово
    'дачная':                  { x:    0, y: -100, dir: 'B' },
    'вишневая':                { x:  140, y:  -50, dir: 'BL' },
    'спавн':                   { x:  140, y:   30, dir: 'R' },
    'морская':                 { x:  140, y:  110, dir: 'R' },
    'монумент':                { x:  140, y:  190, dir: 'R' },
    'высотово':                { x:  180, y:  270, dir: 'B' },
    'александровская':         { x:  310, y:  270, dir: 'T' },
    'горный сити':             { x:  440, y:  270, dir: 'B' },

    // Синяя линия (3)
    'коммуна':                 { x: -490, y:  100, dir: 'B' },
    'ленинский парк':          { x: -215, y:  215, dir: 'BL' },
    'гвардейская':             { x:  -40, y:  270, dir: 'BL' },
    'высотово towers':         { x:  -40, y:   40, dir: 'R' },
    'сталинская':               { x:  -40, y:  415, dir: 'R' },

    // Трамвай №1: плавный поворот вверх-вправо к Сельской
    'сельская':                { x:  310, y: -105, dir: 'T' }
  }
};

const NARROW_2015 = {
    'кировская':                 { x: -165, y:  218, dir: 'L' },
    'красное поле':              { x: -165, y:  152, dir: 'L' },
    'коминтерновская':           { x: -165, y:   86, dir: 'TL' },
    'проспект независимости':    { x: -112, y:   33, dir: 'TL' },
    'полянка':                   { x:  -59, y:  -20, dir: 'TL' },
    'речная':                    { x:   -7, y:  -72, dir: 'TL' },
    'горняк':                    { x:   45, y: -124, dir: 'TL' },
    'островная':                 { x:   97, y: -176, dir: 'TL' },
    'проспект дружбы':           { x:  149, y: -228, dir: 'TL' },
    'приморская':                { x:  201, y: -280, dir: 'R' },
    'дачная':                    { x:   18, y:  -20, dir: 'T' },
    'вишневая':                  { x:   84, y:   10, dir: 'BL' },
    'спавн':                     { x:   84, y:   59, dir: 'R' },
    'морская':                   { x:   84, y:  108, dir: 'R' },
    'монумент':                  { x:   84, y:  157, dir: 'R' },
    'высотово':                  { x:  110, y:  220, dir: 'B' },
    'александровская':           { x:  189, y:  220, dir: 'T' },
    'горный сити':               { x:  292, y:  220, dir: 'B' },
    'коммуна':                   { x: -286, y:   86, dir: 'B' },
    'ленинский парк':            { x:  -82, y:  169, dir: 'TR' },
    'гвардейская':               { x:   -7, y:  220, dir: 'BL' },
    'высотово towers':           { x:   -7, y:   74, dir: 'R' },
    'сталинская':                 { x:   -7, y:  335, dir: 'R' },
    'сельская':                  { x:  247, y:  -26, dir: 'T' }
};

// Keep the classic vertical and modern horizontal branches on small screens.
const NARROW_LAYOUTS = {
  '2015': NARROW_2015,
  '2003': {
    ...NARROW_2015,
    'дачная':           { x:  30, y:  -20, dir: 'T' },
    'речная':           { x: -10, y:  -69, dir: 'TL' },
    'гвардейская':      { x: -10, y:  220, dir: 'BL' },
    'высотово towers':  { x: -10, y:   75, dir: 'R' },
    'сталинская':       { x: -10, y:  335, dir: 'R' },
    'горняк':           { x:  15, y: -150, dir: 'L' },
    'островная':        { x:  15, y: -206, dir: 'L' },
    'проспект дружбы':  { x:  15, y: -262, dir: 'L' },
    'приморская':       { x:  15, y: -318, dir: 'L' }
  },
  '2020': {
    ...NARROW_2015,
    'речная':           { x:  12, y:  -91, dir: 'TL' },
    'гвардейская':      { x:  12, y:  220, dir: 'BL' },
    'высотово towers':  { x:  12, y:   65, dir: 'R' },
    'сталинская':       { x:  12, y:  335, dir: 'R' },
    'горняк':           { x: 115, y: -143, dir: 'T' },
    'островная':        { x: 175, y: -143, dir: 'B' },
    'проспект дружбы':  { x: 235, y: -143, dir: 'T' },
    'приморская':       { x: 295, y: -143, dir: 'B' },
    'красное поле':     { x:-230, y:  151, dir: 'BR' },
    'кировская':        { x:-295, y:  216, dir: 'R' }
  }
};

/**
 * Clean single-bend connector between two stations (ONLY bends when a and b are not already aligned!)
 * straightFirst=true puts the horizontal/vertical leg first and the 45° diagonal into station b
 * (used for smooth sweeping entry into Вишнёвая and Высотово).
 */
function connectStations(a, b, straightFirst = false) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const adx = Math.abs(dx);
  const ady = Math.abs(dy);

  // Already straight vertical, horizontal, or exact 45° diagonal -> pure straight line!
  if (adx <= 3 || ady <= 3 || Math.abs(adx - ady) <= 6) {
    return [a, b];
  }

  // Insert ONE smooth 45° elbow (never a double zig-zag!)
  const diag = Math.min(adx, ady);
  const sx = Math.sign(dx);
  const sy = Math.sign(dy);
  const mid = straightFirst
    ? {
        x: adx > ady ? b.x - sx * diag : a.x,
        y: ady > adx ? b.y - sy * diag : a.y
      }
    : { x: a.x + sx * diag, y: a.y + sy * diag };
  return [a, mid, b];
}

function shouldUseStraightFirst(stA, stB) {
  const a = normName(stA?.name);
  const b = normName(stB?.name);
  // Sweeping entry from Дачная -> Вишнёвая and Монумент -> Высотово
  if (a === 'дачная' && b === 'вишневая') return true;
  if (a === 'монумент' && b === 'высотово') return true;
  // Sweeping exit from Сельская -> Вишнёвая (in case tram route is ordered Сельская first)
  if (a === 'сельская' && b === 'вишневая') return true;
  return false;
}

function polylineToPath(poly, cornerRadius = 34, stationCornerRadius = 14) {
  if (poly.length < 2) return '';
  let d = `M ${poly[0].x.toFixed(1)} ${poly[0].y.toFixed(1)}`;
  for (let i = 1; i < poly.length - 1; i++) {
    const p0 = poly[i - 1], p1 = poly[i], p2 = poly[i + 1];
    const v1x = p0.x - p1.x, v1y = p0.y - p1.y;
    const v2x = p2.x - p1.x, v2y = p2.y - p1.y;
    const len1 = Math.hypot(v1x, v1y), len2 = Math.hypot(v2x, v2y);
    if (len1 < 1 || len2 < 1) {
      d += ` L ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
      continue;
    }
    const maxR = p1.isStation ? stationCornerRadius : cornerRadius;
    const r = Math.min(maxR, len1 * 0.48, len2 * 0.48);
    const sx = p1.x + (v1x / len1) * r, sy = p1.y + (v1y / len1) * r;
    const ex = p1.x + (v2x / len2) * r, ey = p1.y + (v2y / len2) * r;
    d += ` L ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`;
  }
  const last = poly[poly.length - 1];
  d += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
  return d;
}

export class MetroMapRenderer {
  constructor(svgEl, viewportEl, callbacks = {}) {
    this.svg = svgEl;
    this.viewport = viewportEl;
    this.callbacks = callbacks;

    this.data = DEMO_METRO_DATA;
    const savedEra = localStorage.getItem('metro-mine-era');
    this.eraStyle = Object.hasOwn(ERA_LAYOUTS, savedEra) ? savedEra : '2015';
    if (savedEra !== null && savedEra !== this.eraStyle) {
      localStorage.removeItem('metro-mine-era');
    }
    this.stationMap = new Map();
    this.hubGroups = [];
    this.hubOfStation = new Map();
    this.activeLineId = null;
    this.highlightedPath = null;

    this.view = { x: 0, y: 0, scale: 1 };
    this.bounds = { minX: -620, maxX: 540, minY: -620, maxY: 420 };

    this._initPanZoom();
  }

  setEraStyle(era) {
    if (!Object.hasOwn(ERA_LAYOUTS, era)) return;
    this.eraStyle = era;
    localStorage.setItem('metro-mine-era', era);
    this._prepareGeometry();
    this.render();
    this.fitToView();
  }

  setData(rawData) {
    this.data = rawData && rawData.stations?.length ? rawData : DEMO_METRO_DATA;
    this.activeLineId = null;
    this.highlightedPath = null;
    this._prepareGeometry();
    this.render();
    this.fitToView();
  }

  _prepareGeometry() {
    const stations = this.data.stations || [];
    const routes = this.data.routes || [];
    if (!stations.length) return;

    this.narrow = window.matchMedia('(max-width: 680px)').matches;
    const preset = (this.narrow ? NARROW_LAYOUTS : ERA_LAYOUTS)[this.eraStyle];

    // Merge co-located / same-name transfer stations into unified hubs
    const visited = new Set();
    const rawHubs = [];
    for (const s of stations) {
      if (visited.has(s.id)) continue;
      const group = [s];
      visited.add(s.id);
      const n1 = normName(s.name);
      for (const other of stations) {
        if (visited.has(other.id)) continue;
        const dist = Math.hypot(s.x - other.x, s.z - other.z);
        if ((normName(other.name) === n1 && dist < 260) || dist < 110) {
          group.push(other);
          visited.add(other.id);
        }
      }
      const avgX = group.reduce((a, b) => a + b.x, 0) / group.length;
      const avgZ = group.reduce((a, b) => a + b.z, 0) / group.length;
      const key = normName(group[0].name);
      rawHubs.push({ members: group, wx: avgX, wz: avgZ, key });
    }

    // Fallback scale for any future stations not in preset
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const h of rawHubs) {
      if (h.wx < minX) minX = h.wx;
      if (h.wx > maxX) maxX = h.wx;
      if (h.wz < minZ) minZ = h.wz;
      if (h.wz > maxZ) maxZ = h.wz;
    }
    const cx = (minX + maxX) / 2;
    const cz = (minZ + maxZ) / 2;
    const fallbackScale = 900 / Math.max(maxX - minX, maxZ - minZ, 1);

    this.stationMap.clear();
    this.hubGroups = [];
    this.hubOfStation.clear();

    rawHubs.forEach((h, hubIdx) => {
      const p = preset[h.key];
      const sx = p ? p.x : Math.round(((h.wx - cx) * fallbackScale) / 40) * 40;
      const sy = p ? p.y : Math.round(((h.wz - cz) * fallbackScale) / 40) * 40;
      const dir = p ? p.dir : 'R';

      const group = [];
      for (const s of h.members) {
        const stObj = { ...s, sx, sy, labelDir: dir, routes: [] };
        this.stationMap.set(s.id, stObj);
        this.hubOfStation.set(s.id, hubIdx);
        group.push(stObj);
      }
      this.hubGroups.push(group);
    });

    routes.forEach((r, idx) => {
      if (!r.number) r.number = String(idx + 1);
      for (const sid of r.stationIds || []) {
        const st = this.stationMap.get(sid);
        if (st && !st.routes.some(x => x.id === r.id)) st.routes.push(r);
      }
    });

    // Auto-place any brand-new station (not yet in preset) cleanly along its route!
    const hasPreset = (st) => !!preset[normName(st.name)];
    for (const r of routes) {
      const sids = r.stationIds || [];
      for (let i = 0; i < sids.length; i++) {
        const st = this.stationMap.get(sids[i]);
        if (!st || hasPreset(st)) continue;
        // Find nearest preset station before and after on this route
        let prevIdx = -1, nextIdx = -1;
        for (let j = i - 1; j >= 0; j--) {
          const cand = this.stationMap.get(sids[j]);
          if (cand && hasPreset(cand)) { prevIdx = j; break; }
        }
        for (let j = i + 1; j < sids.length; j++) {
          const cand = this.stationMap.get(sids[j]);
          if (cand && hasPreset(cand)) { nextIdx = j; break; }
        }
        let nx = st.sx, ny = st.sy;
        if (prevIdx !== -1 && nextIdx !== -1) {
          const a = this.stationMap.get(sids[prevIdx]);
          const b = this.stationMap.get(sids[nextIdx]);
          const t = (i - prevIdx) / (nextIdx - prevIdx);
          nx = Math.round(a.sx + (b.sx - a.sx) * t);
          ny = Math.round(a.sy + (b.sy - a.sy) * t);
        } else if (prevIdx !== -1 && prevIdx > 0) {
          const a = this.stationMap.get(sids[prevIdx]);
          const prev2 = this.stationMap.get(sids[prevIdx - 1]);
          const dx = a.sx - prev2.sx, dy = a.sy - prev2.sy;
          const len = Math.hypot(dx, dy) || 1;
          const step = 95 * (i - prevIdx);
          nx = Math.round(a.sx + (dx / len) * step);
          ny = Math.round(a.sy + (dy / len) * step);
        } else if (nextIdx !== -1 && nextIdx + 1 < sids.length) {
          const b = this.stationMap.get(sids[nextIdx]);
          const next2 = this.stationMap.get(sids[nextIdx + 1]);
          const dx = b.sx - next2.sx, dy = b.sy - next2.sy;
          const len = Math.hypot(dx, dy) || 1;
          const step = 95 * (nextIdx - i);
          nx = Math.round(b.sx + (dx / len) * step);
          ny = Math.round(b.sy + (dy / len) * step);
        }
        const hubIdx = this.hubOfStation.get(st.id);
        for (const m of (this.hubGroups[hubIdx] || [st])) {
          m.sx = nx;
          m.sy = ny;
        }
      }
    }

    let bMinX = Infinity, bMaxX = -Infinity, bMinY = Infinity, bMaxY = -Infinity;
    for (const st of this.stationMap.values()) {
      if (st.sx < bMinX) bMinX = st.sx;
      if (st.sx > bMaxX) bMaxX = st.sx;
      if (st.sy < bMinY) bMinY = st.sy;
      if (st.sy > bMaxY) bMaxY = st.sy;
    }
    this.bounds = {
      minX: (isFinite(bMinX) ? bMinX : -500) - 180,
      maxX: (isFinite(bMaxX) ? bMaxX : 500) + 180,
      minY: (isFinite(bMinY) ? bMinY : -500) - 140,
      maxY: (isFinite(bMaxY) ? bMaxY : 400) + 140
    };
  }

  setActiveLine(lineId) {
    this.activeLineId = this.activeLineId === lineId ? null : lineId;
    this.highlightedPath = null;
    this.render();
  }

  clearHighlight() {
    this.activeLineId = null;
    this.highlightedPath = null;
    this.render();
  }

  _getSegmentStats(idA, idB, route) {
    const segs = this.data.segments;
    const hit = segs?.[`${idA}|${idB}`] || segs?.[`${idB}|${idA}`];
    if (hit && hit.sec > 0) {
      return {
        dist: hit.dist || 0,
        sec: hit.sec,
        speed: hit.speed || 42,
        dwell: hit.dwell ?? 20
      };
    }
    const sa = this.stationMap.get(idA);
    const sb = this.stationMap.get(idB);
    const isTram = route?.number === 'Т1' || /трамв/i.test(route?.name || '');
    const dist = (sa && sb)
      ? Math.max(120, Math.round(Math.hypot((sb.x || 0) - (sa.x || 0), (sb.z || 0) - (sa.z || 0)) * 1.12))
      : 550;
    const vmax = (isTram ? 40 : 60) / 3.6;
    const sec = Math.max(20, Math.round((dist / vmax) + vmax));
    const speed = Math.round((dist / sec) * 3.6);
    return { dist, sec, speed, dwell: isTram ? 15 : 20 };
  }

  findRoute(fromId, toId) {
    if (!fromId || !toId || fromId === toId) return null;

    const TRANSFER_SEC = 45;
    const adj = new Map();
    const addEdge = (u, v, cost, type, route, meta = null) => {
      if (!adj.has(u)) adj.set(u, []);
      adj.get(u).push({ to: v, cost, type, route, meta });
    };

    for (const r of this.data.routes || []) {
      const ids = r.stationIds || [];
      for (let i = 0; i < ids.length - 1; i++) {
        const a = `${ids[i]}|${r.id}`;
        const b = `${ids[i + 1]}|${r.id}`;
        const st = this._getSegmentStats(ids[i], ids[i + 1], r);
        const edgeCost = st.sec + st.dwell;
        addEdge(a, b, edgeCost, 'ride', r, st);
        addEdge(b, a, edgeCost, 'ride', r, st);
      }
    }

    for (const group of this.hubGroups) {
      const nodes = [];
      for (const st of group) {
        for (const r of st.routes) nodes.push(`${st.id}|${r.id}`);
      }
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          if (nodes[i] !== nodes[j]) {
            addEdge(nodes[i], nodes[j], TRANSFER_SEC + 25, 'transfer', null, { sec: TRANSFER_SEC, dist: 0 });
            addEdge(nodes[j], nodes[i], TRANSFER_SEC + 25, 'transfer', null, { sec: TRANSFER_SEC, dist: 0 });
          }
        }
      }
    }

    const startSt = this.stationMap.get(fromId);
    const endSt = this.stationMap.get(toId);
    if (!startSt || !endSt) return null;

    const startHubIdx = this.hubOfStation.get(fromId);
    const endHubIdx = this.hubOfStation.get(toId);
    if (startHubIdx !== undefined && startHubIdx === endHubIdx) {
      return {
        steps: [],
        stops: 0,
        transfers: 1,
        totalSeconds: TRANSFER_SEC,
        totalDistance: 0,
        sameHub: true
      };
    }

    const dist = new Map();
    const prev = new Map();
    const queue = [];

    const startHub = this.hubGroups[startHubIdx] || [startSt];
    for (const st of startHub) {
      for (const r of st.routes) {
        const k = `${st.id}|${r.id}`;
        dist.set(k, 0);
        queue.push({ k, d: 0 });
      }
    }

    let bestEnd = null;
    let bestDist = Infinity;

    while (queue.length) {
      queue.sort((a, b) => a.d - b.d);
      const { k, d } = queue.shift();
      if (d > (dist.get(k) ?? Infinity)) continue;

      const [sid] = k.split('|');
      if (this.hubOfStation.get(sid) === endHubIdx && d < bestDist) {
        bestDist = d;
        bestEnd = k;
        break;
      }

      for (const edge of adj.get(k) || []) {
        const nd = d + edge.cost;
        if (nd < (dist.get(edge.to) ?? Infinity)) {
          dist.set(edge.to, nd);
          prev.set(edge.to, { from: k, edge });
          queue.push({ k: edge.to, d: nd });
        }
      }
    }

    if (!bestEnd) return null;

    const steps = [];
    let cur = bestEnd;
    while (prev.has(cur)) {
      const p = prev.get(cur);
      steps.push({ from: p.from, to: cur, edge: p.edge });
      cur = p.from;
    }
    steps.reverse();

    const stationIds = new Set([fromId, toId]);
    const edges = new Set();
    let stops = 0;
    let transfers = 0;
    let totalSeconds = 0;
    let totalDistance = 0;

    steps.forEach((s, idx) => {
      const [aId] = s.from.split('|');
      const [bId] = s.to.split('|');
      stationIds.add(aId);
      stationIds.add(bId);
      if (s.edge.type === 'ride') {
        stops++;
        const m = s.edge.meta || { dist: 0, sec: 45, dwell: 20 };
        totalDistance += m.dist || 0;
        const nextIsRide = steps[idx + 1]?.edge?.type === 'ride';
        totalSeconds += (m.sec || 45) + (nextIsRide ? (m.dwell ?? 20) : 0);
        edges.add(`${s.edge.route.id}:${aId}-${bId}`);
        edges.add(`${s.edge.route.id}:${bId}-${aId}`);
      } else {
        transfers++;
        totalSeconds += s.edge.meta?.sec || TRANSFER_SEC;
      }
    });

    this.activeLineId = null;
    this.highlightedPath = { stationIds, edges };
    this.render();
    return { stops, transfers, steps, totalSeconds, totalDistance, sameHub: false };
  }

  render() {
    const ns = 'http://www.w3.org/2000/svg';
    this.svg.innerHTML = '';

    // 2003 Classic Header + Bottom Legend
    this.viewport.querySelectorAll('.era-2003-banner, .era-2003-footer').forEach(el => el.remove());
    if (this.eraStyle === '2003') {
      const banner = document.createElement('div');
      banner.className = 'era-2003-banner';
      banner.innerHTML = `
        <div class="era-2003-top">
          <span class="era-2003-m">M</span>
          <span class="era-2003-ru">СХЕМА ЛИНИЙ МЕТРОПОЛИТЕНА · METRO MINE</span>
        </div>
        <div class="era-2003-en">METRO MINE TRANSIT MAP</div>
      `;
      this.viewport.appendChild(banner);

      const footer = document.createElement('div');
      footer.className = 'era-2003-footer';
      footer.innerHTML = (this.data.routes || []).map(r => `
        <div class="era-2003-leg-item">
          <span class="era-2003-leg-bar" style="background:${r.color}"></span>
          <span class="era-2003-leg-num">${r.number || ''}</span>
          <span class="era-2003-leg-name">${r.name.toUpperCase()}</span>
        </div>
      `).join('');
      this.viewport.appendChild(footer);
    }

    const gRoot = document.createElementNS(ns, 'g');
    gRoot.setAttribute('id', 'metro-root');
    this.svg.appendChild(gRoot);
    this.gRoot = gRoot;

    const gLines = document.createElementNS(ns, 'g');
    const gStations = document.createElementNS(ns, 'g');
    const gBadges = document.createElementNS(ns, 'g');
    const gLabels = document.createElementNS(ns, 'g');
    gRoot.append(gLines, gStations, gBadges, gLabels);

    const hasDim = Boolean(this.activeLineId || this.highlightedPath);
    const cornerR = this.eraStyle === '2003' ? 14 : (this.eraStyle === '2015' ? 46 : 38);
    const stationCornerR = this.eraStyle === '2003' ? 6 : (this.eraStyle === '2015' ? 16 : 14);
    const baseStroke = this.eraStyle === '2003' ? 10 : 10;

    // 1. Draw Smooth Continuous Routes (one continuous polyline per route -> smooth rounded corners everywhere!)
    for (const route of this.data.routes || []) {
      const ids = route.stationIds || [];
      const stPts = ids.map(id => this.stationMap.get(id)).filter(Boolean);
      if (stPts.length < 2) continue;

      const isLineActive = !hasDim || this.activeLineId === route.id;
      const baseOpacity = this.highlightedPath ? 0.15 : (isLineActive ? 1 : 0.15);

      // Build ONE continuous polyline for the entire line (mark stations so lines pass DEAD CENTER through transfers!)
      const fullPoly = [{ x: stPts[0].sx, y: stPts[0].sy, isStation: true }];
      for (let i = 0; i < stPts.length - 1; i++) {
        const seg = connectStations(
          { x: stPts[i].sx, y: stPts[i].sy },
          { x: stPts[i + 1].sx, y: stPts[i + 1].sy },
          shouldUseStraightFirst(stPts[i], stPts[i + 1])
        );
        for (let k = 1; k < seg.length; k++) {
          fullPoly.push({ ...seg[k], isStation: k === seg.length - 1 });
        }
      }

      const d = polylineToPath(fullPoly, cornerR, stationCornerR);
      const pathEl = document.createElementNS(ns, 'path');
      pathEl.setAttribute('d', d);
      pathEl.setAttribute('fill', 'none');
      pathEl.setAttribute('stroke', route.color || '#E42313');
      pathEl.setAttribute('stroke-width', String(baseStroke));
      pathEl.setAttribute('stroke-linecap', 'round');
      pathEl.setAttribute('stroke-linejoin', 'round');
      pathEl.setAttribute('opacity', String(baseOpacity));
      gLines.appendChild(pathEl);

      // Highlighted route segments
      if (this.highlightedPath) {
        for (let i = 0; i < stPts.length - 1; i++) {
          const key = `${route.id}:${stPts[i].id}-${stPts[i + 1].id}`;
          if (this.highlightedPath.edges.has(key)) {
            const segPoly = connectStations(
              { x: stPts[i].sx, y: stPts[i].sy },
              { x: stPts[i + 1].sx, y: stPts[i + 1].sy },
              shouldUseStraightFirst(stPts[i], stPts[i + 1])
            );
            const hi = document.createElementNS(ns, 'path');
            hi.setAttribute('d', polylineToPath(segPoly, cornerR, stationCornerR));
            hi.setAttribute('fill', 'none');
            hi.setAttribute('stroke', route.color || '#E42313');
            hi.setAttribute('stroke-width', String(baseStroke + 3));
            hi.setAttribute('stroke-linecap', 'round');
            hi.setAttribute('stroke-linejoin', 'round');
            gLines.appendChild(hi);
          }
        }
      }

      // Terminal line number badges (cleanly placed past the line ends, never over transfers!)
      if (!route.circular && route.number) {
        const ends = [
          { pt: fullPoly[0], prev: fullPoly[1], st: stPts[0] },
          { pt: fullPoly.at(-1), prev: fullPoly.at(-2), st: stPts.at(-1) }
        ];
        for (const end of ends) {
          // Skip badge if terminal is a transfer hub (keeps transfer hubs super clean!)
          const hub = this.hubGroups[this.hubOfStation.get(end.st.id)] || [];
          const uniqueR = new Set(hub.flatMap(s => s.routes.map(r => r.id)));
          if (uniqueR.size > 1) continue;

          const dx = end.pt.x - end.prev.x;
          const dy = end.pt.y - end.prev.y;
          const len = Math.hypot(dx, dy) || 1;
          const bx = end.pt.x + (dx / len) * 36;
          const by = end.pt.y + (dy / len) * 36;

          if (this.eraStyle !== '2003') {
            const bg = document.createElementNS(ns, 'circle');
            bg.setAttribute('cx', bx.toFixed(1));
            bg.setAttribute('cy', by.toFixed(1));
            bg.setAttribute('r', '15');
            bg.setAttribute('fill', route.color || '#E42313');
            bg.setAttribute('opacity', String(baseOpacity));
            gBadges.appendChild(bg);
          }
          const num = document.createElementNS(ns, 'text');
          num.setAttribute('x', bx.toFixed(1));
          num.setAttribute('y', (by + 5.3).toFixed(1));
          num.setAttribute('text-anchor', 'middle');
          num.setAttribute('font-size', route.number === 'Т1' ? '14' : '16');
          num.setAttribute('font-weight', '700');
          num.setAttribute('fill', this.eraStyle === '2003' ? (route.color || '#E42313') : (route.color?.toUpperCase() === '#F5B800' ? '#322300' : '#fff'));
          num.setAttribute('opacity', String(baseOpacity));
          num.textContent = route.number;
          gBadges.appendChild(num);
        }
      }
    }

    // 2. Draw Stations, Transfer Peanuts & Designer-Placed Labels
    const DIR_VECTORS = {
      'R':  { dx:  1, dy:  0, anchor: 'start' },
      'L':  { dx: -1, dy:  0, anchor: 'end' },
      'T':  { dx:  0, dy: -1, anchor: 'middle' },
      'B':  { dx:  0, dy:  1, anchor: 'middle' },
      'TR': { dx:  0.85, dy: -0.75, anchor: 'start' },
      'TL': { dx: -0.85, dy: -0.75, anchor: 'end' },
      'BR': { dx:  0.85, dy:  0.85, anchor: 'start' },
      'BL': { dx: -0.85, dy:  0.85, anchor: 'end' }
    };

    for (const group of this.hubGroups) {
      const rep = group[0];
      const uniqueRoutes = [];
      for (const st of group) {
        for (const r of st.routes) {
          if (!uniqueRoutes.some(x => x.id === r.id)) uniqueRoutes.push(r);
        }
      }

      const isTransfer = group.length > 1 || uniqueRoutes.length > 1;
      const isActive = !hasDim
        || (this.activeLineId && uniqueRoutes.some(r => r.id === this.activeLineId))
        || (this.highlightedPath && group.some(st => this.highlightedPath.stationIds.has(st.id)));
      const op = isActive ? 1 : 0.38;

      const onClick = (e) => {
        e.stopPropagation();
        this.callbacks.onStationClick?.(rep, group);
      };

      const dv = DIR_VECTORS[rep.labelDir] || DIR_VECTORS['R'];
      const pad = (isTransfer ? 28 : 19) + (this.eraStyle === '2003' && dv.dy < 0 ? 6 : 0);

      // Station Glyphs per Era
      if (this.eraStyle === '2015') {
        // ILYA BIRMAN 2015: flat crisp peanut transfer hubs + signature perpendicular tick marks!
        if (isTransfer) {
          const count = Math.min(uniqueRoutes.length, 3);
          const spread = 15;
          const pillW = (count - 1) * spread + 24;
          const pill = document.createElementNS(ns, 'rect');
          pill.setAttribute('x', (rep.sx - pillW / 2).toFixed(1));
          pill.setAttribute('y', (rep.sy - 12).toFixed(1));
          pill.setAttribute('width', pillW.toFixed(1));
          pill.setAttribute('height', '24');
          pill.setAttribute('rx', '12');
          pill.setAttribute('fill', 'var(--map-bg)');
          pill.setAttribute('stroke', 'var(--text)');
          pill.setAttribute('stroke-width', '1.8');
          pill.setAttribute('opacity', String(op));
          pill.classList.add('metro-station-hit');
          pill.addEventListener('click', onClick);
          gStations.appendChild(pill);

          for (let k = 0; k < count; k++) {
            const dx = (k - (count - 1) / 2) * spread;
            const dot = document.createElementNS(ns, 'circle');
            dot.setAttribute('cx', (rep.sx + dx).toFixed(1));
            dot.setAttribute('cy', rep.sy.toFixed(1));
            dot.setAttribute('r', '6.2');
            dot.setAttribute('fill', uniqueRoutes[k]?.color || '#E42313');
            dot.setAttribute('opacity', String(op));
            dot.style.pointerEvents = 'none';
            gStations.appendChild(dot);
          }
        } else {
          const col = uniqueRoutes[0]?.color || '#E42313';
          const tick = document.createElementNS(ns, 'line');
          tick.setAttribute('x1', rep.sx.toFixed(1));
          tick.setAttribute('y1', rep.sy.toFixed(1));
          tick.setAttribute('x2', (rep.sx + dv.dx * 11).toFixed(1));
          tick.setAttribute('y2', (rep.sy + dv.dy * 11).toFixed(1));
          tick.setAttribute('stroke', col);
          tick.setAttribute('stroke-width', '5.5');
          tick.setAttribute('stroke-linecap', 'round');
          tick.setAttribute('opacity', String(op));
          tick.classList.add('metro-station-hit');
          tick.addEventListener('click', onClick);
          gStations.appendChild(tick);

          const pin = document.createElementNS(ns, 'circle');
          pin.setAttribute('cx', rep.sx.toFixed(1));
          pin.setAttribute('cy', rep.sy.toFixed(1));
          pin.setAttribute('r', '3.2');
          pin.setAttribute('fill', 'var(--map-bg)');
          pin.setAttribute('opacity', String(op));
          pin.classList.add('metro-station-hit');
          pin.addEventListener('click', onClick);
          gStations.appendChild(pin);
        }
      } else if (this.eraStyle === '2003') {
        if (isTransfer) {
          const count = Math.min(uniqueRoutes.length, 3);
          const spread = 16;
          const pillW = (count - 1) * spread + 26;
          const pill = document.createElementNS(ns, 'rect');
          pill.setAttribute('x', (rep.sx - pillW / 2).toFixed(1));
          pill.setAttribute('y', (rep.sy - 13).toFixed(1));
          pill.setAttribute('width', pillW.toFixed(1));
          pill.setAttribute('height', '26');
          pill.setAttribute('rx', '13');
          pill.setAttribute('fill', '#ffffff');
          pill.setAttribute('stroke', '#111111');
          pill.setAttribute('stroke-width', '2.8');
          pill.setAttribute('opacity', String(op));
          pill.classList.add('metro-station-hit');
          pill.addEventListener('click', onClick);
          gStations.appendChild(pill);

          for (let k = 0; k < count; k++) {
            const dx = (k - (count - 1) / 2) * spread;
            const dot = document.createElementNS(ns, 'circle');
            dot.setAttribute('cx', (rep.sx + dx).toFixed(1));
            dot.setAttribute('cy', rep.sy.toFixed(1));
            dot.setAttribute('r', '7.2');
            dot.setAttribute('fill', uniqueRoutes[k]?.color || '#E42313');
            dot.setAttribute('stroke', '#111111');
            dot.setAttribute('stroke-width', '1.4');
            dot.setAttribute('opacity', String(op));
            dot.style.pointerEvents = 'none';
            gStations.appendChild(dot);
          }
        } else {
          const dot = document.createElementNS(ns, 'circle');
          dot.setAttribute('cx', rep.sx.toFixed(1));
          dot.setAttribute('cy', rep.sy.toFixed(1));
          dot.setAttribute('r', '7.6');
          dot.setAttribute('fill', uniqueRoutes[0]?.color || '#E42313');
          dot.setAttribute('stroke', '#111111');
          dot.setAttribute('stroke-width', '1.5');
          dot.setAttribute('opacity', String(op));
          dot.classList.add('metro-station-hit');
          dot.addEventListener('click', onClick);
          gStations.appendChild(dot);
        }
      } else {
        if (isTransfer) {
          const count = Math.min(uniqueRoutes.length, 3);
          const spread = 15;
          const pillW = (count - 1) * spread + 26;
          const pill = document.createElementNS(ns, 'rect');
          pill.setAttribute('x', (rep.sx - pillW / 2).toFixed(1));
          pill.setAttribute('y', (rep.sy - 13).toFixed(1));
          pill.setAttribute('width', pillW.toFixed(1));
          pill.setAttribute('height', '26');
          pill.setAttribute('rx', '13');
          pill.setAttribute('fill', 'var(--map-bg)');
          pill.setAttribute('stroke', 'var(--border)');
          pill.setAttribute('stroke-width', '2.5');
          pill.setAttribute('opacity', String(op));
          pill.classList.add('metro-station-hit');
          pill.addEventListener('click', onClick);
          gStations.appendChild(pill);

          for (let k = 0; k < count; k++) {
            const dx = (k - (count - 1) / 2) * spread;
            const ring = document.createElementNS(ns, 'circle');
            ring.setAttribute('cx', (rep.sx + dx).toFixed(1));
            ring.setAttribute('cy', rep.sy.toFixed(1));
            ring.setAttribute('r', '6.2');
            ring.setAttribute('fill', 'var(--map-bg)');
            ring.setAttribute('stroke', uniqueRoutes[k]?.color || '#E42313');
            ring.setAttribute('stroke-width', '3.8');
            ring.setAttribute('opacity', String(op));
            ring.style.pointerEvents = 'none';
            gStations.appendChild(ring);
          }
        } else {
          const c = document.createElementNS(ns, 'circle');
          c.setAttribute('cx', rep.sx.toFixed(1));
          c.setAttribute('cy', rep.sy.toFixed(1));
          c.setAttribute('r', '6.8');
          c.setAttribute('fill', 'var(--map-bg)');
          c.setAttribute('stroke', uniqueRoutes[0]?.color || '#E42313');
          c.setAttribute('stroke-width', '4.2');
          c.setAttribute('opacity', String(op));
          c.classList.add('metro-station-hit');
          c.addEventListener('click', onClick);
          gStations.appendChild(c);
        }
      }

      // A transparent hit area keeps even the small station ticks tappable.
      const hit = document.createElementNS(ns, 'circle');
      hit.setAttribute('cx', rep.sx);
      hit.setAttribute('cy', rep.sy);
      hit.setAttribute('r', this.narrow ? '26' : '20');
      hit.setAttribute('fill', 'transparent');
      hit.classList.add('metro-station-hit', 'station-target');
      hit.addEventListener('click', onClick);
      gStations.insertBefore(hit, gStations.firstChild);

      // Labels cleanly offset away from lines using preset direction
      const uniqueNames = [...new Map(group.map(s => [normName(s.name), s.name])).values()];
      const fullLabel = uniqueNames[0]; // Clean single canonical name (e.g. "Вишнёвая", not "Вишневая / Вишнёвая")
      const lines = this.eraStyle === '2015' || (this.narrow && this.eraStyle === '2020')
        ? wrapStationName(fullLabel) : [fullLabel];

      const lx = rep.sx + dv.dx * pad;
      // The bilingual classic labels centre both lines beside the marker.
      const baseline = this.eraStyle === '2003' ? -1 : 5;
      const ly = rep.sy + dv.dy * pad + (dv.dy === 0 ? baseline : (dv.dy < 0 ? -3 - (lines.length - 1) * 19 : 14));

      const txt = document.createElementNS(ns, 'text');
      txt.setAttribute('x', lx.toFixed(1));
      txt.setAttribute('y', ly.toFixed(1));
      txt.setAttribute('text-anchor', dv.anchor);
      const size = { '2003': this.narrow ? 15 : 16, '2015': 18, '2020': this.narrow ? 17 : 16 }[this.eraStyle];
      txt.setAttribute('font-size', size);
      txt.setAttribute('font-weight', this.eraStyle === '2003' || isTransfer ? '700' : '530');
      txt.setAttribute('role', 'button');
      txt.setAttribute('tabindex', '0');
      txt.setAttribute('aria-label', fullLabel);
      txt.dataset.station = rep.id;
      txt.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onClick(event);
        }
      });
      txt.setAttribute('opacity', String(op));
      txt.classList.add('metro-label');
      txt.addEventListener('click', onClick);

      if (lines.length === 1) {
        txt.textContent = this.eraStyle === '2003' ? lines[0].toUpperCase() : lines[0];
      } else {
        lines.forEach((lineStr, li) => {
          const tspan = document.createElementNS(ns, 'tspan');
          tspan.setAttribute('x', lx.toFixed(1));
          tspan.setAttribute('dy', li === 0 ? '0' : '19');
          tspan.textContent = lineStr;
          txt.appendChild(tspan);
        });
      }
      gLabels.appendChild(txt);

      if (this.eraStyle === '2003') {
        const sub = document.createElementNS(ns, 'text');
        sub.setAttribute('x', lx.toFixed(1));
        sub.setAttribute('y', (ly + 11).toFixed(1));
        sub.setAttribute('text-anchor', dv.anchor);
        sub.setAttribute('font-size', '9.5');
        sub.setAttribute('font-weight', '600');
        sub.setAttribute('opacity', String(op * 0.72));
        sub.classList.add('metro-label-sub');
        sub.textContent = translitRu(fullLabel);
        sub.style.pointerEvents = 'none';
        gLabels.appendChild(sub);
      }
    }

    this._applyTransform();
  }

  _applyTransform() {
    if (!this.gRoot) return;
    this.gRoot.setAttribute('transform', `translate(${this.view.x.toFixed(1)}, ${this.view.y.toFixed(1)}) scale(${this.view.scale.toFixed(3)})`);
  }

  fitToView() {
    const rect = this.viewport.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    // Fit the painted labels and termini, accounting for the visible controls.
    // The fallback bounds cover the empty initial render before data arrives.
    // Label rounding in SVG depends on the previous zoom on some engines.
    this.gRoot.removeAttribute('transform');
    const box = this.gRoot.getBBox();
    const compact = window.innerWidth <= 900;
    const classic = this.eraStyle === '2003';
    const top = (classic ? 38 : 0) + (compact ? 68 : 90);
    const bottom = (classic && !compact ? 42 : 0) + (compact ? 36 : 52);
    const margin = compact ? 13 : Math.min(rect.width * .055, 68);
    const width = Math.max(100, rect.width - 2 * margin);
    const height = Math.max(100, rect.height - top - bottom);
    const bw = box.width || this.bounds.maxX - this.bounds.minX;
    const bh = box.height || this.bounds.maxY - this.bounds.minY;
    const cx = box.width ? box.x + bw / 2 : 0;
    const cy = box.height ? box.y + bh / 2 : 0;
    this.view.scale = Math.min(2.5, width / bw, height / bh);
    this.fitScale = this.view.scale;
    this.svg.classList.remove('zoomed');
    this.view.x = rect.width / 2 - cx * this.view.scale;
    this.view.y = top + height / 2 - cy * this.view.scale;
    this._applyTransform();
  }

  zoomBy(factor, cx = null, cy = null) {
    const rect = this.viewport.getBoundingClientRect();
    const px = cx ?? rect.width / 2;
    const py = cy ?? rect.height / 2;
    const newScale = Math.max(0.2, Math.min(4.5, this.view.scale * factor));
    const ratio = newScale / this.view.scale;
    this.view.x = px - (px - this.view.x) * ratio;
    this.view.y = py - (py - this.view.y) * ratio;
    this.view.scale = newScale;
    this.svg.classList.toggle('zoomed', newScale > this.fitScale + .001);
    this._applyTransform();
  }

  _initPanZoom() {
    this.viewport.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = this.viewport.getBoundingClientRect();
      const factor = e.deltaY < 0 ? 1.15 : 0.87;
      this.zoomBy(factor, e.clientX - rect.left, e.clientY - rect.top);
    }, { passive: false });

    let drag = null;
    this.viewport.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.map-controls, .station-popover, .era-2003-banner, .era-2003-footer, .era-switcher')) return;
      const station = e.target.closest('.metro-label, .metro-station-hit');
      drag = {
        pointerId: e.pointerId, x: e.clientX, y: e.clientY,
        viewX: this.view.x, viewY: this.view.y, onStation: Boolean(station)
      };
      // Keep clicks on the station until the pointer moves far enough to pan.
      (station || this.viewport).setPointerCapture(e.pointerId);
    });

    this.viewport.addEventListener('pointermove', (e) => {
      if (drag?.pointerId !== e.pointerId) return;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (drag.onStation) {
        if (Math.hypot(dx, dy) < 5) return;
        this.viewport.setPointerCapture(e.pointerId);
        drag.onStation = false;
      }
      this.view.x = drag.viewX + dx;
      this.view.y = drag.viewY + dy;
      this._applyTransform();
    });

    const endDrag = (e) => {
      if (drag?.pointerId === e.pointerId) drag = null;
    };
    this.viewport.addEventListener('pointerup', endDrag);
    this.viewport.addEventListener('pointercancel', endDrag);
    window.addEventListener('resize', () => {
      if (this.narrow !== window.matchMedia('(max-width: 680px)').matches) {
        this._prepareGeometry();
        this.render();
      }
      this.fitToView();
    });
  }
}
