'use strict';
const crypto = require('node:crypto');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');
const T = require('../src/time');

const TZ = 'Asia/Taipei';
const SECRET = 'test-channel-secret';

function setup({ password = 'pw', allowedUserIds = [], nowLocal = [2026, 12, 11, 20, 30] } = {}) {
  const store = openDb(':memory:');
  let now = T.zonedTimeToUtc(...nowLocal, TZ);
  const replies = [];
  const lineClient = { reply: async (token, messages) => { replies.push({ token, messages }); } };
  const config = {
    tz: TZ, lineChannelSecret: SECRET, dashboardPassword: password, sessionSecret: 's',
    publicUrl: 'https://example.test', allowedUserIds,
  };
  const app = createApp({ store, config, lineClient, now: () => now });
  return { store, app, replies, setNow: (d) => { now = d; }, config };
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
