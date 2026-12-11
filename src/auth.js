'use strict';
// 網頁登入：單一密碼（DASHBOARD_PASSWORD）→ 簽章 cookie，30 天有效

const crypto = require('node:crypto');

const COOKIE = 'ht_session';
const MAX_AGE_S = 30 * 24 * 3600;

function createAuth({ password, secret }) {
  const enabled = !!password;
  const key = crypto.createHash('sha256').update(`${secret || ''}|${password || ''}|habit-tracker`).digest();
  const sign = (s) => crypto.createHmac('sha256', key).update(s).digest('base64url');
  const safeEq = (a, b) => {
    const x = Buffer.from(String(a)), y = Buffer.from(String(b));
    return x.length === y.length && crypto.timingSafeEqual(x, y);
  };

  function checkPassword(input) {
    const h = (s) => crypto.createHash('sha256').update(String(s)).digest();
    return enabled && crypto.timingSafeEqual(h(input), h(password));
  }

  function issue(nowMs = Date.now()) {
    const exp = String(Math.floor(nowMs / 1000) + MAX_AGE_S);
    return `${exp}.${sign(exp)}`;
  }

  function verify(token, nowMs = Date.now()) {
    if (!token) return false;
    const [exp, sig] = String(token).split('.');
    if (!exp || !sig || !safeEq(sig, sign(exp))) return false;
    return Number(exp) * 1000 > nowMs;
  }

  function readCookie(req) {
    const header = req.headers.cookie || '';
    for (const part of header.split(';')) {
      const [k, ...v] = part.trim().split('=');
      if (k === COOKIE) return decodeURIComponent(v.join('='));
    }
    return null;
  }

  function isAuthed(req) {
    return !enabled || verify(readCookie(req));
  }

  function cookieHeader(req, value, maxAge = MAX_AGE_S) {
    const secure = req.headers['x-forwarded-proto'] === 'https' || req.socket.encrypted;
    return `${COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
  }

  return { enabled, checkPassword, issue, verify, isAuthed, cookieHeader };
}

module.exports = { createAuth };
