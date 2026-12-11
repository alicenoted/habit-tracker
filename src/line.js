'use strict';
// LINE Messaging API：簽章驗證與回覆訊息（直接呼叫 REST API，不用 SDK）

const crypto = require('node:crypto');

/** 驗證 x-line-signature：base64(HMAC-SHA256(channelSecret, 原始 body)) */
function verifySignature(rawBody, signature, channelSecret) {
  if (!signature || !channelSecret) return false;
  const expected = crypto.createHmac('sha256', channelSecret).update(rawBody).digest();
  let got;
  try { got = Buffer.from(String(signature), 'base64'); } catch { return false; }
  return got.length === expected.length && crypto.timingSafeEqual(got, expected);
}

function createLineClient(accessToken, fetchImpl = globalThis.fetch) {
  return {
    async reply(replyToken, messages) {
      if (!accessToken) { console.warn('[line] 未設定 LINE_CHANNEL_ACCESS_TOKEN，略過回覆'); return; }
      const res = await fetchImpl('https://api.line.me/v2/bot/message/reply', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ replyToken, messages: messages.slice(0, 5) }),
      });
      if (!res.ok) throw new Error(`LINE reply 失敗 ${res.status}: ${await res.text()}`);
    },
  };
}

/** 文字訊息（可附快速回覆按鈕） */
function text(body, quickItems) {
  const msg = { type: 'text', text: String(body).slice(0, 4900) };
  if (quickItems && quickItems.length) {
    msg.quickReply = {
      items: quickItems.slice(0, 13).map((q) => ({
        type: 'action',
        action: { type: 'postback', label: q.label.slice(0, 20), data: q.data, displayText: q.displayText || q.label },
      })),
    };
  }
  return msg;
}

module.exports = { verifySignature, createLineClient, text };
