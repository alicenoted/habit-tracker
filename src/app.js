'use strict';
// HTTP 伺服器：LINE webhook、網頁 API、靜態檔案。只用 Node.js 內建模組。

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const T = require('./time');
const { verifySignature } = require('./line');
const { createBot } = require('./bot');
const { createAuth } = require('./auth');
const { computeStats } = require('./stats');
const { isUniqueViolation } = require('./db');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
};

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new HttpError(413, '內容太大')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function parseJson(buf) {
  if (!buf.length) return {};
  try { return JSON.parse(buf.toString('utf8')); } catch { throw new HttpError(400, 'JSON 格式錯誤'); }
}

function send(res, status, body, headers = {}) {
  const isObj = body !== null && typeof body === 'object' && !Buffer.isBuffer(body);
  res.writeHead(status, {
    'content-type': isObj ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
    'x-content-type-options': 'nosniff',
    ...headers,
  });
  res.end(isObj ? JSON.stringify(body) : body);
}

// ---------- 輸入驗證 ----------
const numOrNull = (v, field) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new HttpError(400, `${field} 必須是 0 以上的數字`);
  return n;
};

function createApp({ store, config, lineClient, now = () => new Date() }) {
  const tz = config.tz;
  const auth = createAuth({
    password: config.dashboardPassword,
    secret: config.sessionSecret || config.lineChannelSecret,
    lineLogin: !!config.lineChannelSecret,
  });

  /** 產生 LINE 登入連結（一次性 nonce 存進資料庫，10 分鐘內有效） */
  async function issueLoginLink(userId) {
    if (!config.publicUrl) return null;
    const nonce = auth.newNonce();
    const expMs = now().getTime() + auth.LINK_TTL_MS;
    await store.createLoginToken({ nonce, line_user_id: userId, expires_at: new Date(expMs).toISOString() });
    const token = auth.issueLinkToken({ userId, nonce, expMs });
    // openExternalBrowser=1：讓 LINE 用手機預設瀏覽器開，而不是 LINE 內建瀏覽器
    return `${config.publicUrl}/?login=${encodeURIComponent(token)}&openExternalBrowser=1`;
  }

  const bot = createBot({
    store, tz, publicUrl: config.publicUrl, allowedUserIds: config.allowedUserIds, now, issueLoginLink,
  });

  const withLocal = (r) => r && { ...r, local: T.localDateTime(new Date(r.occurred_at), tz) };

  async function categoryExists(id) {
    if (id === null) return true;
    if (!(await store.getCategory(id))) throw new HttpError(400, '分類不存在');
    return true;
  }

  async function recordInput(body, { partial }) {
    const out = {};
    if ('category_id' in body) {
      out.category_id = body.category_id === null || body.category_id === '' ? null : Number(body.category_id);
      if (!Number.isInteger(out.category_id)) throw new HttpError(400, '分類不存在');
      await categoryExists(out.category_id);
    }
    if ('local' in body) {
      const d = T.parseLocalDateTime(body.local, tz);
      if (!d) throw new HttpError(400, '時間格式錯誤（YYYY-MM-DDTHH:MM）');
      out.occurred_at = d.toISOString();
    } else if ('occurred_at' in body) {
      const d = new Date(body.occurred_at);
      if (Number.isNaN(d.getTime())) throw new HttpError(400, '時間格式錯誤');
      out.occurred_at = d.toISOString();
    }
    if ('note' in body) out.note = String(body.note ?? '').slice(0, 1000);
    if ('amount' in body) out.amount = numOrNull(body.amount, '金額');
    if ('duration_min' in body) out.duration_min = numOrNull(body.duration_min, '時長');
    if (!partial && !out.occurred_at) out.occurred_at = now().toISOString();
    return out;
  }

  function categoryInput(body, { partial }) {
    const out = {};
    if ('name' in body || !partial) {
      const name = String(body.name ?? '').trim();
      if (!name) throw new HttpError(400, '分類名稱不能空白');
      if (name.length > 30) throw new HttpError(400, '分類名稱太長');
      out.name = name;
    }
    if ('emoji' in body) out.emoji = String(body.emoji ?? '').trim().slice(0, 16);
    if ('keywords' in body) {
      out.keywords = String(body.keywords ?? '').split(/[,，、\n]+/).map((s) => s.trim()).filter(Boolean).join(',').slice(0, 2000);
    }
    if ('unit' in body) {
      if (!['', 'amount', 'minutes'].includes(body.unit ?? '')) throw new HttpError(400, 'unit 只能是 amount、minutes 或空白');
      out.unit = body.unit ?? '';
    }
    if ('target_per_week' in body) {
      const n = numOrNull(body.target_per_week, '每週目標');
      out.target_per_week = n === null || n === 0 ? null : Math.round(n);
    }
    if ('sort' in body) out.sort = Math.round(Number(body.sort) || 0);
    if ('archived' in body) out.archived = !!body.archived;
    return out;
  }

  async function uniqueNameGuard(fn) {
    try { return await fn(); } catch (e) {
      if (isUniqueViolation(e)) throw new HttpError(409, '已經有同名的分類');
      throw e;
    }
  }

  // ---------- 路由 ----------
  async function handleApi(req, res, url) {
    const method = req.method;
    const p = url.pathname;

    if (p === '/api/session' && method === 'GET') {
      return send(res, 200, {
        authed: auth.isAuthed(req, now().getTime()), authRequired: auth.enabled,
        passwordLogin: auth.passwordLogin, lineLogin: auth.lineLogin, tz,
      });
    }
    if (p === '/api/login' && method === 'POST') {
      const body = parseJson(await readBody(req, 4096));
      if (!auth.passwordLogin) throw new HttpError(400, '沒有啟用密碼登入，請在 LINE 傳「網址」取得登入連結');
      if (!auth.checkPassword(body.password || '')) {
        await new Promise((r) => setTimeout(r, 500)); // 減緩暴力猜測
        throw new HttpError(401, '密碼錯誤');
      }
      return send(res, 200, { ok: true }, { 'set-cookie': auth.cookieHeader(req, auth.issue(now().getTime())) });
    }
    if (p === '/api/login-link' && method === 'POST') {
      // 網頁打開 /?login=… 後由 JavaScript 呼叫這裡；LINE 產生連結預覽時只會抓網頁、不會執行 JS，所以不會把連結用掉
      const body = parseJson(await readBody(req, 4096));
      const fail = () => new HttpError(401, '登入連結已失效或已經用過，請在 LINE 重新傳「網址」');
      const t = auth.lineLogin ? auth.verifyLinkToken(body.token, now().getTime()) : null;
      if (!t) throw fail();
      const allowed = config.allowedUserIds || [];
      if (allowed.length && !allowed.includes(t.userId)) throw fail();
      const row = await store.consumeLoginToken(t.nonce);
      if (!row || row.line_user_id !== t.userId) throw fail();
      return send(res, 200, { ok: true }, { 'set-cookie': auth.cookieHeader(req, auth.issue(now().getTime())) });
    }
    if (p === '/api/logout' && method === 'POST') {
      return send(res, 200, { ok: true }, { 'set-cookie': auth.cookieHeader(req, '', 0) });
    }

    if (!auth.isAuthed(req, now().getTime())) throw new HttpError(401, '請先登入');

    // 防 CSRF：會改資料的請求一律要求 JSON（跨站表單送不出 application/json）
    if (method !== 'GET' && !(req.headers['content-type'] || '').includes('application/json')) {
      throw new HttpError(415, '請以 JSON 送出');
    }

    if (p === '/api/stats' && method === 'GET') {
      return send(res, 200, await computeStats(store, { now: now(), tz, days: url.searchParams.get('days') }));
    }

    if (p === '/api/categories') {
      if (method === 'GET') return send(res, 200, await store.listCategories());
      if (method === 'POST') {
        const input = categoryInput(parseJson(await readBody(req)), { partial: false });
        return send(res, 201, await uniqueNameGuard(() => store.createCategory(input)));
      }
    }
    let m = /^\/api\/categories\/(\d+)$/.exec(p);
    if (m) {
      const id = Number(m[1]);
      if (!(await store.getCategory(id))) throw new HttpError(404, '找不到分類');
      if (method === 'PATCH') {
        const input = categoryInput(parseJson(await readBody(req)), { partial: true });
        return send(res, 200, await uniqueNameGuard(() => store.updateCategory(id, input)));
      }
      if (method === 'DELETE') { await store.deleteCategory(id); return send(res, 200, { ok: true }); }
    }

    if (p === '/api/records') {
      if (method === 'GET') {
        const q = url.searchParams;
        const f = { limit: q.get('limit'), q: q.get('q') || undefined };
        if (q.get('from')) {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(q.get('from'))) throw new HttpError(400, 'from 格式錯誤');
          f.from = T.startOfLocalDay(q.get('from'), tz).toISOString();
        }
        if (q.get('to')) { // 含當天
          if (!/^\d{4}-\d{2}-\d{2}$/.test(q.get('to'))) throw new HttpError(400, 'to 格式錯誤');
          f.to = T.startOfLocalDay(T.addDays(q.get('to'), 1), tz).toISOString();
        }
        const c = q.get('category');
        if (c === 'none') f.categoryId = 'none';
        else if (c) f.categoryId = Number(c);
        return send(res, 200, (await store.listRecords(f)).map(withLocal));
      }
      if (method === 'POST') {
        const input = await recordInput(parseJson(await readBody(req)), { partial: false });
        return send(res, 201, withLocal(await store.createRecord({ ...input, source: 'web' })));
      }
    }
    m = /^\/api\/records\/(\d+)$/.exec(p);
    if (m) {
      const id = Number(m[1]);
      const existing = await store.getRecord(id);
      if (!existing) throw new HttpError(404, '找不到紀錄');
      if (method === 'GET') return send(res, 200, withLocal(existing));
      if (method === 'PATCH') {
        const input = await recordInput(parseJson(await readBody(req)), { partial: true });
        return send(res, 200, withLocal(await store.updateRecord(id, input)));
      }
      if (method === 'DELETE') { await store.deleteRecord(id); return send(res, 200, { ok: true }); }
    }

    throw new HttpError(404, '找不到這個 API');
  }

  async function handleWebhook(req, res) {
    const raw = await readBody(req);
    if (!verifySignature(raw, req.headers['x-line-signature'], config.lineChannelSecret)) {
      throw new HttpError(401, 'invalid signature');
    }
    const payload = parseJson(raw);
    // 處理完才回 200：Vercel 等 serverless 平台在回應後可能會凍結程式
    for (const event of payload.events || []) {
      try {
        const messages = await bot.handleEvent(event);
        if (messages.length && event.replyToken) await lineClient.reply(event.replyToken, messages);
      } catch (err) {
        console.error('[webhook] 處理事件失敗', err);
      }
    }
    send(res, 200, { ok: true });
  }

  function serveStatic(req, res, url) {
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/') rel = '/index.html';
    const file = path.join(PUBLIC_DIR, path.normalize(rel));
    if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403, 'forbidden');
    fs.readFile(file, (err, data) => {
      if (err) return send(res, 404, 'not found');
      res.writeHead(200, {
        'content-type': MIME[path.extname(file)] || 'application/octet-stream',
        'cache-control': 'no-cache',
        'x-content-type-options': 'nosniff',
      });
      res.end(data);
    });
  }

  async function handler(req, res) {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname === '/webhook' && req.method === 'POST') return await handleWebhook(req, res);
      if (url.pathname === '/healthz') return send(res, 200, 'ok');
      if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
      if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res, url);
      throw new HttpError(405, 'method not allowed');
    } catch (err) {
      if (res.headersSent) return;
      if (err instanceof HttpError) return send(res, err.status, { error: err.message });
      console.error('[server]', err);
      return send(res, 500, { error: '伺服器錯誤' });
    }
  }

  return { handler, server: () => http.createServer(handler), bot };
}

module.exports = { createApp };
