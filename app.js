const { createClient } = window.supabase;
import { MetroMapRenderer, DEMO_METRO_DATA } from './metro-renderer.js?v=11';
import { ChunksMapRenderer } from './chunks-map.js?v=5';
import { BuilderMapRenderer, BUILD_KINDS, BUILD_STATUSES } from './builder-map.js?v=2';
import { LiveTrainsMapRenderer } from './live-trains-map.js?v=6';

// Public Supabase credentials (publishable key — RLS protects all writes/admin tables)
const SUPABASE_URL = 'https://efiwcnouyiejzqvcbvop.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_HHR3LAL5tJa65VVrZdmdig_Z9-dKypb';

const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);

// DOM Helpers
const $ = (id) => document.getElementById(id);

let metroRenderer = null;
let chunksRenderer = null;
let builderMap = null;
let liveTrainsMap = null;
let currentUserRole = '';
let currentUserEmail = '';
let currentUserId = '';
let currentMetroData = DEMO_METRO_DATA;
let currentConfig = {
  server_name: 'Metro Mine',
  radmin_ip: '26.88.179.150:25565',
  radmin_network: 'MetroMine MTR',
  radmin_password: '123123',
  mc_version: '1.20.1 (Fabric)',
  mods_url: 'https://drive.google.com/drive/folders/1ahrshhA-Wl6IS-vrV8gSVprgVbEJnM_G',
  resourcepacks_url: 'https://drive.google.com/drive/folders/1ahrshhA-Wl6IS-vrV8gSVprgVbEJnM_G',
  squaremap_url: '',
  bluemap_url: '',
  mtr_map_url: ''
};
let activeWorldMode = 'live';
let lastNonAdminTab = 'home';
let loadedSqUrl = '';
let loadedBmUrl = '';
let loadedMtrUrl = '';

function getMapUrls() {
  const isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  return {
    sq: currentConfig.squaremap_url || (isLocal ? 'http://localhost:8081' : ''),
    bm: currentConfig.bluemap_url || (isLocal ? 'http://localhost:8082' : ''),
    mtr: currentConfig.mtr_map_url || (isLocal ? 'http://localhost:8888' : '')
  };
}
let selectedStationForPopover = null;

/* ---------------- Theme Management ---------------- */
function initTheme() {
  const saved = localStorage.getItem('metro-mine-theme') || 'light';
  applyTheme(saved);
  $('theme-toggle').addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    localStorage.setItem('metro-mine-theme', next);
  });
  initNewYearMode();
}

/* ---------------- New Year Festive Vibe & Snowfall ---------------- */
function initNewYearMode() {
  const btn = $('ny-toggle');
  const garland = $('ny-garland');
  const canvas = $('ny-snow-canvas');
  if (!btn || !canvas) return;

  // Populate festive fairy-light garland bulbs once
  if (garland && !garland.childElementCount) {
    const colors = ['c-gold', 'c-red', 'c-ice', 'c-mint'];
    const count = window.innerWidth <= 640 ? 16 : 30;
    const frag = document.createDocumentFragment();
    for (let i = 0; i < count; i++) {
      const b = document.createElement('span');
      b.className = 'ny-bulb ' + colors[i % colors.length];
      b.style.setProperty('--dur', (1.9 + (i % 5) * 0.35).toFixed(2) + 's');
      b.style.setProperty('--delay', ((i * 0.23) % 2.1).toFixed(2) + 's');
      frag.appendChild(b);
    }
    garland.appendChild(frag);
  }

  const ctx = canvas.getContext('2d');
  let enabled = localStorage.getItem('metro-mine-ny') !== 'off';
  let rafId = 0;
  let flakes = [];
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  function resizeSnow() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(window.innerWidth * dpr);
    canvas.height = Math.floor(window.innerHeight * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function seedFlakes() {
    const w = window.innerWidth, h = window.innerHeight;
    const count = w <= 640 ? 36 : 64;
    flakes = Array.from({ length: count }, () => ({
      x: Math.random() * w,
      y: Math.random() * h,
      r: 1.4 + Math.random() * 2.8,
      vy: 0.45 + Math.random() * 0.95,
      vx: -0.25 + Math.random() * 0.5,
      phase: Math.random() * Math.PI * 2,
      sway: 0.35 + Math.random() * 0.65,
      alpha: 0.38 + Math.random() * 0.48
    }));
  }

  function stepSnow() {
    if (!enabled || document.hidden || reducedMotion) {
      rafId = 0;
      return;
    }
    const w = window.innerWidth, h = window.innerHeight;
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    ctx.clearRect(0, 0, w, h);
    for (const f of flakes) {
      f.phase += 0.015;
      f.y += f.vy;
      f.x += f.vx + Math.sin(f.phase) * f.sway * 0.45;
      if (f.y > h + 8) { f.y = -8; f.x = Math.random() * w; }
      if (f.x < -10) f.x = w + 10;
      if (f.x > w + 10) f.x = -10;

      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fillStyle = isDark
        ? `rgba(226, 242, 255, ${f.alpha.toFixed(2)})`
        : `rgba(125, 185, 232, ${(f.alpha * 0.85).toFixed(2)})`;
      ctx.fill();
    }
    rafId = requestAnimationFrame(stepSnow);
  }

  function syncNYState() {
    document.documentElement.classList.toggle('ny-mode', enabled);
    btn.setAttribute('aria-pressed', String(enabled));
    const label = enabled ? 'Выключить новогодний режим и снег' : 'Включить новогодний режим и снег';
    btn.title = label;
    btn.setAttribute('aria-label', label);
    if (enabled && !reducedMotion) {
      resizeSnow();
      if (!flakes.length) seedFlakes();
      if (!rafId) rafId = requestAnimationFrame(stepSnow);
    } else {
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }

  btn.addEventListener('click', () => {
    enabled = !enabled;
    localStorage.setItem('metro-mine-ny', enabled ? 'on' : 'off');
    syncNYState();
  });
  window.addEventListener('resize', () => { if (enabled) resizeSnow(); });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && enabled && !rafId && !reducedMotion) rafId = requestAnimationFrame(stepSnow);
  });

  syncNYState();
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  $('theme-icon-sun').style.display = theme === 'dark' ? 'none' : 'block';
  $('theme-icon-moon').style.display = theme === 'dark' ? 'block' : 'none';
  const themeAction = theme === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему';
  $('theme-toggle').setAttribute('aria-label', themeAction);
  $('theme-toggle').title = themeAction;
  chunksRenderer?.render();
  builderMap?.render();
  if (lastProfileStats) renderProfileMinimap(lastProfileStats);
}

/* ---------------- Tab Navigation ---------------- */
function ensureVisibleMapLoaded() {
  const worldTabActive = $('tab-chunks')?.classList.contains('active');
  if (!worldTabActive) return;
  const { sq, bm, mtr } = getMapUrls();
  if (activeWorldMode === 'live' && sq && sq !== loadedSqUrl) {
    loadedSqUrl = sq;
    $('squaremap-iframe').src = sq;
  }
  if (activeWorldMode === 'iso' && bm && bm !== loadedBmUrl) {
    loadedBmUrl = bm;
    const busted = bm + (bm.includes('?') ? '&' : '?') + 'v=6';
    $('bluemap-iframe').src = busted;
  }
  if (activeWorldMode === 'live' && sq) $('squaremap-open-ext').href = sq;
  if (activeWorldMode === 'iso' && bm) $('squaremap-open-ext').href = bm;
}

function switchTab(tabName) {
  if (tabName !== 'admin') lastNonAdminTab = tabName;
  const homeGroup = tabName === 'home' || tabName === 'history' || tabName === 'gallery';
  document.querySelectorAll('.nav-tab').forEach(btn => {
    const active = btn.dataset.tab === 'home' ? homeGroup : btn.dataset.tab === tabName;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
    btn.tabIndex = active ? 0 : -1;
  });
  document.querySelectorAll('.nav-dropdown-item').forEach(item => {
    item.classList.toggle('active', item.dataset.tab === tabName);
  });
  $('nav-home-dropdown')?.classList.remove('open');
  $('nav-home')?.setAttribute('aria-expanded', 'false');
  $('open-admin-btn')?.classList.toggle('is-active', tabName === 'admin');
  $('open-profile-btn')?.classList.toggle('is-active', tabName === 'profile');
  document.querySelectorAll('.tab-panel').forEach(panel => {
    panel.classList.toggle('active', panel.id === `tab-${tabName}`);
  });
  if (tabName === 'metro') {
    setTimeout(() => metroRenderer?.fitToView(), 30);
  } else if (tabName === 'chunks') {
    setTimeout(() => {
      ensureVisibleMapLoaded();
      chunksRenderer?.resize();
    }, 50);
  } else if (tabName === 'admin') {
    refreshAdminSession();
  } else if (tabName === 'history') {
    renderHistoryPage();
  } else if (tabName === 'gallery') {
    loadCommunityGallery();
  } else if (tabName === 'profile') {
    refreshProfileSession();
  }
}

function initTabs() {
  const tabs = [...document.querySelectorAll('.nav-tab')];
  tabs.forEach((btn, index) => {
    btn.tabIndex = btn.classList.contains('active') ? 0 : -1;
    btn.addEventListener('keydown', (event) => {
      const next = {
        ArrowRight: (index + 1) % tabs.length,
        ArrowLeft: (index + tabs.length - 1) % tabs.length,
        Home: 0, End: tabs.length - 1
      }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      tabs[next].focus();
      tabs[next].click();
    });
    btn.addEventListener('click', (e) => {
      if (btn.id === 'nav-home') {
        const onHomeGroup = $('tab-home')?.classList.contains('active')
          || $('tab-history')?.classList.contains('active')
          || $('tab-gallery')?.classList.contains('active');
        if (e.target.closest('.nav-caret') || onHomeGroup) {
          e.stopPropagation();
          const dd = $('nav-home-dropdown');
          const willOpen = !dd.classList.contains('open');
          dd.classList.toggle('open', willOpen);
          btn.setAttribute('aria-expanded', String(willOpen));
          return;
        }
      }
      switchTab(btn.dataset.tab);
    });
  });

  // Dropdown items inside "Главная"
  document.querySelectorAll('.nav-dropdown-item').forEach(item => {
    item.addEventListener('click', () => switchTab(item.dataset.tab));
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#nav-home-dropdown')) {
      $('nav-home-dropdown')?.classList.remove('open');
      $('nav-home')?.setAttribute('aria-expanded', 'false');
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      $('nav-home-dropdown')?.classList.remove('open');
      $('nav-home')?.setAttribute('aria-expanded', 'false');
    }
  });

  $('open-profile-btn')?.addEventListener('click', () => switchTab('profile'));
  $('history-back-home')?.addEventListener('click', () => switchTab('home'));
  $('comm-gallery-back-home')?.addEventListener('click', () => switchTab('home'));
  $('history-admin-edit-btn')?.addEventListener('click', () => {
    switchTab('admin');
    setTimeout(() => switchAdminTab('history'), 60);
  });
  $('prof-go-history')?.addEventListener('click', () => switchTab('history'));
  $('prof-go-metro')?.addEventListener('click', () => switchTab('metro'));
  $('brand-home').addEventListener('click', () => switchTab('home'));
  $('goto-whitelist-btn').addEventListener('click', () => switchTab('whitelist'));
  $('home-go-metro')?.addEventListener('click', () => switchTab('metro'));
  $('home-go-chunks')?.addEventListener('click', () => switchTab('chunks'));
  $('home-go-connect')?.addEventListener('click', () => switchTab('connect'));
}

/* ---------------- Metro Map UI & Route Planner ---------------- */
function icon(name) {
  return `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
}

const plural = new Intl.PluralRules('ru');
function quantity(n, one, few, many) {
  return `${n} ${({ one, few })[plural.select(n)] || many}`;
}

function lineBadge(route) {
  const color = route.color || '#E42313';
  return `<span class="line-swatch" style="background:${escapeHtml(color)}">${escapeHtml(route.number)}</span>`;
}

function formatDurationRu(totalSec) {
  const s = Math.max(1, Math.round(totalSec || 0));
  if (s < 60) return `${s} сек`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return rem >= 5 ? `${m} мин ${rem} сек` : `${m} мин`;
}

function formatDistRu(meters) {
  const m = Math.round(meters || 0);
  if (m < 1000) return `${m} м`;
  return `${(m / 1000).toFixed(2).replace('.', ',')} км`;
}

function populateMetroUI(data) {
  currentMetroData = data;

  // Map each stationId -> its primary route (number + color)
  const routeByStation = new Map();
  (data.routes || []).forEach((r, idx) => {
    const num = r.number || String(idx + 1);
    for (const sid of r.stationIds || []) {
      if (!routeByStation.has(sid)) {
        routeByStation.set(sid, { number: num, color: r.color || '#E42313', name: r.name });
      }
    }
  });

  const stations = [...(data.stations || [])].sort((a, b) => {
    const byName = a.name.replace(/ё/gi, 'е').localeCompare(b.name.replace(/ё/gi, 'е'), 'ru');
    if (byName !== 0) return byName;
    const ra = routeByStation.get(a.id)?.number || '99';
    const rb = routeByStation.get(b.id)?.number || '99';
    return ra.localeCompare(rb, 'ru', { numeric: true });
  });

  // Populate A/B selects with colored line badge + line number
  const fromSel = $('route-from');
  const toSel = $('route-to');
  const prevFrom = fromSel.value;
  const prevTo = toSel.value;
  // Modern pickers can render the same line numbers as the legend. Older
  // browsers retain their native select and a plain-text line number.
  const richPicker = CSS.supports('appearance', 'base-select');
  const face = richPicker ? '<button><selectedcontent></selectedcontent></button>' : '';
  const opts = stations.map(s => {
    const route = routeByStation.get(s.id);
    let label = escapeHtml(s.name);
    if (route) {
      label = richPicker
        ? `${lineBadge(route)} <span>${label}</span>`
        : `${label}  ·  ${escapeHtml(route.number)}`;
    }
    return `<option value="${escapeHtml(s.id)}">${label}</option>`;
  }).join('');
  fromSel.innerHTML = face + '<option value="">Откуда</option>' + opts;
  toSel.innerHTML = face + '<option value="">Куда</option>' + opts;
  if (prevFrom) fromSel.value = prevFrom;
  if (prevTo) toSel.value = prevTo;

  // Populate lines legend with numbered metro badges
  const linesList = $('lines-list');
  linesList.innerHTML = '';
  (data.routes || []).forEach((r, idx) => {
    const num = r.number || String(idx + 1);
    const item = document.createElement('button');
    item.type = 'button';
    item.setAttribute('aria-pressed', 'false');
    item.className = 'line-item';
    item.dataset.lineId = r.id;
    const intTxt = r.intervalSec
      ? (r.intervalSec < 85 ? '~1 мин' : r.intervalSec < 110 ? '~1,5 мин' : `~${Math.round(r.intervalSec / 60)} мин`)
      : '';
    item.innerHTML = `
      ${lineBadge({ ...r, number: num })}
      <span>${escapeHtml(r.name)}</span>
      <span class="line-count">${quantity((r.stationIds || []).length, 'станция', 'станции', 'станций')}${intTxt ? ` · ${intTxt}` : ''}</span>
    `;
    item.addEventListener('click', () => {
      metroRenderer.setActiveLine(r.id);
      updateLineLegendState();
    });
    linesList.appendChild(item);
  });

  // Sync badge
  const badge = $('mtr-sync-badge');
  if (data.isDemo) {
    badge.textContent = 'Загрузка схемы…';
  } else if (data.updatedAt) {
    const dt = new Date(data.updatedAt);
    badge.textContent = `Схема обновлена в ${dt.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}`;
  } else {
    badge.textContent = 'Локальная схема MTR';
  }
}

function updateLineLegendState() {
  const active = metroRenderer.activeLineId;
  document.querySelectorAll('.line-item').forEach(el => {
    const id = el.dataset.lineId;
    el.setAttribute('aria-pressed', String(active === id));
    el.classList.toggle('active', active === id);
    el.classList.toggle('dimmed', Boolean(active && active !== id));
  });
}

function showStationPopover(station, group) {
  selectedStationForPopover = station;
  const names = [...new Set(group.map(s => s.name))].join(' / ');
  $('popover-title').textContent = names;

  const uniqueRoutes = [];
  for (const st of group) {
    for (const r of st.routes) {
      if (!uniqueRoutes.some(x => x.id === r.id)) uniqueRoutes.push(r);
    }
  }
  $('popover-lines').innerHTML = uniqueRoutes
    .map(r => `<span class="popover-line-pill">${lineBadge(r)}${escapeHtml(r.name)}</span>`)
    .join('');

  $('popover-coords').textContent = `X: ${Math.round(station.x)}  ·  Z: ${Math.round(station.z)}`;
  $('station-popover').classList.remove('hidden');
  if (document.activeElement?.classList.contains('metro-label')) {
    $('popover-close').focus({ preventScroll: true });
  }
}

function runRouteSearch() {
  renderRouteResult();
  $('route-result').scrollIntoView({
    block: 'nearest',
    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
  });
}

function renderRouteResult() {
  const fromId = $('route-from').value;
  const toId = $('route-to').value;
  const resBox = $('route-result');

  if (!fromId || !toId || fromId === toId) {
    resBox.classList.remove('hidden');
    resBox.innerHTML = '<div style="color:var(--text-muted)">Выбери две разные станции.</div>';
    return;
  }

  const res = metroRenderer.findRoute(fromId, toId);
  updateLineLegendState();
  resBox.classList.remove('hidden');
  if (!res) {
    resBox.innerHTML = '<div style="color:var(--accent)">Маршрут между этими станциями не найден.</div>';
    return;
  }

  if (res.sameHub) {
    resBox.innerHTML = `
      <div class="route-summary">
        <span title="Примерное время в пути" class="route-kpi route-kpi-time">${icon('clock')} ${formatDurationRu(res.totalSeconds)}</span>
        <span class="route-kpi">Переход пешком</span>
      </div>
      <div class="route-step-meta">Обе станции находятся в одном пересадочном узле.</div>
    `;
    return;
  }

  // Group consecutive rides on the same line with real MTR travel time & distance
  const segments = [];
  res.steps.forEach((step, idx) => {
    if (step.edge.type === 'ride') {
      const [fromSid] = step.from.split('|');
      const [toSid] = step.to.split('|');
      const m = step.edge.meta || { dist: 0, sec: 45, dwell: 20, speed: 42 };
      const nextSameLine = res.steps[idx + 1]?.edge?.type === 'ride' && res.steps[idx + 1]?.edge?.route?.id === step.edge.route.id;
      const stepSec = (m.sec || 45) + (nextSameLine ? (m.dwell ?? 20) : 0);
      const last = segments[segments.length - 1];
      if (last && last.type === 'ride' && last.route.id === step.edge.route.id) {
        last.toId = toSid;
        last.stops++;
        last.sec += stepSec;
        last.dist += m.dist || 0;
      } else {
        segments.push({
          type: 'ride',
          route: step.edge.route,
          fromId: fromSid,
          toId: toSid,
          stops: 1,
          sec: stepSec,
          dist: m.dist || 0
        });
      }
    } else {
      segments.push({
        type: 'transfer',
        toId: step.to.split('|')[0],
        sec: step.edge.meta?.sec || 45
      });
    }
  });

  const stName = (id) => metroRenderer.stationMap.get(id)?.name || id;
  let html = `
    <div class="route-summary">
      <span title="Примерное время в пути" class="route-kpi route-kpi-time">${icon('clock')} ${formatDurationRu(res.totalSeconds)}</span>
      <span class="route-kpi">${quantity(res.stops, 'остановка', 'остановки', 'остановок')}</span>
      <span class="route-kpi">${res.transfers ? quantity(res.transfers, 'пересадка', 'пересадки', 'пересадок') : 'Без пересадок'}</span>
    </div>
  `;
  for (const seg of segments) {
    if (seg.type === 'ride') {
      html += `
        <div class="route-step">
          ${lineBadge(seg.route)}
          <div>
            <strong>${escapeHtml(seg.route.name)}</strong><br/>
            <div class="ride">${escapeHtml(stName(seg.fromId))} ${icon('arrow')} ${escapeHtml(stName(seg.toId))}</div>
            <div class="route-step-meta">${quantity(seg.stops, 'остановка', 'остановки', 'остановок')} · ${formatDurationRu(seg.sec)}</div>
          </div>
        </div>
      `;
    } else {
      html += `
        <div class="route-step transfer">
          ${icon('swap')}
          <div>Пересадка на станции <strong>${escapeHtml(stName(seg.toId))}</strong></div>
        </div>
      `;
    }
  }
  resBox.innerHTML = html;
}

/* ---------------- Supabase Data Loading ---------------- */
async function loadServerState() {
  const { data, error } = await supabase.from('server_state').select('key, payload, updated_at');
  if (error || !data) {
    console.warn('Supabase server_state load:', error?.message);
    return;
  }

  const byKey = Object.fromEntries(data.map(r => [r.key, r]));

  // 1. Server Status
  if (byKey.status?.payload) {
    const st = byKey.status.payload;
    const isFresh = (Date.now() - new Date(byKey.status.updated_at).getTime()) < 3 * 60 * 1000;
    const online = Boolean(st.online && isFresh);

    $('status-dot').className = `status-dot ${online ? 'online' : 'offline'}`;
    $('status-text').textContent = online ? 'Онлайн' : 'Офлайн';
    $('status-players').textContent = online ? `${st.players_online || 0}/${st.players_max || 20}` : '';

    if ($('home-status-dot')) $('home-status-dot').className = `status-dot ${online ? 'online' : 'offline'}`;
    if ($('home-status-text')) {
      $('home-status-text').textContent = online
        ? `Онлайн · ${st.players_online || 0}/${st.players_max || 20} игроков`
        : 'Сервер офлайн';
    }

    const adminLivePill = $('admin-live-pill');
    if (adminLivePill) {
      adminLivePill.className = `admin-live-pill ${online ? 'online' : 'offline'}`;
      adminLivePill.textContent = online ? `Онлайн · ${st.players_online || 0}/${st.players_max || 20}` : 'Офлайн';
    }

    $('connect-status-meta').textContent = online
      ? `Сервер онлайн · Игроков: ${st.players_online || 0}/${st.players_max || 20}`
      : 'Сервер выключен. Схема метро доступна офлайн.';

    const playersBox = $('online-players-list');
    if (online && Array.isArray(st.player_list) && st.player_list.length > 0) {
      playersBox.innerHTML = st.player_list.map(p => `<span class="player-chip">${escapeHtml(p)}</span>`).join('');
    } else if (online) {
      playersBox.textContent = 'Сейчас на сервере никого нет.';
    } else {
      playersBox.textContent = 'Сервер сейчас офлайн';
    }
  }

  // 2. Site Config (IP, links, optional public map URLs)
  if (byKey.config?.payload) {
    currentConfig = { ...currentConfig, ...byKey.config.payload };
    $('server-ip-text').textContent = currentConfig.radmin_ip || '26.88.179.150:25565';
    if ($('home-ip-text')) $('home-ip-text').textContent = currentConfig.radmin_ip || '26.88.179.150:25565';
    $('radmin-net-name').textContent = currentConfig.radmin_network || 'MetroMine MTR';
    if ($('radmin-pass-name')) $('radmin-pass-name').textContent = currentConfig.radmin_password || '123123';
    $('mc-ver-name').textContent = currentConfig.mc_version || '1.20.1 (Fabric)';
    if ($('home-version-badge')) {
      $('home-version-badge').textContent = `${currentConfig.mc_version || '1.20.1 (Fabric)'} · MTR 4`;
    }

    const { sq: sqUrl, bm: bmUrl, mtr: mtrUrl } = getMapUrls();
    builderMap?.setSquaremapUrl(sqUrl);
    if (!sqUrl && !bmUrl && !mtrUrl) {
      $('world-mode-chunks')?.click();
    } else {
      ensureVisibleMapLoaded();
    }

    const modsLink = $('mods-download-link');
    const guideLink = $('guide-download-link');
    if (currentConfig.mods_url) {
      if (modsLink) { modsLink.href = currentConfig.mods_url; modsLink.classList.remove('disabled'); }
      if (guideLink) guideLink.href = currentConfig.mods_url;
    } else if (modsLink) {
      modsLink.href = '#';
      modsLink.onclick = (e) => { e.preventDefault(); $('downloads-hint').textContent = 'Админ скоро добавит ссылку на сборку.'; };
    }
  }

  // 3. MTR Metro Data Snapshot (Supabase or local static mtr_data.json fallback + always keep real segment speeds)
  let mtrPayload = byKey.mtr_map?.payload;
  let mtrUpdated = byKey.mtr_map?.updated_at || null;
  let staticMtr = null;
  if (!mtrPayload || !mtrPayload.stations?.length || !mtrPayload.segments) {
    try {
      const r = await fetch('./mtr_data.json?v=3');
      if (r.ok) staticMtr = await r.json();
    } catch (_) {}
  }
  if (!mtrPayload || !mtrPayload.stations?.length) {
    mtrPayload = staticMtr;
  } else if (!mtrPayload.segments && staticMtr?.segments) {
    mtrPayload = { ...mtrPayload, segments: staticMtr.segments };
  }
  if (mtrPayload && mtrPayload.stations?.length) {
    const mtr = {
      ...mtrPayload,
      isDemo: false,
      updatedAt: mtrUpdated
    };
    metroRenderer.setData(mtr);
    chunksRenderer.setMetroData(mtr);
    builderMap?.setMetroData(mtr);
    liveTrainsMap?.setMetroData(mtr);
    populateMetroUI(mtr);
    renderHomeLinesStrip(mtr);
    if ($('home-stat-lines')) $('home-stat-lines').textContent = String((mtr.routes || []).length);
    if ($('home-stat-stations')) $('home-stat-stations').textContent = String((mtr.stations || []).length);
    if ($('home-stat-rails')) {
      const railCnt = (mtr.railCurves?.length || mtr.rails?.length || 0);
      if (railCnt > 0) $('home-stat-rails').textContent = railCnt.toLocaleString('ru-RU');
    }
  }

  // 4. World Chunks Snapshot (Supabase or local static world_chunks.json fallback)
  let chunksPayload = byKey.world_chunks?.payload;
  if (!chunksPayload || (!chunksPayload.regions?.length && !chunksPayload.chunks?.length)) {
    try {
      const r = await fetch('./world_chunks.json');
      if (r.ok) chunksPayload = await r.json();
    } catch (_) {}
  }
  if (chunksPayload) {
    chunksRenderer.setChunksData(chunksPayload);
    builderMap?.setChunks(chunksRenderer.chunks);
    const cntStr = chunksRenderer.chunks.length.toLocaleString('ru-RU');
    $('chunks-count').textContent = cntStr;
    if ($('home-stat-chunks')) $('home-stat-chunks').textContent = cntStr;
  }

  // 5. Dynamic Banner Slideshow Gallery from Supabase server_state (key='gallery')
  if (byKey.gallery?.payload && Array.isArray(byKey.gallery.payload.slides) && byKey.gallery.payload.slides.length > 0) {
    const gPayload = byKey.gallery.payload;
    currentGalleryConfig = {
      slides: gPayload.slides.map(s => ({
        src: String(s.src || ''),
        caption: String(s.caption || ''),
        storagePath: s.storagePath ? String(s.storagePath) : '',
        hidden: Boolean(s.hidden)
      })).filter(s => s.src),
      intervalMs: Number.isFinite(Number(gPayload.intervalMs)) ? Number(gPayload.intervalMs) : 5500
    };
    const sig = JSON.stringify(currentGalleryConfig);
    if (sig !== lastAppliedGallerySig) {
      lastAppliedGallerySig = sig;
      applySlidesToBanners(currentGalleryConfig.slides, currentGalleryConfig.intervalMs);
    }
    if (!galleryDirty) {
      adminGalleryDraft = structuredClone(currentGalleryConfig.slides);
      adminGalleryInterval = currentGalleryConfig.intervalMs;
      if (!$('admin-dashboard-view').classList.contains('hidden')) {
        renderAdminGallery();
      }
    }
  }

  // 6. Dynamic News Feed from Supabase server_state (key='news')
  if (byKey.news?.payload && Array.isArray(byKey.news.payload.items)) {
    currentNewsItems = byKey.news.payload.items;
    renderHomeNews();
    if (!$('admin-dashboard-view').classList.contains('hidden')) {
      renderAdminNews();
    }
  }

  // 7. Metro History Timeline from Supabase server_state (key='history')
  if (byKey.history?.payload && Array.isArray(byKey.history.payload.items)) {
    currentHistoryItems = byKey.history.payload.items;
    renderHistoryPage();
    if (!$('admin-dashboard-view').classList.contains('hidden')) {
      renderAdminHistory();
    }
  }

  // 8. Real-time MTR 4 Live Trains Snapshot from Supabase server_state (key='live_trains')
  if (byKey.live_trains?.payload) {
    liveTrainsMap?.setLiveSnapshot(byKey.live_trains.payload, byKey.live_trains.updated_at);
  }
}

/* ---------------- Whitelist / Builder / Media Applications Form ---------------- */
let activeReqType = 'whitelist';
const REQ_TYPE_META = {
  whitelist: {
    label: 'Вайтлист',
    title: 'Заявка в вайтлист',
    lead: 'Введи ник точно как в Minecraft. После одобрения заявки администратор добавит тебя в список игроков.',
    noteLabel: 'Комментарий <span>Необязательно</span>',
    notePh: 'Кто тебя позвал или что хочешь построить…',
    btn: 'Отправить заявку в вайтлист',
    color: '#3B82F6'
  },
  builder: {
    label: 'Строитель',
    title: 'Заявка на Строителя (Билдера)',
    lead: 'Хочешь строить станции метро, жилые районы и городскую инфраструктуру вместе с командой? Расскажи о своём опыте — после одобрения ты получишь доступ к «Плану стройки» на сайте.',
    noteLabel: 'Опыт строительства <span>Обязательно</span>',
    notePh: 'Расскажи, что умеешь строить, в каком стиле и сколько времени готов уделять…',
    btn: 'Отправить заявку на Строителя',
    color: '#F59E0B'
  },
  media: {
    label: 'Медиа',
    title: 'Заявка на роль Медиа сервера',
    lead: 'Снимаешь ролики, шортсы или стримишь Minecraft? Присоединяйся к медиа-команде Metro Mine — получишь тег, ранний доступ к новинкам и поддержку от администрации.',
    noteLabel: 'О канале и формате <span>Обязательно</span>',
    notePh: 'Количество подписчиков/просмотров, как часто выходят видео, какие идеи по Metro Mine…',
    btn: 'Отправить заявку на Медиа',
    color: '#EC4899'
  }
};

function initWhitelistForm() {
  const form = $('whitelist-form');
  const fb = $('wl-feedback');

  const setReqType = (type) => {
    activeReqType = REQ_TYPE_META[type] ? type : 'whitelist';
    const meta = REQ_TYPE_META[activeReqType];
    document.querySelectorAll('[data-req-type]').forEach(b => {
      const act = b.dataset.reqType === activeReqType;
      b.classList.toggle('active', act);
      b.setAttribute('aria-selected', String(act));
    });
    if ($('wl-form-title')) $('wl-form-title').textContent = meta.title;
    if ($('wl-form-lead')) $('wl-form-lead').textContent = meta.lead;
    if ($('wl-note-label')) $('wl-note-label').innerHTML = meta.noteLabel;
    if ($('wl-note')) {
      $('wl-note').placeholder = meta.notePh;
      $('wl-note').required = activeReqType !== 'whitelist';
    }
    if ($('wl-contact')) $('wl-contact').required = activeReqType !== 'whitelist';
    if ($('wl-contact-opt')) $('wl-contact-opt').textContent = activeReqType === 'whitelist' ? 'Необязательно' : 'Обязательно для связи';
    $('wl-builder-extra')?.classList.toggle('hidden', activeReqType !== 'builder');
    $('wl-media-extra')?.classList.toggle('hidden', activeReqType !== 'media');
    if ($('wl-submit-btn')) $('wl-submit-btn').textContent = meta.btn;
    fb?.classList.add('hidden');
  };

  document.querySelectorAll('[data-req-type]').forEach(b => {
    b.addEventListener('click', () => setReqType(b.dataset.reqType));
  });
  setReqType('whitelist');

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const mc_username = $('wl-username').value.trim();
    const contact = $('wl-contact').value.trim() || null;
    const rawNote = $('wl-note').value.trim();
    const extraBuilder = activeReqType === 'builder' ? ($('wl-builder-spec')?.value.trim() || '') : '';
    const extraMedia = activeReqType === 'media' ? ($('wl-media-channel')?.value.trim() || '') : '';
    const noteParts = [];
    if (extraBuilder) noteParts.push(`Портфолио/направление: ${extraBuilder}`);
    if (extraMedia) noteParts.push(`Канал: ${extraMedia}`);
    if (rawNote) noteParts.push(rawNote);
    const note = noteParts.join(' | ').slice(0, 790) || null;

    const btn = $('wl-submit-btn');
    btn.disabled = true;
    btn.textContent = 'Отправка…';
    fb.classList.add('hidden');

    const { error } = await supabase.from('whitelist_requests').insert({
      mc_username,
      contact,
      note,
      request_type: activeReqType
    });

    btn.disabled = false;
    btn.textContent = REQ_TYPE_META[activeReqType].btn;
    btn.textContent = 'Отправить заявку';
    fb.classList.remove('hidden', 'ok', 'err');

    if (error) {
      fb.classList.add('err');
      if (error.code === '23505') {
        fb.textContent = `Для ника «${mc_username}» уже есть заявка или доступ к серверу.`;
      } else {
        fb.textContent = `Ошибка: ${error.message}`;
      }
    } else {
      fb.classList.add('ok');
      fb.textContent = `Заявка для «${mc_username}» отправлена. После одобрения ты сможешь зайти на сервер.`;
      form.reset();
    }
  });
}

/* ---------------- Admin Panel (Supabase Auth + Gallery Manager + Requests + Config) ---------------- */
let adminRequestsCache = [];
let adminWlFilter = 'all';
let adminGalleryDraft = [];
let adminGalleryInterval = 5500;
let adminPendingDeletePaths = [];
let galleryDirty = false;
let currentGalleryConfig = null;
let lastAppliedGallerySig = '';
let slideshowTimers = [];

function setGalleryDirty(dirty) {
  galleryDirty = dirty;
  $('gallery-dirty-hint')?.classList.toggle('hidden', !dirty);
}

function showGalleryUploadStatus(msg, type = '') {
  const el = $('gallery-upload-status');
  if (!el) return;
  if (!msg) {
    el.classList.add('hidden');
    el.textContent = '';
    return;
  }
  el.className = 'form-feedback' + (type ? ` ${type}` : '');
  el.textContent = msg;
}

function switchAdminTab(tabName) {
  document.querySelectorAll('[data-admin-tab]').forEach(btn => {
    const active = btn.dataset.adminTab === tabName;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  ['news', 'support', 'builds', 'gallery', 'requests', 'server', 'history', 'config'].forEach(name => {
    const panel = $(`admin-panel-${name}`);
    if (panel) panel.classList.toggle('hidden', name !== tabName);
  });
  if (tabName === 'builds') {
    setTimeout(() => builderMap?.resize(), 40);
    loadBuildPlans();
  } else if (tabName === 'support') {
    loadAdminSupportTickets();
  } else if (tabName === 'server') {
    loadServerCommands();
    loadServerChatLog();
  } else if (tabName === 'history') {
    renderAdminHistory();
  }
}

async function compressImageToWebp(file) {
  // Convert uploaded PNG/JPG/WebP into a crisp lightweight WebP (max 1280px wide) right in the browser
  const imgUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('Не удалось прочитать изображение'));
      i.src = imgUrl;
    });
    const maxW = 1280;
    const maxH = 720;
    let w = img.naturalWidth || img.width;
    let h = img.naturalHeight || img.height;
    const ratio = Math.min(1, maxW / w, maxH / h);
    w = Math.max(1, Math.round(w * ratio));
    h = Math.max(1, Math.round(h * ratio));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h);

    const blob = await new Promise(res => canvas.toBlob(res, 'image/webp', 0.86));
    if (blob && blob.type === 'image/webp' && blob.size > 0) {
      return { blob, ext: 'webp', contentType: 'image/webp' };
    }
    const jpgBlob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.88));
    return { blob: jpgBlob || file, ext: 'jpg', contentType: 'image/jpeg' };
  } finally {
    URL.revokeObjectURL(imgUrl);
  }
}

async function handleGalleryFilesUpload(fileList) {
  const files = [...(fileList || [])].filter(f => /^image\/(png|jpeg|webp)$/.test(f.type));
  if (!files.length) {
    showGalleryUploadStatus('Поддерживаются только изображения PNG, JPG и WebP.', 'err');
    return;
  }

  const dropzone = $('gallery-dropzone');
  dropzone.style.pointerEvents = 'none';
  dropzone.style.opacity = '0.7';
  let added = 0;

  try {
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      showGalleryUploadStatus(`Загрузка ${i + 1} из ${files.length}: ${f.name}…`);
      const { blob, ext, contentType } = await compressImageToWebp(f);
      const safeStem = f.name
        .replace(/\.[^.]+$/, '')
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 32) || 'slide';
      const rand = Math.random().toString(36).slice(2, 8);
      const storagePath = `slides/${Date.now()}-${rand}-${safeStem}.${ext}`;

      const { error: upErr } = await supabase.storage
        .from('gallery')
        .upload(storagePath, blob, { contentType, cacheControl: '31536000', upsert: false });

      if (upErr) {
        throw new Error(`Ошибка загрузки «${f.name}»: ${upErr.message}`);
      }

      const { data: pub } = supabase.storage.from('gallery').getPublicUrl(storagePath);
      const prettyCaption = f.name
        .replace(/\.[^.]+$/, '')
        .replace(/^\d+[-_\s]+/, '')
        .replace(/[-_]+/g, ' ')
        .trim()
        .slice(0, 64);

      adminGalleryDraft.push({
        src: pub.publicUrl,
        caption: prettyCaption || 'Metro Mine',
        storagePath,
        hidden: false
      });
      added++;
    }

    if (added > 0) {
      setGalleryDirty(true);
      renderAdminGallery();
      showGalleryUploadStatus(`Загружено фото: ${added}. Проверь подписи и нажми «Сохранить ротацию».`, 'ok');
    }
  } catch (err) {
    showGalleryUploadStatus(err.message || String(err), 'err');
  } finally {
    dropzone.style.pointerEvents = '';
    dropzone.style.opacity = '';
    $('gallery-file-input').value = '';
  }
}

function getSlideSourceLabel(slide) {
  if (slide.storagePath || String(slide.src).includes('/storage/v1/object/public/gallery/')) {
    return 'Облако Supabase Storage';
  }
  if (String(slide.src).startsWith('gallery/')) {
    return `Базовая галерея · ${slide.src}`;
  }
  return slide.src;
}

function renderAdminGallery() {
  const list = $('admin-gallery-list');
  if (!list) return;

  const activeCount = adminGalleryDraft.filter(s => !s.hidden).length;
  const badge = $('admin-tab-gallery-count');
  if (badge) badge.textContent = String(activeCount);

  const sel = $('gallery-interval-select');
  if (sel) sel.value = String(adminGalleryInterval);

  if (!adminGalleryDraft.length) {
    list.innerHTML = '<div style="color:var(--text-muted);font-size:14px;padding:18px;text-align:center">Список фото пуст. Загрузи скриншоты выше или нажми «Сбросить к базовым».</div>';
    return;
  }

  list.innerHTML = '';
  adminGalleryDraft.forEach((slide, idx) => {
    const row = document.createElement('div');
    row.className = 'gallery-item' + (slide.hidden ? ' is-hidden' : '');
    row.innerHTML = `
      <span class="gallery-idx">${idx + 1}</span>
      <div class="gallery-thumb-wrap">
        <img class="gallery-thumb" src="${escapeHtml(slide.src)}" alt="${escapeHtml(slide.caption || 'Слайд')}" loading="lazy" />
        ${slide.hidden ? '<span class="gallery-hidden-tag">Скрыто</span>' : ''}
      </div>
      <div class="gallery-meta">
        <input type="text" name="slide-caption-${idx}" class="gallery-caption-input" value="${escapeHtml(slide.caption || '')}" maxlength="64" placeholder="Подпись на фото (например, ст. Вишнёвая)" aria-label="Подпись слайда ${idx + 1}" />
        <span class="gallery-source" title="${escapeHtml(slide.src)}">${escapeHtml(getSlideSourceLabel(slide))}</span>
      </div>
      <div class="gallery-actions">
        <button type="button" class="icon-action-btn" data-act="up" title="Выше в очереди" aria-label="Поднять слайд" ${idx === 0 ? 'disabled' : ''}>${icon('up')}</button>
        <button type="button" class="icon-action-btn" data-act="down" title="Ниже в очереди" aria-label="Опустить слайд" ${idx === adminGalleryDraft.length - 1 ? 'disabled' : ''}>${icon('down')}</button>
        <button type="button" class="icon-action-btn ${slide.hidden ? 'muted-on' : ''}" data-act="toggle" title="${slide.hidden ? 'Показать в ротации' : 'Скрыть из ротации'}" aria-label="${slide.hidden ? 'Показать слайд' : 'Скрыть слайд'}">${icon(slide.hidden ? 'eye-off' : 'eye')}</button>
        <button type="button" class="icon-action-btn danger" data-act="delete" title="Удалить слайд" aria-label="Удалить слайд">${icon('trash')}</button>
      </div>
    `;

    row.querySelector('.gallery-caption-input').addEventListener('input', (e) => {
      adminGalleryDraft[idx].caption = e.target.value;
      setGalleryDirty(true);
    });

    row.querySelector('[data-act="up"]').addEventListener('click', () => {
      if (idx <= 0) return;
      [adminGalleryDraft[idx - 1], adminGalleryDraft[idx]] = [adminGalleryDraft[idx], adminGalleryDraft[idx - 1]];
      setGalleryDirty(true);
      renderAdminGallery();
    });

    row.querySelector('[data-act="down"]').addEventListener('click', () => {
      if (idx >= adminGalleryDraft.length - 1) return;
      [adminGalleryDraft[idx + 1], adminGalleryDraft[idx]] = [adminGalleryDraft[idx], adminGalleryDraft[idx + 1]];
      setGalleryDirty(true);
      renderAdminGallery();
    });

    row.querySelector('[data-act="toggle"]').addEventListener('click', () => {
      adminGalleryDraft[idx].hidden = !adminGalleryDraft[idx].hidden;
      setGalleryDirty(true);
      renderAdminGallery();
    });

    row.querySelector('[data-act="delete"]').addEventListener('click', () => {
      const [removed] = adminGalleryDraft.splice(idx, 1);
      if (removed?.storagePath) {
        adminPendingDeletePaths.push(removed.storagePath);
      } else if (removed?.src && removed.src.includes('/storage/v1/object/public/gallery/')) {
        const p = removed.src.split('/storage/v1/object/public/gallery/')[1];
        if (p) adminPendingDeletePaths.push(decodeURIComponent(p));
      }
      setGalleryDirty(true);
      renderAdminGallery();
    });

    list.appendChild(row);
  });
}

async function saveAdminGallery() {
  const btn = $('gallery-save-btn');
  const activeCount = adminGalleryDraft.filter(s => !s.hidden).length;
  if (!adminGalleryDraft.length || activeCount === 0) {
    showGalleryUploadStatus('Должно остаться хотя бы одно видимое фото в ротации.', 'err');
    return;
  }

  btn.disabled = true;
  btn.textContent = 'Сохранение…';
  showGalleryUploadStatus('');

  const payload = {
    slides: adminGalleryDraft.map(s => ({
      src: s.src,
      caption: (s.caption || '').trim(),
      storagePath: s.storagePath || '',
      hidden: Boolean(s.hidden)
    })),
    intervalMs: adminGalleryInterval
  };

  const { error } = await supabase.from('server_state').upsert({
    key: 'gallery',
    payload,
    updated_at: new Date().toISOString()
  });

  btn.disabled = false;
  btn.textContent = 'Сохранить ротацию';

  if (error) {
    showGalleryUploadStatus(`Ошибка сохранения: ${error.message}`, 'err');
    return;
  }

  // Clean up deleted cloud files from Supabase Storage
  if (adminPendingDeletePaths.length > 0) {
    const toRemove = [...new Set(adminPendingDeletePaths)];
    adminPendingDeletePaths = [];
    await supabase.storage.from('gallery').remove(toRemove).catch(() => {});
  }

  currentGalleryConfig = payload;
  lastAppliedGallerySig = JSON.stringify(payload);
  setGalleryDirty(false);
  applySlidesToBanners(payload.slides, payload.intervalMs);
  showGalleryUploadStatus(`Ротация сохранена и сразу обновлена на сайте (${activeCount} фото)!`, 'ok');
}

function initAdminPanel() {
  $('open-admin-btn').addEventListener('click', () => {
    if ($('tab-admin')?.classList.contains('active')) {
      switchTab(lastNonAdminTab || 'home');
    } else {
      switchTab('admin');
    }
  });
  $('admin-back-btn')?.addEventListener('click', () => switchTab(lastNonAdminTab || 'home'));

  // Admin navigation tabs
  document.querySelectorAll('[data-admin-tab]').forEach(btn => {
    btn.addEventListener('click', () => switchAdminTab(btn.dataset.adminTab));
  });

  // Gallery upload drag & drop + click
  const dropzone = $('gallery-dropzone');
  const fileInput = $('gallery-file-input');
  dropzone.addEventListener('click', () => fileInput.click());
  dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); }
  });
  fileInput.addEventListener('change', (e) => handleGalleryFilesUpload(e.target.files));
  dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('dragover'); });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    if (e.dataTransfer?.files?.length) handleGalleryFilesUpload(e.dataTransfer.files);
  });

  // Add slide by external URL
  $('gallery-add-url-btn').addEventListener('click', () => {
    const url = $('gallery-add-url').value.trim();
    const caption = $('gallery-add-caption').value.trim();
    if (!/^https?:\/\/.+/i.test(url)) {
      showGalleryUploadStatus('Введи корректную ссылку, начинающуюся с https://', 'err');
      return;
    }
    adminGalleryDraft.push({ src: url, caption: caption || 'Metro Mine', storagePath: '', hidden: false });
    $('gallery-add-url').value = '';
    $('gallery-add-caption').value = '';
    setGalleryDirty(true);
    renderAdminGallery();
    showGalleryUploadStatus('Фото по ссылке добавлено. Нажми «Сохранить ротацию».', 'ok');
  });

  $('gallery-interval-select').addEventListener('change', (e) => {
    adminGalleryInterval = Number(e.target.value) || 0;
    setGalleryDirty(true);
  });

  $('gallery-save-btn').addEventListener('click', saveAdminGallery);

  $('gallery-reset-btn').addEventListener('click', () => {
    for (const s of adminGalleryDraft) {
      if (s?.storagePath) adminPendingDeletePaths.push(s.storagePath);
    }
    adminGalleryDraft = DEFAULT_SLIDES.map(s => ({ ...s, storagePath: '', hidden: false }));
    adminGalleryInterval = 5500;
    setGalleryDirty(true);
    renderAdminGallery();
    showGalleryUploadStatus('Восстановлены 6 базовых скриншотов. Нажми «Сохранить ротацию», чтобы применить.', '');
  });

  // Whitelist filters & search
  document.querySelectorAll('[data-wl-filter]').forEach(btn => {
    btn.addEventListener('click', () => {
      adminWlFilter = btn.dataset.wlFilter;
      document.querySelectorAll('[data-wl-filter]').forEach(b => b.classList.toggle('active', b === btn));
      renderAdminRequests();
    });
  });
  $('admin-wl-search').addEventListener('input', renderAdminRequests);

  $('admin-login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errBox = $('admin-login-error');
    errBox.classList.add('hidden');
    const { error } = await supabase.auth.signInWithPassword({
      email: $('admin-email').value.trim(),
      password: $('admin-password').value
    });
    if (error) {
      errBox.textContent = error.message;
      errBox.className = 'form-feedback err';
    } else {
      await refreshAdminSession();
    }
  });

  $('admin-logout-btn').addEventListener('click', async () => {
    await supabase.auth.signOut();
    await refreshAdminSession();
  });

  $('admin-refresh-btn').addEventListener('click', async () => {
    setGalleryDirty(false);
    await loadServerState();
    await refreshAdminSession();
  });

  $('admin-config-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const updated = {
      ...currentConfig,
      radmin_ip: $('cfg-ip').value.trim(),
      radmin_network: $('cfg-radmin').value.trim(),
      radmin_password: $('cfg-radmin-pass').value.trim(),
      mc_version: $('cfg-mc-ver').value.trim(),
      mods_url: $('cfg-mods-url').value.trim(),
      resourcepacks_url: $('cfg-rp-url').value.trim(),
      squaremap_url: $('cfg-sq-url').value.trim(),
      bluemap_url: $('cfg-bm-url').value.trim(),
      mtr_map_url: $('cfg-mtr-url')?.value.trim() || ''
    };
    const { error } = await supabase.from('server_state').upsert({
      key: 'config',
      payload: updated,
      updated_at: new Date().toISOString()
    });
    $('cfg-save-status').textContent = error ? `Ошибка: ${error.message}` : 'Настройки сохранены!';
    if (!error) await loadServerState();
  });
}

async function refreshAdminSession() {
  const { data: { session } } = await supabase.auth.getSession();
  const loggedIn = Boolean(session);
  const role = session?.user?.app_metadata?.role || '';
  const hasStaffAccess = loggedIn && (role === 'admin' || role === 'builder');

  $('admin-login-view').classList.toggle('hidden', hasStaffAccess);
  $('admin-dashboard-view').classList.toggle('hidden', !hasStaffAccess);

  if (loggedIn && !hasStaffAccess) {
    const errEl = $('admin-login-err');
    if (errEl) {
      errEl.textContent = 'Этот аккаунт — обычный профиль игрока. Для входа в админ-панель нужен аккаунт администратора или строителя.';
      errEl.classList.remove('hidden');
    }
  }

  if (hasStaffAccess) {
    currentUserRole = role;
    currentUserEmail = session.user?.email || '';
    currentUserId = session.user?.id || '';
    const isAdmin = currentUserRole === 'admin';
    const isBuilder = currentUserRole === 'builder';

    $('history-admin-edit-btn')?.classList.toggle('hidden', !isAdmin);
    $('admin-user-email').textContent = currentUserEmail;
    const rolePill = document.querySelector('.admin-role-pill');
    if (rolePill) rolePill.textContent = isAdmin ? 'Админ' : (isBuilder ? 'Строитель' : 'Гость');

    // Enforce role-based tab visibility (builders see ONLY "План стройки"!)
    document.querySelectorAll('[data-admin-tab]').forEach(btn => {
      const allowed = (btn.dataset.role || 'admin').split(',');
      const ok = allowed.includes(currentUserRole);
      btn.classList.toggle('hidden', !ok);
    });

    // Show admin-only build creation controls
    $('builds-mode-draw')?.classList.toggle('hidden', !isAdmin);
    $('build-create-form')?.classList.toggle('hidden', !isAdmin);

    if (isBuilder) {
      switchAdminTab('builds');
      loadBuilderRestartHistory();
      return;
    }

    $('cfg-ip').value = currentConfig.radmin_ip || '';
    $('cfg-radmin').value = currentConfig.radmin_network || '';
    $('cfg-radmin-pass').value = currentConfig.radmin_password || '';
    $('cfg-mc-ver').value = currentConfig.mc_version || '';
    $('cfg-mods-url').value = currentConfig.mods_url || '';
    $('cfg-rp-url').value = currentConfig.resourcepacks_url || '';
    $('cfg-sq-url').value = currentConfig.squaremap_url || '';
    $('cfg-bm-url').value = currentConfig.bluemap_url || '';
    if ($('cfg-mtr-url')) $('cfg-mtr-url').value = currentConfig.mtr_map_url || '';

    if (!galleryDirty) {
      adminGalleryDraft = currentGalleryConfig?.slides?.length
        ? structuredClone(currentGalleryConfig.slides)
        : DEFAULT_SLIDES.map(s => ({ ...s, storagePath: '', hidden: false }));
      adminGalleryInterval = currentGalleryConfig?.intervalMs ?? 5500;
      adminPendingDeletePaths = [];
    }
    showGalleryUploadStatus('');
    renderAdminNews();
    renderAdminHistory();
    renderAdminGallery();
    await Promise.all([
      loadAdminRequests(),
      loadAdminSupportTickets(),
      loadBuildPlans(),
      loadServerCommands()
    ]);
  } else {
    currentUserRole = '';
    currentUserEmail = '';
    currentUserId = '';
    $('history-admin-edit-btn')?.classList.add('hidden');
  }
}

async function loadAdminRequests() {
  const box = $('admin-requests-list');
  box.innerHTML = '<div style="color:var(--text-muted);font-size:13px;padding:10px 0">Загрузка…</div>';

  const { data, error } = await supabase
    .from('whitelist_requests')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(80);

  if (error) {
    box.innerHTML = `<div style="color:var(--accent);font-size:13px">Нет доступа (${escapeHtml(error.message)}). Убедись, что у аккаунта задана роль admin.</div>`;
    return;
  }

  adminRequestsCache = data || [];
  const pendingCnt = adminRequestsCache.filter(r => r.status === 'pending').length;
  const badge = $('admin-tab-wl-count');
  if (badge) {
    badge.textContent = String(pendingCnt || adminRequestsCache.length);
    badge.classList.toggle('alert', pendingCnt > 0);
  }
  renderAdminRequests();
}

function renderAdminRequests() {
  const box = $('admin-requests-list');
  const q = ($('admin-wl-search')?.value || '').trim().toLowerCase();
  const filtered = adminRequestsCache.filter(r => {
    if (adminWlFilter !== 'all' && r.status !== adminWlFilter) return false;
    if (q) {
      const hay = `${r.mc_username || ''} ${r.contact || ''} ${r.note || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (!filtered.length) {
    box.innerHTML = '<div style="color:var(--text-muted);font-size:13px;padding:12px 0">Заявок по этому фильтру нет.</div>';
    return;
  }

  box.innerHTML = '';
  const statuses = { pending: 'На проверке', approved: 'Одобрена', rejected: 'Отклонена' };
  for (const r of filtered) {
    const row = document.createElement('div');
    row.className = 'req-row';
    const meta = [r.contact, r.note].filter(Boolean).join(' · ') || 'Без комментария';
    const rType = REQ_TYPE_META[r.request_type] || REQ_TYPE_META.whitelist;
    row.innerHTML = `
      <div class="req-info">
        <span class="req-nick">${escapeHtml(r.mc_username)} <span class="req-type-pill" style="border-color:${rType.color};color:${rType.color}">${escapeHtml(rType.label)}</span></span>
        <span class="req-meta">${escapeHtml(meta)}</span>
      </div>
      <div class="req-actions">
        <span class="badge-status badge-${escapeHtml(r.status)}">${escapeHtml(statuses[r.status] || r.status)}</span>
        ${r.status !== 'approved' ? `<button type="button" class="btn btn-sm btn-primary" data-act="approved" title="Одобрить" aria-label="Одобрить заявку">${icon('check')}</button>` : ''}
        ${r.status !== 'rejected' ? `<button type="button" class="btn btn-sm btn-ghost" data-act="rejected" title="Отклонить" aria-label="Отклонить заявку">${icon('close')}</button>` : ''}
        <button type="button" class="icon-action-btn danger" data-act="delete" title="Удалить запись" aria-label="Удалить заявку">${icon('trash')}</button>
      </div>
    `;
    row.querySelectorAll('button[data-act]').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (btn.dataset.act === 'delete') {
          await supabase.from('whitelist_requests').delete().eq('id', r.id);
        } else {
          await supabase.from('whitelist_requests').update({
            status: btn.dataset.act,
            reviewed_at: new Date().toISOString()
          }).eq('id', r.id);
        }
        await loadAdminRequests();
      });
    });
    box.appendChild(row);
  }
}

function sanitizeText(str, maxLen = 500) {
  return String(str ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
}

function safeImageUrl(url) {
  const s = String(url || '').trim();
  if (!s) return '';
  if (/^https:\/\//i.test(s) || /^gallery\/[A-Za-z0-9_./-]+$/.test(s)) return s;
  return '';
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* ---------------- Real Server Screenshot Slideshow ---------------- */
const DEFAULT_SLIDES = [
  { src: 'gallery/01-depot-vysotovo.webp', caption: 'ТЧ-3 «Высотово»' },
  { src: 'gallery/02-gorny-city.webp', caption: 'Горный Сити' },
  { src: 'gallery/03-vishnevaya.webp', caption: 'ст. Вишнёвая' },
  { src: 'gallery/04-station-hall.webp', caption: 'ст. Речная' },
  { src: 'gallery/05-ostrovnoi.webp', caption: 'мкр. Островной' },
  { src: 'gallery/06-city-view.webp', caption: 'Городские кварталы' }
];

function applySlidesToBanners(rawSlides, intervalMs = 5500) {
  // Clear any previously registered auto-advance timers
  slideshowTimers.forEach(id => clearInterval(id));
  slideshowTimers = [];

  const containers = [...document.querySelectorAll('[data-slideshow]')];
  if (!containers.length) return;

  const activeSlides = (Array.isArray(rawSlides) ? rawSlides : []).filter(s => s && s.src && !s.hidden);
  const slides = activeSlides.length > 0 ? activeSlides : DEFAULT_SLIDES;

  containers.forEach((box) => {
    // Clone node to drop old click/hover listeners cleanly on live update
    const freshBox = box.cloneNode(false);
    box.replaceWith(freshBox);

    const imgs = slides.map((s, idx) => {
      const img = document.createElement('img');
      img.className = 'slide-img' + (idx === 0 ? ' active' : '');
      img.src = s.src;
      img.alt = s.caption || 'Metro Mine';
      img.setAttribute('aria-hidden', 'true');
      img.width = 960;
      img.height = 340;
      img.loading = idx === 0 ? 'eager' : 'lazy';
      freshBox.appendChild(img);
      return img;
    });

    const grad = document.createElement('div');
    grad.className = 'slide-gradient';
    freshBox.appendChild(grad);

    const captionEl = document.createElement('span');
    captionEl.className = 'slide-caption';
    captionEl.textContent = slides[0]?.caption || '';
    freshBox.appendChild(captionEl);

    const dotsWrap = document.createElement('div');
    dotsWrap.className = 'slide-dots';
    const dots = slides.map((_, idx) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'slide-dot' + (idx === 0 ? ' active' : '');
      b.setAttribute('aria-label', `Слайд ${idx + 1}. ${slides[idx].caption || ''}`);
      b.setAttribute('aria-current', String(idx === 0));
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        show(idx);
      });
      dotsWrap.appendChild(b);
      return b;
    });
    freshBox.appendChild(dotsWrap);

    let current = 0;
    let paused = intervalMs <= 0 || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let hovered = false;
    const pause = document.createElement('button');
    pause.type = 'button';
    pause.className = 'slide-pause';
    const syncPause = () => {
      pause.innerHTML = icon(paused ? 'play' : 'pause');
      pause.setAttribute('aria-label', paused ? 'Продолжить показ' : 'Приостановить показ');
    };
    syncPause();
    pause.addEventListener('click', e => {
      e.stopPropagation();
      paused = !paused;
      syncPause();
    });
    if (slides.length > 1 && intervalMs > 0) freshBox.appendChild(pause);

    const show = (nextIdx) => {
      const next = (nextIdx + slides.length) % slides.length;
      if (next === current) return;
      imgs[current].classList.remove('active');
      dots[current].classList.remove('active');
      dots[current].setAttribute('aria-current', 'false');
      current = next;
      imgs[current].classList.add('active');
      dots[current].classList.add('active');
      dots[current].setAttribute('aria-current', 'true');
      captionEl.textContent = slides[current]?.caption || '';
    };

    freshBox.addEventListener('click', () => show(current + 1));
    freshBox.addEventListener('mouseenter', () => { hovered = true; });
    freshBox.addEventListener('mouseleave', () => { hovered = false; });

    if (slides.length > 1 && intervalMs > 0) {
      const tid = setInterval(() => {
        if (!paused && !hovered && !freshBox.querySelector('.slide-dot:focus-visible') && freshBox.offsetParent !== null) {
          show(current + 1);
        }
      }, intervalMs);
      slideshowTimers.push(tid);
    }
  });
}

async function initBannerSlideshow() {
  let slides = DEFAULT_SLIDES;
  try {
    const r = await fetch('./gallery/slides.json?v=6');
    if (r.ok) {
      const parsed = await r.json();
      if (Array.isArray(parsed) && parsed.length > 0) slides = parsed;
    }
  } catch (_) {}
  applySlidesToBanners(slides, 5500);
}

/* ---------------- Home News Feed & Admin News CMS ---------------- */
const NEWS_CATEGORIES = {
  opening: 'Открытие',
  update:  'Обновление',
  trains:  'Составы',
  event:   'Событие',
  info:    'Новость'
};

const NEWS_LINE_COLORS = {
  '1':  '#E42313',
  '2':  '#199F49',
  '3':  '#0078BF',
  '4':  '#FF8700',
  'Т1': '#F5B800'
};

const DEFAULT_NEWS = [
  {
    id: 'seed-line4-open',
    title: 'Открылась 4-я Оранжевая линия: Сталинская — Гвардейская — Речная',
    category: 'opening',
    line: '4',
    date: '2026-12-29',
    pinned: true,
    hidden: false,
    image: 'gallery/04-station-hall.webp',
    excerpt: 'Запущен первый участок новой Оранжевой линии с пересадками на Синюю и Зелёную ветки и собственным депо ТЧ-5 «Сталинское».',
    body: 'На сервере Metro Mine открыта 4-я Оранжевая линия метрополитена!\n\n- Новые станции: Сталинская, Гвардейская (пересадка на линию 3) и Речная (пересадка на линию 2)\n- Введено в работу новое депо ТЧ-5 «Сталинское» с 4-вагонными составами 81-740.4 «Русич»\n- Обновлены схемы метро в поездах и на сайте, а также 3D-изометрия BlueMap'
  },
  {
    id: 'seed-moscow-2026',
    title: 'Новый состав 81-775.2 «Москва 2026» и обновлённые дисплеи',
    category: 'trains',
    line: '',
    date: '2026-12-28',
    pinned: false,
    hidden: false,
    image: 'gallery/01-depot-vysotovo.webp',
    excerpt: 'Добавлена новая 3D-модель «Москва 2026» с объёмной оптикой, динамическим светом фар, потолочными экранами и точным таймером до секунд.',
    body: 'Вышло крупное обновление серверного ресурспака и клиентского мода:\n\n- Головные вагоны 81-775.2 «Москва 2026» с 3D-фарами и плавной LED-индикацией дверей\n- Реальный динамический свет фар в тоннелях (работает и с шейдерами)\n- Новые потолочные мониторы и обновлённые БНТ с учётом стоянок и отображением времени в секундах при < 1 мин'
  },
  {
    id: 'seed-maps-update',
    title: 'Обновлены 3D-изометрия, 2D-карта и режим «Чанки и рельсы»',
    category: 'update',
    line: '',
    date: '2026-12-27',
    pinned: false,
    hidden: false,
    image: 'gallery/02-gorny-city.webp',
    excerpt: 'Перерендерены все карты мира с учётом новых станций и 797 рельсовых путей MTR 4.',
    body: 'На портале Metro Mine обновились интерактивные карты:\n\n- В 3D-изометрии BlueMap добавлены новые станции, 3D-мосты и все 797 путей\n- Пересобран актуальный 2D-снимок мира Squaremap\n- В режиме «Чанки и рельсы» убрана лишняя раскраска путей — теперь вся путевая сеть читается максимально чисто'
  }
];

let currentNewsItems = structuredClone(DEFAULT_NEWS);
let activeNewsFilter = 'all';
let activeNewsSearch = '';
let currentReaderNewsId = '';

const DEFAULT_LINE_INTERVALS = { '1': 120, '2': 120, '3': 120, '4': 135, 'Т1': 67, 'T1': 67 };

function renderHomeLinesStrip(mtr) {
  const strip = $('home-lines-strip');
  if (!strip || !mtr) return;
  const stById = new Map((mtr.stations || []).map(s => [s.id, s]));
  strip.innerHTML = '';
  for (const rt of mtr.routes || []) {
    const ids = rt.stationIds || [];
    const first = stById.get(ids[0])?.name || '';
    const last = stById.get(ids[ids.length - 1])?.name || '';
    const sub = (first && last && first !== last) ? `${first} — ${last}` : quantity(ids.length, 'станция', 'станции', 'станций');
    const col = rt.color || '#E42313';
    const txtCol = (rt.number === 'Т1' || col.toUpperCase() === '#F5B800') ? '#241a00' : '#ffffff';
    const ivSec = Number(rt.intervalSec) || DEFAULT_LINE_INTERVALS[String(rt.number || '').trim()] || 0;
    const ivText = ivSec > 0
      ? (ivSec % 60 === 0 ? `~${ivSec / 60} мин` : `~${Math.floor(ivSec / 60)}м ${ivSec % 60}с`)
      : '';
    const ivHtml = ivText
      ? `<span class="home-line-interval" title="Средний интервал движения поездов">${icon('clock')}Интервал ${escapeHtml(ivText)}</span>`
      : '';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'home-line-pill';
    btn.innerHTML = `
      <span class="home-line-badge" style="background:${escapeHtml(col)};color:${txtCol}">${escapeHtml(rt.number || 'М')}</span>
      <span class="home-line-meta">
        <span class="home-line-name">${escapeHtml(rt.name)}</span>
        <span class="home-line-sub">${escapeHtml(sub)}</span>
        ${ivHtml}
      </span>
    `;
    btn.addEventListener('click', () => {
      switchTab('metro');
      setTimeout(() => {
        metroRenderer?.setActiveLine(rt.id);
        updateLineLegendState();
      }, 60);
    });
    strip.appendChild(btn);
  }
}

function formatNewsDate(iso) {
  if (!iso) return '';
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(iso);
  const months = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  const mo = months[Math.max(0, Math.min(11, Number(m[2]) - 1))];
  return `${Number(m[3])} ${mo} ${m[1]}`;
}

function renderNewsMetaHtml(item) {
  const cat = NEWS_CATEGORIES[item.category] || 'Новость';
  const catCls = `cat-${item.category || 'info'}`;
  const lineCol = item.line ? (NEWS_LINE_COLORS[item.line] || '#E42313') : '';
  const lineTxtCol = item.line === 'Т1' ? '#241a00' : '#ffffff';
  return `
    <span class="news-cat-pill ${escapeHtml(catCls)}">${escapeHtml(cat)}</span>
    ${item.line ? `<span class="news-line-dot" style="background:${lineCol};color:${lineTxtCol}" title="Линия ${escapeHtml(item.line)}">${escapeHtml(item.line)}</span>` : ''}
    ${item.pinned ? `<span class="news-pin-tag">${icon('pin')}Закреплено</span>` : ''}
    <span>${escapeHtml(formatNewsDate(item.date))}</span>
  `;
}

function renderNewsBodyHtml(bodyText) {
  const lines = String(bodyText || '').split(/\r?\n/);
  let html = '';
  let inList = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      if (inList) { html += '</ul>'; inList = false; }
      continue;
    }
    if (line.startsWith('- ') || line.startsWith('• ')) {
      if (!inList) { html += '<ul>'; inList = true; }
      html += `<li>${escapeHtml(line.slice(2).trim())}</li>`;
    } else {
      if (inList) { html += '</ul>'; inList = false; }
      html += `<p>${escapeHtml(line)}</p>`;
    }
  }
  if (inList) html += '</ul>';
  return html || '<p></p>';
}

function openNewsReader(item) {
  const modal = $('news-reader-modal');
  if (!modal || !item) return;
  currentReaderNewsId = item.id || '';
  $('news-reader-meta').innerHTML = renderNewsMetaHtml(item);
  $('news-reader-title').textContent = item.title || '';
  const coverWrap = $('news-reader-cover-wrap');
  const coverImg = $('news-reader-cover');
  if (item.image) {
    coverImg.src = item.image;
    coverImg.alt = item.title || '';
    coverWrap.classList.remove('hidden');
  } else {
    coverImg.src = '';
    coverWrap.classList.add('hidden');
  }
  $('news-reader-body').innerHTML = renderNewsBodyHtml(item.body || item.excerpt || '');
  loadNewsComments(currentReaderNewsId);
  modal.classList.remove('hidden');
  $('content').inert = true;
  document.querySelector('.topbar').inert = true;
  $('news-reader-close').focus();
}

function closeNewsReader() {
  const modal = $('news-reader-modal');
  if (!modal || modal.classList.contains('hidden')) return;
  modal.classList.add('hidden');
  $('content').inert = false;
  document.querySelector('.topbar').inert = false;
}

async function loadNewsComments(newsId) {
  const listEl = $('news-comments-list');
  const cntEl = $('news-comments-count');
  const formEl = $('news-comment-form');
  const loginPrompt = $('news-comment-login-prompt');
  if (!listEl || !newsId) return;

  listEl.innerHTML = '<div style="color:var(--text-muted);font-size:13px">Загрузка комментариев…</div>';

  const [{ data: comments }, { data: { session } }] = await Promise.all([
    supabase.from('news_comments').select('*').eq('news_id', newsId).order('created_at', { ascending: true }).limit(100),
    supabase.auth.getSession()
  ]);

  const uid = session?.user?.id || '';
  const isAdmin = session?.user?.app_metadata?.role === 'admin';
  const rows = comments || [];
  if (cntEl) cntEl.textContent = String(rows.length);

  if (!rows.length) {
    listEl.innerHTML = '<div style="color:var(--text-muted);font-size:13px">Комментариев пока нет — стань первым!</div>';
  } else {
    listEl.innerHTML = '';
    for (const c of rows) {
      const canDel = Boolean(uid && (c.user_id === uid || isAdmin));
      const div = document.createElement('div');
      div.className = 'news-comment-item';
      const avaHtml = safeImageUrl(c.avatar_url)
        ? `<img src="${escapeHtml(safeImageUrl(c.avatar_url))}" alt="" loading="lazy" />`
        : escapeHtml((c.author_name || 'M').slice(0, 2).toUpperCase());
      div.innerHTML = `
        <div class="news-comment-ava">${avaHtml}</div>
        <div>
          <div class="news-comment-top">
            <span class="news-comment-author">
              ${escapeHtml(c.author_name)}
              ${c.is_verified ? '<span class="news-comment-verified" title="Подтверждённый игрок Metro Mine">✓</span>' : ''}
            </span>
            <span class="news-comment-time">
              ${escapeHtml(formatDateTimeRu(c.created_at))}
              ${canDel ? '<button type="button" class="news-comment-del">Удалить</button>' : ''}
            </span>
          </div>
          <div class="news-comment-body">${escapeHtml(c.body)}</div>
        </div>
      `;
      div.querySelector('.news-comment-del')?.addEventListener('click', async () => {
        await supabase.from('news_comments').delete().eq('id', c.id);
        await loadNewsComments(newsId);
      });
      listEl.appendChild(div);
    }
  }

  if (session) {
    formEl?.classList.remove('hidden');
    loginPrompt?.classList.add('hidden');
    const [{ data: acc }, { data: uprof }] = await Promise.all([
      supabase.from('player_accounts').select('mc_username, verified').eq('user_id', uid).maybeSingle(),
      supabase.from('user_profiles').select('avatar_url').eq('user_id', uid).maybeSingle()
    ]);
    const displayName = (acc?.verified && acc?.mc_username)
      ? acc.mc_username
      : (session.user.email || 'Игрок').split('@')[0];
    const avatarUrl = uprof?.avatar_url
      || ((acc?.verified && acc?.mc_username) ? `https://mc-heads.net/avatar/${encodeURIComponent(acc.mc_username)}/64` : null);
    formEl.dataset.authorName = displayName;
    formEl.dataset.avatarUrl = avatarUrl || '';
    formEl.dataset.verified = acc?.verified ? '1' : '0';
    if ($('news-comment-as')) {
      $('news-comment-as').textContent = `Комментируешь как ${displayName}`;
    }
  } else {
    formEl?.classList.add('hidden');
    loginPrompt?.classList.remove('hidden');
  }
}

function initNewsCommentsUI() {
  $('news-comment-goto-profile')?.addEventListener('click', () => {
    closeNewsReader();
    switchTab('profile');
  });

  $('news-comment-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!currentReaderNewsId) return;
    const inp = $('news-comment-input');
    const errEl = $('news-comment-err');
    const btn = $('news-comment-submit');
    const body = sanitizeText(inp.value, 500);
    if (!body) return;
    errEl?.classList.add('hidden');
    btn.disabled = true;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      const formEl = $('news-comment-form');
      const { error } = await supabase.from('news_comments').insert({
        news_id: currentReaderNewsId,
        user_id: session.user.id,
        author_name: formEl.dataset.authorName || (session.user.email || 'Игрок').split('@')[0],
        avatar_url: formEl.dataset.avatarUrl || null,
        is_verified: formEl.dataset.verified === '1',
        body
      });
      if (error) {
        errEl.className = 'form-feedback err';
        errEl.textContent = `Ошибка: ${error.message}`;
        errEl.classList.remove('hidden');
        return;
      }
      inp.value = '';
      await loadNewsComments(currentReaderNewsId);
    } finally {
      btn.disabled = false;
    }
  });
}

function renderHomeNews() {
  const featBox = $('home-news-featured');
  const gridBox = $('home-news-grid');
  const emptyBox = $('home-news-empty');
  if (!featBox || !gridBox) return;

  const q = activeNewsSearch.trim().toLowerCase();
  const visible = (currentNewsItems || [])
    .filter(n => n && !n.hidden)
    .filter(n => activeNewsFilter === 'all' || n.category === activeNewsFilter)
    .filter(n => !q || `${n.title || ''} ${n.excerpt || ''} ${n.body || ''}`.toLowerCase().includes(q))
    .sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      return String(b.date || '').localeCompare(String(a.date || ''));
    });

  featBox.innerHTML = '';
  gridBox.innerHTML = '';

  if (!visible.length) {
    emptyBox?.classList.remove('hidden');
    return;
  }
  emptyBox?.classList.add('hidden');

  const lead = visible[0];
  const rest = visible.slice(1);

  const featBtn = document.createElement('button');
  featBtn.type = 'button';
  featBtn.className = 'news-featured-card' + (lead.image ? '' : ' no-cover');
  featBtn.innerHTML = `
    ${lead.image ? `<div class="news-featured-media"><img src="${escapeHtml(lead.image)}" alt="${escapeHtml(lead.title)}" loading="lazy" /></div>` : ''}
    <div class="news-featured-body">
      <div class="news-meta-row">${renderNewsMetaHtml(lead)}</div>
      <h3 class="news-featured-title">${escapeHtml(lead.title)}</h3>
      <p class="news-featured-excerpt">${escapeHtml(lead.excerpt || '')}</p>
      <span class="news-read-more">Читать полностью ${icon('arrow')}</span>
    </div>
  `;
  featBtn.addEventListener('click', () => openNewsReader(lead));
  featBox.appendChild(featBtn);

  for (const item of rest) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'news-card';
    card.innerHTML = `
      ${item.image ? `<div class="news-card-media"><img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.title)}" loading="lazy" /></div>` : ''}
      <div class="news-card-body">
        <div class="news-meta-row">${renderNewsMetaHtml(item)}</div>
        <h3 class="news-card-title">${escapeHtml(item.title)}</h3>
        <p class="news-card-excerpt">${escapeHtml(item.excerpt || '')}</p>
      </div>
    `;
    card.addEventListener('click', () => openNewsReader(item));
    gridBox.appendChild(card);
  }
}

function showNewsFormStatus(msg, type = '') {
  const el = $('news-form-status');
  if (!el) return;
  if (!msg) {
    el.classList.add('hidden');
    el.textContent = '';
    return;
  }
  el.className = 'form-feedback' + (type ? ` ${type}` : '');
  el.textContent = msg;
}

function updateAdminNewsPreview() {
  const box = $('admin-news-preview');
  if (!box) return;
  const draft = {
    title: $('news-title')?.value.trim() || 'Заголовок вашей новости',
    category: $('news-category')?.value || 'opening',
    line: $('news-line')?.value || '',
    date: $('news-date')?.value || new Date().toISOString().slice(0, 10),
    image: $('news-image')?.value.trim() || '',
    excerpt: $('news-excerpt')?.value.trim() || 'Короткое описание появится здесь по мере ввода…',
    pinned: Boolean($('news-pinned')?.checked)
  };
  box.innerHTML = `
    <div class="news-card">
      ${draft.image ? `<div class="news-card-media"><img src="${escapeHtml(draft.image)}" alt="" /></div>` : ''}
      <div class="news-card-body">
        <div class="news-meta-row">${renderNewsMetaHtml(draft)}</div>
        <h3 class="news-card-title">${escapeHtml(draft.title)}</h3>
        <p class="news-card-excerpt">${escapeHtml(draft.excerpt)}</p>
      </div>
    </div>
  `;
}

function resetNewsForm() {
  $('news-edit-id').value = '';
  $('news-form-heading').textContent = 'Новая публикация';
  $('news-submit-btn').textContent = 'Опубликовать';
  $('news-cancel-edit-btn').classList.add('hidden');
  $('news-title').value = '';
  $('news-category').value = 'opening';
  $('news-line').value = '';
  $('news-date').value = new Date().toISOString().slice(0, 10);
  $('news-image').value = '';
  $('news-excerpt').value = '';
  $('news-body').value = '';
  $('news-pinned').checked = false;
  updateAdminNewsPreview();
}

function fillNewsFormForEdit(item) {
  $('news-edit-id').value = item.id;
  $('news-form-heading').textContent = 'Редактирование новости';
  $('news-submit-btn').textContent = 'Сохранить изменения';
  $('news-cancel-edit-btn').classList.remove('hidden');
  $('news-title').value = item.title || '';
  $('news-category').value = item.category || 'info';
  $('news-line').value = item.line || '';
  $('news-date').value = item.date || new Date().toISOString().slice(0, 10);
  $('news-image').value = item.image || '';
  $('news-excerpt').value = item.excerpt || '';
  $('news-body').value = item.body || '';
  $('news-pinned').checked = Boolean(item.pinned);
  updateAdminNewsPreview();
  $('news-title').focus();
}

async function saveNewsListToSupabase(nextItems, okMsg = 'Новости сохранены!') {
  const { error } = await supabase.from('server_state').upsert({
    key: 'news',
    payload: { items: nextItems },
    updated_at: new Date().toISOString()
  });
  if (error) {
    showNewsFormStatus(`Ошибка сохранения: ${error.message}`, 'err');
    return false;
  }
  currentNewsItems = nextItems;
  renderHomeNews();
  renderAdminNews();
  showNewsFormStatus(okMsg, 'ok');
  return true;
}

function renderAdminNews() {
  const box = $('admin-news-list');
  if (!box) return;
  const activeCnt = currentNewsItems.filter(n => !n.hidden).length;
  const badge = $('admin-tab-news-count');
  if (badge) badge.textContent = String(activeCnt);

  if (!currentNewsItems.length) {
    box.innerHTML = '<div style="color:var(--text-muted);font-size:13.5px;padding:14px;text-align:center">Новостей пока нет — добавь первую публикацию выше.</div>';
    return;
  }

  box.innerHTML = '';
  const aq = ($('admin-news-search')?.value || '').trim().toLowerCase();
  currentNewsItems.forEach((item, idx) => {
    if (aq && !`${item.title || ''} ${item.excerpt || ''}`.toLowerCase().includes(aq)) return;
    const row = document.createElement('div');
    row.className = 'admin-news-row' + (item.hidden ? ' is-hidden' : '');
    row.innerHTML = `
      ${item.image
        ? `<img class="admin-news-thumb" src="${escapeHtml(item.image)}" alt="" loading="lazy" />`
        : `<div class="admin-news-thumb">${icon('news')}</div>`}
      <div class="admin-news-info">
        <span class="admin-news-title">${escapeHtml(item.title)}</span>
        <span class="admin-news-sub">${renderNewsMetaHtml(item)}</span>
      </div>
      <div class="admin-news-actions">
        <button type="button" class="icon-action-btn" data-act="edit" title="Редактировать" aria-label="Редактировать">${icon('edit')}</button>
        <button type="button" class="icon-action-btn ${item.pinned ? 'muted-on' : ''}" data-act="pin" title="${item.pinned ? 'Открепить' : 'Закрепить сверху'}" aria-label="Закрепить">${icon('pin')}</button>
        <button type="button" class="icon-action-btn ${item.hidden ? 'muted-on' : ''}" data-act="toggle" title="${item.hidden ? 'Показать' : 'Скрыть'}" aria-label="Скрыть/показать">${icon(item.hidden ? 'eye-off' : 'eye')}</button>
        <button type="button" class="icon-action-btn danger" data-act="delete" title="Удалить" aria-label="Удалить">${icon('trash')}</button>
      </div>
    `;

    row.querySelector('[data-act="edit"]').addEventListener('click', () => fillNewsFormForEdit(item));
    row.querySelector('[data-act="pin"]').addEventListener('click', async () => {
      const next = structuredClone(currentNewsItems);
      const willPin = !next[idx].pinned;
      if (willPin) next.forEach(n => { n.pinned = false; });
      next[idx].pinned = willPin;
      await saveNewsListToSupabase(next, willPin ? 'Новость закреплена сверху.' : 'Новость откреплена.');
    });
    row.querySelector('[data-act="toggle"]').addEventListener('click', async () => {
      const next = structuredClone(currentNewsItems);
      next[idx].hidden = !next[idx].hidden;
      await saveNewsListToSupabase(next, next[idx].hidden ? 'Новость скрыта с главной.' : 'Новость снова видна на главной.');
    });
    row.querySelector('[data-act="delete"]').addEventListener('click', async () => {
      const next = currentNewsItems.filter((_, i) => i !== idx);
      await saveNewsListToSupabase(next, 'Новость удалена.');
    });
    box.appendChild(row);
  });
}

function initNewsUI() {
  resetNewsForm();

  // Category filter pills & live search on Home screen
  document.querySelectorAll('[data-news-filter]').forEach(btn => {
    btn.addEventListener('click', () => {
      activeNewsFilter = btn.dataset.newsFilter;
      document.querySelectorAll('[data-news-filter]').forEach(b => b.classList.toggle('active', b === btn));
      renderHomeNews();
    });
  });
  $('home-news-search')?.addEventListener('input', (e) => {
    activeNewsSearch = e.target.value || '';
    renderHomeNews();
  });
  $('admin-news-search')?.addEventListener('input', renderAdminNews);

  // Live preview bindings for Admin News Editor
  ['news-title', 'news-category', 'news-line', 'news-date', 'news-image', 'news-excerpt', 'news-pinned'].forEach(id => {
    $(id)?.addEventListener('input', updateAdminNewsPreview);
    $(id)?.addEventListener('change', updateAdminNewsPreview);
  });

  // Home Hero quick IP copy
  $('home-copy-ip-btn')?.addEventListener('click', async () => {
    const ip = ($('home-ip-text')?.textContent || currentConfig.radmin_ip || '').trim();
    if (!ip) return;
    await navigator.clipboard.writeText(ip).catch(() => {});
    const span = $('home-copy-ip-btn')?.querySelector('span');
    if (span) {
      span.textContent = 'Скопировано!';
      setTimeout(() => { span.textContent = 'Скопировать'; }, 1600);
    }
  });

  // News Reader Modal close & share handlers
  const readerModal = $('news-reader-modal');
  $('news-reader-close')?.addEventListener('click', closeNewsReader);
  readerModal?.addEventListener('click', (e) => { if (e.target === readerModal) closeNewsReader(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && readerModal && !readerModal.classList.contains('hidden')) closeNewsReader();
  });
  $('news-reader-share')?.addEventListener('click', async () => {
    if (!currentReaderNewsId) return;
    const url = `${location.origin}${location.pathname}?news=${encodeURIComponent(currentReaderNewsId)}`;
    await navigator.clipboard.writeText(url).catch(() => {});
    const span = $('news-reader-share')?.querySelector('span');
    if (span) {
      span.textContent = 'Скопировано!';
      setTimeout(() => { span.textContent = 'Ссылка'; }, 1600);
    }
  });

  // Deep-link ?news=<id> support
  const urlNewsId = new URLSearchParams(location.search).get('news');
  if (urlNewsId) {
    const found = currentNewsItems.find(n => n.id === urlNewsId && !n.hidden);
    if (found) setTimeout(() => openNewsReader(found), 120);
  }

  // Admin news cover image upload (reuses WebP compressor + Supabase Storage bucket 'gallery')
  const imgFile = $('news-image-file');
  $('news-image-upload-btn')?.addEventListener('click', () => imgFile?.click());
  imgFile?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    showNewsFormStatus(`Загрузка обложки: ${file.name}…`);
    try {
      const { blob, ext, contentType } = await compressImageToWebp(file);
      const rand = Math.random().toString(36).slice(2, 8);
      const storagePath = `news/${Date.now()}-${rand}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from('gallery')
        .upload(storagePath, blob, { contentType, cacheControl: '31536000', upsert: false });
      if (upErr) throw upErr;
      const { data: pub } = supabase.storage.from('gallery').getPublicUrl(storagePath);
      $('news-image').value = pub.publicUrl;
      showNewsFormStatus('Обложка загружена в облако! Заполни текст и нажми «Опубликовать».', 'ok');
    } catch (err) {
      showNewsFormStatus(`Ошибка загрузки обложки: ${err.message || err}`, 'err');
    } finally {
      imgFile.value = '';
    }
  });

  $('news-cancel-edit-btn')?.addEventListener('click', () => {
    resetNewsForm();
    showNewsFormStatus('');
  });

  $('admin-news-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const editId = $('news-edit-id').value.trim();
    const title = $('news-title').value.trim();
    const excerpt = $('news-excerpt').value.trim();
    if (!title || !excerpt) return;

    const btn = $('news-submit-btn');
    btn.disabled = true;

    const entry = {
      id: editId || `n-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title,
      category: $('news-category').value || 'info',
      line: $('news-line').value || '',
      date: $('news-date').value || new Date().toISOString().slice(0, 10),
      image: $('news-image').value.trim(),
      excerpt,
      body: $('news-body').value.trim(),
      pinned: $('news-pinned').checked,
      hidden: false
    };

    const next = structuredClone(currentNewsItems);
    if (entry.pinned) next.forEach(n => { n.pinned = false; });

    const existingIdx = editId ? next.findIndex(n => n.id === editId) : -1;
    if (existingIdx >= 0) {
      entry.hidden = Boolean(next[existingIdx].hidden);
      next[existingIdx] = entry;
    } else {
      next.unshift(entry);
    }

    const ok = await saveNewsListToSupabase(next, existingIdx >= 0 ? 'Изменения сохранены!' : 'Новость опубликована на главной!');
    btn.disabled = false;
    if (ok) resetNewsForm();
  });

  renderHomeNews();
}

/* ---------------- Floating Tech Support Chat Widget & Admin Inbox ---------------- */
let supportClient = null;
let supportTicket = null;
let supportPollTimer = null;
let adminSupportTickets = [];
let adminSupportFilter = 'open';
let adminActiveTicketId = null;

function getOrCreateSupportToken() {
  let tok = localStorage.getItem('metro-mine-support-token') || '';
  if (tok.length < 16) {
    tok = (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`);
    localStorage.setItem('metro-mine-support-token', tok);
  }
  return tok;
}

function getSupportClient() {
  if (!supportClient) {
    const tok = getOrCreateSupportToken();
    supportClient = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { 'x-support-token': tok } }
    });
  }
  return supportClient;
}

function formatShortTime(iso) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  } catch { return ''; }
}

function renderChatMessages(container, msgs, viewerIsAdmin = false) {
  if (!container) return;
  container.innerHTML = '';
  if (!msgs || !msgs.length) {
    container.innerHTML = '<div style="color:var(--text-muted);font-size:13px;text-align:center;margin:auto">Сообщений пока нет</div>';
    return;
  }
  for (const m of msgs) {
    const isMine = viewerIsAdmin ? (m.sender === 'admin') : (m.sender === 'user');
    const div = document.createElement('div');
    div.className = 'sup-msg ' + (isMine ? 'from-user' : 'from-admin');
    div.innerHTML = `
      <span>${escapeHtml(m.body)}</span>
      <span class="sup-msg-meta">${escapeHtml(m.author_name)} · ${escapeHtml(formatShortTime(m.created_at))}</span>
    `;
    container.appendChild(div);
  }
  container.scrollTop = container.scrollHeight;
}

let userSupportTickets = [];
let supportViewMode = 'chat'; // 'chat' | 'history' | 'new'

function renderUserSupportHistory() {
  const list = $('support-history-list');
  if (!list) return;
  if (!userSupportTickets.length) {
    list.innerHTML = '<div style="color:var(--text-muted);font-size:13px;text-align:center;margin:auto">Обращений пока нет</div>';
    return;
  }
  list.innerHTML = '';
  for (const t of userSupportTickets) {
    const isClosed = t.status === 'closed';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'support-history-item' + (isClosed ? ' is-closed' : '');
    btn.innerHTML = `
      <div class="support-history-top">
        <strong>#${String(t.id).slice(0, 6)} · ${escapeHtml(t.player_nick)}</strong>
        <span class="badge-status badge-${isClosed ? 'rejected' : 'approved'}">${isClosed ? 'Закрыто' : 'Открыто'}</span>
      </div>
      <span class="support-history-preview">${escapeHtml(t.last_message_preview || 'Без текста')}</span>
      <span style="font-size:11px;color:var(--text-muted)">${escapeHtml(formatDateTimeRu(t.updated_at || t.created_at))}${t.unread_user > 0 ? ` · Новых ответов: ${t.unread_user}` : ''}</span>
    `;
    btn.addEventListener('click', async () => {
      supportTicket = t;
      supportViewMode = 'chat';
      await refreshUserSupportChat(true);
    });
    list.appendChild(btn);
  }
}

function showSupportView(mode) {
  supportViewMode = mode;
  $('support-nick-gate')?.classList.toggle('hidden', mode !== 'new');
  $('support-history-view')?.classList.toggle('hidden', mode !== 'history');
  $('support-chat-view')?.classList.toggle('hidden', mode !== 'chat');
  $('support-list-btn')?.classList.toggle('hidden', !userSupportTickets.length || mode === 'history');
  $('support-new-chat-btn')?.classList.toggle('hidden', mode === 'new');
  const sub = $('support-popup-sub');
  if (sub) {
    if (mode === 'history') sub.textContent = `История обращений (${userSupportTickets.length})`;
    else if (mode === 'new') sub.textContent = 'Новое обращение в поддержку';
    else if (supportTicket) sub.textContent = supportTicket.status === 'closed' ? 'Обращение закрыто' : 'Открытое обращение';
    else sub.textContent = 'Ответит администратор сервера';
  }
}

async function refreshUserSupportChat(markRead = false) {
  const sc = getSupportClient();
  const tok = getOrCreateSupportToken();
  const { data: tickets } = await sc
    .from('support_tickets')
    .select('*')
    .eq('client_token', tok)
    .order('updated_at', { ascending: false })
    .limit(30);

  userSupportTickets = tickets || [];
  const totalUnread = userSupportTickets.reduce((acc, t) => acc + (t.unread_user || 0), 0);
  const badge = $('support-fab-badge');
  const popupOpen = !$('support-popup')?.classList.contains('hidden');

  if (!userSupportTickets.length) {
    supportTicket = null;
    if (badge) badge.classList.add('hidden');
    showSupportView('new');
    return;
  }

  // Keep selected ticket fresh, or pick the latest one
  if (supportTicket) {
    supportTicket = userSupportTickets.find(t => t.id === supportTicket.id) || userSupportTickets[0];
  } else {
    supportTicket = userSupportTickets[0];
  }

  renderUserSupportHistory();

  if (supportViewMode === 'history' || supportViewMode === 'new') {
    showSupportView(supportViewMode);
    if (badge) {
      badge.textContent = String(totalUnread);
      badge.classList.toggle('hidden', !totalUnread || popupOpen);
    }
    return;
  }

  showSupportView('chat');
  const isClosed = supportTicket.status === 'closed';
  $('support-closed-banner')?.classList.toggle('hidden', !isClosed);
  $('support-send-form')?.classList.toggle('hidden', isClosed);

  if (markRead && popupOpen && supportTicket.unread_user > 0 && !isClosed) {
    await sc.from('support_tickets').update({ unread_user: 0 }).eq('id', supportTicket.id);
    supportTicket.unread_user = 0;
  }
  const freshUnread = userSupportTickets.reduce((acc, t) => acc + (t.unread_user || 0), 0);
  if (badge) {
    badge.textContent = String(freshUnread);
    badge.classList.toggle('hidden', !freshUnread || popupOpen);
  }

  const { data: msgs } = await sc
    .from('support_messages')
    .select('*')
    .eq('ticket_id', supportTicket.id)
    .order('id', { ascending: true });
  renderChatMessages($('support-chat-messages'), msgs || [], false);
}

function initSupportWidget() {
  const popup = $('support-popup');
  const fab = $('support-fab');
  if (!popup || !fab) return;

  const setOpen = async (open) => {
    popup.classList.toggle('hidden', !open);
    if (open) {
      await refreshUserSupportChat(true);
      if (!supportPollTimer) {
        supportPollTimer = setInterval(() => {
          if (!popup.classList.contains('hidden')) refreshUserSupportChat(true);
        }, 8000);
      }
    }
  };

  fab.addEventListener('click', () => setOpen(popup.classList.contains('hidden')));
  $('support-close-btn')?.addEventListener('click', () => setOpen(false));

  const startNewSupportChat = () => {
    const prevNick = supportTicket?.player_nick || userSupportTickets[0]?.player_nick || $('support-nick-input')?.value || '';
    if ($('support-nick-input') && prevNick) $('support-nick-input').value = prevNick;
    if ($('support-first-msg')) $('support-first-msg').value = '';
    showSupportView('new');
    $('support-first-msg')?.focus();
  };

  $('support-list-btn')?.addEventListener('click', () => {
    renderUserSupportHistory();
    showSupportView('history');
  });
  $('support-new-chat-btn')?.addEventListener('click', startNewSupportChat);
  $('support-closed-new-btn')?.addEventListener('click', startNewSupportChat);
  $('support-history-new-btn')?.addEventListener('click', startNewSupportChat);

  $('support-start-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nick = $('support-nick-input').value.trim();
    const body = $('support-first-msg').value.trim();
    const errEl = $('support-start-err');
    errEl.classList.add('hidden');
    if (!nick || !body) return;

    const btn = $('support-start-btn');
    btn.disabled = true;
    const sc = getSupportClient();
    const tok = getOrCreateSupportToken();
    const { data: created, error: tErr } = await sc
      .from('support_tickets')
      .insert({
        client_token: tok,
        player_nick: nick,
        status: 'open',
        unread_admin: 1,
        last_message_preview: body.slice(0, 120)
      })
      .select()
      .single();

    if (tErr || !created) {
      btn.disabled = false;
      errEl.textContent = `Ошибка: ${tErr?.message || 'не удалось создать чат'}`;
      errEl.className = 'form-feedback err';
      return;
    }

    await sc.from('support_messages').insert({
      ticket_id: created.id,
      sender: 'user',
      author_name: nick,
      body
    });
    btn.disabled = false;
    $('support-first-msg').value = '';
    supportTicket = created;
    supportViewMode = 'chat';
    await refreshUserSupportChat(true);
  });

  $('support-send-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!supportTicket || supportTicket.status === 'closed') return;
    const inp = $('support-msg-input');
    const body = sanitizeText(inp.value, 500);
    if (!body) return;
    inp.value = '';
    const sc = getSupportClient();
    const { error: msgErr } = await sc.from('support_messages').insert({
      ticket_id: supportTicket.id,
      sender: 'user',
      author_name: supportTicket.player_nick,
      body
    });
    if (msgErr) {
      await refreshUserSupportChat(true);
      return;
    }
    await sc.from('support_tickets').update({
      unread_admin: (supportTicket.unread_admin || 0) + 1,
      last_message_preview: body.slice(0, 120),
      updated_at: new Date().toISOString()
    }).eq('id', supportTicket.id);
    await refreshUserSupportChat(true);
  });

  // Check for existing ticket / unread admin replies quietly on load
  if (localStorage.getItem('metro-mine-support-token')) {
    refreshUserSupportChat(false);
    setInterval(() => refreshUserSupportChat(false), 30000);
  }
}

async function loadAdminSupportTickets() {
  if (currentUserRole !== 'admin') return;
  const { data } = await supabase
    .from('support_tickets')
    .select('*')
    .order('updated_at', { ascending: false })
    .limit(60);
  adminSupportTickets = data || [];

  const unreadTotal = adminSupportTickets.reduce((acc, t) => acc + (t.status === 'open' ? (t.unread_admin || 0) : 0), 0);
  const openCnt = adminSupportTickets.filter(t => t.status === 'open').length;
  const badge = $('admin-tab-support-count');
  if (badge) {
    badge.textContent = String(unreadTotal || openCnt);
    badge.classList.toggle('alert', unreadTotal > 0);
  }
  renderAdminSupportTickets();
}

function renderAdminSupportTickets() {
  const box = $('admin-support-tickets');
  if (!box) return;
  const list = adminSupportTickets.filter(t => adminSupportFilter === 'all' || t.status === adminSupportFilter);
  if (!list.length) {
    box.innerHTML = '<div style="color:var(--text-muted);font-size:13px;padding:12px">Обращений по этому фильтру нет.</div>';
    return;
  }
  box.innerHTML = '';
  for (const t of list) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sup-ticket-item' + (t.id === adminActiveTicketId ? ' active' : '');
    btn.innerHTML = `
      <div class="sup-ticket-top">
        <strong>${escapeHtml(t.player_nick)}</strong>
        ${t.unread_admin > 0 ? `<span class="admin-badge alert">${t.unread_admin}</span>` : `<span class="badge-status badge-${t.status === 'open' ? 'pending' : 'approved'}">${t.status === 'open' ? 'Открыт' : 'Закрыт'}</span>`}
      </div>
      <span class="sup-ticket-preview">${escapeHtml(t.last_message_preview || 'Без текста')}</span>
    `;
    btn.addEventListener('click', () => openAdminSupportThread(t));
    box.appendChild(btn);
  }
}

async function openAdminSupportThread(ticket) {
  adminActiveTicketId = ticket.id;
  $('admin-support-empty')?.classList.add('hidden');
  $('admin-support-thread')?.classList.remove('hidden');
  $('admin-sup-nick').textContent = ticket.player_nick;
  const stBadge = $('admin-sup-status-badge');
  stBadge.textContent = ticket.status === 'open' ? 'Открыт' : 'Закрыт';
  stBadge.className = `badge-status badge-${ticket.status === 'open' ? 'pending' : 'approved'}`;
  $('admin-sup-toggle-status').textContent = ticket.status === 'open' ? 'Закрыть' : 'Открыть снова';

  if (ticket.unread_admin > 0) {
    await supabase.from('support_tickets').update({ unread_admin: 0 }).eq('id', ticket.id);
    ticket.unread_admin = 0;
  }
  renderAdminSupportTickets();

  const { data: msgs } = await supabase
    .from('support_messages')
    .select('*')
    .eq('ticket_id', ticket.id)
    .order('id', { ascending: true });
  renderChatMessages($('admin-sup-messages'), msgs || [], true);
}

function initAdminSupportHandlers() {
  document.querySelectorAll('[data-sup-filter]').forEach(btn => {
    btn.addEventListener('click', () => {
      adminSupportFilter = btn.dataset.supFilter;
      document.querySelectorAll('[data-sup-filter]').forEach(b => b.classList.toggle('active', b === btn));
      renderAdminSupportTickets();
    });
  });

  $('admin-sup-reply-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const ticket = adminSupportTickets.find(t => t.id === adminActiveTicketId);
    if (!ticket) return;
    const inp = $('admin-sup-reply-input');
    const body = sanitizeText(inp.value, 500);
    if (!body) return;
    inp.value = '';
    await supabase.from('support_messages').insert({
      ticket_id: ticket.id,
      sender: 'admin',
      author_name: 'Поддержка Metro Mine',
      body
    });
    await supabase.from('support_tickets').update({
      unread_user: (ticket.unread_user || 0) + 1,
      unread_admin: 0,
      last_message_preview: `Ответ: ${body.slice(0, 110)}`,
      updated_at: new Date().toISOString()
    }).eq('id', ticket.id);
    await loadAdminSupportTickets();
    const updated = adminSupportTickets.find(t => t.id === ticket.id);
    if (updated) await openAdminSupportThread(updated);
  });

  $('admin-sup-toggle-status')?.addEventListener('click', async () => {
    const ticket = adminSupportTickets.find(t => t.id === adminActiveTicketId);
    if (!ticket) return;
    const nextStatus = ticket.status === 'open' ? 'closed' : 'open';
    await supabase.from('support_tickets').update({ status: nextStatus }).eq('id', ticket.id);
    await loadAdminSupportTickets();
    const updated = adminSupportTickets.find(t => t.id === ticket.id);
    if (updated) await openAdminSupportThread(updated);
  });

  $('admin-sup-delete')?.addEventListener('click', async () => {
    if (!adminActiveTicketId) return;
    await supabase.from('support_tickets').delete().eq('id', adminActiveTicketId);
    adminActiveTicketId = null;
    $('admin-support-thread')?.classList.add('hidden');
    $('admin-support-empty')?.classList.remove('hidden');
    await loadAdminSupportTickets();
  });
}

/* ---------------- Interactive 2D Construction Planner (Admin & Builder) ---------------- */
let buildPlansCache = [];
let activeBuildFilter = 'all';
let selectedBuildPlan = null;

async function loadBuildPlans() {
  if (currentUserRole !== 'admin' && currentUserRole !== 'builder') return;
  const { data } = await supabase
    .from('build_plans')
    .select('*')
    .order('updated_at', { ascending: false });
  buildPlansCache = data || [];
  const openCnt = buildPlansCache.filter(p => p.status !== 'done').length;
  const badge = $('admin-tab-builds-count');
  if (badge) badge.textContent = String(openCnt);
  renderBuildPlansUI();
}

function renderBuildPlansUI() {
  const filtered = buildPlansCache.filter(p => activeBuildFilter === 'all' || p.status === activeBuildFilter);
  builderMap?.setPlans(filtered);

  const list = $('builds-list');
  if (!list) return;
  if (!filtered.length) {
    list.innerHTML = '<div style="color:var(--text-muted);font-size:13px;padding:10px 0">Объектов по этому фильтру пока нет.</div>';
    return;
  }
  list.innerHTML = '';
  for (const p of filtered) {
    const k = BUILD_KINDS[p.kind] || BUILD_KINDS.house;
    const st = BUILD_STATUSES[p.status] || BUILD_STATUSES.planned;
    const bw = Math.max(1, Math.abs(p.x2 - p.x1));
    const bd = Math.max(1, Math.abs(p.z2 - p.z1));
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'build-list-row' + (selectedBuildPlan?.id === p.id ? ' active' : '');
    btn.innerHTML = `
      <div class="build-list-info">
        <strong>${escapeHtml(p.title)}</strong>
        <span>${escapeHtml(k.label)} · ${bw}×${bd} бл. · (${p.x1}, ${p.z1})${p.assigned_to ? ` · ${escapeHtml(p.assigned_to)}` : ''}</span>
      </div>
      <span class="news-cat-pill" style="border-color:${st.color};color:${st.color}">${escapeHtml(st.label)}</span>
    `;
    btn.addEventListener('click', () => {
      builderMap?.focusPlan(p);
      openBuildDetail(p);
    });
    list.appendChild(btn);
  }
}

function openBuildDetail(plan) {
  selectedBuildPlan = plan;
  const card = $('build-detail-card');
  if (!card || !plan) return;
  card.classList.remove('hidden');

  const k = BUILD_KINDS[plan.kind] || BUILD_KINDS.house;
  const kindLabel = (plan.kind === 'other' && plan.custom_kind) ? `Другое: ${plan.custom_kind}` : k.label;
  const st = BUILD_STATUSES[plan.status] || BUILD_STATUSES.planned;
  const bw = Math.max(1, Math.abs(plan.x2 - plan.x1));
  const bd = Math.max(1, Math.abs(plan.z2 - plan.z1));
  const cx = Math.round((plan.x1 + plan.x2) / 2);
  const cz = Math.round((plan.z1 + plan.z2) / 2);

  $('bd-title').textContent = plan.title;
  $('bd-meta').innerHTML = `
    <span class="news-cat-pill" style="border-color:${k.color};color:${k.color}">${escapeHtml(kindLabel)}</span>
    ${plan.is_underground ? `<span class="news-cat-pill" style="border-color:#E42313;color:#E42313">Метро / Подземный (Y=${plan.depth_y ?? 42})</span>` : ''}
    <span class="news-cat-pill" style="border-color:${st.color};color:${st.color}">${escapeHtml(st.label)}</span>
  `;
  const layerSwitch = $('bd-layer-switch');
  if (layerSwitch) layerSwitch.classList.toggle('hidden', !plan.is_underground);
  const surfTxt = (plan.is_underground && plan.surface_x1 != null)
    ? `Сверху: (${plan.surface_x1}, ${plan.surface_z1})..(${plan.surface_x2}, ${plan.surface_z2}) · `
    : '';
  $('bd-coords').textContent = `${surfTxt}X: ${plan.x1}..${plan.x2}, Z: ${plan.z1}..${plan.z2} (${bw}×${bd} бл.) · /tp ${cx} ${plan.is_underground ? (plan.depth_y ?? 42) : '~'} ${cz}`;
  $('bd-desc').textContent = plan.description || 'Описание не указано.';
  $('bd-assignee').textContent = plan.assigned_to ? `Исполнитель: ${plan.assigned_to}` : 'Свободная задача — никто ещё не взял';

  const proofWrap = $('bd-proof-preview');
  if (plan.proof_image) {
    $('bd-proof-img').src = plan.proof_image;
    $('bd-proof-note-text').textContent = plan.proof_note || '';
    proofWrap.classList.remove('hidden');
  } else {
    proofWrap.classList.add('hidden');
  }

  const isAdmin = currentUserRole === 'admin';
  const isBuilder = currentUserRole === 'builder';
  const canSubmitProof = (isBuilder || isAdmin) && plan.status === 'in_progress';
  $('bd-builder-submit-box').classList.toggle('hidden', !canSubmitProof);
  $('bd-status-msg').classList.add('hidden');

  const actions = $('bd-actions');
  actions.innerHTML = '';

  if ((isBuilder || isAdmin) && plan.status === 'planned') {
    const claimBtn = document.createElement('button');
    claimBtn.type = 'button';
    claimBtn.className = 'btn btn-sm btn-primary';
    claimBtn.textContent = 'Взять в работу';
    claimBtn.addEventListener('click', async () => {
      await supabase.from('build_plans').update({
        status: 'in_progress',
        assigned_to: currentUserEmail.split('@')[0],
        assigned_uid: currentUserId || null,
        updated_at: new Date().toISOString()
      }).eq('id', plan.id);
      await loadBuildPlans();
      const updated = buildPlansCache.find(x => x.id === plan.id);
      if (updated) openBuildDetail(updated);
    });
    actions.appendChild(claimBtn);
  }

  if (isAdmin && plan.status !== 'done') {
    const doneBtn = document.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'btn btn-sm btn-primary';
    doneBtn.textContent = 'Принять (Построено)';
    doneBtn.addEventListener('click', async () => {
      await supabase.from('build_plans').update({
        status: 'done',
        updated_at: new Date().toISOString()
      }).eq('id', plan.id);
      await loadBuildPlans();
      const updated = buildPlansCache.find(x => x.id === plan.id);
      if (updated) openBuildDetail(updated);
    });
    actions.appendChild(doneBtn);
  }

  if (isAdmin && (plan.status === 'review' || plan.status === 'done')) {
    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'btn btn-sm btn-secondary';
    backBtn.textContent = 'Вернуть в работу';
    backBtn.addEventListener('click', async () => {
      await supabase.from('build_plans').update({
        status: 'in_progress',
        updated_at: new Date().toISOString()
      }).eq('id', plan.id);
      await loadBuildPlans();
      const updated = buildPlansCache.find(x => x.id === plan.id);
      if (updated) openBuildDetail(updated);
    });
    actions.appendChild(backBtn);
  }

  if (isAdmin) {
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-sm btn-ghost';
    delBtn.textContent = 'Удалить';
    delBtn.addEventListener('click', async () => {
      await supabase.from('build_plans').delete().eq('id', plan.id);
      selectedBuildPlan = null;
      $('build-detail-card').classList.add('hidden');
      await loadBuildPlans();
    });
    actions.appendChild(delBtn);
  }

  renderBuildPlansUI();
}

function initBuildsPlanner() {
  const canvas = $('builds-canvas');
  const vp = $('builds-viewport');
  if (!canvas || !vp) return;

  let bpScope = 'surface';
  let bpDrawTarget = 'main';

  const setBuildLayer = (layer) => {
    builderMap.setLayer(layer);
    $('builds-layer-surface')?.classList.toggle('active', layer === 'surface');
    $('builds-layer-underground')?.classList.toggle('active', layer === 'underground');
    $('builds-layer-surface')?.setAttribute('aria-pressed', String(layer === 'surface'));
    $('builds-layer-underground')?.setAttribute('aria-pressed', String(layer === 'underground'));
  };

  builderMap = new BuilderMapRenderer(canvas, vp, {
    onCursorMove: (x, z) => {
      if ($('builds-cursor')) $('builds-cursor').textContent = `X: ${x}, Z: ${z}`;
    },
    onSelectPlan: (plan) => {
      if (plan.is_underground) setBuildLayer('surface');
      openBuildDetail(plan);
    },
    onDrawRect: (r) => {
      if (bpScope === 'metro' && bpDrawTarget === 'surface_entrance') {
        $('bp-sx1').value = String(r.x1);
        $('bp-sz1').value = String(r.z1);
        $('bp-sx2').value = String(r.x2);
        $('bp-sz2').value = String(r.z2);
      } else {
        $('bp-x1').value = String(r.x1);
        $('bp-z1').value = String(r.z1);
        $('bp-x2').value = String(r.x2);
        $('bp-z2').value = String(r.z2);
      }
      $('bp-title')?.focus();
    }
  });
  builderMap.setMetroData(currentMetroData);
  builderMap.setSquaremapUrl(getMapUrls().sq);
  if (chunksRenderer?.chunks?.length) builderMap.setChunks(chunksRenderer.chunks);

  $('builds-layer-surface')?.addEventListener('click', () => setBuildLayer('surface'));
  $('builds-layer-underground')?.addEventListener('click', () => setBuildLayer('underground'));
  $('bd-view-surface-btn')?.addEventListener('click', () => {
    if (!selectedBuildPlan) return;
    setBuildLayer('surface');
    builderMap.focusPlan(selectedBuildPlan, 'surface');
  });
  $('bd-view-underground-btn')?.addEventListener('click', () => {
    if (!selectedBuildPlan) return;
    setBuildLayer('underground');
    builderMap.focusPlan(selectedBuildPlan, 'underground');
  });

  const setBpScope = (scope) => {
    bpScope = scope === 'metro' ? 'metro' : 'surface';
    $('bp-scope-surface')?.classList.toggle('active', bpScope === 'surface');
    $('bp-scope-metro')?.classList.toggle('active', bpScope === 'metro');
    $('bp-underground-box')?.classList.toggle('hidden', bpScope !== 'metro');
    if (bpScope === 'metro' && $('bp-kind')?.value === 'house') $('bp-kind').value = 'station';
    setBuildLayer('surface');
  };
  $('bp-scope-surface')?.addEventListener('click', () => setBpScope('surface'));
  $('bp-scope-metro')?.addEventListener('click', () => setBpScope('metro'));
  $('bp-kind')?.addEventListener('change', (e) => {
    $('bp-custom-kind-wrap')?.classList.toggle('hidden', e.target.value !== 'other');
  });
  $('bp-draw-surface-btn')?.addEventListener('click', () => {
    bpDrawTarget = 'surface_entrance';
    setBuildLayer('surface');
    setMapMode('draw');
  });
  $('bp-draw-ug-btn')?.addEventListener('click', () => {
    bpDrawTarget = 'main';
    setBuildLayer('underground');
    setMapMode('draw');
  });

  const setMapMode = (m) => {
    builderMap.setMode(m);
    $('builds-mode-pan')?.classList.toggle('active', m === 'pan');
    $('builds-mode-draw')?.classList.toggle('active', m === 'draw');
  };
  $('builds-mode-pan')?.addEventListener('click', () => setMapMode('pan'));
  $('builds-mode-draw')?.addEventListener('click', () => setMapMode('draw'));
  $('builds-zoom-in')?.addEventListener('click', () => builderMap.zoomBy(1.3));
  $('builds-zoom-out')?.addEventListener('click', () => builderMap.zoomBy(0.76));
  $('builds-zoom-reset')?.addEventListener('click', () => builderMap.resetView());

  document.querySelectorAll('[data-build-filter]').forEach(btn => {
    btn.addEventListener('click', () => {
      activeBuildFilter = btn.dataset.buildFilter;
      document.querySelectorAll('[data-build-filter]').forEach(b => b.classList.toggle('active', b === btn));
      renderBuildPlansUI();
    });
  });

  $('bd-close')?.addEventListener('click', () => {
    selectedBuildPlan = null;
    builderMap.selectPlan(null);
    $('build-detail-card')?.classList.add('hidden');
    renderBuildPlansUI();
  });

  // Builder: upload proof screenshot & submit for review
  const proofFile = $('bd-proof-file');
  $('bd-upload-proof-btn')?.addEventListener('click', () => proofFile?.click());
  proofFile?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file || !selectedBuildPlan) return;
    const msg = $('bd-status-msg');
    msg.className = 'form-feedback';
    msg.textContent = 'Загрузка скриншота…';
    try {
      const { blob, ext, contentType } = await compressImageToWebp(file);
      const path = `builds/${selectedBuildPlan.id}-${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from('gallery')
        .upload(path, blob, { contentType, cacheControl: '31536000', upsert: false });
      if (upErr) throw upErr;
      const { data: pub } = supabase.storage.from('gallery').getPublicUrl(path);
      const note = $('bd-proof-note-input')?.value.trim() || '';
      const { error: dbErr } = await supabase.from('build_plans').update({
        status: 'review',
        proof_image: pub.publicUrl,
        proof_note: note,
        updated_at: new Date().toISOString()
      }).eq('id', selectedBuildPlan.id);
      if (dbErr) throw dbErr;
      msg.className = 'form-feedback ok';
      msg.textContent = 'Скриншот загружен, объект отправлен на проверку!';
      $('bd-proof-note-input').value = '';
      await loadBuildPlans();
      const updated = buildPlansCache.find(x => x.id === selectedBuildPlan.id);
      if (updated) openBuildDetail(updated);
    } catch (err) {
      msg.className = 'form-feedback err';
      msg.textContent = `Ошибка: ${err.message || err}`;
    } finally {
      proofFile.value = '';
    }
  });

  $('bd-release-btn')?.addEventListener('click', async () => {
    if (!selectedBuildPlan) return;
    await supabase.from('build_plans').update({
      status: 'planned',
      assigned_to: '',
      assigned_uid: null,
      updated_at: new Date().toISOString()
    }).eq('id', selectedBuildPlan.id);
    await loadBuildPlans();
    const updated = buildPlansCache.find(x => x.id === selectedBuildPlan.id);
    if (updated) openBuildDetail(updated);
  });

  // Admin: create new build plan
  $('build-create-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = $('bp-title').value.trim();
    const kind = $('bp-kind').value || 'house';
    const custom_kind = kind === 'other' ? ($('bp-custom-kind')?.value.trim() || null) : null;
    const is_underground = bpScope === 'metro';
    const x1 = parseInt($('bp-x1').value, 10) || 0;
    const z1 = parseInt($('bp-z1').value, 10) || 0;
    const x2 = parseInt($('bp-x2').value, 10) || (x1 + 20);
    const z2 = parseInt($('bp-z2').value, 10) || (z1 + 20);
    const sx1Raw = parseInt($('bp-sx1')?.value, 10);
    const sz1Raw = parseInt($('bp-sz1')?.value, 10);
    const sx2Raw = parseInt($('bp-sx2')?.value, 10);
    const sz2Raw = parseInt($('bp-sz2')?.value, 10);
    const depth_y = is_underground ? (parseInt($('bp-depth-y')?.value, 10) || 42) : null;
    const description = $('bp-desc').value.trim();
    const color = (BUILD_KINDS[kind] || BUILD_KINDS.house).color;
    const stEl = $('bp-form-status');
    stEl.classList.add('hidden');

    const { error } = await supabase.from('build_plans').insert({
      title, kind, custom_kind, is_underground,
      surface_x1: is_underground && Number.isFinite(sx1Raw) ? Math.min(sx1Raw, Number.isFinite(sx2Raw) ? sx2Raw : sx1Raw + 16) : null,
      surface_z1: is_underground && Number.isFinite(sz1Raw) ? Math.min(sz1Raw, Number.isFinite(sz2Raw) ? sz2Raw : sz1Raw + 16) : null,
      surface_x2: is_underground && Number.isFinite(sx1Raw) ? Math.max(sx1Raw, Number.isFinite(sx2Raw) ? sx2Raw : sx1Raw + 16) : null,
      surface_z2: is_underground && Number.isFinite(sz1Raw) ? Math.max(sz1Raw, Number.isFinite(sz2Raw) ? sz2Raw : sz1Raw + 16) : null,
      depth_y,
      description,
      x1: Math.min(x1, x2), z1: Math.min(z1, z2),
      x2: Math.max(x1, x2), z2: Math.max(z1, z2),
      color, status: 'planned', created_by: currentUserEmail
    });
    if (error) {
      stEl.className = 'form-feedback err';
      stEl.textContent = `Ошибка: ${error.message}`;
      return;
    }
    stEl.className = 'form-feedback ok';
    stEl.textContent = is_underground
      ? `Подземный объект «${title}» добавлен на план метро!`
      : `Объект «${title}» добавлен на карту!`;
    $('bp-title').value = '';
    $('bp-desc').value = '';
    if ($('bp-custom-kind')) $('bp-custom-kind').value = '';
    builderMap.setDraftRect(null);
    setMapMode('pan');
    await loadBuildPlans();
  });
}

/* ---------------- Bootstrap ---------------- */
/* ============================================================================
   METRO HISTORY TIMELINE & ADMIN HISTORY CMS
   ============================================================================ */
const DEFAULT_HISTORY = [
  {
    id: 'hist-seed-1',
    date: '2026-06-01',
    era: 'Начало проекта',
    line: '1',
    title: 'Запуск 1-й Красной линии и первых станций',
    stations: ['Коммуна', 'Центральная', 'Высотово'],
    image: 'gallery/01-depot-vysotovo.webp',
    body: 'Первые тоннели и запуск регулярного движения на сервере Metro Mine. Здесь позже можно подробно расписать, с чего всё начиналось.'
  },
  {
    id: 'hist-seed-2',
    date: '2026-10-15',
    era: 'Расширение сети',
    line: '2',
    title: 'Открытие Зелёной и Синей линий, первые пересадочные узлы',
    stations: ['Вишнёвая', 'Горный-Сити', 'Островная'],
    image: 'gallery/03-vishnevaya.webp',
    body: 'Сеть метро выросла до нескольких направлений с пересадками в центре города и новыми типами подвижного состава.'
  },
  {
    id: 'hist-seed-3',
    date: '2026-12-29',
    era: 'Декабрь 2026',
    line: '4',
    title: 'Открытие 4-й Оранжевой линии и депо ТЧ-5 «Сталинское»',
    stations: ['Сталинская', 'Гвардейская', 'Речная', 'ТЧ-5 «Сталинское»'],
    image: 'gallery/04-station-hall.webp',
    body: 'Запущен первый участок Оранжевой линии с пересадками на 2-ю и 3-ю линии, а также 4-вагонными составами 81-740.4 «Русич».'
  }
];

let currentHistoryItems = structuredClone(DEFAULT_HISTORY);
let activeHistoryFilter = 'all';

function showHistoryFormStatus(msg, kind = '') {
  const el = $('hist-form-status');
  if (!el) return;
  if (!msg) { el.classList.add('hidden'); return; }
  el.textContent = msg;
  el.className = `form-feedback ${kind}`;
  el.classList.remove('hidden');
}

function resetHistoryForm() {
  if ($('hist-edit-id')) $('hist-edit-id').value = '';
  if ($('hist-form-heading')) $('hist-form-heading').textContent = 'Новый этап истории';
  if ($('hist-submit-btn')) $('hist-submit-btn').textContent = 'Добавить этап';
  $('hist-cancel-edit-btn')?.classList.add('hidden');
  if ($('hist-date')) $('hist-date').value = new Date().toISOString().slice(0, 10);
  if ($('hist-era')) $('hist-era').value = '';
  if ($('hist-line')) $('hist-line').value = '';
  if ($('hist-title')) $('hist-title').value = '';
  if ($('hist-stations')) $('hist-stations').value = '';
  if ($('hist-image')) $('hist-image').value = '';
  if ($('hist-body')) $('hist-body').value = '';
}

function fillHistoryFormForEdit(item) {
  $('hist-edit-id').value = item.id || '';
  $('hist-form-heading').textContent = 'Редактирование этапа';
  $('hist-submit-btn').textContent = 'Сохранить изменения';
  $('hist-cancel-edit-btn')?.classList.remove('hidden');
  $('hist-date').value = item.date || new Date().toISOString().slice(0, 10);
  $('hist-era').value = item.era || '';
  $('hist-line').value = item.line || '';
  $('hist-title').value = item.title || '';
  $('hist-stations').value = Array.isArray(item.stations) ? item.stations.join(', ') : (item.stations || '');
  $('hist-image').value = item.image || '';
  $('hist-body').value = item.body || '';
  showHistoryFormStatus('');
  $('admin-history-form')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function renderHistoryPage() {
  const box = $('history-timeline');
  const empty = $('history-empty');
  const countEl = $('history-count-badge');
  if (!box) return;

  const sorted = [...currentHistoryItems]
    .filter(it => activeHistoryFilter === 'all' || String(it.line || '') === activeHistoryFilter)
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));

  if (countEl) countEl.textContent = quantity(sorted.length, 'этап', 'этапа', 'этапов');
  if (!sorted.length) {
    box.innerHTML = '';
    empty?.classList.remove('hidden');
    return;
  }
  empty?.classList.add('hidden');

  box.innerHTML = sorted.map(item => {
    const dotColor = NEWS_LINE_COLORS[item.line] || '#E42313';
    const stations = Array.isArray(item.stations)
      ? item.stations.filter(Boolean)
      : String(item.stations || '').split(',').map(s => s.trim()).filter(Boolean);
    const hasImg = Boolean(item.image);
    return `
      <article class="history-item ${hasImg ? '' : 'no-image'}">
        <span class="history-dot" style="background:${escapeHtml(dotColor)}"></span>
        <div class="history-item-content">
          <div class="history-item-meta">
            ${item.era ? `<span class="history-era-pill">${escapeHtml(item.era)}</span>` : ''}
            ${item.line ? `<span class="line-swatch" style="background:${escapeHtml(dotColor)}">${escapeHtml(item.line)}</span>` : ''}
            <time>${escapeHtml(formatNewsDate(item.date))}</time>
          </div>
          <h2>${escapeHtml(item.title)}</h2>
          ${item.body ? `<p class="history-item-body">${escapeHtml(item.body)}</p>` : ''}
          ${stations.length ? `
            <div class="history-stations-row">
              ${stations.map(s => `<span class="history-station-chip">${escapeHtml(s)}</span>`).join('')}
            </div>` : ''}
        </div>
        ${hasImg ? `
          <div class="history-item-media">
            <img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.title)}" loading="lazy" />
          </div>` : ''}
      </article>
    `;
  }).join('');
}

async function saveHistoryToSupabase(nextItems, okMsg) {
  const { error } = await supabase.from('server_state').upsert({
    key: 'history',
    payload: { items: nextItems },
    updated_at: new Date().toISOString()
  });
  if (error) {
    showHistoryFormStatus(`Ошибка сохранения: ${error.message}`, 'err');
    return false;
  }
  currentHistoryItems = nextItems;
  renderHistoryPage();
  renderAdminHistory();
  showHistoryFormStatus(okMsg, 'ok');
  return true;
}

function renderAdminHistory() {
  const box = $('admin-history-list');
  if (!box) return;
  if (!currentHistoryItems.length) {
    box.innerHTML = '<div style="color:var(--text-muted);font-size:13.5px;padding:14px;text-align:center">Этапов пока нет — добавь первый этап слева.</div>';
    return;
  }
  const sorted = [...currentHistoryItems].sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
  box.innerHTML = '';
  sorted.forEach(item => {
    const row = document.createElement('div');
    row.className = 'admin-news-row';
    const dotColor = NEWS_LINE_COLORS[item.line] || '#E42313';
    row.innerHTML = `
      ${item.image
        ? `<img class="admin-news-thumb" src="${escapeHtml(item.image)}" alt="" loading="lazy" />`
        : `<div class="admin-news-thumb">${icon('history')}</div>`}
      <div class="admin-news-info">
        <span class="admin-news-title">${escapeHtml(item.title)}</span>
        <span class="admin-news-sub">
          ${item.line ? `<span class="line-swatch" style="background:${escapeHtml(dotColor)}">${escapeHtml(item.line)}</span>` : ''}
          <span>${escapeHtml(item.era || formatNewsDate(item.date))}</span>
        </span>
      </div>
      <div class="admin-news-actions">
        <button type="button" class="icon-action-btn" data-act="edit" title="Редактировать" aria-label="Редактировать">${icon('edit')}</button>
        <button type="button" class="icon-action-btn danger" data-act="delete" title="Удалить" aria-label="Удалить">${icon('trash')}</button>
      </div>
    `;
    row.querySelector('[data-act="edit"]').addEventListener('click', () => fillHistoryFormForEdit(item));
    row.querySelector('[data-act="delete"]').addEventListener('click', async () => {
      const next = currentHistoryItems.filter(it => it.id !== item.id);
      await saveHistoryToSupabase(next, 'Этап удалён из хронологии.');
    });
    box.appendChild(row);
  });
}

function initHistoryUI() {
  resetHistoryForm();
  renderHistoryPage();

  document.querySelectorAll('[data-hist-filter]').forEach(btn => {
    btn.addEventListener('click', () => {
      activeHistoryFilter = btn.dataset.histFilter;
      document.querySelectorAll('[data-hist-filter]').forEach(b => b.classList.toggle('active', b === btn));
      renderHistoryPage();
    });
  });

  $('hist-cancel-edit-btn')?.addEventListener('click', () => {
    resetHistoryForm();
    showHistoryFormStatus('');
  });

  $('hist-image-upload-btn')?.addEventListener('click', () => $('hist-image-file')?.click());
  $('hist-image-file')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    showHistoryFormStatus('Сжимаем и загружаем фото…', '');
    try {
      const { blob, ext, contentType } = await compressImageToWebp(file);
      const path = `history/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`;
      const { error } = await supabase.storage.from('gallery').upload(path, blob, { contentType, upsert: true });
      if (error) throw error;
      const { data: pub } = supabase.storage.from('gallery').getPublicUrl(path);
      $('hist-image').value = pub.publicUrl;
      showHistoryFormStatus('Фото загружено в облако!', 'ok');
    } catch (err) {
      showHistoryFormStatus(`Ошибка загрузки фото: ${err.message}`, 'err');
    } finally {
      e.target.value = '';
    }
  });

  $('admin-history-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const editId = $('hist-edit-id').value.trim();
    const stations = ($('hist-stations').value || '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);
    const entry = {
      id: editId || `hist-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      date: $('hist-date').value || new Date().toISOString().slice(0, 10),
      era: $('hist-era').value.trim(),
      line: $('hist-line').value,
      title: $('hist-title').value.trim(),
      stations,
      image: $('hist-image').value.trim(),
      body: $('hist-body').value.trim()
    };
    if (!entry.title) return;
    const next = editId
      ? currentHistoryItems.map(it => (it.id === editId ? entry : it))
      : [...currentHistoryItems, entry];
    const ok = await saveHistoryToSupabase(next, editId ? 'Этап обновлён!' : 'Новый этап добавлен в историю!');
    if (ok) resetHistoryForm();
  });
}

/* ============================================================================
   PLAYER PROFILE, NICKNAME VERIFICATION & LAST EXIT MINIMAP
   ============================================================================ */
let profileAuthMode = 'login';
let profilePollTimer = null;
let lastProfileStats = null;

function setProfileAuthMsg(msg, kind = '') {
  const el = $('profile-auth-msg');
  if (!el) return;
  if (!msg) { el.classList.add('hidden'); return; }
  el.textContent = msg;
  el.className = `form-feedback ${kind}`;
  el.classList.remove('hidden');
}

function setProfileLinkErr(msg, kind = 'err') {
  const el = $('profile-link-err');
  if (!el) return;
  if (!msg) { el.classList.add('hidden'); return; }
  el.textContent = msg;
  el.className = `form-feedback ${kind}`;
  el.classList.remove('hidden');
}

function stopProfileLinkPolling() {
  if (profilePollTimer) {
    clearInterval(profilePollTimer);
    profilePollTimer = null;
  }
}

function formatPlayHours(sec) {
  const s = Math.max(0, Number(sec) || 0);
  if (s < 60) return '< 1 мин';
  if (s < 3600) return `${Math.round(s / 60)} мин`;
  const h = s / 3600;
  return `${h >= 100 ? h.toFixed(0) : h.toFixed(1)} ч`;
}

function formatDateRuShort(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatDateTimeRu(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function formatDimRu(dim) {
  const d = String(dim || '');
  if (d.includes('nether')) return 'Нижний мир (Незер)';
  if (d.includes('the_end')) return 'Энд';
  return 'Верхний мир';
}

function findNearestStation(x, z) {
  const stations = currentMetroData?.stations || [];
  if (x == null || z == null || !stations.length) return null;
  let best = null;
  let bestDist = Infinity;
  for (const st of stations) {
    if (typeof st.x !== 'number' || typeof st.z !== 'number') continue;
    const dist = Math.hypot(st.x - x, st.z - z);
    if (dist < bestDist) {
      bestDist = dist;
      best = st;
    }
  }
  return best ? { station: best, dist: Math.round(bestDist) } : null;
}

const profileTileCache = new Map();
let profileMinimapSpan = 560; // blocks wide (zoomable 260..1600)

function renderProfileMinimap(stats) {
  const canvas = $('profile-minimap-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cssW = canvas.clientWidth || 640;
  const cssH = canvas.clientHeight || 300;
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const dark = document.documentElement.getAttribute('data-theme') === 'dark';
  ctx.fillStyle = dark ? '#12151d' : '#f4f6fa';
  ctx.fillRect(0, 0, cssW, cssH);

  const px = stats?.last_x;
  const pz = stats?.last_z;
  if (px == null || pz == null) {
    ctx.fillStyle = dark ? '#9aa4b2' : '#5e6878';
    ctx.font = '600 14px Onest, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Координаты последнего выхода появятся после первого визита на сервер', cssW / 2, cssH / 2);
    return;
  }

  // Center map on player's last exit; span zoomable 260..1600 blocks wide
  const spanBlocks = profileMinimapSpan;
  const scale = cssW / spanBlocks;
  const toScreen = (wx, wz) => [
    cssW / 2 + (wx - px) * scale,
    cssH / 2 + (wz - pz) * scale
  ];
  const halfW = spanBlocks / 2;
  const halfH = (cssH / scale) / 2;

  // 1. Real 2D Squaremap surface tiles (auto zoom 2 or 3 depending on span)
  const sqBase = (getMapUrls().sq || '').replace(/\/+$/, '');
  if (sqBase) {
    const zoom = spanBlocks > 950 ? 2 : 3;
    const tileBlocks = zoom === 3 ? 512 : 1024;
    const minTx = Math.floor((px - halfW) / tileBlocks);
    const maxTx = Math.floor((px + halfW) / tileBlocks);
    const minTz = Math.floor((pz - halfH) / tileBlocks);
    const maxTz = Math.floor((pz + halfH) / tileBlocks);
    for (let tx = minTx; tx <= maxTx; tx++) {
      for (let tz = minTz; tz <= maxTz; tz++) {
        const key = `${sqBase}|${zoom}/${tx}_${tz}`;
        let entry = profileTileCache.get(key);
        if (!entry) {
          const img = new Image();
          entry = { img, status: 'loading' };
          profileTileCache.set(key, entry);
          img.onload = () => {
            entry.status = 'ok';
            if (lastProfileStats) renderProfileMinimap(lastProfileStats);
          };
          img.onerror = () => { entry.status = 'err'; };
          img.src = `${sqBase}/tiles/minecraft_overworld/${zoom}/${tx}_${tz}.png`;
        }
        if (entry.status === 'ok') {
          const [x0, y0] = toScreen(tx * tileBlocks, tz * tileBlocks);
          const [x1, y1] = toScreen((tx + 1) * tileBlocks, (tz + 1) * tileBlocks);
          ctx.drawImage(entry.img, x0, y0, x1 - x0 + 0.6, y1 - y0 + 0.6);
        }
      }
    }
  }

  // Subtle coordinate grid every 100 blocks
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 1;
  const step = 100;
  const minX = Math.floor((px - halfW) / step) * step;
  const maxX = Math.ceil((px + halfW) / step) * step;
  const minZ = Math.floor((pz - halfH) / step) * step;
  const maxZ = Math.ceil((pz + halfH) / step) * step;
  ctx.beginPath();
  for (let gx = minX; gx <= maxX; gx += step) {
    const [sx] = toScreen(gx, pz);
    ctx.moveTo(sx, 0);
    ctx.lineTo(sx, cssH);
  }
  for (let gz = minZ; gz <= maxZ; gz += step) {
    const [, sy] = toScreen(px, gz);
    ctx.moveTo(0, sy);
    ctx.lineTo(cssW, sy);
  }
  ctx.stroke();

  // 2. Real MTR rails (support both flat array and {p: [...]} objects)
  const curves = currentMetroData?.railCurves || [];
  ctx.strokeStyle = 'rgba(255,255,255,0.68)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (const c of curves) {
    const flat = Array.isArray(c) ? c : c?.p;
    if (!Array.isArray(flat) || flat.length < 4) continue;
    for (let i = 0; i < flat.length - 1; i += 2) {
      const [sx, sy] = toScreen(flat[i], flat[i + 1]);
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
  }
  ctx.stroke();

  // 3. Draw stations with readable halo
  const stations = currentMetroData?.stations || [];
  const routeById = Object.fromEntries((currentMetroData?.routes || []).map(r => [r.id, r]));
  ctx.font = '700 11.5px Onest, system-ui, sans-serif';
  for (const st of stations) {
    if (typeof st.x !== 'number' || typeof st.z !== 'number') continue;
    const [sx, sy] = toScreen(st.x, st.z);
    if (sx < -40 || sx > cssW + 40 || sy < -30 || sy > cssH + 30) continue;
    const r0 = st.routes?.[0] ? routeById[st.routes[0]] : null;
    const col = r0?.color || '#E42313';
    ctx.beginPath();
    ctx.arc(sx, sy, 5.2, 0, Math.PI * 2);
    ctx.fillStyle = col;
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = 'rgba(15,23,42,0.85)';
    ctx.strokeText(st.name || '', sx + 9, sy + 4);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(st.name || '', sx + 9, sy + 4);
  }

  // Draw player last exit marker
  const [mx, my] = toScreen(px, pz);
  ctx.beginPath();
  ctx.arc(mx, my, 18, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(228, 35, 19, 0.16)';
  ctx.fill();

  ctx.beginPath();
  ctx.arc(mx, my, 7, 0, Math.PI * 2);
  ctx.fillStyle = '#E42313';
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();

  // Label for player
  const tag = stats.mc_username || 'Ты здесь';
  ctx.font = '700 12px Onest, system-ui, sans-serif';
  const tw = ctx.measureText(tag).width + 14;
  ctx.fillStyle = '#E42313';
  ctx.beginPath();
  ctx.roundRect(mx - tw / 2, my - 32, tw, 20, 6);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.fillText(tag, mx, my - 18);

  // Scale bar (100 blocks)
  const barPx = 100 * scale;
  ctx.fillStyle = dark ? 'rgba(18,21,29,0.75)' : 'rgba(255,255,255,0.85)';
  ctx.beginPath();
  ctx.roundRect(12, cssH - 30, barPx + 18, 20, 6);
  ctx.fill();
  ctx.strokeStyle = dark ? '#cbd5e1' : '#334155';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(20, cssH - 18);
  ctx.lineTo(20 + barPx, cssH - 18);
  ctx.stroke();
  ctx.fillStyle = dark ? '#cbd5e1' : '#334155';
  ctx.font = '600 10px Onest, system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('100 бл.', 22, cssH - 21);
}

async function syncHeaderProfileLabel() {
  const lbl = $('header-profile-label');
  if (!lbl) return;
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) {
    lbl.textContent = 'Профиль';
    return;
  }
  const { data: acc } = await supabase
    .from('player_accounts')
    .select('mc_username, verified')
    .eq('user_id', session.user.id)
    .maybeSingle();
  lbl.textContent = (acc?.verified && acc?.mc_username) ? acc.mc_username : 'Профиль';
}

async function refreshProfileSession() {
  stopProfileLinkPolling();
  const { data: { session } } = await supabase.auth.getSession();
  const loggedIn = Boolean(session);
  $('profile-auth-view')?.classList.toggle('hidden', loggedIn);
  $('profile-main-view')?.classList.toggle('hidden', !loggedIn);

  if (!loggedIn) {
    syncHeaderProfileLabel();
    return;
  }

  const uid = session.user.id;
  const email = session.user.email || '';
  $('profile-user-email').textContent = email;

  // Load custom avatar & bio from user_profiles (available even before MC nick link!)
  const { data: uprof } = await supabase
    .from('user_profiles')
    .select('avatar_url, bio')
    .eq('user_id', uid)
    .maybeSingle();

  const bioEl = $('profile-bio-text');
  if (bioEl) {
    const bioVal = (uprof?.bio || '').trim();
    bioEl.textContent = bioVal || 'Добавь описание профиля, чтобы рассказать о себе…';
    bioEl.classList.toggle('has-bio', Boolean(bioVal));
  }
  if ($('profile-bio-input')) $('profile-bio-input').value = uprof?.bio || '';

  const applyAvatar = (customUrl, mcNick) => {
    const img = $('profile-avatar-img');
    const fb = $('profile-avatar-fallback');
    fb.textContent = (mcNick || email || 'M').slice(0, 2).toUpperCase();
    const src = customUrl || (mcNick ? `https://mc-heads.net/avatar/${encodeURIComponent(mcNick)}/96` : '');
    if (!src) {
      img.classList.add('hidden');
      fb.classList.remove('hidden');
      return;
    }
    img.style.imageRendering = customUrl ? 'auto' : 'pixelated';
    img.onload = () => { img.classList.remove('hidden'); fb.classList.add('hidden'); };
    img.onerror = () => { img.classList.add('hidden'); fb.classList.remove('hidden'); };
    img.src = src;
  };

  // Check if user already has a verified Minecraft account linked
  const { data: acc } = await supabase
    .from('player_accounts')
    .select('*')
    .eq('user_id', uid)
    .maybeSingle();

  if (acc?.verified && acc?.mc_username) {
    $('profile-link-card')?.classList.add('hidden');
    $('profile-dashboard')?.classList.remove('hidden');
    $('profile-verified-badge')?.classList.remove('hidden');
    $('profile-refresh-btn')?.classList.remove('hidden');
    $('profile-unlink-btn')?.classList.remove('hidden');
    $('profile-mc-name').textContent = acc.mc_username;
    $('header-profile-label').textContent = acc.mc_username;

    applyAvatar(uprof?.avatar_url, acc.mc_username);

    // Fetch synced MC stats
    const { data: stats } = await supabase
      .from('mc_players')
      .select('*')
      .eq('mc_username_lower', acc.mc_username_lower)
      .maybeSingle();

    lastProfileStats = stats || { mc_username: acc.mc_username };

    const onlineBadge = $('profile-online-badge');
    if (onlineBadge) {
      onlineBadge.classList.remove('hidden');
      onlineBadge.classList.toggle('online', Boolean(stats?.is_online));
      onlineBadge.classList.toggle('offline', !stats?.is_online);
      onlineBadge.textContent = stats?.is_online ? '● В сети' : 'Офлайн';
    }

    $('prof-stat-hours').textContent = stats ? formatPlayHours(stats.play_time_sec) : '0 ч';
    $('prof-stat-sessions').textContent = `Заходов: ${stats?.sessions_count ?? 0}`;
    $('prof-stat-balance').textContent = stats ? `${Number(stats.metro_balance || 0).toLocaleString('ru-RU')} ₽` : '0 ₽';
    const km = stats?.walk_meters ? (stats.walk_meters >= 1000 ? `${(stats.walk_meters / 1000).toFixed(1)} км` : `${stats.walk_meters} м`) : '0 м';
    $('prof-stat-walk').textContent = km;
    $('prof-stat-first').textContent = formatDateRuShort(stats?.first_seen);
    $('prof-stat-last').textContent = `Последний вход: ${formatDateTimeRu(stats?.last_seen)}`;

    const firstInline = $('profile-first-seen-inline');
    if (firstInline && stats?.first_seen) {
      firstInline.textContent = `На сервере с ${formatDateRuShort(stats.first_seen)}`;
      firstInline.classList.remove('hidden');
    }

    const hasCoords = stats?.last_x != null && stats?.last_z != null;
    const coordsStr = hasCoords
      ? `X: ${Math.round(stats.last_x)} · Y: ${Math.round(stats.last_y ?? 64)} · Z: ${Math.round(stats.last_z)}`
      : 'Нет данных';
    $('prof-coords-pill').textContent = coordsStr;
    $('prof-coords-full').textContent = coordsStr;
    $('prof-dim-text').textContent = formatDimRu(stats?.last_dim);
    $('prof-updated-at').textContent = formatDateTimeRu(stats?.updated_at);

    const near = hasCoords ? findNearestStation(stats.last_x, stats.last_z) : null;
    const nearBox = $('prof-nearest-station');
    if (near) {
      nearBox.innerHTML = `Ближайшая станция: <strong>${escapeHtml(near.station.name)}</strong> <span style="color:var(--text-muted)">(${near.dist} бл.)</span>`;
    } else {
      nearBox.textContent = 'Местоположение появится после первого выхода с сервера.';
    }

    setTimeout(() => renderProfileMinimap(lastProfileStats), 30);
    loadProfileRewards(uid, acc.mc_username);
    return;
  }

  // Not yet verified — show link card and check if an active code already exists
  lastProfileStats = null;
  $('profile-link-card')?.classList.remove('hidden');
  $('profile-dashboard')?.classList.add('hidden');
  $('profile-verified-badge')?.classList.add('hidden');
  $('profile-online-badge')?.classList.add('hidden');
  $('profile-refresh-btn')?.classList.add('hidden');
  $('profile-unlink-btn')?.classList.add('hidden');
  $('profile-first-seen-inline')?.classList.add('hidden');
  $('profile-mc-name').textContent = 'Ник не привязан';
  applyAvatar(uprof?.avatar_url, '');
  $('header-profile-label').textContent = 'Профиль';

  const { data: activeCode } = await supabase
    .from('player_link_codes')
    .select('*')
    .eq('user_id', uid)
    .is('used_at', null)
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (activeCode) {
    showActiveLinkCode(activeCode);
  } else {
    $('profile-code-box')?.classList.add('hidden');
  }
}

function showActiveLinkCode(codeRow) {
  $('profile-code-nick').textContent = codeRow.mc_username;
  $('profile-code-cmd').textContent = `!link ${codeRow.code}`;
  $('profile-code-box')?.classList.remove('hidden');
  stopProfileLinkPolling();
  profilePollTimer = setInterval(async () => {
    if (!$('tab-profile')?.classList.contains('active')) return;
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return stopProfileLinkPolling();
    const { data: acc } = await supabase
      .from('player_accounts')
      .select('verified')
      .eq('user_id', session.user.id)
      .maybeSingle();
    if (acc?.verified) {
      stopProfileLinkPolling();
      refreshProfileSession();
    }
  }, 5000);
}

function initProfileUI() {
  const setAuthMode = (mode) => {
    profileAuthMode = mode;
    $('profile-mode-login')?.classList.toggle('active', mode === 'login');
    $('profile-mode-signup')?.classList.toggle('active', mode === 'signup');
    $('profile-mode-login')?.setAttribute('aria-selected', String(mode === 'login'));
    $('profile-mode-signup')?.setAttribute('aria-selected', String(mode === 'signup'));
    if ($('profile-auth-submit')) {
      $('profile-auth-submit').textContent = mode === 'login' ? 'Войти в профиль' : 'Создать профиль';
    }
    setProfileAuthMsg('');
  };

  $('profile-mode-login')?.addEventListener('click', () => setAuthMode('login'));
  $('profile-mode-signup')?.addEventListener('click', () => setAuthMode('signup'));

  $('profile-auth-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = $('profile-email').value.trim();
    const password = $('profile-password').value;
    const btn = $('profile-auth-submit');
    btn.disabled = true;
    setProfileAuthMsg('');

    try {
      if (profileAuthMode === 'signup') {
        const { data, error } = await supabase.auth.signUp({ email, password });
        if (error) {
          setProfileAuthMsg(`Ошибка регистрации: ${error.message}`, 'err');
        } else if (data?.session) {
          await refreshProfileSession();
        } else {
          setProfileAuthMsg('Аккаунт создан! Проверь почту для подтверждения email, затем войди.', 'ok');
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) {
          setProfileAuthMsg('Неверный email или пароль.', 'err');
        } else {
          await refreshProfileSession();
        }
      }
    } finally {
      btn.disabled = false;
    }
  });

  $('profile-logout-btn')?.addEventListener('click', async () => {
    stopProfileLinkPolling();
    await supabase.auth.signOut();
    await refreshProfileSession();
  });

  $('profile-refresh-btn')?.addEventListener('click', () => refreshProfileSession());
  $('prof-minimap-refresh')?.addEventListener('click', async () => {
    const btn = $('prof-minimap-refresh');
    if (btn) { btn.disabled = true; btn.textContent = 'Обновление…'; }
    profileTileCache.clear();
    await refreshProfileSession();
    if (btn) { btn.disabled = false; btn.textContent = 'Обновить'; }
  });
  $('prof-map-zoom-in')?.addEventListener('click', () => {
    profileMinimapSpan = Math.max(260, Math.round(profileMinimapSpan * 0.72));
    if (lastProfileStats) renderProfileMinimap(lastProfileStats);
  });
  $('prof-map-zoom-out')?.addEventListener('click', () => {
    profileMinimapSpan = Math.min(1600, Math.round(profileMinimapSpan * 1.4));
    if (lastProfileStats) renderProfileMinimap(lastProfileStats);
  });

  $('profile-unlink-btn')?.addEventListener('click', async () => {
    if (!confirm('Отвязать Minecraft-никнейм от этого профиля? Потом его можно будет привязать снова.')) return;
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return;
    await supabase.from('player_accounts').delete().eq('user_id', session.user.id);
    await refreshProfileSession();
  });

  $('profile-link-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    setProfileLinkErr('');
    const nick = $('profile-link-nick').value.trim();
    if (!/^[A-Za-z0-9_]{3,32}$/.test(nick)) {
      setProfileLinkErr('Ник должен содержать от 3 до 32 латинских букв, цифр или «_».');
      return;
    }
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return;

    const btn = $('profile-link-btn');
    btn.disabled = true;
    try {
      // Remove previous unused codes for this user
      await supabase.from('player_link_codes').delete().eq('user_id', session.user.id).is('used_at', null);

      const digits = String(Math.floor(100000 + Math.random() * 900000));
      const code = `MM-${digits}`;
      const { data, error } = await supabase
        .from('player_link_codes')
        .insert({
          user_id: session.user.id,
          mc_username: nick,
          mc_username_lower: nick.toLowerCase(),
          code
        })
        .select()
        .single();

      if (error) {
        if (error.code === '42501') {
          setProfileLinkErr('Этот никнейм уже привязан к другому аккаунту! Выбрать чужой ник нельзя.');
        } else {
          setProfileLinkErr(`Не удалось создать код: ${error.message}`);
        }
        return;
      }
      showActiveLinkCode(data);
    } finally {
      btn.disabled = false;
    }
  });

  $('profile-code-copy')?.addEventListener('click', async () => {
    const cmd = $('profile-code-cmd').textContent.trim();
    await navigator.clipboard.writeText(cmd);
    const btn = $('profile-code-copy');
    const prev = btn.innerHTML;
    btn.textContent = 'Скопировано!';
    setTimeout(() => { btn.innerHTML = prev; }, 1500);
  });

  $('profile-code-check')?.addEventListener('click', async () => {
    const stEl = $('profile-code-status');
    if (stEl) {
      stEl.className = 'form-feedback';
      stEl.textContent = 'Проверяем чат сервера на наличие кода…';
      stEl.classList.remove('hidden');
    }
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return;
    const { data: acc } = await supabase
      .from('player_accounts')
      .select('verified')
      .eq('user_id', session.user.id)
      .maybeSingle();
    if (acc?.verified) {
      if (stEl) stEl.classList.add('hidden');
      await refreshProfileSession();
    } else if (stEl) {
      const nick = $('profile-code-nick')?.textContent || 'твой ник';
      const cmd = $('profile-code-cmd')?.textContent || '!link ...';
      stEl.className = 'form-feedback err';
      stEl.textContent = `Сообщение «${cmd}» от ${nick} пока не найдено в чате сервера. Убедись, что написал команду в чат игры и подожди 3 сек.`;
    }
  });

  // Custom Avatar Upload (WebP -> gallery/avatars/<uid>/avatar.webp)
  const avatarFile = $('profile-avatar-file');
  const triggerAvatarPick = () => avatarFile?.click();
  $('profile-avatar-wrap')?.addEventListener('click', (e) => {
    if (e.target !== avatarFile) triggerAvatarPick();
  });
  $('profile-upload-avatar-btn')?.addEventListener('click', triggerAvatarPick);
  avatarFile?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return;
    try {
      const { blob, ext, contentType } = await compressImageToWebp(file, 320, 0.85);
      const path = `avatars/${session.user.id}/avatar.${ext}`;
      const { error: upErr } = await supabase.storage
        .from('gallery')
        .upload(path, blob, { contentType, upsert: true, cacheControl: '3600' });
      if (upErr) throw upErr;
      const { data: pub } = supabase.storage.from('gallery').getPublicUrl(path);
      const freshUrl = `${pub.publicUrl}?t=${Date.now()}`;
      const { error: dbErr } = await supabase.from('user_profiles').upsert({
        user_id: session.user.id,
        avatar_url: freshUrl,
        updated_at: new Date().toISOString()
      });
      if (dbErr) throw dbErr;
      await refreshProfileSession();
    } catch (err) {
      alert(`Не удалось загрузить аватарку: ${err.message || err}`);
    } finally {
      avatarFile.value = '';
    }
  });

  // Bio editor toggle & save
  $('profile-edit-bio-btn')?.addEventListener('click', () => {
    $('profile-bio-form')?.classList.toggle('hidden');
    $('profile-bio-msg')?.classList.add('hidden');
    $('profile-bio-input')?.focus();
  });
  $('profile-bio-cancel-btn')?.addEventListener('click', () => {
    $('profile-bio-form')?.classList.add('hidden');
  });
  $('profile-bio-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return;
    const bio = $('profile-bio-input').value.trim();
    const msg = $('profile-bio-msg');
    const { error } = await supabase.from('user_profiles').upsert({
      user_id: session.user.id,
      bio,
      updated_at: new Date().toISOString()
    });
    if (error) {
      msg.className = 'form-feedback err';
      msg.textContent = `Ошибка: ${error.message}`;
      msg.classList.remove('hidden');
      return;
    }
    $('profile-bio-form')?.classList.add('hidden');
    await refreshProfileSession();
  });

  $('profile-code-cancel')?.addEventListener('click', async () => {
    stopProfileLinkPolling();
    const { data: { session } } = await supabase.auth.getSession();
    if (session) {
      await supabase.from('player_link_codes').delete().eq('user_id', session.user.id).is('used_at', null);
    }
    $('profile-code-box')?.classList.add('hidden');
  });

  syncHeaderProfileLabel();
  initProfileEarnUI();
}

/* ---------------- Player MTR Fare Earning (Daily + Metro Quiz) ---------------- */
const METRO_QUIZ_BANK = [
  { q: 'Какое депо обслуживает 4-ю Оранжевую линию?', opts: ['ТЧ-5 «Сталинское»', 'ТЧ-3 «Высотово»', 'ТЧ-1 «Коммуна»', 'ТЧ-2 «Кировское»'], ans: 0 },
  { q: 'На какой станции можно пересесть с 3-й Синей на 4-ю Оранжевую линию?', opts: ['Речная', 'Гвардейская', 'Сталинская', 'Полянка'], ans: 1 },
  { q: 'На какой станции пересадка со 2-й Зелёной на 4-ю Оранжевую линию?', opts: ['Речная', 'Горняк', 'Вишнёвая', 'Дачная'], ans: 0 },
  { q: 'Какие составы работают на 4-й Оранжевой линии?', opts: ['81-740.4 «Русич»', '71-931М «Витязь-М»', '81-715 «И»', 'Еж3 Парадный'], ans: 0 },
  { q: 'Какой номер у трамвайного маршрута до станции «Сельская»?', opts: ['Т1', 'Т4', 'Л2', 'М5'], ans: 0 },
  { q: 'Какая станция является конечной южной на 4-й Оранжевой линии?', opts: ['Сталинская', 'Гвардейская', 'Высотово', 'Кировская'], ans: 0 },
  { q: 'Какая модель трамвая ходит по маршруту Т1 на Metro Mine?', opts: ['71-931М «Витязь-М»', '81-740.4 «Русич»', '81-760 «Ока»', 'Татра Т3'], ans: 0 },
  { q: 'На какой станции можно пересесть с 1-й Красной линии на трамвай Т1?', opts: ['Вишнёвая', 'Спавн', 'Морская', 'Монумент'], ans: 0 },
  { q: 'Какая станция является северной конечной 2-й Зелёной линии?', opts: ['Приморская', 'Кировская', 'Островная', 'Горняк'], ans: 0 },
  { q: 'Какая станция является восточной конечной 1-й Красной линии?', opts: ['Горный Сити', 'Александровская', 'Высотово', 'Дачная'], ans: 0 },
  { q: 'Какая станция является западной конечной 3-й Синей линии?', opts: ['Коммуна', 'Коминтерновская', 'Ленинский Парк', 'Высотово'], ans: 0 },
  { q: 'На какой станции пересадка между 1-й Красной и 3-й Синей линиями?', opts: ['Высотово', 'Полянка', 'Гвардейская', 'Спавн'], ans: 0 },
  { q: 'На какой станции пересадка между 2-й Зелёной и 3-й Синей линиями?', opts: ['Коминтерновская', 'Красное Поле', 'Речная', 'Полянка'], ans: 0 },
  { q: 'На какой станции пересадка между 1-й Красной и 2-й Зелёной линиями?', opts: ['Полянка', 'Дачная', 'Вишнёвая', 'Горняк'], ans: 0 },
  { q: 'Какой средний интервал движения поездов на 4-й Оранжевой линии?', opts: ['~2 мин 15 сек', '~1 мин', '~5 мин', '~10 мин'], ans: 0 },
  { q: 'Какой главный мод отвечает за метро и автоматику на Metro Mine?', opts: ['MTR 4 (Fabric 1.20.1)', 'Create Trains', 'Immersive Railroading', 'Minecart Plus'], ans: 0 },
  { q: 'Какие ретро-составы можно встретить на 3-й Синей линии?', opts: ['Тип «Д» и Тип «Г»', '71-931М «Витязь-М»', 'Ласточка ЭС2Г', 'Сапсан'], ans: 0 },
  { q: 'Какой новейший состав появился на 1-й Красной линии с 3D-фарами?', opts: ['81-775.2 «Москва 2026»', 'Тип «А»', '81-715 «И»', '81-720 «Яуза»'], ans: 0 },
  { q: 'Какая станция находится между «Спавн» и «Монумент» на 1-й линии?', opts: ['Морская', 'Вишнёвая', 'Дачная', 'Высотово'], ans: 0 },
  { q: 'Какая станция находится между «Островная» и «Приморская» на 2-й линии?', opts: ['Проспект Дружбы', 'Горняк', 'Речная', 'Полянка'], ans: 0 }
];
let currentLinkedProfile = null;

async function loadProfileRewards(uid, mcNick) {
  currentLinkedProfile = { uid, mcNick };
  const { data: rows } = await supabase
    .from('player_rewards')
    .select('*')
    .eq('user_id', uid)
    .order('created_at', { ascending: false })
    .limit(10);

  const list = rows || [];
  const now = Date.now();
  const lastDaily = list.find(r => r.kind === 'daily' && (now - new Date(r.created_at).getTime()) < 24 * 3600 * 1000);
  const lastQuiz = list.find(r => r.kind === 'quiz' && (now - new Date(r.created_at).getTime()) < 24 * 3600 * 1000);

  const dailyBtn = $('earn-daily-btn');
  if (dailyBtn) {
    dailyBtn.disabled = Boolean(lastDaily);
    dailyBtn.textContent = lastDaily ? 'Уже получено сегодня ✓' : 'Забрать +50 ₽';
  }

  // Render daily quiz question (rotates every day at 00:00 UTC + shuffles option positions)
  const dayNum = Math.floor(Date.now() / 86400000);
  const dayIdx = dayNum % METRO_QUIZ_BANK.length;
  const item = METRO_QUIZ_BANK[dayIdx];
  const qEl = $('earn-quiz-question');
  const optsBox = $('earn-quiz-options');
  if (qEl && optsBox) {
    qEl.textContent = lastQuiz ? 'Викторина на сегодня уже пройдена! Возвращайся завтра.' : item.q;
    optsBox.innerHTML = '';
    if (!lastQuiz) {
      const order = item.opts.map((text, idx) => ({ text, correct: idx === item.ans }));
      // Deterministic daily rotation so the correct answer isn't always first
      const shift = (dayNum * 7 + dayIdx * 3) % order.length;
      const rotated = [...order.slice(shift), ...order.slice(0, shift)];
      rotated.forEach(({ text, correct }) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'earn-quiz-opt';
        b.textContent = text;
        b.addEventListener('click', () => handleQuizAnswer(correct, b));
        optsBox.appendChild(b);
      });
    }
  }

  const histBox = $('earn-history-list');
  if (histBox) {
    if (!list.length) {
      histBox.innerHTML = '';
    } else {
      histBox.innerHTML = list.slice(0, 5).map(r => {
        const title = r.kind === 'daily' ? 'Ежедневный проездной' : 'Мини-викторина по метро';
        const st = r.status === 'paid' ? '✓ Начислено на сервер' : '⏳ Начисляется (~5 сек)';
        return `<div class="earn-history-row"><span>${escapeHtml(title)} · <strong>+${r.amount} ₽</strong></span><span style="color:var(--text-muted)">${st}</span></div>`;
      }).join('');
    }
  }
}

async function handleQuizAnswer(isCorrect, btn) {
  const msg = $('earn-quiz-msg');
  if (!currentLinkedProfile) return;
  if (!isCorrect) {
    btn.disabled = true;
    btn.style.opacity = '0.5';
    msg.className = 'form-feedback err';
    msg.textContent = 'Неверно — попробуй другой вариант!';
    msg.classList.remove('hidden');
    return;
  }
  document.querySelectorAll('.earn-quiz-opt').forEach(b => { b.disabled = true; });
  const { error } = await supabase.from('player_rewards').insert({
    user_id: currentLinkedProfile.uid,
    mc_username: currentLinkedProfile.mcNick,
    mc_username_lower: currentLinkedProfile.mcNick.toLowerCase(),
    kind: 'quiz',
    amount: 25,
    note: 'Верный ответ в мини-викторине'
  });
  if (error) {
    msg.className = 'form-feedback err';
    msg.textContent = (error.code === '23505' || error.code === '42501') ? 'Бонус за викторину уже получен сегодня!' : `Ошибка: ${error.message}`;
  } else {
    msg.className = 'form-feedback ok';
    msg.textContent = 'Верно! +25 ₽ отправлены на твой баланс метро (MTR)!';
    await loadProfileRewards(currentLinkedProfile.uid, currentLinkedProfile.mcNick);
  }
  msg.classList.remove('hidden');
}

function initProfileEarnUI() {
  $('earn-daily-btn')?.addEventListener('click', async () => {
    if (!currentLinkedProfile) return;
    const btn = $('earn-daily-btn');
    const msg = $('earn-daily-msg');
    btn.disabled = true;
    const { error } = await supabase.from('player_rewards').insert({
      user_id: currentLinkedProfile.uid,
      mc_username: currentLinkedProfile.mcNick,
      mc_username_lower: currentLinkedProfile.mcNick.toLowerCase(),
      kind: 'daily',
      amount: 50,
      note: 'Ежедневный проездной'
    });
    if (error) {
      msg.className = 'form-feedback err';
      msg.textContent = (error.code === '23505' || error.code === '42501') ? 'Ежедневный проездной уже получен сегодня!' : `Ошибка: ${error.message}`;
      btn.disabled = false;
    } else {
      msg.className = 'form-feedback ok';
      msg.textContent = '+50 ₽ отправлены на твой баланс метро (MTR)!';
      await loadProfileRewards(currentLinkedProfile.uid, currentLinkedProfile.mcNick);
    }
    msg.classList.remove('hidden');
  });
}

function initLiveTrainsMap() {
  const canvas = $('live-trains-canvas');
  const vp = $('world-trains-viewport');
  if (!canvas || !vp) return;

  const updateTrainCard = (tr) => {
    const card = $('train-info-card');
    if (!card) return;
    if (!tr) {
      card.classList.add('hidden');
      return;
    }
    card.classList.remove('hidden');
    const badge = $('tic-line-badge');
    badge.textContent = tr.lineNumber || 'М';
    badge.style.background = tr.color || '#E42313';
    badge.style.color = (tr.lineNumber === 'Т1') ? '#241a00' : '#ffffff';
    $('tic-model').textContent = tr.model;
    $('tic-line-name').textContent = `${tr.routeCode}${tr.realtime ? ' · LIVE' : ''}`;
    $('tic-status').textContent = tr.status === 'moving'
      ? 'В пути'
      : (tr.status === 'boarding' ? `Посадка: ${tr.currentStation} (${tr.etaSec} сек)` : `Оборот: ${tr.currentStation}`);
    $('tic-dest').textContent = tr.destination;
    $('tic-next').textContent = tr.status === 'moving' ? `${tr.nextStation} (через ${tr.etaSec} сек)` : tr.nextStation;
    $('tic-speed').textContent = tr.status === 'moving' ? `${tr.speedKmh} км/ч` : '0 км/ч (стоянка)';
    $('tic-cars').textContent = quantity(tr.cars, 'вагон', 'вагона', 'вагонов');
    $('tic-depot').textContent = `Загрузка: ${tr.occupancy || 0}%`;
    const fBtn = $('tic-follow-btn');
    if (fBtn) {
      fBtn.textContent = liveTrainsMap?.followSelected ? 'Открепить камеру' : 'Следить за поездом';
    }
  };

  liveTrainsMap = new LiveTrainsMapRenderer(canvas, vp, {
    onSelectTrain: updateTrainCard,
    onStatusUpdate: (st) => {
      const pill = document.querySelector('.trains-hint-pill');
      if (pill && st?.text) pill.textContent = st.text;
    }
  });
  liveTrainsMap.setMetroData(currentMetroData);

  // Refresh real live_trains snapshot from Supabase every 5s while Trains map is visible
  const fetchLiveTrainsNow = async () => {
    const { data } = await supabase
      .from('server_state')
      .select('payload, updated_at')
      .eq('key', 'live_trains')
      .maybeSingle();
    if (data?.payload) liveTrainsMap?.setLiveSnapshot(data.payload, data.updated_at);
  };
  setInterval(() => {
    if (activeWorldMode !== 'trains' || !$('tab-chunks')?.classList.contains('active')) return;
    fetchLiveTrainsNow();
  }, 5000);
  window._fetchLiveTrainsNow = fetchLiveTrainsNow;

  $('tic-close')?.addEventListener('click', () => {
    liveTrainsMap?.selectTrainById(null);
    updateTrainCard(null);
  });
  $('tic-follow-btn')?.addEventListener('click', () => {
    if (!liveTrainsMap) return;
    liveTrainsMap.setFollowSelected(!liveTrainsMap.followSelected);
    $('tic-follow-btn').textContent = liveTrainsMap.followSelected ? 'Открепить камеру' : 'Следить за поездом';
  });
  $('trains-zoom-in')?.addEventListener('click', () => liveTrainsMap?.zoomBy(1.25));
  $('trains-zoom-out')?.addEventListener('click', () => liveTrainsMap?.zoomBy(0.8));
  $('trains-zoom-fit')?.addEventListener('click', () => liveTrainsMap?.fitToNetwork());

  document.querySelectorAll('[data-train-line]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-train-line]').forEach(b => b.classList.toggle('active', b === btn));
      liveTrainsMap?.setFilterLine(btn.dataset.trainLine);
    });
  });
}

/* ============================================================================
   COMMUNITY SCREENSHOTS GALLERY (1-10 photos, max 50 MB total)
   ============================================================================ */
const MAX_COMM_GAL_BYTES = 50 * 1024 * 1024;
const MAX_COMM_GAL_FILES = 10;
let commGalDraftFiles = []; // [{ file, previewUrl, caption }]
let commLbImages = [];
let commLbIndex = 0;

function openCommLightbox(images, startIdx = 0) {
  if (!Array.isArray(images) || !images.length) return;
  commLbImages = images;
  commLbIndex = Math.max(0, Math.min(images.length - 1, startIdx));
  const modal = $('comm-lightbox-modal');
  if (!modal) return;
  const renderLb = () => {
    const cur = commLbImages[commLbIndex];
    $('comm-lb-img').src = safeImageUrl(cur?.url) || '';
    $('comm-lb-caption').textContent = cur?.caption || '';
    $('comm-lb-counter').textContent = `${commLbIndex + 1} / ${commLbImages.length}`;
    $('comm-lb-prev').style.display = commLbImages.length > 1 ? 'flex' : 'none';
    $('comm-lb-next').style.display = commLbImages.length > 1 ? 'flex' : 'none';
  };
  renderLb();
  modal._renderLb = renderLb;
  modal.classList.remove('hidden');
}

function renderCommGalPreviews() {
  const box = $('comm-gal-previews');
  const pill = $('comm-gal-size-pill');
  const totalBytes = commGalDraftFiles.reduce((acc, x) => acc + (x.file?.size || 0), 0);
  if (pill) {
    pill.textContent = `${(totalBytes / (1024 * 1024)).toFixed(1)} / 50 МБ`;
    pill.style.color = totalBytes > MAX_COMM_GAL_BYTES ? 'var(--accent, #E42313)' : '';
  }
  if (!box) return;
  if (!commGalDraftFiles.length) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }
  box.classList.remove('hidden');
  box.innerHTML = '';
  commGalDraftFiles.forEach((item, idx) => {
    const card = document.createElement('div');
    card.className = 'comm-gal-prev-item';
    card.innerHTML = `
      <img src="${item.previewUrl}" alt="" />
      <button type="button" class="comm-gal-prev-rm" title="Убрать">×</button>
      <input type="text" maxlength="120" placeholder="Подпись к фото…" value="${escapeHtml(item.caption || '')}" />
    `;
    card.querySelector('.comm-gal-prev-rm').addEventListener('click', () => {
      URL.revokeObjectURL(item.previewUrl);
      commGalDraftFiles.splice(idx, 1);
      renderCommGalPreviews();
    });
    card.querySelector('input').addEventListener('input', (e) => {
      commGalDraftFiles[idx].caption = e.target.value;
    });
    box.appendChild(card);
  });
}

async function loadCommunityGallery() {
  const grid = $('comm-gallery-grid');
  const empty = $('comm-gallery-empty');
  if (!grid) return;

  const [{ data: posts }, { data: { session } }] = await Promise.all([
    supabase.from('gallery_posts').select('*').order('created_at', { ascending: false }).limit(60),
    supabase.auth.getSession()
  ]);

  const uid = session?.user?.id || '';
  const isAdmin = session?.user?.app_metadata?.role === 'admin';
  const rows = posts || [];
  grid.innerHTML = '';
  if (!rows.length) {
    empty?.classList.remove('hidden');
    return;
  }
  empty?.classList.add('hidden');

  for (const post of rows) {
    const imgs = (Array.isArray(post.images) ? post.images : []).filter(x => safeImageUrl(x?.url));
    if (!imgs.length) continue;
    const canDel = Boolean(uid && (post.user_id === uid || isAdmin));
    const card = document.createElement('article');
    card.className = 'comm-post-card';
    const avaUrl = safeImageUrl(post.avatar_url);
    const avaHtml = avaUrl
      ? `<img src="${escapeHtml(avaUrl)}" alt="" loading="lazy" />`
      : escapeHtml((post.author_name || 'M').slice(0, 2).toUpperCase());

    const showImgs = imgs.slice(0, 4);
    const gridCls = showImgs.length === 1 ? 'cnt-1' : (showImgs.length === 2 ? 'cnt-2' : 'cnt-multi');
    const extraCnt = imgs.length - showImgs.length;

    card.innerHTML = `
      <div class="comm-post-head">
        <div class="comm-post-author-wrap">
          <div class="news-comment-ava">${avaHtml}</div>
          <div>
            <div class="news-comment-author">
              ${escapeHtml(post.author_name)}
              ${post.is_verified ? '<span class="news-comment-verified" title="Подтверждённый игрок Metro Mine">✓</span>' : ''}
            </div>
            <div class="comm-post-sub">${escapeHtml(formatDateTimeRu(post.created_at))} · ${quantity(imgs.length, 'фото', 'фото', 'фото')}</div>
          </div>
        </div>
        ${canDel ? '<button type="button" class="news-comment-del">Удалить</button>' : ''}
      </div>
      <div class="comm-post-media-grid ${gridCls}">
        ${showImgs.map((im, i) => `
          <button type="button" class="comm-post-thumb" data-img-idx="${i}">
            <img src="${escapeHtml(safeImageUrl(im.url))}" alt="${escapeHtml(im.caption || post.caption)}" loading="lazy" />
            ${i === showImgs.length - 1 && extraCnt > 0 ? `<span class="comm-post-more-badge">+${extraCnt}</span>` : ''}
          </button>
        `).join('')}
      </div>
      <div class="comm-post-body">
        <p class="comm-post-caption">${escapeHtml(post.caption)}</p>
      </div>
    `;

    card.querySelectorAll('.comm-post-thumb').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.imgIdx) || 0;
        openCommLightbox(imgs.map(im => ({ url: im.url, caption: im.caption || post.caption })), idx);
      });
    });

    card.querySelector('.news-comment-del')?.addEventListener('click', async () => {
      if (!confirm('Удалить эту публикацию из галереи?')) return;
      const paths = imgs.map(im => im.path).filter(Boolean);
      if (paths.length) await supabase.storage.from('gallery').remove(paths);
      await supabase.from('gallery_posts').delete().eq('id', post.id);
      await loadCommunityGallery();
    });

    grid.appendChild(card);
  }
}

function initCommunityGalleryUI() {
  const form = $('comm-gallery-form');
  const fileInp = $('comm-gal-files');
  const stEl = $('comm-gal-status');

  const setGalStatus = (msg, kind = '') => {
    if (!stEl) return;
    if (!msg) { stEl.classList.add('hidden'); return; }
    stEl.textContent = msg;
    stEl.className = `form-feedback ${kind}`;
    stEl.classList.remove('hidden');
  };

  $('comm-gallery-toggle-btn')?.addEventListener('click', async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) {
      switchTab('profile');
      return;
    }
    form?.classList.toggle('hidden');
    setGalStatus('');
  });

  $('comm-gal-cancel-btn')?.addEventListener('click', () => {
    commGalDraftFiles.forEach(x => URL.revokeObjectURL(x.previewUrl));
    commGalDraftFiles = [];
    renderCommGalPreviews();
    form?.classList.add('hidden');
    setGalStatus('');
  });

  $('comm-gal-dropzone')?.addEventListener('click', () => fileInp?.click());
  fileInp?.addEventListener('change', (e) => {
    setGalStatus('');
    const picked = [...(e.target.files || [])];
    if (!picked.length) return;
    let totalBytes = commGalDraftFiles.reduce((acc, x) => acc + (x.file?.size || 0), 0);
    for (const f of picked) {
      if (commGalDraftFiles.length >= MAX_COMM_GAL_FILES) {
        setGalStatus(`Максимум ${MAX_COMM_GAL_FILES} скриншотов в одной публикации.`, 'err');
        break;
      }
      if (!/^image\/(png|jpeg|webp)$/i.test(f.type)) continue;
      if (totalBytes + f.size > MAX_COMM_GAL_BYTES) {
        setGalStatus('Превышен лимит 50 МБ суммарно — убери лишние файлы.', 'err');
        break;
      }
      totalBytes += f.size;
      commGalDraftFiles.push({ file: f, previewUrl: URL.createObjectURL(f), caption: '' });
    }
    renderCommGalPreviews();
    fileInp.value = '';
  });

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const caption = sanitizeText($('comm-gal-caption')?.value, 300);
    if (!caption) return;
    if (!commGalDraftFiles.length) {
      setGalStatus('Выбери хотя бы 1 скриншот.', 'err');
      return;
    }
    const totalBytes = commGalDraftFiles.reduce((acc, x) => acc + (x.file?.size || 0), 0);
    if (totalBytes > MAX_COMM_GAL_BYTES) {
      setGalStatus('Суммарный размер файлов превышает 50 МБ!', 'err');
      return;
    }

    const btn = $('comm-gal-submit-btn');
    btn.disabled = true;
    setGalStatus(`Загружаем ${commGalDraftFiles.length} фото…`);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Нужно войти в профиль');
      const uid = session.user.id;
      const [{ data: acc }, { data: uprof }] = await Promise.all([
        supabase.from('player_accounts').select('mc_username, verified').eq('user_id', uid).maybeSingle(),
        supabase.from('user_profiles').select('avatar_url').eq('user_id', uid).maybeSingle()
      ]);

      const uploaded = [];
      for (let i = 0; i < commGalDraftFiles.length; i++) {
        const item = commGalDraftFiles[i];
        setGalStatus(`Загрузка фото ${i + 1} из ${commGalDraftFiles.length}…`);
        const { blob, ext, contentType } = await compressImageToWebp(item.file);
        const path = `community/${uid}/${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
        const { error: upErr } = await supabase.storage
          .from('gallery')
          .upload(path, blob, { contentType, cacheControl: '31536000', upsert: false });
        if (upErr) throw upErr;
        const { data: pub } = supabase.storage.from('gallery').getPublicUrl(path);
        uploaded.push({
          url: pub.publicUrl,
          caption: sanitizeText(item.caption, 120),
          path
        });
      }

      const authorName = (acc?.verified && acc?.mc_username)
        ? acc.mc_username
        : (session.user.email || 'Игрок').split('@')[0];
      const avatarUrl = safeImageUrl(uprof?.avatar_url)
        || ((acc?.verified && acc?.mc_username) ? `https://mc-heads.net/avatar/${encodeURIComponent(acc.mc_username)}/64` : null);

      const { error: dbErr } = await supabase.from('gallery_posts').insert({
        user_id: uid,
        author_name: authorName,
        avatar_url: avatarUrl,
        is_verified: Boolean(acc?.verified),
        caption,
        images: uploaded
      });
      if (dbErr) throw dbErr;

      commGalDraftFiles.forEach(x => URL.revokeObjectURL(x.previewUrl));
      commGalDraftFiles = [];
      renderCommGalPreviews();
      $('comm-gal-caption').value = '';
      form.classList.add('hidden');
      setGalStatus('');
      await loadCommunityGallery();
    } catch (err) {
      setGalStatus(`Ошибка: ${err.message || err}`, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  // Lightbox controls
  const lbModal = $('comm-lightbox-modal');
  const closeLb = () => lbModal?.classList.add('hidden');
  $('comm-lb-close')?.addEventListener('click', closeLb);
  lbModal?.addEventListener('click', (e) => { if (e.target === lbModal) closeLb(); });
  $('comm-lb-prev')?.addEventListener('click', () => {
    if (!commLbImages.length) return;
    commLbIndex = (commLbIndex - 1 + commLbImages.length) % commLbImages.length;
    lbModal?._renderLb?.();
  });
  $('comm-lb-next')?.addEventListener('click', () => {
    if (!commLbImages.length) return;
    commLbIndex = (commLbIndex + 1) % commLbImages.length;
    lbModal?._renderLb?.();
  });
  document.addEventListener('keydown', (e) => {
    if (!lbModal || lbModal.classList.contains('hidden')) return;
    if (e.key === 'Escape') closeLb();
    if (e.key === 'ArrowLeft') $('comm-lb-prev')?.click();
    if (e.key === 'ArrowRight') $('comm-lb-next')?.click();
  });
}

/* ============================================================================
   ADMIN SERVER CONTROL PANEL & BUILDER RESTART REQUESTS
   ============================================================================ */
const SRV_ACTION_LABELS = {
  server_start: '▶ Запуск сервера',
  server_stop: '⏹ Остановка сервера',
  server_restart: '🔄 Перезапуск сервера',
  say: '📣 Объявление в чат',
  rcon: '💻 Команда RCON',
  wl_add: '➕ Вайтлист: добавить',
  wl_remove: '➖ Вайтлист: убрать',
  wl_list: '📋 Вайтлист: список',
  tunnels_restart: '🔗 Перезапуск туннелей',
  render_squaremap: '🗺 Перерисовка 2D-карты',
  render_bluemap: '🧊 Перерисовка 3D-изометрии',
  sync_chunks: '🧱 Обновление чанков',
  render_all_maps: '✨ Полное обновление всех карт',
  request_restart: '🔄 Запрос строителя на перезапуск'
};

const SRV_STATUS_LABELS = {
  pending: { text: 'В очереди', cls: 'pending' },
  approval_needed: { text: 'Ждёт админа', cls: 'pending' },
  running: { text: 'Выполняется…', cls: 'pending' },
  done: { text: 'Готово', cls: 'approved' },
  error: { text: 'Ошибка', cls: 'rejected' },
  rejected: { text: 'Отклонено', cls: 'rejected' }
};

async function queueAdminServerCommand(action, payload = {}) {
  const stEl = $('srv-action-status');
  if (stEl) {
    stEl.className = 'form-feedback';
    stEl.textContent = `Отправляем: ${SRV_ACTION_LABELS[action] || action}…`;
    stEl.classList.remove('hidden');
  }
  const { error } = await supabase.from('server_commands').insert({
    created_by: currentUserId,
    actor_email: currentUserEmail || 'admin',
    actor_role: 'admin',
    action,
    payload,
    status: 'pending'
  });
  if (error) {
    if (stEl) {
      stEl.className = 'form-feedback err';
      stEl.textContent = `Ошибка: ${error.message}`;
    }
    return false;
  }
  if (stEl) {
    stEl.className = 'form-feedback ok';
    stEl.textContent = `Команда «${SRV_ACTION_LABELS[action] || action}» отправлена агенту (~3–5 сек).`;
  }
  await loadServerCommands();
  return true;
}

async function loadServerCommands() {
  if (currentUserRole !== 'admin') return;
  const { data } = await supabase
    .from('server_commands')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(25);
  const rows = data || [];

  // Pending builder restart requests
  const approvals = rows.filter(r => r.status === 'approval_needed');
  const badge = $('admin-tab-server-count');
  if (badge) {
    badge.textContent = String(approvals.length);
    badge.classList.toggle('hidden', approvals.length === 0);
    badge.classList.toggle('alert', approvals.length > 0);
  }

  const appBox = $('srv-restart-requests-box');
  const appList = $('srv-restart-requests-list');
  if (appBox && appList) {
    appBox.classList.toggle('hidden', approvals.length === 0);
    appList.innerHTML = '';
    for (const r of approvals) {
      const div = document.createElement('div');
      div.className = 'srv-approval-row';
      const reason = r.payload?.reason || 'Причина не указана';
      div.innerHTML = `
        <div>
          <strong>${escapeHtml(r.actor_email)}</strong> · <span style="color:var(--text-muted);font-size:12px">${escapeHtml(formatDateTimeRu(r.created_at))}</span>
          <div style="font-size:13.5px;margin-top:3px">Причина: ${escapeHtml(reason)}</div>
        </div>
        <div class="admin-bar-actions">
          <button type="button" class="btn btn-sm btn-primary" data-act="approve">✅ Одобрить и перезапустить</button>
          <button type="button" class="btn btn-sm btn-ghost" data-act="reject">❌ Отклонить</button>
        </div>
      `;
      div.querySelector('[data-act="approve"]').addEventListener('click', async () => {
        await supabase.from('server_commands').update({ status: 'pending' }).eq('id', r.id);
        await loadServerCommands();
      });
      div.querySelector('[data-act="reject"]').addEventListener('click', async () => {
        await supabase.from('server_commands').update({
          status: 'rejected',
          result_text: `Отклонено администратором (${currentUserEmail})`,
          completed_at: new Date().toISOString()
        }).eq('id', r.id);
        await loadServerCommands();
      });
      appList.appendChild(div);
    }
  }

  const logEl = $('srv-cmd-log');
  if (!logEl) return;
  if (!rows.length) {
    logEl.innerHTML = '<div style="color:var(--text-muted);font-size:13px">Команд пока нет.</div>';
    return;
  }
  logEl.innerHTML = rows.map(r => {
    const st = SRV_STATUS_LABELS[r.status] || { text: r.status, cls: 'pending' };
    const extra = r.payload?.command || r.payload?.message || r.payload?.nick || r.payload?.reason || '';
    return `
      <div class="srv-log-row">
        <div class="srv-log-top">
          <span><strong>${escapeHtml(SRV_ACTION_LABELS[r.action] || r.action)}</strong>${extra ? ` · <code>${escapeHtml(extra)}</code>` : ''}</span>
          <span class="badge-status badge-${st.cls}">${escapeHtml(st.text)}</span>
        </div>
        <div style="font-size:11.5px;color:var(--text-muted)">${escapeHtml(r.actor_email)} · ${escapeHtml(formatDateTimeRu(r.created_at))}</div>
        ${r.result_text ? `<div class="srv-log-res">${escapeHtml(r.result_text)}</div>` : ''}
      </div>
    `;
  }).join('');
}

async function loadServerChatLog() {
  const box = $('srv-chat-log');
  const toggle = $('srv-chat-toggle');
  if (!box || currentUserRole !== 'admin') return;
  const enabled = toggle ? toggle.checked : true;
  box.classList.toggle('hidden', !enabled);
  if (!enabled) return;

  const { data, error } = await supabase
    .from('server_chat_log')
    .select('*')
    .order('seq', { ascending: true })
    .limit(50);

  if (error) {
    box.innerHTML = `<div style="color:var(--text-muted);padding:8px">Ошибка загрузки чата: ${escapeHtml(error.message)}</div>`;
    return;
  }
  const rows = data || [];
  if (!rows.length) {
    box.innerHTML = '<div style="color:var(--text-muted);padding:8px">Сообщений в чате сервера пока нет.</div>';
    return;
  }
  box.innerHTML = rows.map(r => {
    const cls = r.kind === 'join' ? 'join' : (r.kind === 'leave' ? 'leave' : '');
    const prefix = r.kind === 'chat'
      ? `<strong>&lt;${escapeHtml(r.author || '')}&gt;</strong> `
      : (r.kind === 'join' ? `➕ <strong>${escapeHtml(r.author || '')}</strong> ` : `➖ <strong>${escapeHtml(r.author || '')}</strong> `);
    return `<div class="srv-chat-line ${cls}"><span class="ts">[${escapeHtml(r.ts)}]</span>${prefix}${escapeHtml(r.message)}</div>`;
  }).join('');
  box.scrollTop = box.scrollHeight;
}

async function loadBuilderRestartHistory() {
  const box = $('builder-restart-history');
  if (!box || !currentUserId) return;
  const { data } = await supabase
    .from('server_commands')
    .select('*')
    .eq('created_by', currentUserId)
    .eq('action', 'request_restart')
    .order('created_at', { ascending: false })
    .limit(5);
  const rows = data || [];
  if (!rows.length) { box.innerHTML = ''; return; }
  box.innerHTML = rows.map(r => {
    const st = SRV_STATUS_LABELS[r.status] || { text: r.status, cls: 'pending' };
    return `
      <div class="srv-log-row">
        <div class="srv-log-top">
          <span>${escapeHtml(r.payload?.reason || 'Перезапуск сервера')}</span>
          <span class="badge-status badge-${st.cls}">${escapeHtml(st.text)}</span>
        </div>
        ${r.result_text ? `<div class="srv-log-res">${escapeHtml(r.result_text)}</div>` : ''}
      </div>
    `;
  }).join('');
}

function initServerControlUI() {
  document.querySelectorAll('[data-srv-cmd]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const cmd = btn.dataset.srvCmd;
      const msg = btn.dataset.confirm;
      if (msg && !confirm(msg)) return;
      await queueAdminServerCommand(cmd, {});
    });
  });

  $('srv-say-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const inp = $('srv-say-input');
    const message = sanitizeText(inp.value, 300);
    if (!message) return;
    if (await queueAdminServerCommand('say', { message })) inp.value = '';
  });

  $('srv-rcon-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const inp = $('srv-rcon-input');
    const command = sanitizeText(inp.value, 300);
    if (!command) return;
    if (await queueAdminServerCommand('rcon', { command })) inp.value = '';
  });

  $('srv-wl-add-btn')?.addEventListener('click', async () => {
    const nick = sanitizeText($('srv-wl-nick')?.value, 32);
    if (!/^[A-Za-z0-9_]{3,32}$/.test(nick)) return alert('Введи корректный ник Minecraft (3–32 символа).');
    if (await queueAdminServerCommand('wl_add', { nick })) $('srv-wl-nick').value = '';
  });

  $('srv-wl-rm-btn')?.addEventListener('click', async () => {
    const nick = sanitizeText($('srv-wl-nick')?.value, 32);
    if (!/^[A-Za-z0-9_]{3,32}$/.test(nick)) return alert('Введи корректный ник Minecraft.');
    if (await queueAdminServerCommand('wl_remove', { nick })) $('srv-wl-nick').value = '';
  });

  $('srv-wl-list-btn')?.addEventListener('click', () => queueAdminServerCommand('wl_list', {}));
  $('srv-log-refresh-btn')?.addEventListener('click', () => loadServerCommands());

  // Toggleable live server chat log (preference persisted in localStorage)
  const chatToggle = $('srv-chat-toggle');
  if (chatToggle) {
    const saved = localStorage.getItem('metro-mine-admin-show-chat');
    chatToggle.checked = saved === null ? true : saved === '1';
    chatToggle.addEventListener('change', () => {
      localStorage.setItem('metro-mine-admin-show-chat', chatToggle.checked ? '1' : '0');
      loadServerChatLog();
    });
  }
  $('srv-chat-refresh-btn')?.addEventListener('click', () => loadServerChatLog());

  // Builder: request server restart with reason
  $('builder-req-restart-btn')?.addEventListener('click', () => {
    const f = $('builder-restart-form');
    f?.classList.toggle('hidden');
    if (!f?.classList.contains('hidden')) loadBuilderRestartHistory();
  });
  $('builder-restart-close')?.addEventListener('click', () => {
    $('builder-restart-form')?.classList.add('hidden');
  });
  $('builder-restart-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const reason = sanitizeText($('builder-restart-reason')?.value, 240);
    const msgEl = $('builder-restart-msg');
    if (!reason || !currentUserId) return;
    const isAdmin = currentUserRole === 'admin';
    const { error } = await supabase.from('server_commands').insert({
      created_by: currentUserId,
      actor_email: currentUserEmail || 'builder',
      actor_role: isAdmin ? 'admin' : 'builder',
      action: isAdmin ? 'server_restart' : 'request_restart',
      payload: { reason },
      status: isAdmin ? 'pending' : 'approval_needed'
    });
    if (error) {
      msgEl.className = 'form-feedback err';
      msgEl.textContent = `Ошибка: ${error.message}`;
    } else {
      msgEl.className = 'form-feedback ok';
      msgEl.textContent = isAdmin
        ? 'Команда перезапуска отправлена серверу!'
        : 'Запрос отправлен администраторам (в Telegram и в пульт сайта)!';
      $('builder-restart-reason').value = '';
      await loadBuilderRestartHistory();
    }
    msgEl.classList.remove('hidden');
  });

  // Auto-refresh server command & chat logs every 4s while Admin Server tab is open
  setInterval(() => {
    if (currentUserRole === 'admin' && !$('admin-panel-server')?.classList.contains('hidden') && $('tab-admin')?.classList.contains('active')) {
      loadServerCommands();
      loadServerChatLog();
    }
  }, 4000);
}

function init() {
  initTheme();
  initTabs();
  initNewsUI();
  initNewsCommentsUI();
  initHistoryUI();
  initCommunityGalleryUI();
  initServerControlUI();
  initProfileUI();
  initWhitelistForm();
  initAdminPanel();
  initAdminSupportHandlers();
  initSupportWidget();
  initBannerSlideshow();

  // Metro Renderer
  metroRenderer = new MetroMapRenderer($('metro-svg'), $('metro-viewport'), {
    onStationClick: showStationPopover
  });
  metroRenderer.setData(DEMO_METRO_DATA);
  populateMetroUI(DEMO_METRO_DATA);
  renderHomeLinesStrip(DEMO_METRO_DATA);

  // Era style switcher (2003 / 2015 / 2020)
  const eraButtons = document.querySelectorAll('.era-switcher [data-era]');
  const syncEraBtns = () => {
    eraButtons.forEach(b => {
      b.classList.toggle('active', b.dataset.era === metroRenderer.eraStyle);
      b.setAttribute('aria-pressed', String(b.classList.contains('active')));
    });
  };
  syncEraBtns();
  eraButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      metroRenderer.setEraStyle(btn.dataset.era);
      syncEraBtns();
    });
  });

  $('metro-zoom-in').addEventListener('click', () => metroRenderer.zoomBy(1.25));
  $('metro-zoom-out').addEventListener('click', () => metroRenderer.zoomBy(0.8));
  $('metro-zoom-fit').addEventListener('click', () => metroRenderer.fitToView());
  $('lines-show-all').addEventListener('click', () => { metroRenderer.clearHighlight(); updateLineLegendState(); });
  const closePopover = () => {
    $('station-popover').classList.add('hidden');
    const station = [...document.querySelectorAll('.metro-label')].find(el => el.dataset.station === selectedStationForPopover?.id);
    station?.focus({ preventScroll: true });
  };
  $('popover-close').addEventListener('click', closePopover);
  $('metro-viewport').addEventListener('keydown', e => {
    if (e.key === 'Escape' && !$('station-popover').classList.contains('hidden')) closePopover();
  });
  $('popover-set-from').addEventListener('click', () => {
    if (!selectedStationForPopover) return;
    $('route-from').value = selectedStationForPopover.id;
    $('station-popover').classList.add('hidden');
  });
  $('popover-set-to').addEventListener('click', () => {
    if (!selectedStationForPopover) return;
    $('route-to').value = selectedStationForPopover.id;
    $('station-popover').classList.add('hidden');
    if ($('route-from').value) runRouteSearch();
  });

  $('route-find-btn').addEventListener('click', runRouteSearch);
  $('route-clear-btn').addEventListener('click', () => {
    $('route-from').value = '';
    $('route-to').value = '';
    $('route-result').classList.add('hidden');
    metroRenderer.clearHighlight();
    updateLineLegendState();
  });
  $('route-swap').addEventListener('click', () => {
    const tmp = $('route-from').value;
    $('route-from').value = $('route-to').value;
    $('route-to').value = tmp;
    if ($('route-from').value && $('route-to').value) runRouteSearch();
  });

  // World map mode switcher (Squaremap / BlueMap 3D / MTR 4 Live Trains / Offline Chunks & Rails)
  const setWorldMode = (mode) => {
    activeWorldMode = mode;
    const isLive = mode === 'live';
    const isIso = mode === 'iso';
    const isTrains = mode === 'trains';
    const isChunks = mode === 'chunks';
    $('world-mode-live').classList.toggle('active', isLive);
    $('world-mode-iso').classList.toggle('active', isIso);
    $('world-mode-trains')?.classList.toggle('active', isTrains);
    $('world-mode-chunks').classList.toggle('active', isChunks);
    document.querySelectorAll('.mode-pills button').forEach(button => {
      button.setAttribute('aria-pressed', String(button.classList.contains('active')));
    });
    $('world-live-viewport').classList.toggle('hidden', !isLive);
    $('world-iso-viewport').classList.toggle('hidden', !isIso);
    $('world-trains-viewport')?.classList.toggle('hidden', !isTrains);
    $('chunks-viewport').classList.toggle('hidden', !isChunks);
    $('world-live-tools').style.display = (isLive || isIso) ? 'flex' : 'none';
    $('chunks-canvas-tools').style.display = isChunks ? 'flex' : 'none';
    const { sq, bm } = getMapUrls();
    if (isLive && sq) $('squaremap-open-ext').href = sq;
    if (isIso && bm) $('squaremap-open-ext').href = bm;
    if (isLive || isIso) setTimeout(() => ensureVisibleMapLoaded(), 40);
    if (isTrains) {
      setTimeout(() => {
        liveTrainsMap?.resize();
        liveTrainsMap?.fitToNetwork();
        liveTrainsMap?.start();
        window._fetchLiveTrainsNow?.();
      }, 40);
    } else {
      liveTrainsMap?.stop();
    }
    if (isChunks) setTimeout(() => chunksRenderer?.resize(), 30);
  };
  $('world-mode-live').addEventListener('click', () => setWorldMode('live'));
  $('world-mode-iso').addEventListener('click', () => setWorldMode('iso'));
  $('world-mode-trains')?.addEventListener('click', () => setWorldMode('trains'));
  $('world-mode-chunks').addEventListener('click', () => setWorldMode('chunks'));

  // Chunks Renderer
  chunksRenderer = new ChunksMapRenderer($('chunks-canvas'), $('chunks-viewport'), (x, z) => {
    $('chunks-cursor').textContent = `X: ${x}, Z: ${z}`;
  });
  chunksRenderer.setChunksData(null);
  chunksRenderer.setMetroData(DEMO_METRO_DATA);
  $('chunks-count').textContent = chunksRenderer.chunks.length.toLocaleString('ru-RU');
  initLiveTrainsMap();
  initBuildsPlanner();

  $('chunks-zoom-in').addEventListener('click', () => chunksRenderer.zoomBy(1.3));
  $('chunks-zoom-out').addEventListener('click', () => chunksRenderer.zoomBy(0.75));
  $('chunks-zoom-fit').addEventListener('click', () => chunksRenderer.fitToChunks());
  $('chunks-reset-view').addEventListener('click', () => chunksRenderer.resetView());
  $('chunks-show-metro').addEventListener('change', (e) => { chunksRenderer.showMetro = e.target.checked; chunksRenderer.render(); });
  $('chunks-show-grid').addEventListener('change', (e) => { chunksRenderer.showGrid = e.target.checked; chunksRenderer.render(); });

  // Copy IP button
  $('copy-ip-btn').addEventListener('click', async () => {
    const ip = $('server-ip-text').textContent.trim();
    await navigator.clipboard.writeText(ip);
    const btn = $('copy-ip-btn');
    btn.textContent = 'Скопировано!';
    setTimeout(() => { btn.textContent = 'Скопировать'; }, 1600);
  });

  $('open-install-guide-btn')?.addEventListener('click', () => {
    $('install-guide-modal')?.classList.remove('hidden');
  });
  const closeInstallGuide = () => $('install-guide-modal')?.classList.add('hidden');
  $('install-guide-close')?.addEventListener('click', closeInstallGuide);
  $('install-guide-modal')?.addEventListener('click', (e) => {
    if (e.target === $('install-guide-modal')) closeInstallGuide();
  });
  $('guide-open-support-btn')?.addEventListener('click', () => {
    closeInstallGuide();
    $('support-fab')?.click();
  });

  // Load live/offline data from Supabase and refresh every 45s
  loadServerState();
  setInterval(loadServerState, 45000);
}

init();
