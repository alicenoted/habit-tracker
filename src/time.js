'use strict';
// 時區工具：資料庫一律存 UTC ISO 字串，顯示與「哪一天」的判斷用設定的時區（預設 Asia/Taipei）。

const fmtCache = new Map();
function formatter(tz) {
  if (!fmtCache.has(tz)) {
    fmtCache.set(tz, new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short',
    }));
  }
  return fmtCache.get(tz);
}

const WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** 取得某個時間點在指定時區的年月日時分秒與星期（0=日） */
function partsInTz(date, tz) {
  const out = {};
  for (const p of formatter(tz).formatToParts(date)) out[p.type] = p.value;
  return {
    y: Number(out.year), m: Number(out.month), d: Number(out.day),
    h: Number(out.hour), mi: Number(out.minute), s: Number(out.second),
    weekday: WEEKDAYS[out.weekday],
  };
}

const pad = (n) => String(n).padStart(2, '0');

/** 'YYYY-MM-DD'（指定時區的日期） */
function localDate(date, tz) {
  const p = partsInTz(date, tz);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
}

/** 'YYYY-MM-DDTHH:MM'（給網頁 datetime-local 用） */
function localDateTime(date, tz) {
  const p = partsInTz(date, tz);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}`;
}

function tzOffsetMinutes(date, tz) {
  const p = partsInTz(date, tz);
  const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s);
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000);
}

/** 把「指定時區的牆上時間」轉成 UTC Date */
function zonedTimeToUtc(y, m, d, h, mi, tz) {
  const guess = Date.UTC(y, m - 1, d, h, mi);
  const off1 = tzOffsetMinutes(new Date(guess), tz);
  let t = guess - off1 * 60000;
  const off2 = tzOffsetMinutes(new Date(t), tz);
  if (off2 !== off1) t = guess - off2 * 60000;
  return new Date(t);
}

/** 解析 'YYYY-MM-DDTHH:MM' 或 'YYYY-MM-DD HH:MM'（指定時區）→ Date；格式錯誤回傳 null */
function parseLocalDateTime(str, tz) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(String(str || ''));
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  return zonedTimeToUtc(y, mo, d, h, mi, tz);
}

/** 'YYYY-MM-DD' 加減天數 */
function addDays(ymd, n) {
  const [y, m, d] = ymd.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** 兩個 'YYYY-MM-DD' 相差幾天（b - a） */
function diffDays(a, b) {
  const toUtc = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((toUtc(b) - toUtc(a)) / 86400000);
}

/** 某一天（指定時區）00:00 的 UTC Date */
function startOfLocalDay(ymd, tz) {
  const [y, m, d] = ymd.split('-').map(Number);
  return zonedTimeToUtc(y, m, d, 0, 0, tz);
}

/** 本週一（週一為一週的第一天） */
function weekStart(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=日
  return addDays(ymd, -((wd + 6) % 7));
}

function monthStart(ymd) {
  return ymd.slice(0, 8) + '01';
}

const WD_ZH = ['日', '一', '二', '三', '四', '五', '六'];
/** '12/11 (四) 20:30' */
function prettyDateTime(date, tz) {
  const p = partsInTz(date, tz);
  return `${p.m}/${p.d} (${WD_ZH[p.weekday]}) ${pad(p.h)}:${pad(p.mi)}`;
}

module.exports = {
  partsInTz, localDate, localDateTime, zonedTimeToUtc, parseLocalDateTime,
  addDays, diffDays, startOfLocalDay, weekStart, monthStart, prettyDateTime, pad,
};
