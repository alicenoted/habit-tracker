#!/usr/bin/env node
'use strict';
// 試玩模式：記憶體資料庫 + 隨機產生 8 週的示範紀錄，不需要 LINE、不需要密碼。
//   npm run demo  → http://localhost:3000

const { openDb } = require('./src/db');
const { createApp } = require('./src/app');
const T = require('./src/time');

const tz = 'Asia/Taipei';
const store = openDb(':memory:');
(async () => {
const cats = Object.fromEntries((await store.listCategories()).map((c) => [c.name, c.id]));
const today = T.localDate(new Date(), tz);

let seed = 7;
const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const add = async (ymd, h, mi, cat, extra = {}) => {
  const [y, m, d] = ymd.split('-').map(Number);
  const at = T.zonedTimeToUtc(y, m, d, h, mi, tz);
  if (at > new Date()) return;
  await store.createRecord({ category_id: cat, occurred_at: at.toISOString(), source: 'line', ...extra });
};

for (let i = 55; i >= 0; i--) {
  const d = T.addDays(today, -i);
  const wd = new Date(d + 'T00:00:00Z').getUTCDay();
  if (rand() < 0.45) await add(d, 7, 10, cats['運動'], { note: ['慢跑', '重訓', '游泳', '瑜珈'][Math.floor(rand() * 4)], duration_min: 30 + Math.floor(rand() * 4) * 10, raw_text: '運動' });
  if ([1, 3, 5].includes(wd) && rand() < 0.8) await add(d, 21, 30, cats['倒垃圾'], { raw_text: '倒垃圾' });
  if (rand() < 0.22) await add(d, 18, 0, cats['買菜'], { amount: 150 + Math.floor(rand() * 30) * 10, note: '全聯', raw_text: '買菜 全聯' });
  if (rand() < 0.1) await add(d, 18, 20, cats['買肉'], { amount: 200 + Math.floor(rand() * 20) * 10, note: '豬肉', raw_text: '買肉 豬肉' });
  if (rand() < 0.6) await add(d, 22, 0, cats['讀書'], { duration_min: 20 + Math.floor(rand() * 5) * 10, note: '原子習慣', raw_text: '讀書 原子習慣' });
  if (wd >= 1 && wd <= 5) await add(d, 9, 0, cats['工作'], { duration_min: 480, raw_text: '上班 8小時' });
}
await add(T.addDays(today, -1), 15, 0, null, { note: '看牙醫', raw_text: '看牙醫' });

const config = { tz, lineChannelSecret: '', dashboardPassword: '', publicUrl: '', allowedUserIds: [] };
const app = createApp({ store, config, lineClient: { reply: async () => {} } });
const port = Number(process.env.PORT) || 3000;
app.server().listen(port, () => console.log(`🎮 試玩模式（資料不會保存）：http://localhost:${port}`));
})();
