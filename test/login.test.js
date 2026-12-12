'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, textEvent, listen } = require('./helpers');

async function withServer(opts, fn) {
  const ctx = await setup(opts);
  const srv = await listen(ctx.app);
  try { await fn({ ...ctx, base: srv.base }); } finally { await srv.close(); }
}

const post = (base, path, body, cookie = '') => fetch(`${base}${path}`, {
  method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body),
});

/** 跟 Bot 說「網址」，從回覆中取出登入 token */
async function askLink(app, userId = 'U1') {
  const [msg] = await app.bot.handleEvent(textEvent('網址', userId));
  const m = /https:\/\/example\.test\/\?login=([^&\s]+)&openExternalBrowser=1/.exec(msg.text);
  return { msg, token: m ? decodeURIComponent(m[1]) : null };
}

test('只開 LINE 登入（沒設密碼）：網頁需要登入、密碼登入關閉', async () => {
  await withServer({ password: '', allowedUserIds: ['U1'] }, async ({ base }) => {
    const s = await (await fetch(`${base}/api/session`)).json();
    assert.deepEqual([s.authRequired, s.authed, s.lineLogin, s.passwordLogin], [true, false, true, false]);
    assert.equal((await fetch(`${base}/api/records`)).status, 401);
    assert.equal((await post(base, '/api/login', { password: '' })).status, 400);
  });
});

test('LINE 登入連結：可登入一次，第二次失效', async () => {
  await withServer({ password: '', allowedUserIds: ['U1'] }, async ({ base, app }) => {
    const { msg, token } = await askLink(app);
    assert.match(msg.text, /10 分鐘內有效、只能用一次/);
    assert.ok(token);

    // LINE 產生連結預覽時只會 GET 網頁，不會把連結用掉
    assert.equal((await fetch(`${base}/?login=${encodeURIComponent(token)}`)).status, 200);

    const res = await post(base, '/api/login-link', { token });
    assert.equal(res.status, 200);
    const cookie = res.headers.get('set-cookie');
    assert.match(cookie, /Max-Age=31536000/);
    assert.match(cookie, /HttpOnly/);
    const c = cookie.split(';')[0];
    assert.equal((await fetch(`${base}/api/records`, { headers: { cookie: c } })).status, 200);

    const again = await post(base, '/api/login-link', { token });
    assert.equal(again.status, 401);
    assert.match((await again.json()).error, /已失效或已經用過/);
  });
});

test('LINE 登入連結：超過 10 分鐘失效；竄改無效', async () => {
  await withServer({ password: '', allowedUserIds: ['U1'] }, async ({ base, app, setNow, getNow }) => {
    const { token } = await askLink(app);
    setNow(new Date(getNow().getTime() + 11 * 60 * 1000));
    assert.equal((await post(base, '/api/login-link', { token })).status, 401);

    const { token: t2 } = await askLink(app);
    const [body, sig] = t2.split('.');
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), u: 'U1', e: 9e15 })).toString('base64url');
    assert.equal((await post(base, '/api/login-link', { token: `${forged}.${sig}` })).status, 401);
    assert.equal((await post(base, '/api/login-link', { token: 'garbage' })).status, 401);
    assert.equal((await post(base, '/api/login-link', { token: t2 })).status, 200); // 原本的還能用
  });
});

test('登入後一年內有效，超過要重新登入', async () => {
  await withServer({ password: '', allowedUserIds: ['U1'] }, async ({ base, app, setNow, getNow }) => {
    const { token } = await askLink(app);
    const c = (await post(base, '/api/login-link', { token })).headers.get('set-cookie').split(';')[0];
    const start = getNow().getTime();
    setNow(new Date(start + 364 * 86400000));
    assert.equal((await fetch(`${base}/api/records`, { headers: { cookie: c } })).status, 200);
    setNow(new Date(start + 366 * 86400000));
    assert.equal((await fetch(`${base}/api/records`, { headers: { cookie: c } })).status, 401);
  });
});

test('還沒設定 ALLOWED_USER_IDS：不發登入連結，改教你設定', async () => {
  await withServer({ password: '', allowedUserIds: [] }, async ({ app }) => {
    const { msg, token } = await askLink(app, 'Unew');
    assert.equal(token, null);
    assert.match(msg.text, /ALLOWED_USER_IDS/);
    assert.match(msg.text, /Unew/);
  });
});

test('不在 ALLOWED_USER_IDS 的人拿不到連結', async () => {
  await withServer({ password: '', allowedUserIds: ['U1'] }, async ({ app }) => {
    const { msg, token } = await askLink(app, 'Ustranger');
    assert.equal(token, null);
    assert.match(msg.text, /私人紀錄機器人/);
  });
});

test('密碼和 LINE 連結可以同時使用', async () => {
  await withServer({ password: 'pw', allowedUserIds: ['U1'] }, async ({ base, app }) => {
    const s = await (await fetch(`${base}/api/session`)).json();
    assert.deepEqual([s.lineLogin, s.passwordLogin], [true, true]);
    assert.equal((await post(base, '/api/login', { password: 'pw' })).status, 200);
    const { token } = await askLink(app);
    assert.equal((await post(base, '/api/login-link', { token })).status, 200);
  });
});

test('直接貼網站連結給 Bot：回登入連結，不會存成紀錄', async () => {
  await withServer({ password: '', allowedUserIds: ['U1'] }, async ({ app, store }) => {
    const [msg] = await app.bot.handleEvent(textEvent('https://example.test/', 'U1'));
    assert.match(msg.text, /10 分鐘內有效、只能用一次/);
    assert.equal((await store.listRecords({})).length, 0);
  });
});
