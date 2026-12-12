'use strict';
/* 生活習慣紀錄 — 網頁儀表板（原生 JS，無框架） */

const $ = (sel, root = document) => root.querySelector(sel);
const state = { tab: 'overview', categories: [], stats: null, records: [] };

/** 建立 DOM（文字一律用 textContent，避免 XSS） */
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body !== undefined || method !== 'GET' ? { 'content-type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.startsWith('/api/login')) { showLogin(); throw new Error(data.error || '請先登入'); }
  if (!res.ok) throw new Error(data.error || `錯誤 ${res.status}`);
  return data;
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2200);
}

// ---------- 格式 ----------
const WD = ['日', '一', '二', '三', '四', '五', '六'];
const ymdParts = (ymd) => ymd.split('-').map(Number);
const weekdayOf = (ymd) => { const [y, m, d] = ymdParts(ymd); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };
const md = (ymd) => { const [, m, d] = ymdParts(ymd); return `${m}/${d}`; };
const prettyDay = (ymd) => `${md(ymd)} (${WD[weekdayOf(ymd)]})`;
const fmtDuration = (min) => {
  if (min == null) return '';
  if (min < 60) return `${Math.round(min)} 分鐘`;
  const hh = Math.floor(min / 60), mm = Math.round(min % 60);
  return mm ? `${hh} 小時 ${mm} 分` : `${hh} 小時`;
};
const fmtAmount = (n) => (n == null ? '' : `$${Number(n).toLocaleString('en-US')}`);
const fmtAgo = (d) => (d == null ? '尚無紀錄' : d <= 0 ? '今天' : d === 1 ? '昨天' : `${d} 天前`);
const catLabel = (c) => (c ? `${c.emoji ? c.emoji + ' ' : ''}${c.name}` : '❔ 未分類');
const catById = (id) => state.categories.find((c) => c.id === id) || null;
function addDays(ymd, n) {
  const [y, m, d] = ymdParts(ymd);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

// ---------- 登入 ----------
function showLogin(message = '') {
  const s = state.session || {};
  $('#app').hidden = true;
  $('#login').hidden = false;
  $('#login-busy').hidden = true;
  $('#line-login-help').hidden = !s.lineLogin;
  $('#login-form').hidden = !s.passwordLogin;
  $('#login-error').textContent = message;
  if (s.passwordLogin && !s.lineLogin) $('#login-form [name=password]').focus();
}

$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#login-error').textContent = '';
  try {
    await api('/api/login', { method: 'POST', body: { password: e.target.password.value } });
    e.target.reset();
    start();
  } catch (err) { $('#login-error').textContent = err.message; }
});

$('#logout').addEventListener('click', async () => { await api('/api/logout', { method: 'POST', body: {} }); showLogin(); });

// ---------- 分頁 ----------
function setTab(tab) {
  state.tab = tab;
  for (const b of document.querySelectorAll('.tabs button')) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  for (const s of document.querySelectorAll('.tab')) s.hidden = s.id !== `tab-${tab}`;
  if (location.hash !== `#${tab}`) history.replaceState(null, '', `#${tab}`);
  refresh();
}
for (const b of document.querySelectorAll('.tabs button')) b.addEventListener('click', () => setTab(b.dataset.tab));

async function refresh() {
  try {
    state.categories = await api('/api/categories');
    if (state.tab === 'overview') await loadOverview();
    if (state.tab === 'records') await loadRecords();
    if (state.tab === 'categories') renderCategories();
  } catch (err) { toast(err.message); }
}

// ---------- 總覽 ----------
async function loadOverview() {
  state.stats = await api(`/api/stats?days=${$('#heat-days').value}`);
  renderKpis();
  renderHabitCards();
  renderHeatmap();
}
$('#heat-days').addEventListener('change', loadOverview);

function renderKpis() {
  const t = state.stats.totals;
  const kpi = (label, n) => h('div', { class: 'card kpi' },
    h('div', { class: 'label' }, label), h('div', { class: 'value' }, n, h('span', { class: 'unit' }, '筆')));
  $('#kpis').replaceChildren(kpi('今天', t.today), kpi('本週', t.thisWeek), kpi('本月', t.thisMonth));
}

function renderHabitCards() {
  const cards = state.stats.categories.filter((c) => !c.archived).map((c) => {
    const target = c.target_per_week;
    const meta = [];
    if (c.avgIntervalDays != null) meta.push(`平均每 ${c.avgIntervalDays} 天一次`);
    meta.push(`上週 ${c.lastWeek} 次・本月 ${c.thisMonth} 次`);
    const extras = [];
    if (c.monthMinutes) extras.push(`本月 ${fmtDuration(c.monthMinutes)}`);
    if (c.monthAmount) extras.push(`本月 ${fmtAmount(c.monthAmount)}`);
    if (extras.length) meta.push(extras.join('・'));

    let badge = null;
    if (target && c.thisWeek >= target) badge = h('span', { class: 'badge good' }, '✓ 本週目標達成');
    else if (c.avgIntervalDays != null && c.daysSinceLast != null && c.daysSinceLast > Math.max(2, c.avgIntervalDays * 1.5)) {
      badge = h('span', { class: 'badge warn' }, `⚠ 比平常久了（已 ${c.daysSinceLast} 天）`);
    }

    return h('div', { class: 'card habit' },
      h('div', { class: 'habit-head' },
        h('span', { class: 'emoji', 'aria-hidden': 'true' }, c.emoji || '•'), c.name,
        h('span', { class: 'ago' }, `上次：${fmtAgo(c.daysSinceLast)}`)),
      h('div', { class: 'habit-main' },
        h('span', { class: 'big' }, c.thisWeek),
        h('span', { class: 'of' }, target ? `/ ${target} 次・本週` : '次・本週')),
      target ? h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(target), 'aria-valuenow': String(c.thisWeek) },
        h('span', { style: `width:${Math.min(100, (c.thisWeek / target) * 100)}%` })) : null,
      badge,
      h('div', { class: 'habit-meta' }, meta.map((m) => h('div', {}, m))));
  });
  $('#habit-cards').replaceChildren(...(cards.length ? cards : [h('p', { class: 'muted' }, '還沒有分類')]));
}

function renderHeatmap() {
  const st = state.stats;
  const rows = st.categories.filter((c) => !c.archived || c.total);
  const days = st.days;
  const grid = h('div', { class: 'heat', style: `grid-template-columns: auto repeat(${days.length}, 18px)` });

  grid.append(h('div', { class: 'rowlabel' }));
  days.forEach((d) => {
    const isMon = weekdayOf(d) === 1;
    grid.append(h('div', { class: 'collabel' }, isMon || d === days[0] ? md(d) : ''));
  });

  for (const c of rows) {
    grid.append(h('div', { class: 'rowlabel' }, catLabel(c)));
    c.daily.forEach((n, i) => {
      const d = days[i];
      const level = n >= 3 ? 3 : n;
      const label = `${c.name}・${prettyDay(d)}・${n} 次`;
      grid.append(h('button', {
        type: 'button',
        class: `cell l${level}${d === st.today ? ' today' : ''}`,
        'aria-label': label,
        onmouseenter: (e) => showTip(e.currentTarget, label),
        onfocus: (e) => showTip(e.currentTarget, label),
        onmouseleave: hideTip, onblur: hideTip,
        onclick: () => openRecordsFor(c.id, d),
      }));
    });
  }
  $('#heatmap').replaceChildren(grid);
  // 捲到最右邊（最新的日期）
  const sc = $('.heat-scroll'); sc.scrollLeft = sc.scrollWidth;
}

function showTip(el, text) {
  const r = el.getBoundingClientRect();
  const tip = $('#tooltip');
  tip.textContent = text;
  tip.style.left = `${Math.min(Math.max(r.left + r.width / 2, 80), innerWidth - 80)}px`;
  tip.style.top = `${r.top}px`;
  tip.hidden = false;
}
function hideTip() { $('#tooltip').hidden = true; }
addEventListener('scroll', hideTip, { passive: true });

function openRecordsFor(categoryId, ymd) {
  const f = $('#filters');
  f.category.value = categoryId == null ? 'none' : String(categoryId);
  f.from.value = ymd; f.to.value = ymd; f.q.value = '';
  hideTip();
  setTab('records');
}

// ---------- 紀錄 ----------
function fillCategorySelect(sel, { withAll = false, value } = {}) {
  const opts = [];
  if (withAll) opts.push(h('option', { value: '' }, '全部分類'));
  opts.push(h('option', { value: withAll ? 'none' : '' }, '❔ 未分類'));
  for (const c of state.categories) {
    if (c.archived && String(value) !== String(c.id)) continue;
    opts.push(h('option', { value: String(c.id) }, catLabel(c) + (c.archived ? '（封存）' : '')));
  }
  const prev = value !== undefined ? value : sel.value;
  sel.replaceChildren(...opts);
  sel.value = prev == null ? '' : String(prev);
  if (sel.selectedIndex === -1) sel.selectedIndex = 0;
}

async function loadRecords() {
  const f = $('#filters');
  fillCategorySelect(f.category, { withAll: true });
  const q = new URLSearchParams();
  for (const k of ['category', 'from', 'to', 'q']) if (f[k].value) q.set(k, f[k].value);
  q.set('limit', '1000');
  state.records = await api(`/api/records?${q}`);
  renderRecords();
}

let filterTimer;
$('#filters').addEventListener('input', () => { clearTimeout(filterTimer); filterTimer = setTimeout(loadRecords, 250); });
$('#filters').addEventListener('submit', (e) => e.preventDefault());
$('#filter-clear').addEventListener('click', () => { $('#filters').reset(); loadRecords(); });

function renderRecords() {
  const recs = state.records;
  const uncategorized = recs.filter((r) => r.category_id == null).length;
  $('#records-summary').textContent = `共 ${recs.length} 筆${recs.length >= 1000 ? '（只顯示最近 1000 筆）' : ''}${uncategorized ? `・${uncategorized} 筆未分類，點一下就能修改` : ''}`;

  if (!recs.length) { $('#records').replaceChildren(h('div', { class: 'card empty' }, '沒有符合的紀錄')); return; }

  const today = state.stats ? state.stats.today : new Date().toISOString().slice(0, 10);
  const groups = new Map();
  for (const r of recs) {
    const d = r.local.slice(0, 10);
    if (!groups.has(d)) groups.set(d, []);
    groups.get(d).push(r);
  }
  const out = [];
  for (const [d, list] of groups) {
    const suffix = d === today ? '・今天' : d === addDays(today, -1) ? '・昨天' : '';
    out.push(h('div', { class: 'day' },
      h('h3', { class: 'day-title' }, `${prettyDay(d)}${suffix}　${list.length} 筆`),
      h('ul', { class: 'card rec-list' }, list.map(recordRow))));
  }
  $('#records').replaceChildren(...out);
}

function recordRow(r) {
  const c = catById(r.category_id);
  const meta = [fmtDuration(r.duration_min), fmtAmount(r.amount)].filter(Boolean).join('・');
  const raw = (r.raw_text || '').trim();
  const showRaw = r.note && raw && raw !== r.note.trim();
  return h('li', {
    class: 'rec', tabindex: '0', role: 'button', 'aria-label': `編輯 ${catLabel(c)} ${r.note || ''}`,
    onclick: () => openRecordDialog(r),
    onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openRecordDialog(r); } },
  },
  h('span', { class: 'time' }, r.local.slice(11)),
  h('span', { class: 'chip' + (c ? '' : ' none') }, catLabel(c)),
  h('div', { class: 'body' },
    r.note ? h('div', { class: 'note' }, r.note) : raw ? h('div', { class: 'raw' }, `原文：${raw}`) : null,
    showRaw ? h('div', { class: 'raw' }, `原文：${raw}`) : null),
  h('div', { class: 'meta' }, meta, h('div', { class: 'src muted' }, r.source === 'web' ? '網頁' : 'LINE')));
}

// ---------- 編輯對話框 ----------
const dlg = $('#record-dialog');
let editing = null;

function nowLocal() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function openRecordDialog(rec) {
  editing = rec;
  const f = $('#record-form');
  $('#record-dialog-title').textContent = rec ? '編輯紀錄' : '新增紀錄';
  fillCategorySelect(f.category_id, { value: rec ? rec.category_id : ($('#filters').category.value || '') });
  if (!rec && f.category_id.value === 'none') f.category_id.value = '';
  f.local.value = rec ? rec.local : nowLocal();
  f.note.value = rec ? rec.note : '';
  f.duration_min.value = rec && rec.duration_min != null ? rec.duration_min : '';
  f.amount.value = rec && rec.amount != null ? rec.amount : '';
  $('#record-raw').textContent = rec && rec.raw_text ? `LINE 原文：${rec.raw_text}` : '';
  $('#record-delete').hidden = !rec;
  $('#record-error').textContent = '';
  dlg.showModal();
}

$('#add-record').addEventListener('click', () => openRecordDialog(null));
$('#record-cancel').addEventListener('click', () => dlg.close());

$('#record-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const body = {
    category_id: f.category_id.value === '' ? null : Number(f.category_id.value),
    local: f.local.value,
    note: f.note.value.trim(),
    duration_min: f.duration_min.value === '' ? null : Number(f.duration_min.value),
    amount: f.amount.value === '' ? null : Number(f.amount.value),
  };
  try {
    if (editing) await api(`/api/records/${editing.id}`, { method: 'PATCH', body });
    else await api('/api/records', { method: 'POST', body });
    dlg.close();
    toast(editing ? '已更新' : '已新增');
    refresh();
  } catch (err) { $('#record-error').textContent = err.message; }
});

$('#record-delete').addEventListener('click', async () => {
  if (!editing || !confirm('確定要刪除這筆紀錄嗎？')) return;
  try {
    await api(`/api/records/${editing.id}`, { method: 'DELETE' });
    dlg.close();
    toast('已刪除');
    refresh();
  } catch (err) { $('#record-error').textContent = err.message; }
});

// ---------- 分類管理 ----------
function renderCategories() {
  $('#categories').replaceChildren(...state.categories.map((c) => categoryCard(c)));
}

function categoryCard(c) {
  const isNew = !c.id;
  const form = h('form', { class: 'card cat' + (c.archived ? ' archived' : '') });
  const unitSel = h('select', { name: 'unit' },
    h('option', { value: '' }, '留在備註'), h('option', { value: 'amount' }, '金額（元）'), h('option', { value: 'minutes' }, '時長（分鐘）'));
  unitSel.value = c.unit || '';

  form.append(
    h('label', {}, '圖示', h('input', { name: 'emoji', value: c.emoji || '', class: 'emoji-input', maxlength: '16' })),
    h('label', { class: 'name' }, '名稱', h('input', { name: 'name', value: c.name || '', required: true, maxlength: '30' })),
    h('label', { class: 'kw' }, '關鍵字（用逗號或換行分隔）',
      h('textarea', { name: 'keywords', rows: '2', placeholder: '例：跑步, 健身, 游泳' }, (c.keywords || '').split(',').filter(Boolean).join(', '))),
    h('div', { class: 'opts' },
      h('label', {}, '沒寫單位的數字', unitSel),
      h('label', {}, '每週目標（次）', h('input', { name: 'target_per_week', type: 'number', min: '0', step: '1', value: c.target_per_week ?? '', placeholder: '不設定' })),
      isNew ? null : h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'archived', checked: !!c.archived }), '封存'),
      h('span', { class: 'spacer' }),
      isNew ? h('button', { type: 'button', class: 'btn ghost small', onclick: () => form.remove() }, '取消')
        : h('button', { type: 'button', class: 'btn danger ghost small', onclick: () => deleteCategory(c) }, '刪除'),
      h('button', { type: 'submit', class: 'btn primary small' }, isNew ? '新增' : '儲存')),
  );

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = {
      name: form.elements.name.value, emoji: form.emoji.value, keywords: form.keywords.value, unit: form.unit.value,
      target_per_week: form.target_per_week.value === '' ? null : Number(form.target_per_week.value),
    };
    if (!isNew) body.archived = form.archived.checked;
    try {
      if (isNew) await api('/api/categories', { method: 'POST', body });
      else await api(`/api/categories/${c.id}`, { method: 'PATCH', body });
      toast(isNew ? '已新增分類' : '已儲存');
      refresh();
    } catch (err) { toast(err.message); }
  });
  return form;
}

async function deleteCategory(c) {
  if (!confirm(`確定刪除「${c.name}」？\n這個分類的紀錄不會被刪掉，會變成「未分類」。\n（如果只是暫時不用，可以改勾「封存」）`)) return;
  try {
    await api(`/api/categories/${c.id}`, { method: 'DELETE' });
    toast('已刪除分類');
    refresh();
  } catch (err) { toast(err.message); }
}

$('#add-category').addEventListener('click', () => {
  const card = categoryCard({ name: '', emoji: '', keywords: '', unit: '', target_per_week: null });
  $('#categories').append(card);
  card.elements.name.focus();
});

// ---------- 啟動 ----------
async function start() {
  // 從 LINE 登入連結進來：網址帶有 ?login=…，先從網址列拿掉（避免留在瀏覽紀錄），再換成登入 cookie
  const params = new URLSearchParams(location.search);
  const token = params.get('login');
  let loginError = '';
  if (token) {
    history.replaceState(null, '', location.pathname + location.hash);
    $('#login').hidden = false;
    $('#login-busy').hidden = false;
    try { await api('/api/login-link', { method: 'POST', body: { token } }); } catch (err) { loginError = err.message; }
  }
  const s = await api('/api/session');
  state.session = s;
  if (!s.authed) return showLogin(loginError);
  $('#login').hidden = true;
  $('#app').hidden = false;
  $('#logout').hidden = !s.authRequired;
  const tab = location.hash.slice(1);
  setTab(['overview', 'records', 'categories'].includes(tab) ? tab : 'overview');
}

start().catch((err) => toast(err.message));
