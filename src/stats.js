'use strict';
// 統計：每個分類的本週／上週／本月次數、距離上次幾天、平均間隔、每日次數（熱度圖用）

const T = require('./time');

async function computeStats(store, { now = new Date(), tz = 'Asia/Taipei', days = 28 } = {}) {
  days = Math.max(7, Math.min(Number(days) || 28, 366));
  const today = T.localDate(now, tz);
  const ws = T.weekStart(today);
  const lws = T.addDays(ws, -7);
  const ms = T.monthStart(today);
  const gridStart = T.addDays(today, -(days - 1));
  const intervalStart = T.addDays(today, -89); // 平均間隔看最近 90 天
  const earliest = [gridStart, intervalStart, lws, ms].sort()[0];

  const records = await store.listRecords({ from: T.startOfLocalDay(earliest, tz).toISOString(), limit: 5000 });
  const totals = new Map((await store.categoryTotals()).map((t) => [t.category_id, t]));

  const cats = (await store.listCategories()).filter((c) => !c.archived || totals.has(c.id));
  if (totals.has(null)) cats.push({ id: null, name: '未分類', emoji: '❔', unit: '', target_per_week: null });

  const dayList = [];
  for (let i = 0; i < days; i++) dayList.push(T.addDays(gridStart, i));
  const dayIndex = new Map(dayList.map((d, i) => [d, i]));

  const byCat = new Map(cats.map((c) => [c.id, {
    id: c.id, name: c.name, emoji: c.emoji, unit: c.unit, target_per_week: c.target_per_week, archived: !!c.archived,
    today: 0, thisWeek: 0, lastWeek: 0, thisMonth: 0,
    weekMinutes: 0, monthMinutes: 0, weekAmount: 0, monthAmount: 0,
    daily: new Array(days).fill(0), _days: new Set(),
  }]));

  for (const r of records) {
    const s = byCat.get(r.category_id);
    if (!s) continue;
    const d = T.localDate(new Date(r.occurred_at), tz);
    if (d > today) continue; // 未來的紀錄不算
    if (d === today) s.today++;
    if (d >= ws) { s.thisWeek++; s.weekMinutes += r.duration_min || 0; s.weekAmount += r.amount || 0; }
    else if (d >= lws) s.lastWeek++;
    if (d >= ms) { s.thisMonth++; s.monthMinutes += r.duration_min || 0; s.monthAmount += r.amount || 0; }
    if (dayIndex.has(d)) s.daily[dayIndex.get(d)]++;
    if (d >= intervalStart) s._days.add(d);
  }

  const out = [];
  for (const s of byCat.values()) {
    const t = totals.get(s.id);
    s.total = t ? t.total : 0;
    s.lastAt = t ? t.last_at : null;
    s.lastLocal = t ? T.localDateTime(new Date(t.last_at), tz) : null;
    s.daysSinceLast = t ? T.diffDays(T.localDate(new Date(t.last_at), tz), today) : null;
    const ds = [...s._days].sort();
    s.activeDays90 = ds.length;
    s.avgIntervalDays = ds.length >= 2 ? Math.round((T.diffDays(ds[0], ds[ds.length - 1]) / (ds.length - 1)) * 10) / 10 : null;
    delete s._days;
    out.push(s);
  }

  return {
    tz, today, weekStart: ws, monthStart: ms, days: dayList,
    categories: out,
    totals: {
      today: out.reduce((a, s) => a + s.today, 0),
      thisWeek: out.reduce((a, s) => a + s.thisWeek, 0),
      thisMonth: out.reduce((a, s) => a + s.thisMonth, 0),
    },
  };
}

module.exports = { computeStats };
