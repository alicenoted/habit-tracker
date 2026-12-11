'use strict';
// 把 LINE 傳來的一句話解析成一筆紀錄：分類、時間、金額、時長、備註。
// 例：「運動 跑步 30分鐘」「昨天 21:00 倒垃圾」「買菜 350」「讀書 1個半小時 原子習慣」

const T = require('./time');

/** 全形英數符號 → 半形、全形空白 → 半形 */
function normalize(s) {
  return String(s || '')
    .replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
    .replace(/　/g, ' ')
    .trim();
}

const ZH_DIGITS = { 零: 0, 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
/** 簡單中文數字（0–99）→ 數字；也接受阿拉伯數字字串 */
function toNumber(s) {
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  if (!/^[零一二兩三四五六七八九十]+$/.test(s)) return NaN;
  if (s === '十') return 10;
  const i = s.indexOf('十');
  if (i === -1) return s.length === 1 ? ZH_DIGITS[s] : NaN;
  const tens = i === 0 ? 1 : ZH_DIGITS[s[0]];
  const ones = i === s.length - 1 ? 0 : ZH_DIGITS[s[i + 1]];
  return tens * 10 + ones;
}

/** 分類關鍵字字串 → 陣列（逗號、頓號、空白分隔），並自動包含分類名稱 */
function keywordsOf(cat) {
  const list = String(cat.keywords || '').split(/[,，、\s]+/).map((k) => k.trim()).filter(Boolean);
  if (cat.name && !list.includes(cat.name)) list.unshift(cat.name);
  return list;
}

/** 找出最符合的分類：命中的關鍵字越長越優先；一樣長時依分類排序 */
function matchCategory(text, categories) {
  const lower = text.toLowerCase();
  let best = null;
  for (const cat of categories) {
    if (cat.archived) continue;
    for (const kw of keywordsOf(cat)) {
      if (!lower.includes(kw.toLowerCase())) continue;
      if (!best || kw.length > best.keyword.length) best = { category: cat, keyword: kw };
    }
  }
  return best;
}

const NUM = '(\\d+(?:\\.\\d+)?|[零一二兩三四五六七八九十]+)';

/**
 * @param {string} input 使用者輸入
 * @param {{ categories: Array, now?: Date, tz?: string }} opts
 */
function parseEntry(input, { categories = [], now = new Date(), tz = 'Asia/Taipei' } = {}) {
  let text = ' ' + normalize(input) + ' ';
  const cut = (re, fn) => {
    const m = re.exec(text);
    if (!m) return null;
    if (fn && fn(m) === false) return null; // fn 回傳 false = 不採用這個比對
    text = text.slice(0, m.index) + ' ' + text.slice(m.index + m[0].length);
    return m;
  };

  const today = T.localDate(now, tz);
  let dateYmd = null;

  // ---- 日期 ----
  cut(/(\d{4})[/-](\d{1,2})[/-](\d{1,2})/, (m) => {
    dateYmd = `${m[1]}-${T.pad(+m[2])}-${T.pad(+m[3])}`;
  }) ||
  cut(/(?<![\d.])(\d{1,2})\s*(?:\/|月)\s*(\d{1,2})\s*[日號]?(?![\d.])/, (m) => {
    const mo = +m[1], d = +m[2];
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
    let y = Number(today.slice(0, 4));
    let ymd = `${y}-${T.pad(mo)}-${T.pad(d)}`;
    if (T.diffDays(today, ymd) > 1) ymd = `${y - 1}-${T.pad(mo)}-${T.pad(d)}`; // 跨年：12/31 在 1 月輸入
    dateYmd = ymd;
  }) ||
  cut(/大前天/, () => { dateYmd = T.addDays(today, -3); }) ||
  cut(/前天/, () => { dateYmd = T.addDays(today, -2); }) ||
  cut(/昨天|昨日|昨晚/, (m) => { dateYmd = T.addDays(today, -1); if (m[0] === '昨晚') text += ' __EVENING__ '; }) ||
  cut(/今天|今日|今晚/, (m) => { dateYmd = today; if (m[0] === '今晚') text += ' __EVENING__ '; });

  // ---- 時間（幾點幾分）----
  let hm = null;
  cut(/(?<![\d.])([01]?\d|2[0-3]):([0-5]\d)(?!\d)/, (m) => { hm = [+m[1], +m[2]]; }) ||
  cut(new RegExp('(凌晨|早上|上午|中午|下午|傍晚|晚上)?\\s*' + NUM + '\\s*點\\s*(半|' + NUM + '\\s*分?)?'), (m) => {
    // 中文數字的「一點」常是口語（多讀一點），要有「早上／晚上…」才當作時間
    if (!/^\d/.test(m[2]) && !m[1]) return false;
    let h = toNumber(m[2]);
    const mi = m[3] === '半' ? 30 : m[4] ? toNumber(m[4]) : 0;
    if (!(h >= 0 && h <= 24) || !(mi >= 0 && mi < 60)) return false;
    const period = m[1];
    if ((period === '下午' || period === '傍晚' || period === '晚上') && h < 12) h += 12;
    if (period === '中午' && h < 11) h += 12;
    if (period === '凌晨' && h === 12) h = 0;
    if (h === 24) h = 0;
    hm = [h, mi];
  });
  if (!hm && text.includes('__EVENING__')) hm = [21, 0];
  text = text.replace(/__EVENING__/g, ' ');

  let occurredAt;
  if (!dateYmd && !hm) {
    occurredAt = now;
  } else {
    const nowP = T.partsInTz(now, tz);
    const [h, mi] = hm || [nowP.h, nowP.mi];
    const [y, mo, d] = (dateYmd || today).split('-').map(Number);
    occurredAt = T.zonedTimeToUtc(y, mo, d, h, mi, tz);
    // 只講時間、沒講日期，而且時間還沒到 → 視為昨天（例如凌晨 1 點補記「23:00 讀書」）
    if (!dateYmd && occurredAt.getTime() > now.getTime() + 10 * 60000) {
      occurredAt = new Date(occurredAt.getTime() - 86400000);
    }
  }

  // ---- 時長 ----
  let durationMin = null;
  cut(new RegExp(NUM + '\\s*個?\\s*(半)?\\s*(?:小時|鐘頭|hours?|hrs?|h)(?![a-z])', 'i'), (m) => {
    const n = toNumber(m[1]);
    if (n >= 0) durationMin = (durationMin || 0) + Math.round((n + (m[2] ? 0.5 : 0)) * 60);
  });
  cut(/半\s*(?:個\s*)?(?:小時|鐘頭)/, () => { durationMin = (durationMin || 0) + 30; });
  cut(new RegExp(NUM + '\\s*(?:分鐘|分|minutes?|mins?)(?![a-z])', 'i'), (m) => {
    const n = toNumber(m[1]);
    if (n >= 0) durationMin = (durationMin || 0) + Math.round(n);
  });

  // ---- 金額 ----
  let amount = null;
  const money = (s) => Number(String(s).replace(/,/g, ''));
  cut(/(?:NT\$?|\$)\s*(\d+(?:,\d{3})*(?:\.\d+)?)/i, (m) => { amount = money(m[1]); }) ||
  cut(/(\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:元|塊錢|塊|圓)/, (m) => { amount = money(m[1]); }) ||
  cut(/花了?\s*(\d+(?:,\d{3})*(?:\.\d+)?)/, (m) => { amount = money(m[1]); });

  // ---- 分類 ----
  const hit = matchCategory(text, categories);
  const category = hit ? hit.category : null;

  // 沒寫單位的數字：依分類的預設單位當作金額或分鐘（例：「買菜 350」「運動 30」）
  if (category && category.unit) {
    cut(/(?:^|\s)(\d+(?:\.\d+)?)(?=\s|$)/, (m) => {
      if (category.unit === 'amount' && amount == null) amount = Number(m[1]);
      else if (category.unit === 'minutes' && durationMin == null) durationMin = Math.round(Number(m[1]));
      else text += ' ' + m[1] + ' '; // 已經有值了就還原成備註
    });
  }

  // 備註：拿掉「剛好等於分類名稱」的關鍵字（例：「運動」），其餘描述保留（例：「跑步 5公里」）
  if (hit && hit.keyword === category.name) {
    const i = text.indexOf(hit.keyword);
    if (i !== -1) text = text.slice(0, i) + ' ' + text.slice(i + hit.keyword.length);
  }
  const note = text.replace(/\s+/g, ' ').replace(/^[\s,.:;，。：；、!！~-]+|[\s,.:;，。：；、~-]+$/g, '').trim();

  return {
    categoryId: category ? category.id : null,
    categoryName: category ? category.name : null,
    note,
    amount,
    durationMin,
    occurredAt,
  };
}

module.exports = { parseEntry, normalize, toNumber, keywordsOf, matchCategory };
