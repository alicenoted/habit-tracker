'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseEntry, toNumber } = require('../src/parser');
const { DEFAULT_CATEGORIES } = require('../src/db');
const T = require('../src/time');

const TZ = 'Asia/Taipei';
const categories = DEFAULT_CATEGORIES.map((c, i) => ({ id: i + 1, ...c }));
// 2026-12-11（週五）20:30 台北時間
const now = T.zonedTimeToUtc(2026, 12, 11, 20, 30, TZ);
const parse = (s) => parseEntry(s, { categories, now, tz: TZ });
const local = (d) => T.localDateTime(d, TZ);

test('中文數字', () => {
  assert.equal(toNumber('三'), 3);
  assert.equal(toNumber('十'), 10);
  assert.equal(toNumber('十五'), 15);
  assert.equal(toNumber('二十'), 20);
  assert.equal(toNumber('兩'), 2);
  assert.equal(toNumber('45'), 45);
});

test('只有分類名稱', () => {
  const r = parse('倒垃圾');
  assert.equal(r.categoryName, '倒垃圾');
  assert.equal(r.note, '');
  assert.equal(r.occurredAt.getTime(), now.getTime());
});

test('關鍵字對應分類，描述留在備註，時長解析', () => {
  const r = parse('跑步 5公里 30分鐘');
  assert.equal(r.categoryName, '運動');
  assert.equal(r.note, '跑步 5公里');
  assert.equal(r.durationMin, 30);
});

test('分類名稱 + 描述', () => {
  const r = parse('運動 重訓 1小時');
  assert.equal(r.categoryName, '運動');
  assert.equal(r.note, '重訓');
  assert.equal(r.durationMin, 60);
});

test('買肉不會被歸到買菜；金額', () => {
  const r = parse('買肉 豬肉 280元');
  assert.equal(r.categoryName, '買肉');
  assert.equal(r.amount, 280);
  assert.equal(r.note, '豬肉');
  assert.equal(parse('全聯 $1,250').amount, 1250);
  assert.equal(parse('全聯 $1,250').categoryName, '買菜');
});

test('沒單位的數字依分類預設單位', () => {
  assert.equal(parse('買菜 350').amount, 350);
  assert.equal(parse('買菜 350').note, '');
  assert.equal(parse('運動 45').durationMin, 45);
  assert.equal(parse('倒垃圾 2').note, '2'); // 倒垃圾沒有預設單位 → 留在備註
});

test('中文時長', () => {
  assert.equal(parse('讀書 1個半小時 原子習慣').durationMin, 90);
  assert.equal(parse('讀書 1個半小時 原子習慣').note, '原子習慣');
  assert.equal(parse('看書 半小時').durationMin, 30);
  assert.equal(parse('上班 八小時').durationMin, 480);
  assert.equal(parse('工作 2h 30min').durationMin, 150);
});

test('全形數字', () => {
  const r = parse('買菜　３５０');
  assert.equal(r.amount, 350);
});

test('昨天 + 時間', () => {
  const r = parse('昨天 21:00 倒垃圾');
  assert.equal(local(r.occurredAt), '2026-12-10T21:00');
  assert.equal(r.categoryName, '倒垃圾');
  assert.equal(r.note, '');
});

test('前天沒講時間 → 用現在的時刻', () => {
  assert.equal(local(parse('前天 買菜').occurredAt), '2026-12-09T20:30');
});

test('昨晚 → 21:00', () => {
  assert.equal(local(parse('昨晚 散步').occurredAt), '2026-12-10T21:00');
});

test('早上7點半', () => {
  const r = parse('早上7點半 慢跑 20分鐘');
  assert.equal(local(r.occurredAt), '2026-12-11T07:30');
  assert.equal(r.durationMin, 20);
  assert.equal(r.note, '慢跑');
});

test('下午三點（中文數字）', () => {
  assert.equal(local(parse('下午三點 開會').occurredAt), '2026-12-11T15:00');
});

test('「多讀一點書」的「一點」不是時間', () => {
  const r = parse('讀書 多讀一點');
  assert.equal(local(r.occurredAt), '2026-12-11T20:30');
});

test('只講時間但還沒到 → 算昨天', () => {
  assert.equal(local(parse('23:00 讀書').occurredAt), '2026-12-10T23:00');
});

test('月/日', () => {
  assert.equal(local(parse('12/8 倒垃圾').occurredAt), '2026-12-08T20:30');
  assert.equal(local(parse('12月1日 08:00 運動').occurredAt), '2026-12-01T08:00');
});

test('無法分類', () => {
  const r = parse('去看牙醫');
  assert.equal(r.categoryId, null);
  assert.equal(r.note, '去看牙醫');
});

test('英文關鍵字不分大小寫', () => {
  assert.equal(parse('GYM leg day').categoryName, '運動');
});
