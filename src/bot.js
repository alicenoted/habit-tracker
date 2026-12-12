'use strict';
// LINE Bot 對話邏輯：收到訊息 → 解析 → 存檔 → 回覆（含快速回覆按鈕）

const T = require('./time');
const { parseEntry, keywordsOf } = require('./parser');
const { computeStats } = require('./stats');
const { text } = require('./line');
const { isUniqueViolation } = require('./db');

const fmtDuration = (min) => {
  if (min == null) return '';
  if (min < 60) return `${Math.round(min)} 分鐘`;
  const h = Math.floor(min / 60), m = Math.round(min % 60);
  return m ? `${h} 小時 ${m} 分` : `${h} 小時`;
};
const fmtAmount = (n) => (n == null ? '' : `$${Number(n).toLocaleString('en-US')}`);
const fmtAgo = (d) => (d == null ? '尚無紀錄' : d <= 0 ? '今天' : d === 1 ? '昨天' : `${d} 天前`);
const label = (c) => (c ? `${c.emoji ? c.emoji + ' ' : ''}${c.name}` : '❔ 未分類');

const HELP = [
  '📝 直接傳你剛做的事就會記錄，例如：',
  '・運動 跑步 30分鐘',
  '・倒垃圾',
  '・買菜 350',
  '・讀書 1個半小時 原子習慣',
  '・昨天 21:00 買肉 豬肉 280元',
  '',
  '🔧 指令',
  '・今天：今天的紀錄',
  '・本週／本月：各類次數統計',
  '・復原：刪掉上一筆',
  '・分類：看分類與關鍵字',
  '・網址：取得網頁登入連結',
  '・我的ID：查詢你的 LINE ID',
].join('\n');

function createBot({ store, tz = 'Asia/Taipei', publicUrl = '', allowedUserIds = [], now = () => new Date(), issueLoginLink = null }) {
  const allowed = new Set(allowedUserIds.filter(Boolean));

  function describe(rec) {
    const bits = [rec.note, fmtDuration(rec.duration_min), fmtAmount(rec.amount)].filter(Boolean);
    return bits.join('｜');
  }

  async function categoryQuickItems(recId) {
    return (await store.listCategories({ includeArchived: false })).slice(0, 12).map((c) => ({
      label: label(c), data: `a=cat&r=${recId}&c=${c.id}`, displayText: `改成：${c.name}`,
    }));
  }

  async function recordReply(rec, { changed = false } = {}) {
    const cat = rec.category_id != null ? await store.getCategory(rec.category_id) : null;
    const when = T.prettyDateTime(new Date(rec.occurred_at), tz);
    const detail = describe(rec);

    if (!cat) {
      return text(
        `📝 已記錄，但我不確定是哪一類：\n「${rec.raw_text || detail}」\n🕘 ${when}\n\n請選分類 👇（之後也可以到網頁修改）`,
        [...(await categoryQuickItems(rec.id)), { label: '↩️ 復原', data: `a=undo&r=${rec.id}`, displayText: '復原' }],
      );
    }

    const today = T.localDate(now(), tz);
    const ws = T.weekStart(today);
    const weekCount = (await store.listRecords({
      categoryId: cat.id, from: T.startOfLocalDay(ws, tz).toISOString(),
      to: T.startOfLocalDay(T.addDays(ws, 7), tz).toISOString(),
    })).length;
    const prev = (await store.listRecords({
      categoryId: cat.id, to: new Date(new Date(rec.occurred_at).getTime() + 1).toISOString(), limit: 5,
    })).find((r) => r.id !== rec.id);

    const lines = [`${changed ? '✏️ 已改成' : '✅ 已記錄'}：${label(cat)}`];
    if (detail) lines.push(detail);
    lines.push(`🕘 ${when}`);
    let stat = `📊 本週 ${weekCount} 次`;
    if (cat.target_per_week) {
      stat += weekCount >= cat.target_per_week ? `（目標 ${cat.target_per_week} 次，達成 🎉）` : `／目標 ${cat.target_per_week} 次`;
    }
    if (prev) {
      const gap = T.diffDays(T.localDate(new Date(prev.occurred_at), tz), T.localDate(new Date(rec.occurred_at), tz));
      stat += `・距上次 ${gap <= 0 ? '同一天' : gap + ' 天'}`;
    }
    lines.push(stat);
    return text(lines.join('\n'), [
      { label: '✏️ 改分類', data: `a=pick&r=${rec.id}`, displayText: '改分類' },
      { label: '↩️ 復原', data: `a=undo&r=${rec.id}`, displayText: '復原' },
    ]);
  }

  async function statsReply(period) {
    const st = await computeStats(store, { now: now(), tz, days: 7 });
    const isWeek = period === 'week';
    const from = isWeek ? st.weekStart : st.monthStart;
    const fmtMd = (ymd) => `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}`;
    const head = isWeek
      ? `📊 本週（${fmtMd(from)}–${fmtMd(T.addDays(from, 6))}）`
      : `📊 本月（${Number(from.slice(5, 7))} 月）`;
    const lines = [head];
    for (const c of st.categories) {
      const n = isWeek ? c.thisWeek : c.thisMonth;
      let line = `${label(c)}　${n} 次`;
      if (isWeek && c.target_per_week) line += n >= c.target_per_week ? ` / ${c.target_per_week} ✅` : ` / ${c.target_per_week}`;
      const mins = isWeek ? c.weekMinutes : c.monthMinutes;
      const amt = isWeek ? c.weekAmount : c.monthAmount;
      if (mins) line += `・${fmtDuration(mins)}`;
      if (amt) line += `・${fmtAmount(amt)}`;
      line += `（上次：${fmtAgo(c.daysSinceLast)}）`;
      lines.push(line);
    }
    lines.push('', `共 ${isWeek ? st.totals.thisWeek : st.totals.thisMonth} 筆`);
    if (publicUrl) lines.push(`🔗 ${publicUrl}`);
    return text(lines.join('\n'));
  }

  async function todayReply() {
    const today = T.localDate(now(), tz);
    const recs = (await store.listRecords({
      from: T.startOfLocalDay(today, tz).toISOString(),
      to: T.startOfLocalDay(T.addDays(today, 1), tz).toISOString(),
    })).reverse();
    const cats = new Map((await store.listCategories()).map((c) => [c.id, c]));
    if (!recs.length) return text('📅 今天還沒有紀錄。做了什麼就傳給我吧！');
    const lines = [`📅 今天（${recs.length} 筆）`];
    for (const r of recs) {
      const hm = T.localDateTime(new Date(r.occurred_at), tz).slice(11);
      lines.push(`${hm} ${label(cats.get(r.category_id))} ${describe(r)}`.trim());
    }
    return text(lines.join('\n'));
  }

  async function categoriesReply() {
    const lines = ['🗂️ 分類與關鍵字（訊息裡出現關鍵字就會歸到該類）'];
    for (const c of await store.listCategories({ includeArchived: false })) {
      lines.push('', `${label(c)}${c.target_per_week ? `（每週目標 ${c.target_per_week} 次）` : ''}`, keywordsOf(c).join('、'));
    }
    if (publicUrl) lines.push('', `到網頁可以新增或修改分類：${publicUrl}`);
    return text(lines.join('\n'));
  }

  async function loginReply(userId) {
    if (!allowed.size) {
      // 還沒設定擁有者：不發登入連結，否則任何加 Bot 好友的人都能進網頁
      return text([
        '🔒 還沒設定這個 Bot 的擁有者，所以先不發網頁登入連結。',
        '',
        '請到 Vercel → Settings → Environment Variables 新增：',
        'ALLOWED_USER_IDS = 下面這串 ID',
        '存好後到 Deployments 按 Redeploy，再傳一次「網址」。',
        '',
        userId,
      ].join('\n'));
    }
    const link = issueLoginLink ? await issueLoginLink(userId) : null;
    if (!link) return text(publicUrl ? `🔗 ${publicUrl}` : '還沒設定網址（PUBLIC_URL）');
    return text(`🔑 網頁登入連結（10 分鐘內有效、只能用一次）：\n${link}\n\n登入後這個瀏覽器會記住一年。`);
  }

  async function handleText(userId, raw, event) {
    const cmd = raw.trim().toLowerCase().replace(/\s+/g, '');
    if (['說明', 'help', '?', '？', '指令', '使用說明'].includes(cmd)) return [text(HELP)];
    if (['今天', '今日', 'today'].includes(cmd)) return [await todayReply()];
    if (['統計', '本週', '這週', '本周', '這周', 'week'].includes(cmd)) return [await statsReply('week')];
    if (['本月', '這個月', 'month'].includes(cmd)) return [await statsReply('month')];
    if (['分類', '類別', '關鍵字'].includes(cmd)) return [await categoriesReply()];
    if (['網址', '網頁', '連結', '登入', 'login', 'dashboard', 'web'].includes(cmd)) return [await loginReply(userId)];
    // A bare link (e.g. the dashboard URL pasted into the chat) is never a habit entry.
    if (/^https?:\/\/\S+$/i.test(raw.trim())) return [await loginReply(userId)];
    if (['我的id', 'myid', 'id'].includes(cmd)) return [text(`你的 LINE ID：\n${userId}`)];
    if (['復原', '取消', 'undo', '刪除上一筆', '刪掉上一筆'].includes(cmd)) {
      const last = await store.lastRecordOfUser(userId);
      if (!last) return [text('沒有可以復原的紀錄')];
      await store.deleteRecord(last.id);
      const cat = last.category_id != null ? await store.getCategory(last.category_id) : null;
      return [text(`🗑️ 已刪除：${label(cat)} ${describe(last)}`.trim())];
    }

    const parsed = parseEntry(raw, { categories: await store.listCategories({ includeArchived: false }), now: now(), tz });
    let rec;
    try {
      rec = await store.createRecord({
      category_id: parsed.categoryId,
      occurred_at: parsed.occurredAt.toISOString(),
      note: parsed.note,
      amount: parsed.amount,
      duration_min: parsed.durationMin,
      raw_text: raw,
      source: 'line',
      line_user_id: userId,
      line_event_id: event.webhookEventId || null,
      });
    } catch (err) {
      if (isUniqueViolation(err)) return []; // LINE 重送、同一事件已經記過
      throw err;
    }
    return [await recordReply(rec)];
  }

  async function handlePostback(userId, data) {
    const p = new URLSearchParams(data);
    const rec = await store.getRecord(Number(p.get('r')));
    if (!rec || (rec.line_user_id && rec.line_user_id !== userId)) return [text('找不到這筆紀錄（可能已經刪除了）')];
    switch (p.get('a')) {
      case 'pick':
        return [text(`要改成哪一類？\n「${rec.raw_text || describe(rec)}」`, await categoryQuickItems(rec.id))];
      case 'cat': {
        const cat = await store.getCategory(Number(p.get('c')));
        if (!cat) return [text('找不到這個分類')];
        return [await recordReply(await store.updateRecord(rec.id, { category_id: cat.id }), { changed: true })];
      }
      case 'undo': {
        await store.deleteRecord(rec.id);
        const cat = rec.category_id != null ? await store.getCategory(rec.category_id) : null;
        return [text(`🗑️ 已刪除：${label(cat)} ${describe(rec)}`.trim())];
      }
      default:
        return [];
    }
  }

  /** 處理一個 LINE 事件，回傳要回覆的訊息陣列（空陣列 = 不回覆） */
  async function handleEvent(event) {
    const userId = event.source && event.source.userId;
    if (!userId) return [];
    if (event.webhookEventId && (await store.hasLineEvent(event.webhookEventId))) return []; // LINE 重送

    if (allowed.size && !allowed.has(userId)) {
      if (event.type === 'message' || event.type === 'follow') {
        return [text(`🔒 這是私人紀錄機器人。\n如果你是擁有者，請把這個 ID 加進 ALLOWED_USER_IDS：\n${userId}`)];
      }
      return [];
    }

    if (event.type === 'follow') return [text('嗨！我是你的生活習慣紀錄小幫手 👋\n\n' + HELP)];
    if (event.type === 'message') {
      if (event.message.type === 'text') return handleText(userId, event.message.text, event);
      return [text('目前只看得懂文字訊息喔，傳「說明」看用法')];
    }
    if (event.type === 'postback') return handlePostback(userId, event.postback.data);
    return [];
  }

  return { handleEvent };
}

module.exports = { createBot, HELP, fmtDuration };
