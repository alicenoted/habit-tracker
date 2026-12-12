'use strict';
// 網頁登入（兩種方式，可同時開啟）：
//   1. LINE 登入連結：在 LINE 傳「網址」→ Bot 回一次性連結（10 分鐘內有效、只能用一次）→ 點了就登入
//   2. 密碼（選填）：DASHBOARD_PASSWORD
// 登入後發一個簽章 cookie。只要設定了 LINE channel secret 或密碼，網頁就需要登入。

const crypto = require('node:crypto');

const COOKIE = 'ht_session';
const DAY_S = 24 * 3600;
const SESSION_DAYS = 365;
const LINK_TTL_MS = 10 * 60 * 1000;

function createAuth({ password, secret, lineLogin }) {
  const passwordLogin = !!password;
  const enabled = passwordLogin || !!lineLogin;
  const key = crypto.createHash('sha256').update(`${secret || ''}|${password || ''}|habit-tracker`).digest();
  const sign = (s) => crypto.createHmac('sha256', key).update(s).digest('base64url');
  const safeEq = (a, b) => {
    const x = Buffer.from(String(a)), y = Buffer.from(String(b));
    return x.length === y.length && crypto.timingSafeEqual(x, y);
  };

  function checkPassword(input) {
    const h = (s) => crypto.createHash('sha256').update(String(s)).digest();
    return passwordLogin && crypto.timingSafeEqual(h(input), h(password));
  }

  // ---------- 登入 cookie ----------
  function issue(nowMs = Date.now(), days = SESSION_DAYS) {
    const exp = String(Math.floor(nowMs / 1000) + days * DAY_S);
    return `${exp}.${sign('session:' + exp)}`;
  }

  function verify(token, nowMs = Date.now()) {
    if (!token) return false;
    const [exp, sig] = String(token).split('.');
    if (!exp || !sig || !safeEq(sig, sign('session:' + exp))) return false;
    return Number(exp) * 1000 > nowMs;
  }

  // ---------- LINE 登入連結 ----------
  /** 產生連結用的 token：內容是 {u: LINE userId, n: 一次性 nonce, e: 到期毫秒}，加上簽章 */
  function issueLinkToken({ userId, nonce, expMs }) {
    const body = Buffer.from(JSON.stringify({ u: userId, n: nonce, e: expMs })).toString('base64url');
    return `${body}.${sign('link:' + body)}`;
  }

  /** 驗證簽章與期限，成功回傳 {userId, nonce, expMs}；nonce 是否用過要另外查資料庫 */
  function verifyLinkToken(token, nowMs = Date.now()) {
    const [body, sig] = String(token || '').split('.');
    if (!body || !sig || !safeEq(sig, sign('link:' + body))) return null;
    let p;
    try { p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return null; }
    if (!p || typeof p.u !== 'string' || typeof p.n !== 'string' || !(p.e > nowMs)) return null;
    return { userId: p.u, nonce: p.n, expMs: p.e };
  }

  function newNonce() {
    return crypto.randomBytes(18).toString('base64url');
  }

  // ---------- cookie ----------
  function readCookie(req) {
    const header = req.headers.cookie || '';
    for (const part of header.split(';')) {
      const [k, ...v] = part.trim().split('=');
      if (k === COOKIE) return decodeURIComponent(v.join('='));
    }
    return null;
  }

  function isAuthed(req, nowMs = Date.now()) {
    return !enabled || verify(readCookie(req), nowMs);
  }

  function cookieHeader(req, value, maxAgeS = SESSION_DAYS * DAY_S) {
    const secure = req.headers['x-forwarded-proto'] === 'https' || req.socket.encrypted;
    return `${COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeS}${secure ? '; Secure' : ''}`;
  }

  return {
    enabled, passwordLogin, lineLogin: !!lineLogin, LINK_TTL_MS,
    checkPassword, issue, verify, issueLinkToken, verifyLinkToken, newNonce, isAuthed, cookieHeader,
  };
}

module.exports = { createAuth, LINK_TTL_MS };
