#!/usr/bin/env node
'use strict';
// 進入點：node server.js

const { loadConfig, loadDotEnv } = require('./src/config');
const { createStore } = require('./src/db');
const { createLineClient } = require('./src/line');
const { createApp } = require('./src/app');

loadDotEnv();
const config = loadConfig();
const store = createStore(config);
const app = createApp({ store, config, lineClient: createLineClient(config.lineChannelAccessToken) });

if (!config.lineChannelSecret) console.warn('⚠️  未設定 LINE_CHANNEL_SECRET：LINE webhook 會拒絕所有請求');
if (!config.dashboardPassword) console.warn('⚠️  未設定 DASHBOARD_PASSWORD：網頁不需登入，任何人都看得到（只建議本機測試）');

const server = app.server();
server.listen(config.port, () => {
  console.log(`✅ 生活習慣紀錄 已啟動：http://localhost:${config.port}`);
  console.log(`   LINE webhook：${config.publicUrl || 'https://<你的網址>'}/webhook`);
  console.log(`   資料庫：${config.supabaseUrl ? 'Supabase ' + config.supabaseUrl : config.dbPath}`);
});

const shutdown = () => { server.close(() => { store.close(); process.exit(0); }); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
