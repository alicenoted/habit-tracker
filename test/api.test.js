'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, sign, textEvent, listen } = require('./helpers');

async function withServer(opts, fn) {
  const ctx = await setup(opts);
  const srv = await listen(ctx.app);
  try { await fn({ ...ctx, base: srv.base }); } finally { await srv.close(); }
}

async function login(base, password = 'pw') {
  const res = await fetch(`${base}/api/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }),
  });
  return { res, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}

const json = (cookie, method, body) => ({
  method, headers: { 'content-type': 'application/json', cookie }, body: body && JSON.stringify(body),
});

test('webhook：簽章錯誤 → 401；正確 → 200 並回覆', async () => {
  await withServer({}, async ({ base, replies, store }) => {
    const body = JSON.stringify({ destination: 'x', events: [textEvent('倒垃圾')] });
    let res = await fetch(`${base}/webhook`, { method: 'POST', headers: { 'x-line-signature': 'bad' }, body });
    assert.equal(res.status, 401);
    res = await fetch(`${base}/webhook`, { method: 'POST', headers: { 'x-line-signature': sign(body) }, body });
    assert.equal(res.status, 200);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(replies.length, 1);
    assert.match(replies[0].messages[0].text, /倒垃圾/);
    assert.equal((await store.listRecords()).length, 1);
  });
});

test('webhook 驗證請求（空 events）→ 200', async () => {
  await withServer({}, async ({ base }) => {
    const body = JSON.stringify({ destination: 'x', events: [] });
    const res = await fetch(`${base}/webhook`, { method: 'POST', headers: { 'x-line-signature': sign(body) }, body });
    assert.equal(res.status, 200);
  });
});

test('API 需要登入；密碼錯誤 401', async () => {
  await withServer({}, async ({ base }) => {
    assert.equal((await fetch(`${base}/api/records`)).status, 401);
    assert.equal((await login(base, 'wrong')).res.status, 401);
    const { res, cookie } = await login(base);
    assert.equal(res.status, 200);
    assert.equal((await fetch(`${base}/api/records`, { headers: { cookie } })).status, 200);
    const s = await (await fetch(`${base}/api/session`, { headers: { cookie } })).json();
    assert.equal(s.authed, true);
  });
});

test('改資料要用 JSON（防 CSRF）', async () => {
  await withServer({}, async ({ base }) => {
    const { cookie } = await login(base);
    const res = await fetch(`${base}/api/records`, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', cookie }, body: 'note=x',
    });
    assert.equal(res.status, 415);
  });
});

test('紀錄 CRUD 與篩選', async () => {
  await withServer({}, async ({ base, store }) => {
    const { cookie } = await login(base);
    const cats = await (await fetch(`${base}/api/categories`, { headers: { cookie } })).json();
    const sport = cats.find((c) => c.name === '運動');
    const meat = cats.find((c) => c.name === '買肉');

    let res = await fetch(`${base}/api/records`, json(cookie, 'POST', { category_id: sport.id, local: '2026-12-10T07:00', note: '游泳', duration_min: 40 }));
    assert.equal(res.status, 201);
    const rec = await res.json();
    assert.equal(rec.local, '2026-12-10T07:00');
    assert.equal(rec.occurred_at, '2026-12-09T23:00:00.000Z');
    assert.equal(rec.source, 'web');

    res = await fetch(`${base}/api/records/${rec.id}`, json(cookie, 'PATCH', { category_id: meat.id, amount: '320', local: '2026-12-10T18:15' }));
    const upd = await res.json();
    assert.equal(upd.category_id, meat.id);
    assert.equal(upd.amount, 320);
    assert.equal(upd.local, '2026-12-10T18:15');

    assert.equal((await fetch(`${base}/api/records/${rec.id}`, json(cookie, 'PATCH', { amount: -1 }))).status, 400);
    assert.equal((await fetch(`${base}/api/records/${rec.id}`, json(cookie, 'PATCH', { category_id: 999 }))).status, 400);
    assert.equal((await fetch(`${base}/api/records/${rec.id}`, json(cookie, 'PATCH', { local: 'yesterday' }))).status, 400);

    await store.createRecord({ category_id: null, occurred_at: '2026-12-11T01:00:00.000Z', note: '看牙醫' });
    let list = await (await fetch(`${base}/api/records?category=none`, { headers: { cookie } })).json();
    assert.equal(list.length, 1);
    list = await (await fetch(`${base}/api/records?from=2026-12-10&to=2026-12-10`, { headers: { cookie } })).json();
    assert.deepEqual(list.map((r) => r.id), [rec.id]);
    list = await (await fetch(`${base}/api/records?q=牙醫`, { headers: { cookie } })).json();
    assert.equal(list.length, 1);

    assert.equal((await fetch(`${base}/api/records/${rec.id}`, json(cookie, 'DELETE'))).status, 200);
    assert.equal((await fetch(`${base}/api/records/${rec.id}`, json(cookie, 'DELETE'))).status, 404);
  });
});

test('分類 CRUD：新增、同名 409、刪除後紀錄變未分類', async () => {
  await withServer({}, async ({ base, store }) => {
    const { cookie } = await login(base);
    let res = await fetch(`${base}/api/categories`, json(cookie, 'POST', { name: '冥想', emoji: '🧘', keywords: '靜坐、正念\n呼吸', unit: 'minutes', target_per_week: 7 }));
    assert.equal(res.status, 201);
    const cat = await res.json();
    assert.equal(cat.keywords, '靜坐,正念,呼吸');
    assert.equal((await fetch(`${base}/api/categories`, json(cookie, 'POST', { name: '冥想' }))).status, 409);
    assert.equal((await fetch(`${base}/api/categories`, json(cookie, 'POST', { name: '  ' }))).status, 400);

    const r = await store.createRecord({ category_id: cat.id, occurred_at: new Date().toISOString() });
    res = await fetch(`${base}/api/categories/${cat.id}`, json(cookie, 'PATCH', { target_per_week: 0, archived: true }));
    const upd = await res.json();
    assert.equal(upd.target_per_week, null);
    assert.equal(upd.archived, true);

    assert.equal((await fetch(`${base}/api/categories/${cat.id}`, json(cookie, 'DELETE'))).status, 200);
    assert.equal((await store.getRecord(r.id)).category_id, null);
  });
});

test('統計 API', async () => {
  await withServer({}, async ({ base, app }) => {
    await app.bot.handleEvent(textEvent('運動 30'));
    await app.bot.handleEvent(textEvent('12/8 運動'));
    await app.bot.handleEvent(textEvent('11/30 運動'));
    await app.bot.handleEvent(textEvent('看牙醫'));
    const { cookie } = await login(base);
    const st = await (await fetch(`${base}/api/stats?days=28`, { headers: { cookie } })).json();
    assert.equal(st.today, '2026-12-11');
    assert.equal(st.weekStart, '2026-12-07');
    assert.equal(st.days.length, 28);
    const sport = st.categories.find((c) => c.name === '運動');
    assert.equal(sport.thisWeek, 2);
    assert.equal(sport.lastWeek, 1);
    assert.equal(sport.thisMonth, 2);
    assert.equal(sport.total, 3);
    assert.equal(sport.daysSinceLast, 0);
    assert.equal(sport.avgIntervalDays, 5.5);
    assert.equal(sport.weekMinutes, 30);
    assert.equal(sport.daily[27], 1);
    assert.ok(st.categories.find((c) => c.id === null && c.name === '未分類'));
  });
});

test('沒設密碼也沒設 LINE 時不用登入（本機試玩）；靜態檔不能跳出 public', async () => {
  await withServer({ password: '', lineSecret: '' }, async ({ base }) => {
    assert.equal((await fetch(`${base}/api/records`)).status, 200);
    assert.equal((await fetch(`${base}/healthz`)).status, 200);
    const res = await fetch(`${base}/..%2Fsrc%2Fapp.js`);
    assert.notEqual(res.status, 200);
  });
});
