'use strict';
const crypto = require('node:crypto');
const { openDb, DEFAULT_CATEGORIES } = require('../src/db');
const { SupabaseStore } = require('../src/supabase-store');
const { createApp } = require('../src/app');
const T = require('../src/time');

const TZ = 'Asia/Taipei';
const SECRET = 'test-channel-secret';

// 設定 TEST_SUPABASE_URL / TEST_SUPABASE_KEY 時，同一套測試改跑在真的 Supabase 上
// （會清空資料表！只能對測試用的專案跑，且要加 --test-concurrency=1）
async function makeStore() {
  const url = process.env.TEST_SUPABASE_URL, key = process.env.TEST_SUPABASE_KEY;
  if (!url || !key) return openDb(':memory:');
  const store = new SupabaseStore({ url, key });
  await store.req('DELETE', 'records', { query: [['id', 'gt.0']] });
  await store.req('DELETE', 'categories', { query: [['id', 'gt.0']] });
  await store.req('POST', 'categories', { body: DEFAULT_CATEGORIES.map((c, i) => ({ ...c, sort: i })) });
  return store;
}

async function setup({ password = 'pw', allowedUserIds = [], nowLocal = [2026, 12, 11, 20, 30], lineSecret = SECRET } = {}) {
  const store = await makeStore();
  let now = T.zonedTimeToUtc(...nowLocal, TZ);
  const replies = [];
  const lineClient = { reply: async (token, messages) => { replies.push({ token, messages }); } };
  const config = {
    tz: TZ, lineChannelSecret: lineSecret, dashboardPassword: password, sessionSecret: 's',
    publicUrl: 'https://example.test', allowedUserIds,
  };
  const app = createApp({ store, config, lineClient, now: () => now });
  return { store, app, replies, setNow: (d) => { now = d; }, getNow: () => now, config };
}

function sign(body) {
  return crypto.createHmac('sha256', SECRET).update(body).digest('base64');
}

let seq = 0;
function textEvent(text, userId = 'U1') {
  seq++;
  return {
    type: 'message', replyToken: `rt${seq}`, webhookEventId: `ev${seq}`,
    source: { type: 'user', userId }, message: { type: 'text', id: String(seq), text },
  };
}
function postbackEvent(data, userId = 'U1') {
  seq++;
  return { type: 'postback', replyToken: `rt${seq}`, webhookEventId: `ev${seq}`, source: { type: 'user', userId }, postback: { data } };
}

/** 啟動伺服器，回傳 { base, close } */
async function listen(app) {
  const server = app.server();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
}

module.exports = { setup, sign, textEvent, postbackEvent, listen, TZ };
