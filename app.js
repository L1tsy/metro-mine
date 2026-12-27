import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.1/+esm';
import { MetroMapRenderer, DEMO_METRO_DATA } from './metro-renderer.js?v=10';
import { ChunksMapRenderer } from './chunks-map.js?v=4';

// Public Supabase credentials (publishable key — RLS protects all writes/admin tables)
const SUPABASE_URL = 'https://efiwcnouyiejzqvcbvop.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_HHR3LAL5tJa65VVrZdmdig_Z9-dKypb';

const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);

// DOM Helpers
const $ = (id) => document.getElementById(id);

let metroRenderer = null;
let chunksRenderer = null;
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
  bluemap_url: ''
};
let activeWorldMode = 'live';
let loadedSqUrl = '';
let loadedBmUrl = '';

function getMapUrls() {
  const isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  return {
    sq: currentConfig.squaremap_url || (isLocal ? 'http://localhost:8081' : ''),
    bm: currentConfig.bluemap_url || (isLocal ? 'http://localhost:8082' : '')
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
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  $('theme-icon-sun').style.display = theme === 'dark' ? 'none' : 'block';
  $('theme-icon-moon').style.display = theme === 'dark' ? 'block' : 'none';
  const themeAction = theme === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему';
  $('theme-toggle').setAttribute('aria-label', themeAction);
  $('theme-toggle').title = themeAction;
  chunksRenderer?.render();
}

/* ---------------- Tab Navigation ---------------- */
function ensureVisibleMapLoaded() {
  const worldTabActive = $('tab-chunks')?.classList.contains('active');
  if (!worldTabActive) return;
  const { sq, bm } = getMapUrls();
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
  document.querySelectorAll('.nav-tab').forEach(btn => {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
    btn.tabIndex = active ? 0 : -1;
  });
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
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
  $('brand-home').addEventListener('click', () => switchTab('metro'));
  $('goto-whitelist-btn').addEventListener('click', () => switchTab('whitelist'));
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
    $('radmin-net-name').textContent = currentConfig.radmin_network || 'MetroMine MTR';
    if ($('radmin-pass-name')) $('radmin-pass-name').textContent = currentConfig.radmin_password || '123123';
    $('mc-ver-name').textContent = currentConfig.mc_version || '1.20.1 (Fabric)';

    const { sq: sqUrl, bm: bmUrl } = getMapUrls();
    if (!sqUrl && !bmUrl) {
      $('world-mode-chunks')?.click();
    } else {
      ensureVisibleMapLoaded();
    }

    const modsLink = $('mods-download-link');
    const rpLink = $('rp-download-link');
    if (currentConfig.mods_url) {
      modsLink.href = currentConfig.mods_url;
      modsLink.classList.remove('disabled');
    } else {
      modsLink.href = '#';
      modsLink.onclick = (e) => { e.preventDefault(); $('downloads-hint').textContent = 'Админ скоро добавит ссылку на архив модов.'; };
    }
    if (currentConfig.resourcepacks_url) {
      rpLink.href = currentConfig.resourcepacks_url;
    } else {
      rpLink.href = '#';
      rpLink.onclick = (e) => { e.preventDefault(); $('downloads-hint').textContent = 'Админ скоро добавит ссылку на ресурспаки.'; };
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
    populateMetroUI(mtr);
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
    $('chunks-count').textContent = chunksRenderer.chunks.length.toLocaleString('ru-RU');
  }
}

/* ---------------- Whitelist Form ---------------- */
function initWhitelistForm() {
  const form = $('whitelist-form');
  const fb = $('wl-feedback');

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const mc_username = $('wl-username').value.trim();
    const contact = $('wl-contact').value.trim() || null;
    const note = $('wl-note').value.trim() || null;

    const btn = $('wl-submit-btn');
    btn.disabled = true;
    btn.textContent = 'Отправка…';
    fb.classList.add('hidden');

    const { error } = await supabase.from('whitelist_requests').insert({
      mc_username,
      contact,
      note
    });

    btn.disabled = false;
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

/* ---------------- Admin Panel (Supabase Auth) ---------------- */
function initAdminPanel() {
  const modal = $('admin-modal');
  const setOpen = (open) => {
    modal.classList.toggle('hidden', !open);
    $('content').inert = open;
    document.querySelector('.topbar').inert = open;
    $(open ? 'admin-close-btn' : 'open-admin-btn').focus();
  };
  modal.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') setOpen(false);
    if (e.key !== 'Tab') return;
    const items = [...modal.querySelectorAll('button:enabled, input:enabled')].filter(el => el.getClientRects().length);
    const first = items[0], last = items.at(-1);
    if (e.shiftKey && e.target === first || !e.shiftKey && e.target === last) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
    }
  });
  $('open-admin-btn').addEventListener('click', async () => {
    setOpen(true);
    await refreshAdminSession();
  });
  $('admin-close-btn').addEventListener('click', () => setOpen(false));
  modal.addEventListener('click', (e) => { if (e.target === modal) setOpen(false); });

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

  $('admin-refresh-btn').addEventListener('click', loadAdminRequests);

  $('admin-config-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const updated = {
      ...currentConfig,
      radmin_ip: $('cfg-ip').value.trim(),
      radmin_network: $('cfg-radmin').value.trim(),
      mods_url: $('cfg-mods-url').value.trim(),
      resourcepacks_url: $('cfg-rp-url').value.trim()
    };
    const { error } = await supabase.from('server_state').upsert({
      key: 'config',
      payload: updated,
      updated_at: new Date().toISOString()
    });
    $('cfg-save-status').textContent = error ? `Ошибка: ${error.message}` : 'Сохранено!';
    if (!error) await loadServerState();
  });
}

async function refreshAdminSession() {
  const { data: { session } } = await supabase.auth.getSession();
  const loggedIn = Boolean(session);
  $('admin-login-view').classList.toggle('hidden', loggedIn);
  $('admin-dashboard-view').classList.toggle('hidden', !loggedIn);

  if (loggedIn) {
    $('admin-user-email').textContent = session.user.email;
    $('cfg-ip').value = currentConfig.radmin_ip || '';
    $('cfg-radmin').value = currentConfig.radmin_network || '';
    $('cfg-mods-url').value = currentConfig.mods_url || '';
    $('cfg-rp-url').value = currentConfig.resourcepacks_url || '';
    await loadAdminRequests();
  }
}

async function loadAdminRequests() {
  const box = $('admin-requests-list');
  box.innerHTML = '<div style="color:var(--text-muted);font-size:13px">Загрузка…</div>';

  const { data, error } = await supabase
    .from('whitelist_requests')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(50);

  if (error) {
    box.innerHTML = `<div style="color:var(--accent);font-size:13px">Нет доступа (${escapeHtml(error.message)}). Убедись, что у аккаунта задана роль admin.</div>`;
    return;
  }

  if (!data.length) {
    box.innerHTML = '<div style="color:var(--text-muted);font-size:13px">Заявок пока нет.</div>';
    return;
  }

  box.innerHTML = '';
  const statuses = { pending: 'На проверке', approved: 'Одобрена', rejected: 'Отклонена' };
  for (const r of data) {
    const row = document.createElement('div');
    row.className = 'req-row';
    const meta = [r.contact, r.note].filter(Boolean).join(' · ') || 'Без комментария';
    row.innerHTML = `
      <div class="req-info">
        <span class="req-nick">${escapeHtml(r.mc_username)}</span>
        <span class="req-meta">${escapeHtml(meta)}</span>
      </div>
      <div class="req-actions">
        <span class="badge-status badge-${escapeHtml(r.status)}">${escapeHtml(statuses[r.status] || r.status)}</span>
        ${r.status !== 'approved' ? `<button class="btn btn-sm btn-primary" data-act="approved" aria-label="Одобрить заявку">${icon('check')}</button>` : ''}
        ${r.status !== 'rejected' ? `<button class="btn btn-sm btn-ghost" data-act="rejected" aria-label="Отклонить заявку">${icon('close')}</button>` : ''}
      </div>
    `;
    row.querySelectorAll('button[data-act]').forEach(btn => {
      btn.addEventListener('click', async () => {
        await supabase.from('whitelist_requests').update({
          status: btn.dataset.act,
          reviewed_at: new Date().toISOString()
        }).eq('id', r.id);
        await loadAdminRequests();
      });
    });
    box.appendChild(row);
  }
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

async function initBannerSlideshow() {
  const containers = [...document.querySelectorAll('[data-slideshow]')];
  if (!containers.length) return;

  let slides = DEFAULT_SLIDES;
  try {
    const r = await fetch('./gallery/slides.json?v=5');
    if (r.ok) {
      const parsed = await r.json();
      if (Array.isArray(parsed) && parsed.length > 0) slides = parsed;
    }
  } catch (_) {}

  containers.forEach((box) => {
    box.innerHTML = '';
    const imgs = slides.map((s, idx) => {
      const img = document.createElement('img');
      img.className = 'slide-img' + (idx === 0 ? ' active' : '');
      img.src = s.src;
      img.alt = s.caption || 'Metro Mine';
      img.setAttribute('aria-hidden', 'true'); // The visible caption names the current slide.
      img.width = 960;
      img.height = 340;
      img.loading = idx === 0 ? 'eager' : 'lazy';
      box.appendChild(img);
      return img;
    });

    const grad = document.createElement('div');
    grad.className = 'slide-gradient';
    box.appendChild(grad);

    const captionEl = document.createElement('span');
    captionEl.className = 'slide-caption';
    captionEl.textContent = slides[0]?.caption || '';
    box.appendChild(captionEl);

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
    box.appendChild(dotsWrap);

    let current = 0;
    let paused = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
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
    if (slides.length > 1) box.appendChild(pause);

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

    box.addEventListener('click', () => show(current + 1));
    box.addEventListener('mouseenter', () => { hovered = true; });
    box.addEventListener('mouseleave', () => { hovered = false; });

    if (slides.length > 1) {
      setInterval(() => {
        if (!paused && !hovered && !box.querySelector('.slide-dot:focus-visible') && box.offsetParent !== null) show(current + 1);
      }, 5500);
    }
  });
}

/* ---------------- Bootstrap ---------------- */
function init() {
  initTheme();
  initTabs();
  initWhitelistForm();
  initAdminPanel();
  initBannerSlideshow();

  // Metro Renderer
  metroRenderer = new MetroMapRenderer($('metro-svg'), $('metro-viewport'), {
    onStationClick: showStationPopover
  });
  metroRenderer.setData(DEMO_METRO_DATA);
  populateMetroUI(DEMO_METRO_DATA);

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

  // World map mode switcher (Top-down Squaremap vs Isometric 3D BlueMap vs Offline Chunks + 688 Rails)
  const setWorldMode = (mode) => {
    activeWorldMode = mode;
    const isLive = mode === 'live';
    const isIso = mode === 'iso';
    const isChunks = mode === 'chunks';
    $('world-mode-live').classList.toggle('active', isLive);
    $('world-mode-iso').classList.toggle('active', isIso);
    $('world-mode-chunks').classList.toggle('active', isChunks);
    document.querySelectorAll('.mode-pills button').forEach(button => {
      button.setAttribute('aria-pressed', String(button.classList.contains('active')));
    });
    $('world-live-viewport').classList.toggle('hidden', !isLive);
    $('world-iso-viewport').classList.toggle('hidden', !isIso);
    $('chunks-viewport').classList.toggle('hidden', !isChunks);
    $('world-live-tools').style.display = (isLive || isIso) ? 'flex' : 'none';
    $('chunks-canvas-tools').style.display = isChunks ? 'flex' : 'none';
    const { sq, bm } = getMapUrls();
    if (isLive && sq) $('squaremap-open-ext').href = sq;
    if (isIso && bm) $('squaremap-open-ext').href = bm;
    if (isLive || isIso) setTimeout(() => ensureVisibleMapLoaded(), 40);
    if (isChunks) setTimeout(() => chunksRenderer?.resize(), 30);
  };
  $('world-mode-live').addEventListener('click', () => setWorldMode('live'));
  $('world-mode-iso').addEventListener('click', () => setWorldMode('iso'));
  $('world-mode-chunks').addEventListener('click', () => setWorldMode('chunks'));

  // Chunks Renderer
  chunksRenderer = new ChunksMapRenderer($('chunks-canvas'), $('chunks-viewport'), (x, z) => {
    $('chunks-cursor').textContent = `X: ${x}, Z: ${z}`;
  });
  chunksRenderer.setChunksData(null);
  chunksRenderer.setMetroData(DEMO_METRO_DATA);
  $('chunks-count').textContent = chunksRenderer.chunks.length.toLocaleString('ru-RU');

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

  // Load live/offline data from Supabase and refresh every 45s
  loadServerState();
  setInterval(loadServerState, 45000);
}

init();
