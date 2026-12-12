'use strict';
// Vercel 進入點：/webhook、/api/*、/healthz 都會被 vercel.json 轉到這裡；網頁檔案由 Vercel 直接從 public/ 提供。

const { loadConfig } = require('../src/config');
const { createStore } = require('../src/db');
const { createLineClient } = require('../src/line');
const { createApp } = require('../src/app');

let app; // 同一個執行個體重複使用

function getApp() {
  if (app) return app;
  const config = loadConfig();
  const missing = [
    ['SUPABASE_URL', config.supabaseUrl],
    ['SUPABASE_SECRET_KEY', config.supabaseKey],
  ].filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) {
    const err = new Error(`伺服器尚未設定完成，缺少環境變數：${missing.join('、')}`);
    err.expose = true;
    throw err;
  }
  app = createApp({ store: createStore(config), config, lineClient: createLineClient(config.lineChannelAccessToken) });
  return app;
}

module.exports = async (req, res) => {
  let a;
  try {
    a = getApp();
  } catch (err) {
    console.error('[vercel]', err.message);
    res.statusCode = 500;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: err.expose ? err.message : '伺服器錯誤' }));
    return;
  }
  return a.handler(req, res);
};
